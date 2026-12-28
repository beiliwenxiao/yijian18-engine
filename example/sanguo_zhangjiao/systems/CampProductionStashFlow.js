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

import { InventoryComponent } from '../../../src/ecs/components/InventoryComponent.js';

/**
 * CampProductionStashFlow - 营地工位生产、流民工人物流与仓库子模块（B3-13 从 CampFoundationFlow 抽出）。
 *
 * 覆盖：工位点与工人空闲/占用/释放、工人寻路走动、营地生产收取入仓库、战时工人庇护、
 * 物流搬运、营地容量与放置点存活/坐标同步、营地仓库快照与面板存取指令、材料/账本费用扣除。
 * 状态字段全部保留在宿主 CampFoundationFlow：本类通过注入的 `host` 引用读写宿主字段，
 * 跨子模块调用经宿主薄委托完成，原类保留同名薄委托以兼容全部内外部调用。
 */
export class CampProductionStashFlow {
  /** @param {CampFoundationFlow} host 营地基础 Flow 宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * 营地工位注册表：全部 completed 结构的 stations（含剧情播种的铁匠铺/工坊/制皮架
   * 与营地建造的弓箭坊）。工位站位来源：营地建筑实体 → stationViews 放置物 → 营地中心。
   */
  _campStations() {
    const host = this.host;
    const scene = host.scene;
    const construction = scene.constructionSystem;
    if (!construction) return [];
    const stations = [];
    for (const structure of construction.getStructures()) {
      if (structure.status !== 'completed') continue;
      const definition = construction.getDefinition(structure.definitionId);
      if (!Array.isArray(definition?.stations) || definition.stations.length === 0) continue;
      const position = host._campBuildingEntities.get(structure.siteId)
        ?.getComponent?.('transform')?.position
        || host._stationViewPosition(structure.siteId)
        || host.getCampCenter();
      stations.push({ siteId: structure.siteId, definition, structure, position });
    }
    return stations;
  }

  /** 工位放置物站位（stationViews：siteId → placementId）。 */
  _stationViewPosition(siteId) {
    const host = this.host;
    const placementId = host.stationViews[siteId];
    if (!placementId) return null;
    const value = host.scene.context?.services?.placements?.findLivePlacementValue?.(placementId);
    const position = value?.getComponent?.('transform')?.position;
    return position ? { x: position.x, y: position.y } : null;
  }

  /** 空闲民夫池：placementId 前缀 S02-npc-worker 且未被派岗/不在走路中（存活校验兜底）。 */
  _freeWorkers() {
    const host = this.host;
    const scene = host.scene;
    const assigned = new Set([...host._workerAssignments.values()].map(entity => entity?.id));
    const workers = [];
    for (const entity of scene.entityStore?.all || []) {
      if (entity?.type !== 'npc') continue;
      const placementId = String(entity?.placementId || '');
      const isTemplateWorker = placementId.startsWith('S02-npc-worker');
      const isBlueprintWorker = placementId.startsWith('bp:') && /worker/i.test(placementId);
      if (!isTemplateWorker && !isBlueprintWorker) continue;
      if (assigned.has(entity.id)) continue;
      if (host._workerWalks.has(entity.id)) continue;
      workers.push(entity);
    }
    // 蓝图 staff 岗位配置：民夫岗位数按当前等级蓝图限制（未配置 staff 时沿用旧行为）
    const workerLimit = host.getCampBlueprintStaffCount('worker');
    if (workerLimit != null) return workers.slice(0, workerLimit);
    return workers;
  }

  _takeWorker() {
    const host = this.host;
    return host._freeWorkers()[0] || null;
  }

  /** 撤岗：民夫走回出生锚点（读档/建筑摧毁/工单取消）。 */
  _releaseWorker(stationKey) {
    const host = this.host;
    const worker = host._workerAssignments.get(stationKey);
    if (!worker) return;
    host._workerAssignments.delete(stationKey);
    const anchor = host._workerAnchors.get(worker.id);
    if (anchor) host._walkWorkerTo(worker, anchor);
    host._workerAnchors.delete(worker.id);
  }

  /**
   * 民夫走向目标（M7 碰撞寻路）：射线 + 边缘绕行（terrain 碰撞多边形含栅栏段动态碰撞为
   * 阻挡）——走可达路径自然过营门/城门门洞；被隔断且无门洞时**原地等待**（仅当
   * 阻挡形状集合变化时重寻路，门开/缺口出现即恢复），不穿墙；开阔地（无阻挡）直线短路直达。
   */
  _walkWorkerTo(entity, target, { speed = 70, onArrive = null } = {}) {
    const host = this.host;
    if (!entity || !target) return;
    const transform = entity.getComponent?.('transform');
    if (!transform?.position) return;
    const from = { x: transform.position.x, y: transform.position.y };
    host._workerWalks.delete(entity.id);
    if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.y))) return;
    if (Math.hypot(target.x - from.x, target.y - from.y) < 6) {
      onArrive?.();
      return;
    }
    const waypoints = host._findWalkPath(from, target);
    if (waypoints.length === 0) {
      // 不可达：等待环境变化（营门开关/缺口/栅栏重建/切 chunk）再重寻路，不穿墙
      host._workerWalks.set(entity.id, {
        entity,
        waypoints: [],
        index: 0,
        speed,
        onArrive,
        retryAt: host._logisticsClock + 2,
        retrySignature: host._walkNavSignature(),
        retryTarget: { x: Number(target.x), y: Number(target.y) }
      });
      return;
    }
    host._workerWalks.set(entity.id, { entity, waypoints, index: 0, speed, onArrive });
  }

  /** 当前阻挡集合签名（形状对象身份有序指纹）：营门开关/缺口/栅栏重建/建筑摧毁/
   * 流式切 chunk 都会改变碰撞形状集合，签名随之变化；寻路缓存随之失效。 */
  _walkNavSignature() {
    const host = this.host;
    return host._collisionProbe.signature();
  }

  /**
   * 队伍寻路（射线 + 边缘绕行 + 格子缓存，替代 A*）：
   * 10 人一队为最小区块，同目标格的后续民夫经格子缓存复用同一走向；阻挡=terrain 碰撞
   * 多边形（含 placement 动态碰撞与栅栏段），阻挡集合变化即缓存失效。
   */
  _findWalkPath(from, target) {
    const host = this.host;
    const signature = host._collisionProbe.signature();
    const probe = host._collisionProbe;
    const result = host._squadNavigation.resolveRoute({
      start: { x: Number(from?.x), y: Number(from?.y) },
      goal: { x: Number(target?.x), y: Number(target?.y) },
      isBlocked: (x, y) => probe.isBlocked(x, y),
      signature
    });
    return Array.isArray(result?.waypoints) ? result.waypoints : [];
  }

  /** 走路推进（update 每帧）：航点逐段行走；等待态仅在阻挡环境变化时重寻路。 */
  _updateWorkerWalks(deltaTime = 0) {
    const host = this.host;
    if (host._workerWalks.size === 0) return;
    const clock = host._logisticsClock;
    const step = Math.max(0, Number(deltaTime) || 0);
    let navSignature = null;
    for (const walk of [...host._workerWalks.values()]) {
      const transform = walk.entity?.getComponent?.('transform');
      if (!transform?.position) {
        host._workerWalks.delete(walk.entity?.id);
        continue;
      }
      if (!walk.waypoints || walk.waypoints.length === 0) {
        // 不可达等待态：仅当阻挡集合变化（营门开启/缺口出现/栅栏重建/切 chunk）才重寻路；
        // 环境未变时绕行结果确定失败，重复寻路只会制造长帧。
        if (clock < walk.retryAt) continue;
        if (navSignature === null) navSignature = host._walkNavSignature();
        if (walk.retrySignature === navSignature) {
          walk.retryAt = clock + 2;
          continue;
        }
        const waypoints = host._findWalkPath(transform.position, walk.retryTarget);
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
        host._workerWalks.delete(walk.entity.id);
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
          host._workerWalks.delete(walk.entity.id);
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
    const host = this.host;
    if (!worker) return;
    host._workerAssignments.set(stationKey, worker);
    if (!position) return;
    const transform = worker.getComponent?.('transform');
    if (transform?.position && !host._workerAnchors.has(worker.id)) {
      host._workerAnchors.set(worker.id, { x: transform.position.x, y: transform.position.y });
    }
    host._walkWorkerTo(worker, { x: position.x + 26, y: position.y + 18 });
  }

  /**
   * 营地工位自动生产推进（update 每帧）：
   * ① 就绪工单收集——craft.production.<recipeId> 事务入库 + commitOutput（玩家/NPC 工单同链）；
   * ② 空岗派工——空闲民夫 + 材料工钱可支付的配方自动开工（characterId=民夫 id，
   *    熟练度按基线 0；玩家在岗优先：pending 存在即跳过，不抢占）。
   */
  _updateCampProduction() {
    const host = this.host;
    const scene = host.scene;
    const production = scene.productionSystem;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!production || !inventory) return;
    // M7：战争避难期不派工不走路（在产工单照常推进——民夫离岗演出）
    if (host._wartimeSheltered === true) return;
    void host._collectCampReadyProduction();
    for (const station of host._campStations()) {
      for (const stationDef of station.definition.stations || []) {
        if (!Array.isArray(stationDef.recipes) || stationDef.recipes.length === 0) continue;
        const stationKey = stationDef.id;
        const pending = production.pending.get(stationKey);
        if (pending) {
          // 工位占用中（玩家或民夫的工单）：确保民夫在岗演出
          if (!host._workerAssignments.has(stationKey) && pending.characterId !== scene.playerEntity?.id) {
            const worker = host._takeWorker();
            if (worker) host._stationWorkerAt(stationKey, worker, station.position);
          }
          continue;
        }
        const worker = host._takeWorker();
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
            operationId: `camp:auto:${stationKey}:${++host._productionSequence}`
          });
          if (attempt?.ok === true) {
            started = attempt;
            break;
          }
        }
        if (started?.ok === true) {
          host._stationWorkerAt(stationKey, worker, station.position);
        } else if (!host._autoCraftTipOnce.has(stationKey)) {
          // 材料工钱不足：民夫留在原地歇工（每工位提示一次，不刷屏）
          host._autoCraftTipOnce.add(stationKey);
          scene._showScreenTip?.(
            `${stationDef.name || '工位'}缺少材料或工钱，民夫暂时歇工。`,
            { title: '营地生产' }
          );
        }
      }
    }
  }

  /** 战争态口径：S02 围剿突袭激活（battle.raid.active）；其余场景恒 false。 */
  _isWarTime() {
    const host = this.host;
    return host.scene.s02ArmyRescueCoordinator?.battle?.raid?.active === true;
  }

  /** 全部民夫实体（含被派岗/走路中的）。 */
  _allWorkers() {
    const host = this.host;
    const scene = host.scene;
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
    const host = this.host;
    const config = host.logisticsConfig?.shelterPoint;
    const center = (config?.placementId && host._placementPositionById(config.placementId))
      || host.getCampCenter();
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
    const host = this.host;
    const wartime = host._isWarTime();
    if (host._warState === wartime) return;
    const wasSheltered = host._wartimeSheltered;
    host._warState = wartime;
    const scene = host.scene;
    if (wartime) {
      host._wartimeSheltered = true;
      // 脚夫先行解散回民夫池（战后由矿线自动重新指派）
      host._porter = null;
      host._porterPhase = 'idle';
      host._workerAssignments.clear();
      const shelter = host._shelterPositions();
      let index = 0;
      for (const worker of host._allWorkers()) {
        host._walkWorkerTo(worker, shelter[index % shelter.length]);
        index += 1;
      }
      scene._showScreenTip?.('战争打响：民夫放下活计，回火堆边躲避。', { title: '营地避难' });
      return;
    }
    if (wasSheltered) {
      host._wartimeSheltered = false;
      scene._showScreenTip?.('战事平息：民夫各回工位，营地恢复生产。', { title: '营地复产' });
    }
  }

  _campStashId() {
    const host = this.host;
    return `camp-stash:${host.campId}`;
  }

  /**
   * 营地仓库（M7 + 2026-12-07 用户裁定）：持久物品容器——存入物资**暂定无限制**
   * （任何物品皆可堆、容量 999 槽 practically unlimited；可玩度优先，不做容量/种类
   * 管理复杂度）；campId 落定后惰性注册。
   */
  _ensureCampStash() {
    const host = this.host;
    const scene = host.scene;
    const registry = scene.context?.services?.containerInventories;
    if (!registry || !host.campId) return null;
    const id = host._campStashId();
    let stash = registry.resolve?.(id);
    if (!stash) {
      try {
        stash = registry.register(id, new InventoryComponent({ maxSlots: 999 }));
        host._campStashRegistered = true;
      } catch (error) {
        console.warn('[CampFoundationFlow] 营地仓库注册失败', error);
        return null;
      }
    }
    return stash;
  }

  _countStashItem(stash, itemId) {
    const host = this.host;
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
    const host = this.host;
    const scene = host.scene;
    const production = scene.productionSystem;
    if (!production || host._productionCollectInFlight) return;
    const readyEntry = [...production.pending.entries()]
      .find(([, pending]) => pending?.status === 'ready');
    if (!readyEntry) return;
    const [stationId, pending] = readyEntry;
    const stash = host._ensureCampStash();
    if (!stash) return;
    host._productionCollectInFlight = true;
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
        const before = host._countStashItem(stash, itemId);
        stash.addItem(definition, quantity);
        const after = host._countStashItem(stash, itemId);
        const added = after - before;
        if (added > 0) settled.push(`${definition.name || itemId}×${added}`);
        if (added < quantity) full = true;
      }
      if (settled.length === 0 && outputs.length > 0 && full) {
        // 仓库已满：保持 ready，下帧重试（堆叠空位出现即续入）
        if (!host._stashFullTipShown) {
          host._stashFullTipShown = true;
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
      host._productionCollectInFlight = false;
    }
  }

  _placementAlive(placementId) {
    const host = this.host;
    return Boolean(host.scene.context?.services?.placements?.findLivePlacementValue?.(placementId));
  }

  _placementPositionById(placementId) {
    const host = this.host;
    const value = host.scene.context?.services?.placements?.findLivePlacementValue?.(placementId);
    const position = value?.getComponent?.('transform')?.position;
    return position ? { x: position.x, y: position.y } : null;
  }

  /**
   * 后勤容量对账（营建变更即调）：粮仓数×500 入 camp.capacity（registerCamp 幂等合并，
   * 存量保留）；营房数×100 + 帅帐 100 入 garrisonCapacity（驻军容量数据事实源，
   * 征召/日结消费方后续接线；统兵上限唯一口径仍在 CompanionSquadSystem 不动）。
   */
  _syncCampCapacity() {
    const host = this.host;
    return host._syncCampCapacityFor(host.campId, {});
  }

  /**
   * 后勤容量对账（支持任意 campId + 显式 level 覆盖；蓝图声明基础粮草/驻军上限）。
   * 粮仓/营房仍按存活数量叠加（模板固定营房 + 手动营建建筑都计入）。
   */
  _syncCampCapacityFor(campId = null, { level: explicitLevel = null } = {}) {
    const host = this.host;
    const scene = host.scene;
    const ledger = scene.foodLedgerSystem;
    const id = host._resolveCampId(campId);
    if (!ledger?.registerCamp || !id) return;
    const existing = ledger.getCamp?.(id) || null;
    if (!existing) return;
    const level = Math.max(1, Math.floor(Number(explicitLevel || existing.level) || 1));
    const logistics = host.logisticsConfig || {};
    const granaryBonus = Math.max(0, Math.floor(Number(logistics.granaryCapacityBonus) || 500));
    const perBarracks = Math.max(0, Math.floor(Number(logistics.garrisonPerBarracks) || 100));
    const templateCampId = host.defaultCampId || 'camp.s02.field';
    const isTemplateCamp = id === templateCampId;
    const campState = isTemplateCamp ? (host._campState() || {}) : {};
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
    let granaryCount = fixedGranaryIds.reduce((sum, placementId) => sum + tally(placementId, host._placementAlive(placementId)), 0);
    let barracksCount = fixedBarracksIds.reduce((sum, placementId) => sum + tally(placementId, host._placementAlive(placementId)), 0);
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
        const instance = host._getBlueprintRuntimeService()?.getInstance?.(instanceId);
        const registry = host._getBlueprintRegistry();
        const capacityBlueprint = instance
          ? registry?.get?.(instance.blueprintId)
          : host.getCampBlueprint(level);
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
    const blueprint = host.getCampBlueprint(level);
    const baseCapacity = blueprint?.capacity?.food != null ? Math.floor(Number(blueprint.capacity.food)) : null;
    const baseGarrison = blueprint?.capacity?.garrison != null
      ? Math.max(0, Math.floor(Number(blueprint.capacity.garrison)))
      : 0;
    const tentBonus = blueprint ? (level >= 2 ? perBarracks : 0) : (level >= 2 ? perBarracks : 0);
    ledger.registerCamp({
      campId: id,
      level,
      stock: null,
      ownerArmyId: existing.ownerArmyId != null ? existing.ownerArmyId : (host._getPlayerArmyId?.() || null),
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
    const host = this.host;
    const scene = host.scene;
    // 蓝图 effects.unlocksLogistics：未解锁自动运输时脚夫停运
    if (host.isBlueprintLogisticsAllowed() !== true) return;
    // M7：战争避难期脚夫停运（矿线战后自动重启）
    if (host._wartimeSheltered === true) return;
    const minePoint = host.logisticsConfig?.minePoint;
    if (!minePoint?.placementId) return;
    const clock = host._logisticsClock;
    const minePosition = host._placementPositionById(minePoint.placementId);
    if (!minePosition) return;
    const walkToMine = worker => {
      host._walkWorkerTo(worker, { x: minePosition.x + 24, y: minePosition.y + 20 }, {
        onArrive: () => {
          host._porterPhase = 'mining';
          host._porterNextAt = host._logisticsClock + Math.max(2, Number(minePoint.dwellSeconds) || 6);
        }
      });
    };
    if (!host._porter || !scene.entityStore?.all?.includes(host._porter)) {
      const worker = host._takeWorker();
      if (!worker) return;
      host._porter = worker;
      host._porterPhase = 'walkingToMine';
      walkToMine(worker);
      return;
    }
    const porterTransform = host._porter?.getComponent?.('transform');
    if (!porterTransform?.position) return;
    const campSpot = host.getCampCenter();
    const resourceLabels = { food: '军粮', wood: '木料', iron: '铁料' };
    if (host._porterPhase === 'mining' && clock >= host._porterNextAt) {
      // 采矿完毕：满载走回营地
      host._porterPhase = 'walkingToCamp';
      host._walkWorkerTo(host._porter, { x: campSpot.x + 40, y: campSpot.y + 30 }, {
        onArrive: () => {
          host._porterPhase = 'returning';
          host._porterNextAt = host._logisticsClock + 2;
        }
      });
      return;
    }
    if (host._porterPhase === 'returning' && clock >= host._porterNextAt) {
      // 卸货入营账（幂等；容量满则本轮白跑——提示扩建粮仓），随即再赴矿点
      const resource = String(minePoint.resource || 'iron');
      const perTrip = Math.max(1, Math.floor(Number(minePoint.perTrip) || 4));
      const grant = scene.foodLedgerSystem?.addCampStock?.({
        campId: host.campId,
        entries: { [resource]: perTrip },
        operationId: `camp:porter:${host.campId}:${++host._porterSequence}`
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
      host._porterPhase = 'walkingToMine';
      walkToMine(host._porter);
    }
  }

  /**
   * 粮仓存取 UI（M7 切换为营地仓库）：左=玩家背包、右=营地仓库物品容器
   * （粮食/木材/铁矿/铁锭/成品皆可堆，12 槽进存档链）；转移走 item.transfer
   * 权威链（S01 储物箱同款）。军营存粮数字账存取保留军团面板粮草条既有入口。
   */
  _buildCampStashSnapshot({ direction = null, statusMessage = '', statusType = 'info' } = {}) {
    const host = this.host;
    const stash = host._ensureCampStash();
    const summarize = items => (items || []).map(stack => ({
      itemId: stack?.item?.id || '',
      name: stack?.item?.name || stack?.item?.id || '未知物品',
      imageId: stack?.item?.imageId || stack?.item?.assetId || null,
      quantity: Math.max(0, Math.floor(Number(stack?.quantity) || 0))
    })).filter(entry => entry.itemId && entry.quantity > 0);
    const inventory = host.scene.playerEntity?.getComponent?.('inventory');
    return {
      title: '营地仓库',
      storageLabel: '仓库',
      direction: direction || host.scene.cargoTransferView?.direction || 'toCargo',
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
    const host = this.host;
    const scene = host.scene;
    const stash = host._ensureCampStash();
    if (!stash || !scene.cargoTransferView) {
      scene._showScreenTip?.('仓库尚未启用（先完成扎营）。', { title: '营地仓库' });
      return { ok: false, code: 'storageUnavailable' };
    }
    host._campStorageViewActive = true;
    scene.cargoTransferView.onCommand = command => host._handleCampStashCommand(command);
    scene.cargoTransferView.open(host._buildCampStashSnapshot());
    return { ok: true };
  }

  _handleCampStashCommand(command = {}) {
    const host = this.host;
    const scene = host.scene;
    const view = scene.cargoTransferView;
    const stashId = host._campStashId();
    if (!view?.visible || !host._campStorageViewActive) return false;
    if (command.type === 'close') {
      host._campStorageViewActive = false;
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
        if (host._campStorageViewActive && view.visible) {
          view.setSnapshot(host._buildCampStashSnapshot({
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

  /** 成本条目分类：currency.*（铜钱等）走战略物资账本，其余材料走背包物品。 */
  _isLedgerCostEntry(entry) {
    const host = this.host;
    return String(entry?.itemId || '').startsWith('currency.');
  }

  _chargeMaterials(costs, purpose) {
    const host = this.host;
    const scene = host.scene;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const transactions = scene.inventoryTransactions;
    if (!inventory || !transactions) return { ok: false, code: 'inventoryUnavailable' };
    const list = (Array.isArray(costs) ? costs : [])
      .filter(entry => entry?.itemId && Math.floor(Number(entry.quantity) || 0) > 0)
      .map(entry => ({ itemId: entry.itemId, quantity: Math.floor(Number(entry.quantity) || 0) }));
    if (list.length === 0) return { ok: true, code: null, accepted: 0, entries: [] };
    // 预检：账本战略物资（铜钱等）与背包材料分别计数，缺料直接返回缺哪项/缺多少
    for (const entry of list) {
      const have = host._isLedgerCostEntry(entry)
        ? Number(inventory.getLedgerCount?.(entry.itemId)) || 0
        : Number(inventory.getItemCount?.(entry.itemId)) || 0;
      if (have < entry.quantity) {
        return { ok: false, code: 'insufficientItems', itemId: entry.itemId, quantity: entry.quantity, missing: entry.quantity - have };
      }
    }
    const baseOperationId = `camp:fence:${purpose}:${++host._fenceOpSequence}`;
    const ledgerEntries = list.filter(entry => host._isLedgerCostEntry(entry));
    const itemEntries = list.filter(entry => !host._isLedgerCostEntry(entry));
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
}
