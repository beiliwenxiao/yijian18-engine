/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-28
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { validateVertices } from './CampFenceRing.js';
import { cloneData, FENCE_NAV_ROUTE_BUDGET_PER_FRAME } from './CampFenceFortificationFlow.js';

/** 营地箭塔席位：operator 留给玩家手动上塔；archer-1..5 供弓箭手自动登塔（塔顶前平台，5 席/塔）。 */
export const CAMP_ARROW_TOWER_SEATS = Object.freeze([
  Object.freeze({ id: 'operator', role: 'gunner', offset: Object.freeze([0, -74]) }),
  Object.freeze({ id: 'archer-1', role: 'gunner', offset: Object.freeze([-30, -82]) }),
  Object.freeze({ id: 'archer-2', role: 'gunner', offset: Object.freeze([30, -82]) }),
  Object.freeze({ id: 'archer-3', role: 'gunner', offset: Object.freeze([-15, -88]) }),
  Object.freeze({ id: 'archer-4', role: 'gunner', offset: Object.freeze([15, -88]) }),
  Object.freeze({ id: 'archer-5', role: 'gunner', offset: Object.freeze([0, -78]) })
]);

/** 补齐箭塔缺失的 archer 席位（兼容本会话内已按旧 2 席注册的塔体）。 */
export function ensureCampTowerSeats(vehicle) {
  if (!vehicle?.seats) return;
  for (const spec of CAMP_ARROW_TOWER_SEATS) {
    const seat = vehicle.seats[spec.id];
    if (!seat) {
      vehicle.seats[spec.id] = {
        id: spec.id,
        role: spec.role,
        weapon: null,
        offset: [spec.offset[0], spec.offset[1]],
        riderId: null
      };
    } else if (!seat.riderId && Array.isArray(spec.offset)) {
      seat.offset = [spec.offset[0], spec.offset[1]];
    }
  }
}

/**
 * CampLifecycleBlueprintFlow - 营地生命周期对账、落成事实与蓝图编制门槛子模块（B3-13 从 CampFoundationFlow 抽出）。
 *
 * 覆盖：野营登记与扎营落成结算、事实提交与检查点请求、兵营帐篷升级/结算、建筑实体生成与补全、
 * 蓝图效果与工位/骑兵/后勤编制门槛查询、营地建造对账、建筑销毁、逐帧总调度 update。
 * 状态字段保留在宿主 CampFoundationFlow，通过 `host` 引用读写并跨模块调回薄委托；原类保留同名薄委托。
 */
export class CampLifecycleBlueprintFlow {
  /** @param {CampFoundationFlow} host 营地基础 Flow 宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * 营地落成 → 军营粮草容器入库（幂等；权威库在 FoodLedgerSystem 的营账上）。
   * @param {{x:number,y:number}|null} pos - 营地中心（世界坐标）
   * @param {{level?:number}} [options] - 营地等级（庇护所=1，军营营帐=2）
   */
  registerFieldCamp(pos = null, { level = 1 } = {}) {
    const host = this.host;
    const scene = host.scene;
    const ledger = scene.foodLedgerSystem;
    if (!ledger?.registerCamp) return null;
    const campId = host.campId || host.defaultCampId;
    const hasPos = pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y));
    const blueprint = host.getCampBlueprint(level);
    const result = ledger.registerCamp({
      campId,
      level,
      stock: null,
      // V3：营归玩家（ownerArmyId 优先，不靠 faction 判定）——归属军团 = companionRule.armyId
      ownerArmyId: host._getPlayerArmyId?.() || null,
      ownerFactionId: 'player',
      // 建筑蓝图声明的基础粮草上限（缺省回退旧线性公式）
      baseCapacity: blueprint?.capacity?.food != null ? Math.floor(Number(blueprint.capacity.food)) : null,
      // 营地落点（世界坐标）同步进粮账：大地图营地标与押运目标跟随实际选址营心，
      // 不再钉死在 game.project.json 的初始锚点。
      position: hasPos ? { x: Number(pos.x), y: Number(pos.y) } : null,
      sceneId: scene.currentSceneId || null
    });
    host.campId = campId;
    if (hasPos) {
      host.position = { x: Number(pos.x), y: Number(pos.y) };
    }
    // 营地 id/坐标回写宿主（S02 军粮转运等读 _campSupplyCampId 的既有消费方零改动）
    host._onCampRegistered?.(campId, host.position);
    // 营地归属军团必须同时进粮草账本，否则粮仓转运/粮草条军团段一律 armyUnavailable
    host._ensurePlayerArmy?.();
    scene.syncCampContainers?.();
    scene.syncWarLogisticsState?.();
    return result;
  }

  /** 演出锚点解析：S02 选址世界坐标 → 粮账营地坐标 → 营心回退（与蓝图实例中心同口径）。 */
  _resolveCampPerformanceCenter(campId = null) {
    const host = this.host;
    const id = host._resolveCampId(campId);
    const camp = host.scene.foodLedgerSystem?.getCamp?.(id) || null;
    const site = id === (host.defaultCampId || 'camp.s02.field') ? (host._campState()?.site || null) : null;
    if (site?.world && Number.isFinite(Number(site.world.x)) && Number.isFinite(Number(site.world.y))) {
      return { x: Number(site.world.x), y: Number(site.world.y) };
    }
    if (camp?.position && Number.isFinite(Number(camp.position.x)) && Number.isFinite(Number(camp.position.y))) {
      return { x: Number(camp.position.x), y: Number(camp.position.y) };
    }
    const fallback = host.getCampCenter();
    return fallback && Number.isFinite(Number(fallback.x)) && Number.isFinite(Number(fallback.y))
      ? { x: Number(fallback.x), y: Number(fallback.y) }
      : null;
  }

  /**
   * 军团扎营命令完工入口（onConstructionComplete('camp') 分支委托）。
   * 全军 hold/营地中心归属 ArmyCommandSystem 施工链，这里只做落成编排。
   * @param {{x:number,y:number}} builtPos - 营地落成点
   */
  handleCampCompleted(builtPos) {
    const host = this.host;
    const scene = host.scene;
    host.registerFieldCamp(builtPos);
    // 扎营选址并入营地状态（2026-12-11 选址）：世界营心+外形+半径随 storyState.s02Camp.site
    // 持久化——M3 模板实例化/程序化栅栏的唯一锚点；读档重放按此重立。
    if (host._campSiteChoice) {
      host._setCampState({ site: cloneData(host._campSiteChoice) });
    }
    // 勘探经济 M2：新扎营 L1 落成后自动执行近圈初勘揭示（幂等，按 campId 只生效一次）
    host._onCampInitialProspectCompleted?.(host.campId, host.position || builtPos);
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
    host._syncCampCapacity();
    // 程序化栅栏（2026-12-11 D4-A）：按选址外形/半径成圈，替代「8 秒后 20 段固定营栅」演出；
    // walls 事实随栅栏提交（账本链保留，固定营栅 placement 已从场景废弃）
    host._buildCampSiteFence();
    if (host.campLaidTip) {
      scene._showScreenTip?.(host.campLaidTip.text, { title: host.campLaidTip.title });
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
    host._runBatches();
    if (host._blueprintContentMode === 'blueprint') {
      void host._syncCampBlueprintInstance(host.campId, 1).catch(error => {
        console.warn('[CampFoundationFlow] 营地蓝图实例化失败', error);
      });
    }
    try {
      scene.gameLoader?.triggerSystem?.fire?.(host.campLaidEvent, { x: builtPos?.x, y: builtPos?.y });
    } catch (error) {
      console.warn(`[CampFoundationFlow] ${host.campLaidEvent} fire failed`, error?.message || error);
    }
  }

  /** 立起批次：批内 退场→事实→spawn 顺序执行；批次间按 delayMs 演出间隔错开。 */
  _runBatches() {
    const host = this.host;
    for (const batch of host.batches) {
      const delayMs = Math.max(0, Math.floor(Number(batch?.delayMs) || 0));
      if (delayMs > 0) {
        host.scene.resourceScope?.setTimeout?.(() => {
          void host._runBatch(batch).catch(error => {
            console.warn('[CampFoundationFlow] 批次立起失败', batch?.fact, error);
          });
        }, delayMs);
      } else {
        void host._runBatch(batch).catch(error => {
          console.warn('[CampFoundationFlow] 批次立起失败', batch?.fact, error);
        });
      }
    }
  }

  async _runBatch(batch) {
    const host = this.host;
    if (!batch?.fact) return;
    const placements = host.scene.context?.services?.placements;
    for (const tombstone of Array.isArray(batch.tombstones) ? batch.tombstones : []) {
      // 幂等退场：读档重入 placementNotFound 安全（S02 施粥桌退场同款）
      Promise.resolve(placements?.tombstonePlacement?.(tombstone.id, { reason: tombstone.reason }))
        .catch(() => {});
    }
    await host._submitFact(batch.fact);
    for (const group of Array.isArray(batch.groups) ? batch.groups : []) {
      await Promise.resolve(placements?.spawn?.({ group })).catch(error => {
        console.warn('[CampFoundationFlow] placement spawn failed', group, error);
      });
    }
  }

  /** 剧情事实提交（state.transaction；幂等由事务 when 门与 operationId 账本共同保证）。 */
  async _submitFact(definitionId) {
    const host = this.host;
    const gateway = host.scene.sceneRuntime?.commandGateway;
    const actorRef = host.scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    return gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:${definitionId}:campfoundation:${++host._factSequence}`,
      payload: { definitionId }
    });
  }

  /**
   * 升级入口（construction.command construction.start.s02 路由到此）：
   * 前置校验 → ConstructionSystem.start 材料托管开工；工期由场景 construction ticker 推进。
   * @param {{siteId?:string, definitionId?:string}} [params] - 触发器透传（以配置为准）
   */
  startBarracksTentUpgrade(params = {}) {
    const host = this.host;
    const scene = host.scene;
    const config = host.tentUpgrade;
    if (!config) return { ok: false, code: 'tentUpgradeUnavailable' };
    // 蓝图内容模式：S02 营地 L1→L2 由战后「营地交接」一键升级（蓝图增量替换）推进，
    // 旧「小庇护所单独施工升营帐」会绕过蓝图差分并留下无实体营帐事实，入口统一关闭。
    if (host._blueprintContentMode === 'blueprint') {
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
        void host._requestCheckpoint('checkpoint.s02.barracksTentCancelled').catch(error => {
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
    const host = this.host;
    if (!Array.isArray(terminalResults) || terminalResults.length === 0) return false;
    const scene = host.scene;
    const tentResult = host.tentUpgrade
      ? terminalResults.find(entry => (entry?.structure?.siteId || entry?.siteId) === host.tentUpgrade.siteId)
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
        consumed = (await host._settleBarracksTent(tentResult, rollback)) || consumed;
      }
      if (buildResults.length > 0) {
        for (const result of buildResults) {
          const siteId = result?.structure?.siteId || result?.siteId;
          const info = host._campState()?.buildings?.[siteId];
          if (!info) continue;
          host._spawnCampBuildingEntity(siteId, info);
        }
        // M5：粮仓/营房落成 → 容量对账（粮仓+500 存储上限、营房+100 驻军容量）
        host._syncCampCapacity();
        // 箭塔落成即检查场上弓箭手自动登塔（无需玩家再手动逐塔派驻）
        host.interactTower?.autoGarrisonTowers?.();
        scene._showScreenTip?.('营建完工，工事已经立起。', { title: '营建完成' });
        await host._requestCheckpoint('checkpoint.camp.buildingBuilt');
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
    const host = this.host;
    const scene = host.scene;
    const config = host.tentUpgrade;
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
    const factResult = await host._submitFact(config.tentFact);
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
    host._syncCampCapacityFor(host.campId || host.defaultCampId, {});
    scene._showScreenTip?.('军营营帐立起：庇护所升格为帅帐。', {
      title: '营帐落成'
    });
    await host._requestCheckpoint('checkpoint.s02.barracksTentBuilt');
    return true;
  }

  /** 检查点保存（失败由调用方回滚；S10 施工终态同款）。 */
  async _requestCheckpoint(checkpointId) {
    const host = this.host;
    const saved = await host.scene.requestAutoSave?.({
      reason: 'checkpoint',
      checkpointId,
      sceneId: host.scene.currentSceneId
    });
    if (!saved?.ok) throw new Error(saved?.message || saved?.errors?.[0]?.message || 'checkpointFailed');
  }

  /** 旧档 site.shape → 蓝图营型 id（找不到同名/同预设时回退首个营型；已建成栅栏顶点不受影响）。 */
  _resolveLegacySiteShapeId(level, site) {
    const host = this.host;
    const shapes = host._getBlueprintFenceShapes(level);
    if (shapes.length === 0) return null;
    const raw = typeof site?.shapeId === 'string' && site.shapeId
      ? site.shapeId
      : (typeof site?.shape === 'string' ? site.shape : '');
    const matched = raw
      ? shapes.find(shape => shape.id === raw || shape.preset === raw)
      : null;
    return matched?.id || shapes[0].id;
  }

  /** 营地建筑实体（S10 工事实体同款：definition.imageId + 配置尺寸 + BuildingComponent）。 */
  _spawnCampBuildingEntity(siteId, info) {
    const host = this.host;
    const scene = host.scene;
    if (host._campBuildingEntities.has(siteId) && scene.entityStore?.all?.includes(host._campBuildingEntities.get(siteId))) {
      return host._campBuildingEntities.get(siteId);
    }
    const buildable = host.buildables.find(entry => entry.key === info?.key);
    const definition = scene.constructionSystem?.getDefinition?.(
      buildable?.definitionId || ''
    );
    const structure = scene.constructionSystem?.getStructure?.(siteId);
    if (!buildable || !definition) return null;
    const existing = host._campBuildingEntities.get(siteId);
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
      host._campBuildingEntities.set(siteId, entity);
      if (buildable.controllable === true && scene.mannedStructureAdapter) {
        scene.mannedStructureAdapter.registerStructure(entity, {
          vehicleType: 'mannedStructure:campTower',
          seats: CAMP_ARROW_TOWER_SEATS.map(seat => ({ id: seat.id, role: seat.role, offset: [seat.offset[0], seat.offset[1]] }))
        });
        ensureCampTowerSeats(entity.getComponent?.('vehicle'));
      }
    }
    return entity;
  }

  /** 读档/进场对账：completed 的 site.camp.* 结构按 storyState 位置补实体（幂等）。 */
  _ensureCampBuildEntities() {
    const host = this.host;
    const scene = host.scene;
    const construction = scene.constructionSystem;
    if (!construction || scene.currentSceneId !== 'S02') return;
    const buildings = host._campState()?.buildings || {};
    for (const structure of construction.getStructures()) {
      if (typeof structure?.siteId !== 'string' || !structure.siteId.startsWith('site.camp.')) continue;
      if (structure.status !== 'completed') continue;
      const info = buildings[structure.siteId];
      if (!info) continue;
      host._spawnCampBuildingEntity(structure.siteId, info);
    }
  }

  _blueprintEffects(level = null) {
    const host = this.host;
    const targetLevel = Math.max(1, Math.floor(Number(level != null ? level : host.getCampLevel()) || 1));
    const effects = host.getCampBlueprint(targetLevel)?.effects;
    return effects && typeof effects === 'object' ? effects : null;
  }

  /** 营地蓝图是否解锁某工位（只在营地已就绪且该工位属于营地蓝图工位集合时生效）。 */
  isBlueprintStationUnlocked(stationId, level = null) {
    const host = this.host;
    if (!stationId) return true;
    if (host.isCampReady() !== true) return true;
    const registry = host._getBlueprintRegistry();
    if (!registry) return true;
    const campBlueprints = registry.listByType('camp');
    const universe = new Set();
    for (const blueprint of campBlueprints) {
      const list = blueprint?.effects?.unlockedStations;
      if (Array.isArray(list)) for (const id of list) universe.add(String(id));
    }
    if (!universe.has(String(stationId))) return true;
    const effects = host._blueprintEffects(level);
    if (!effects || !Array.isArray(effects.unlockedStations)) return false;
    return effects.unlockedStations.includes(String(stationId));
  }

  /** 营地蓝图是否开放骑兵训练（无蓝图数据时回退旧行为允许）。 */
  isBlueprintCavalryTrainingAllowed(level = null) {
    const host = this.host;
    if (host.isCampReady() !== true) return true;
    const effects = host._blueprintEffects(level);
    if (!effects) return true;
    return effects.cavalryTraining === true;
  }

  /** 营地蓝图是否解锁自动运输/脚夫后勤（无蓝图数据时回退旧行为允许）。 */
  isBlueprintLogisticsAllowed(level = null) {
    const host = this.host;
    if (host.isCampReady() !== true) return true;
    const effects = host._blueprintEffects(level);
    if (!effects) return true;
    return effects.unlocksLogistics === true;
  }

  /** 安装 productionSystem.resolveStation 蓝图工位门（惰性一次；不影响非营地工位）。 */
  _ensureBlueprintEffectsGate() {
    const host = this.host;
    if (host._blueprintEffectsGateInstalled === true) return;
    const production = host.scene.productionSystem;
    if (!production || typeof production.resolveStation !== 'function') return;
    if (production.__campBlueprintStationGate === true) {
      host._blueprintEffectsGateInstalled = true;
      return;
    }
    const previous = production.resolveStation;
    production.resolveStation = (stationId, options) => {
      if (host.isBlueprintStationUnlocked(stationId) !== true) {
        return { ok: false, code: 'blueprintStationLocked', stationId };
      }
      return previous.call(production, stationId, options);
    };
    production.__campBlueprintStationGate = true;
    host._blueprintEffectsGateInstalled = true;
  }

  /** 当前等级蓝图声明的默认人员/岗位配置（供岗位分配与 UI/后续系统读取）。 */
  getCampBlueprintStaff(level = 1) {
    const host = this.host;
    const blueprint = host.getCampBlueprint(Math.max(1, Math.floor(Number(level) || 1)));
    return Array.isArray(blueprint?.staff) ? blueprint.staff.map(entry => ({ ...entry })) : [];
  }

  /** 当前等级蓝图某岗位人数上限（蓝图未定义 staff 时返回 null=不限制旧行为）。 */
  getCampBlueprintStaffCount(role, level = null) {
    const host = this.host;
    const blueprint = host.getCampBlueprint(Math.max(1, Math.floor(Number(level != null ? level : host.getCampLevel()) || 1)));
    if (!blueprint || !Array.isArray(blueprint.staff) || blueprint.staff.length === 0) return null;
    const entry = blueprint.staff.find(item => item.role === role);
    return entry ? Math.max(0, Math.floor(Number(entry.count) || 0)) : 0;
  }

  /** 读档/进场对账：栅栏环与营地建筑实体缺失则重建（幂等，S02 帧钩子首帧调用）。 */
  reconcileCampBuild() {
    const host = this.host;
    if (host._campBuildReconciled) return;
    const scene = host.scene;
    if (scene.currentSceneId !== 'S02') return;
    host._campBuildReconciled = true;
    let fence = host._campState()?.fence;
    // 旧档迁移（2026-12-23 built:true 根修）：此前成圈代码漏写 built，但存档里已有合法顶点+门位——
    // 按既有顶点恢复 built:true 与实体，避免读档把玩家调整过的环覆盖成默认圆环。
    if (fence && fence.built !== true
      && Array.isArray(fence.vertices) && fence.vertices.length >= 3
      && validateVertices(fence.vertices) === null
      && Array.isArray(fence.gates) && fence.gates.length > 0) {
      fence = { ...cloneData(fence), built: true };
      host._setCampState({ fence });
    }
    if (fence?.built === true) {
      host._spawnFenceEntities(fence, { breaches: fence.breaches, gateOpen: fence.gateOpen });
    } else if (host.isCampReady() === true) {
      // 旧档兜底（2026-12-11 M3）：固定营栅 placement 已废弃——旧档营已立但 fence
      // 状态缺失时按选址/锚位程序化补圈（幂等，walls 事实随圈提交）
      host._buildCampSiteFence();
    }
    host._notifyFenceUpdated();
    host._ensureCampBuildEntities();
    // M3：驻守箭塔恢复自动射击（弓箭手乘员为运行时实体不入档，射击运行态按 garrison 事实重建）
    const buildings = host._campState()?.buildings || {};
    for (const [siteId, info] of Object.entries(buildings)) {
      if (info?.garrison !== true || info?.destroyed === true) continue;
      host._registerTowerRuntime(siteId, info);
    }
    // M5：读档容量对账（粮仓/营房数 → camp.capacity/garrisonCapacity）
    host._syncCampCapacity();
  }

  /** 营地建筑摧毁：箭塔停射、乘员弹离（玩家下塔还原射程）、结构镜像归零、实体退场。 */
  _destroyCampBuilding(siteId, entity) {
    const host = this.host;
    const scene = host.scene;
    const info = host._campState()?.buildings?.[siteId];
    // 箭塔：注销射击运行态
    const towerRuntime = host._towerRuntimes.get(siteId);
    if (towerRuntime) {
      scene.armyCommandFlow?.system?.unregisterTower?.(towerRuntime);
      host._towerRuntimes.delete(siteId);
    }
    // 乘员弹离：载具摧毁弹员链（弓箭手乘员）+ 玩家显式下塔（还原射程加成）
    try {
      const rider = scene.playerEntity?.getComponent?.('rider');
      if (rider?.vehicleId === entity?.id) {
        scene.vehicleSystem?.dismount?.(scene.playerEntity);
        host._restorePlayerTowerRange();
      }
    } catch (error) { /* best-effort eject */ }
    scene.mannedStructureAdapter?.syncStructure?.(entity);
    scene.mannedStructureAdapter?.unregisterStructure?.(entity);
    // 结构镜像：营建账本耐久归零（ProductionSystem 工位随耐久≤0 不可用）
    scene.constructionSystem?.synchronizeStructure?.({ siteId, durability: 0, destroyed: true });
    // M4：该建筑工位的在产工单取消退款 + 民夫撤岗回原位
    const definition = scene.constructionSystem?.getDefinition?.(
      host.buildables.find(entry => entry.key === info?.key)?.definitionId || ''
    );
    for (const stationDef of definition?.stations || []) {
      if (scene.productionSystem?.pending?.has?.(stationDef.id)) {
        scene.productionSystem?.cancel?.(stationDef.id, 'structureDestroyed');
      }
      host._releaseWorker(stationDef.id);
    }
    const buildings = { ...(host._campState()?.buildings || {}) };
    if (buildings[siteId]) buildings[siteId] = { ...buildings[siteId], destroyed: true, garrison: false };
    host._setCampState({ buildings });
    // M5：建筑摧毁 → 容量回落（粮仓/营房数减少）
    host._syncCampCapacity();
    scene._showScreenTip?.(`${info?.name || '营地建筑'}被摧毁！`, { title: '防线告急' });
    scene.entityStore?.remove?.(entity);
    try { entity?.destroy?.(); } catch (error) { /* best-effort lifecycle cleanup */ }
    host._campBuildingEntities.delete(siteId);
  }

  /**
   * 帧更新（S02 协调器 update 委托）：首帧营建对账 + 工事/生产/后勤推进。
   * 建造模式世界输入在 handleWorldInput（AFTER_SCENE 帧钩子驱动，输入清帧前）。
   */
  update(deltaTime = 0) {
    const host = this.host;
    // debugMode 长帧日志子段探针（与 updateBeforeBase 同款：只在帧画像采样帧记账）
    const profile = host.scene.debugMode === true && host.scene._framePerformanceProfile?.current
      ? host.scene._framePerformanceProfile.current
      : null;
    let probeAt = profile ? performance.now() : 0;
    const mark = key => {
      if (!profile) return;
      const now = performance.now();
      profile[key] = now - probeAt;
      probeAt = now;
    };
    host.reconcileCampBuild();
    // 勘探经济 M1：旧档 S02 假矿摆件幂等墓碑清理（O(1) 短路，首次完成后无副作用）
    host._retireLegacyMineProp?.();
    host._syncFenceColliders();
    // SC1 式寻路分片：每帧刷新新路线计算预算（共享缓存命中不消耗预算）
    if (host._fenceNavCache?.routeBudget) {
      host._fenceNavCache.routeBudget.remaining = FENCE_NAV_ROUTE_BUDGET_PER_FRAME;
    }
    mark('campReconcileBuild');
    // M3：摧毁工事推进（缺口/弹员/停射）+ 最近可交互工事计算（建造模式中暂停交互）
    host._processDestroyedDefenses();
    mark('campDestroyedDefenses');
    host._campInteractTarget = host.buildMode ? null : host._findCampInteractTarget();
    mark('campInteractTarget');
    // M7：战争态沿检测（开战→民夫全员避难；战息→自动复产）
    host._processWarState();
    mark('campWarState');
    // M4：营地工位自动生产（就绪工单收集 + 空岗派民夫自动开工）
    host._updateCampProduction();
    mark('campProduction');
    // M5：脚夫运输循环（矿点→营地）+ 后勤容量对账
    host._logisticsClock += Math.max(0, Number(deltaTime) || 0);
    host._updateWorkerWalks(deltaTime);
    mark('campWorkerWalks');
    host._updateCampLogistics(deltaTime);
    mark('campLogistics');
    // 建筑蓝图营地等级：剧情自动升级（S02 营地交接 L1→L2）+ 自动循环运输 + 紧急调拨提示
    host._ensureCampLevelFlags();
    host._ensureBlueprintEffectsGate();
    host._reconcileBlueprintCampInstance();
    host._reconcileStoryLevelUpgrade();
    host._processAutoTransportRoutes(deltaTime);
    host._checkEmergencyUpgradePrompt();
    mark('campLevel');
  }
}
