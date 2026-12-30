import { UnifiedSupplyChain } from '../../../systems/UnifiedSupplyChain.js';
import { NarrativeClockService } from '../../../systems/NarrativeClockService.js';
import { WorldResourceRegrowth } from '../../../systems/WorldResourceRegrowth.js';
import { normalizeRoster, resolveUnitCategory } from '../../../systems/FoodLedgerSystem.js';
import { evaluateSupplyLane } from '../../../systems/ArmyProject.js';
import {
  FOLLOW_SCALE_DEFS,
  normalizeFollowScale,
  getFollowScaleDef,
  resolveTargetFollowCount
} from '../../../systems/FollowScaleSystem.js';

/**
 * configureNarrativeSupplyAndTime - 模块 21 场景总装配
 * 在 configureCityAndSettlement 之后、_registerWarLogisticsCommands 之前调用。
 * 挂载到 scene / ctx：supplyChain、narrativeClock、resourceRegrowth 与 camp.rest/time.* / granary 物品存取处理器。
 */
export function configureNarrativeSupplyAndTime(ctx) {
  const scene = ctx.scene;
  const ledger = ctx.foodLedgerSystem || scene.foodLedgerSystem;
  const cityAdmin = ctx.cityAdministrationService || scene.cityAdministrationService;
  if (!ledger || ctx.supplyChain) return ctx.narrativeSupply || null;

  const logisticsCfg = ledger.config || {};
  const agriCfg = logisticsCfg.agriculture || {};
  if (cityAdmin?.config?.production) cityAdmin.config.production.seasonalFood = agriCfg.seasonal !== false;

  // 禁止 TimeSystem 自然跨经济日（多重兜底，防止配置快照路径差异）
  for (const ts of [scene.timeSystem, ctx.timeSystem]) {
    if (ts) ts.noAutoDayAdvance = true;
  }

  const bb = () => scene.gameLoader?.blackboard || null;
  const getPlacements = () => scene.context?.services?.placements || scene.placements || null;
  const containerService = () => scene.context?.services?.containerInventories || null;
  const armyOrder = () => scene.armyOrderSystem || ctx.armyOrderSystem || null;
  const routeLayer = () => scene.worldRouteLayer || null;
  const playerArmyId = () => scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || null;
  const playerInv = () => scene.playerEntity?.getComponent?.('inventory') || null;

  // ── 1. 城池粮仓镜像回写与初始官仓初始化 ──
  ledger.syncCityFoodMirror = (cityId, total) => {
    if (cityAdmin?.cities?.has?.(String(cityId))) cityAdmin.setCityFoodMirror(cityId, total);
  };

  const ensureCitiesInitialized = () => {
    if (!cityAdmin) return;
    const seedReserve = agriCfg.seedInitialCityReserve === true;
    const reserveDays = Math.max(0, Number(agriCfg.initialReserveDays ?? 90));
    for (const city of cityAdmin.listCities()) {
      const cityId = String(city.id);
      const level = Math.max(1, Number(city.buildingLevel) || 1);
      const pop = Math.max(0, Number(city.population?.total ?? level * 1000) || 0);
      const perCap = Number(cityAdmin.config?.population?.dailyFoodPerCapita ?? 0.1) || 0.1;
      const reserve = Math.ceil(Math.ceil(pop * perCap) * reserveDays);
      const existingFood = Math.max(0, Math.floor(Number(city.resources?.food) || 0));
      // 官仓未建过才倒入初始储备；已有官仓则不动（ensureCityOfficialGranaries 内部幂等）；未开启 seedInitialCityReserve 仅按既有存粮建官仓
      ledger.ensureCityOfficialGranaries({
        cityId,
        initialFood: seedReserve ? Math.max(reserve, existingFood) : existingFood
      });
      cityAdmin.setCityFoodMirror(cityId, ledger.getHostGranaryStats(cityId).food);
    }
  };
  ensureCitiesInitialized();

  // 城市人口日耗等从粮仓数值扣减（foodStore 注入；粮仓空则返回 0 缺口，绝不另造散粮池）
  if (cityAdmin) {
    cityAdmin.foodStore = {
      getFood: cityId => ledger.getHostGranaryStats(cityId).food,
      consumeFood: (cityId, amount) => ledger.drawHostGranaryFood(cityId, amount),
      addFood: (cityId, amount) => ledger.storeHostGranaryFood(cityId, amount)
    };
  }

  // 城市辖区农田注册为季收田（targetCampId = 城池 id，季收时 storeHostGranaryFood 入该城官仓）
  const syncCityFarmFields = () => {
    if (!cityAdmin || !Array.isArray(cityAdmin.hinterlandSites)) return;
    for (const site of cityAdmin.hinterlandSites) {
      const isFarm = site.kind === 'farm' || site.resourceKey === 'food';
      if (!isFarm) continue;
      const city = cityAdmin.getCity(site.hostCityId);
      ledger.registerField({
        fieldId: `field:farm:${site.id}`,
        name: site.name || site.id,
        ownerFactionId: city?.factionId || site.initialOwnerFactionId || null,
        harvestYield: Math.max(0, Math.floor(Number(site.harvestYield ?? agriCfg.defaultHarvestYield ?? 9000))),
        targetCampId: String(site.hostCityId)
      });
    }
  };
  syncCityFarmFields();
  scene.syncCityFarmFields = syncCityFarmFields;
  const prevFieldOwner = ledger.resolveFieldOwner;
  ledger.resolveFieldOwner = fieldId => {
    const key = String(fieldId || '');
    if (key.startsWith('field:farm:') && cityAdmin) {
      const site = cityAdmin.hinterlandSites.find(s => `field:farm:${s.id}` === key);
      const city = site ? cityAdmin.getCity(site.hostCityId) : null;
      return city?.factionId || site?.initialOwnerFactionId || null;
    }
    return prevFieldOwner ? prevFieldOwner(fieldId) : null;
  };

  // ── 2. 宿主位置与补给可达性（①②层仅在可达时排车队前） ──
  const resolveHostPosition = hostId => {
    const camp = ledger.camps.get(String(hostId));
    if (camp?.position) return camp.position;
    const city = cityAdmin?.getCity?.(String(hostId));
    if (city?.position && Number.isFinite(city.position.x)) return city.position;
    const rl = routeLayer();
    const node = rl?.getNode?.(String(hostId));
    if (node?.position) return node.position;
    const worldLocations = scene.gameLoader?.project?.worldLocations || [];
    const loc = worldLocations.find(l => l && (String(l.id) === String(hostId) || String(l.ref?.id || '') === String(hostId)));
    const nodeByLoc = loc?.nodeId ? rl?.getNode?.(loc.nodeId) : null;
    if (nodeByLoc?.position) return nodeByLoc.position;
    return null;
  };

  const resolveReachableHosts = (armyId, kind = 'food') => {
    const army = ledger.armies.get(String(armyId));
    const unit = armyOrder()?.getUnit?.(armyId) || null;
    const factionId = unit?.factionId ?? army?.factionId ?? (String(armyId) === String(playerArmyId()) ? 'player' : null);
    if (!factionId) return [];
    const position = unit?.position || army?.position || null;
    const rl = routeLayer();
    const lane = position && rl
      ? evaluateSupplyLane({ position, factionId, routeLayer: rl, armyStates: armyOrder()?.listUnits?.() || [] })
      : null;
    // 粮道被切断 cut：①②层全部不可达，直接从随军车队与背包取粮（防止远端仓白送）
    if (lane?.status === 'cut') return [];

    const radius = Math.max(100, Number(logisticsCfg.supplyChain?.supplyRadius ?? 2400));
    const bound = army?.boundSettlement || null;
    const candidates = new Map();
    for (const camp of ledger.camps.values()) {
      if (!camp?.campId) continue;
      const owned = camp.ownerArmyId != null && String(camp.ownerArmyId) === String(armyId)
        || (camp.ownerFactionId != null && String(camp.ownerFactionId) === String(factionId));
      if (owned) candidates.set(String(camp.campId), 'camp');
    }
    if (cityAdmin) {
      for (const city of cityAdmin.listCities()) {
        if (city?.factionId != null && String(city.factionId) === String(factionId)) {
          candidates.set(String(city.id), 'city');
        }
      }
    }
    if (bound?.id) candidates.set(String(bound.id), String(bound.kind || 'camp'));

    const out = [];
    for (const [hostId, hostKind] of candidates.entries()) {
      const hp = resolveHostPosition(hostId);
      const isBound = bound && (String(bound.id) === hostId || (bound.nodeId && String(bound.nodeId) === hostId));
      let reachable = false;
      let dist = 0;
      if (isBound) {
        reachable = true;
        dist = hp && position ? Math.hypot(hp.x - position.x, hp.y - position.y) : 0;
      } else if (hp && position) {
        dist = Math.hypot(hp.x - position.x, hp.y - position.y);
        reachable = dist <= radius;
      }
      // kind 参数预留（如城池官仓草料存取按可达性判断）
      void kind;
      if (reachable) out.push({ hostId, hostKind, dist });
    }
    out.sort((a, b) => a.dist - b.dist || a.hostId.localeCompare(b.hostId));
    return out.map(({ hostId, hostKind }) => ({ hostId, hostKind }));
  };

  // 通用仓物品容器（camp-stash / city-stash / 注册表中归属该宿主的物资箱）
  const resolveHostGeneralInventories = (hostId, hostKind) => {
    const cs = containerService();
    if (!cs) return [];
    const out = [];
    const seen = new Set();
    const ids = [];
    if (hostKind === 'city') {
      ids.push(`city-stash:${hostId}`, `camp-stash:${hostId}`);
      for (const camp of ledger.camps.values()) {
        if (camp.settlementId != null && String(camp.settlementId) === String(hostId)) ids.push(`camp-stash:${camp.campId}`);
      }
    } else {
      ids.push(`camp-stash:${hostId}`);
    }
    if (cs.entries instanceof Map) {
      for (const key of cs.entries.keys()) {
        const k = String(key);
        if (k.startsWith('camp-stash:') && k === `camp-stash:${hostId}`) ids.push(k);
        if (k.startsWith('city-stash:') && k === `city-stash:${hostId}`) ids.push(k);
      }
    }
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const inv = cs.resolve?.(id);
      // 只接受真正的物品栈容器（排除包装 camp.stock 镜像的 CampStockContainerAdapter）
      if (inv && Array.isArray(inv.slots)) out.push({ key: `general:${id}`, inventory: inv });
    }
    return out;
  };

  const resolveCartsForArmy = (armyId, position = null) => {
    const out = [];
    const pc = scene.s02ArmyRescueCoordinator?.playerConvoy || scene.playerConvoy || null;
    const isPlayer = String(armyId) === String(playerArmyId()) || (ledger.getArmy(armyId)?.factionId === 'player');
    if (isPlayer && pc?.carts instanceof Map) {
      for (const [cartId, cart] of pc.carts.entries()) {
        if (!cart || cart.destroyed === true || !cart.cargo) continue;
        const entity = cart.entity || scene.entityStore?.getById?.(cart.vehicleEntityId || cartId);
        const cp = entity?.getComponent?.('transform')?.position || cart.position || null;
        const near = cp && position ? Math.hypot(cp.x - position.x, cp.y - position.y) <= 1600 : false;
        if (cart.mode === 'follow' || near || !position) {
          out.push({ key: `cart:${cartId}`, inventory: cart.cargo });
        }
      }
    }
    // 其他挂载了 ownerArmyId 的货运载具货舱（运货车）
    for (const entity of scene.entityStore?.all || []) {
      const cargo = entity?.getComponent?.('cargo');
      if (!cargo || entity.destroyed === true || entity.isDead === true) continue;
      const ownerArmy = entity.ownerArmyId || entity.assignedArmyId || entity.getComponent?.('vehicle')?.ownerArmyId || null;
      if (ownerArmy != null && String(ownerArmy) === String(armyId) && !out.some(o => o.inventory === cargo)) {
        out.push({ key: `entityCargo:${entity.id}`, inventory: cargo });
      }
    }
    return out;
  };

  const resolveStages = ({ armyId, kind = 'food' }) => {
    const unit = armyOrder()?.getUnit?.(armyId);
    const position = unit?.position || ledger.getArmy(armyId)?.position || null;
    const reachableHosts = resolveReachableHosts(armyId, kind);
    const stages = [];

    if (kind !== 'copper' && reachableHosts.length > 0) {
      stages.push({ tier: 'granary', items: reachableHosts.map(h => ({ hostId: h.hostId })) });
    }
    const generalItems = [];
    for (const h of reachableHosts) generalItems.push(...resolveHostGeneralInventories(h.hostId, h.hostKind));
    if (generalItems.length > 0) stages.push({ tier: 'general', items: generalItems });

    if (kind !== 'copper') {
      const carts = resolveCartsForArmy(armyId, position);
      if (carts.length > 0) stages.push({ tier: 'carts', items: carts });
    } else {
      // 铜钱链③：运粮车/运货车货舱 ledger 也存铜钱，一并纳入 carts
      const carts = resolveCartsForArmy(armyId, position);
      if (carts.length > 0) stages.push({ tier: 'carts', items: carts });
    }

    // ④ 背包（玩家军走玩家背包；AI 军 food 用其随身粮袋 supply.food）
    const packs = [];
    const isPlayer = String(armyId) === String(playerArmyId()) || (ledger.getArmy(armyId)?.factionId === 'player');
    if (isPlayer) {
      const inv = playerInv();
      if (inv) packs.push({ key: 'playerPack', inventory: inv });
    } else if (kind === 'food') {
      packs.push({ key: `aiBag:${armyId}`, armyBagId: String(armyId) });
    }
    if (packs.length > 0) stages.push({ tier: 'packs', items: packs });
    return stages;
  };

  const supplyChain = new UnifiedSupplyChain({
    foodLedger: ledger,
    resolveStages,
    resolveScopeContainers: ({ armyIds = [], hostIds = [], includePlayerPack = false }) => {
      const out = [];
      const hostScope = new Set(hostIds.map(String));
      // 军队自有/绑定的营地粮仓计入实持总量（不把可临时蹭粮的远方公共仓算作自己的库存）
      for (const aid of armyIds) {
        const army = ledger.getArmy(aid);
        if (army?.boundSettlement?.id) hostScope.add(String(army.boundSettlement.id));
        for (const camp of ledger.camps.values()) {
          if (camp.ownerArmyId != null && String(camp.ownerArmyId) === String(aid)) hostScope.add(String(camp.campId));
        }
      }
      for (const hid of hostScope) {
        out.push({ key: `granary:${hid}`, kind: 'granary', hostId: hid });
        for (const g of resolveHostGeneralInventories(hid, ledger.camps.has(hid) ? 'camp' : 'city')) out.push(g);
      }
      for (const aid of armyIds) {
        const unit = armyOrder()?.getUnit?.(aid);
        for (const c of resolveCartsForArmy(aid, unit?.position || null)) out.push(c);
      }
      const pInv = playerInv();
      if (pInv && (includePlayerPack || armyIds.some(id => String(id) === String(playerArmyId())))) {
        out.push({ key: 'playerPack', inventory: pInv });
      }
      return out;
    }
  });
  ledger.supplyChain = supplyChain;
  ctx.supplyChain = supplyChain;
  scene.supplyChain = supplyChain;

  // 骑兵战马数走账本内草料链；车队挽马由 PlayerConvoyFlow 经同一草料链结算，避免双扣
  ledger.resolveArmyHorses = ({ army }) => {
    return normalizeRoster(army?.roster).reduce((sum, entry) => (
      resolveUnitCategory(entry.unitType, ledger.config) === 'cavalry' ? sum + entry.count : sum
    ), 0);
  };

  // ── 3. 跨日野外资源再生（猎物 64/36/18、植物 12 日、矿月配额） ──
  const resourceNodesRegistry = scene.gameLoader?.registries?.resourceNodes || scene.gameLoader?.getRegistry?.('resourceNodes') || null;
  const getBaseNode = placement => {
    const ref = placement?.ref || placement?.overrides?.resourceNodeRef || '';
    const fromReg = resourceNodesRegistry?.get?.(ref) || resourceNodesRegistry?.get?.(placement?.overrides?.resourceNodeRef) || null;
    return fromReg || placement?.overrides || {};
  };

  const classifyResourcePlacement = placement => {
    if (!placement?.ref || !String(placement.ref).startsWith('node.')) return null;
    const base = getBaseNode(placement);
    const resourceType = String(placement.overrides?.resourceType || base.resourceType || '');
    const itemId = String(placement.overrides?.itemId || base.itemId || '');
    if (resourceType === 'iron' || itemId === 'resource.iron') return 'mineral';
    if (resourceType === 'herb' || resourceType === 'wood' || resourceType === 'food' || itemId === 'resource.wild_berry') return 'plant';
    return null;
  };

  const listResourceEntries = () => {
    const placements = getPlacements();
    if (!placements?.placements) return [];
    const veinLedger = scene.context?.services?.veinLedger || scene.veinLedgerService || scene.gameLoader?.veinLedgerService || null;
    const out = [];
    for (const p of placements.placements) {
      const kind = classifyResourcePlacement(p);
      if (!kind) continue;
      const pid = String(p.id);
      const base = getBaseNode(p);
      const maxRemaining = Math.max(0, Math.floor(Number(base.maxRemaining ?? base.remaining ?? 100) || 0));
      let remaining = Math.max(0, Math.floor(Number(p.overrides?.remaining ?? base.remaining ?? maxRemaining) || 0));
      let depleted = remaining <= 0;
      const live = placements.findLivePlacementValue?.(pid);
      const liveNode = live?.getComponent?.('resourceNode');
      if (liveNode) {
        remaining = Math.max(0, Math.floor(Number(liveNode.remaining) || 0));
        depleted = liveNode.depleted === true || remaining <= 0;
      } else {
        const pend = placements.pendingResourceNodeStates?.get?.(pid);
        const tomb = placements.pendingPlacementStates?.get?.(pid);
        if (pend && pend.depleted === true) { remaining = 0; depleted = true; }
        if (tomb?.removed === true) { remaining = 0; depleted = true; }
      }
      const deposit = veinLedger?.getDepositByPlacementId?.(pid);
      if (kind === 'mineral' && deposit && typeof veinLedger.getRemaining === 'function') {
        remaining = Math.max(0, Math.floor(Number(veinLedger.getRemaining(pid)) || 0));
        depleted = remaining <= 0;
      }
      out.push({ placementId: pid, kind, itemId: base.itemId || p.overrides?.itemId || null, resourceType: base.resourceType || null, maxRemaining, remaining, depleted });
    }
    return out;
  };

  const clearPlacementTombstoneAndRespawn = async pid => {
    const placements = getPlacements();
    if (!placements) return null;
    placements.pendingPlacementStates?.delete?.(pid);
    placements.pendingResourceNodeStates?.delete?.(pid);
    placements.forgetSpawnedPlacements?.([pid]);
    if (typeof placements.forgetPlacements === 'function') {
      try { placements.forgetPlacements([pid]); } catch (_) { /* ignore */ }
    }
    const liveBefore = placements.findLivePlacementValue?.(pid);
    if (!liveBefore) {
      await placements.spawn({ placementIds: [pid], authoritative: true });
    }
    return placements.findLivePlacementValue?.(pid) || null;
  };

  const restoreResourceEntry = async (entry) => {
    const placements = getPlacements();
    if (!placements || !entry?.placementId) return false;
    const pid = String(entry.placementId);
    const veinLedger = scene.context?.services?.veinLedger || scene.gameLoader?.veinLedgerService || null;
    const live = await clearPlacementTombstoneAndRespawn(pid);
    const node = live?.getComponent?.('resourceNode');
    if (entry.kind === 'plant') {
      const target = Math.max(1, entry.maxRemaining || 1);
      if (veinLedger?.getDepositByPlacementId?.(pid) && typeof veinLedger.refundVein === 'function') {
        const cur = Number(veinLedger.getRemaining(pid)) || 0;
        if (target - cur > 0) veinLedger.refundVein(pid, target - cur, { operationId: `regrow:plant:${entry.day || 'd'}:${pid}` });
      }
      if (node) {
        node.remaining = target;
        node.depleted = false;
        node.disappearAtMs = 0;
        node.refreshAtMs = 0;
        placements.addPendingResourceNodeState?.(pid, node.serialize());
      }
      return true;
    }
    if (entry.kind === 'mineral') {
      const add = Math.max(0, Math.floor(Number(entry.amount) || 0));
      if (add <= 0) return false;
      if (veinLedger?.getDepositByPlacementId?.(pid) && typeof veinLedger.refundVein === 'function') {
        veinLedger.refundVein(pid, add, { operationId: `regrow:mineral:${entry.day || 'd'}:${pid}` });
      }
      if (node) {
        const cur = Number(node.remaining) || 0;
        const maxR = Math.max(entry.maxRemaining || 1, Number(node.maxRemaining) || 0);
        const target = veinLedger?.getDepositByPlacementId?.(pid)
          ? Math.min(maxR, Number(veinLedger.getRemaining(pid)) || 0)
          : Math.min(maxR, cur + add);
        node.remaining = target;
        node.depleted = target <= 0;
        node.disappearAtMs = 0;
        node.refreshAtMs = 0;
        placements.addPendingResourceNodeState?.(pid, node.serialize());
      }
      return true;
    }
    return false;
  };

  // 猎群判定：排除剧情故事组（spawnMode='story'），按 tags / herdRules 分 tier
  const herdRules = Array.isArray(logisticsCfg.resourceRegrow?.herdRules) ? logisticsCfg.resourceRegrow.herdRules : [];
  const classifyHerdTier = placement => {
    const tags = Array.isArray(placement?.tags) ? placement.tags.map(String) : [];
    if (tags.includes('herd-large') || tags.includes('large-game')) return 'large';
    if (tags.includes('herd-medium') || tags.includes('medium-game') || tags.includes('wolf')) return 'medium';
    if (tags.includes('herd-small') || tags.includes('small-game') || tags.includes('rabbit')) return 'small';
    for (const rule of herdRules) {
      if (rule?.tier && rule.groupPrefix && String(placement.group || '').startsWith(rule.groupPrefix)) return rule.tier;
      if (rule?.tier && rule.tag && tags.includes(String(rule.tag))) return rule.tier;
    }
    return null;
  };

  const listHerds = () => {
    const placements = getPlacements();
    if (!placements?.placements) return [];
    const groups = new Map();
    for (const p of placements.placements) {
      if (p?.kind !== 'enemy' || p?.spawnMode === 'story') continue;
      const tier = classifyHerdTier(p);
      if (!tier) continue;
      const herdKey = `herd:${p.group || p.id}`;
      if (!groups.has(herdKey)) groups.set(herdKey, { herdKey, tier, placementIds: [], sceneId: p.sceneId || null });
      groups.get(herdKey).placementIds.push(String(p.id));
    }
    const out = [];
    for (const h of groups.values()) {
      const anyLive = h.placementIds.some(pid => !!placements.findLivePlacementValue?.(pid));
      const sameScene = !h.sceneId || h.sceneId === scene.currentSceneId;
      out.push({ ...h, loaded: anyLive || sameScene });
    }
    return out;
  };

  const countLiveHerdUnits = herd => {
    const idSet = new Set(herd.placementIds.map(String));
    const entities = scene.entityStore?.all || [];
    const counted = new Set();
    for (const e of entities) {
      const pid = String(e?.placementId || '');
      if (!idSet.has(pid) || counted.has(pid)) continue;
      if (e.isDead || e.isDying || e.isCorpse) continue;
      counted.add(pid);
    }
    return counted.size;
  };

  const getMissingHerdPlacementIds = herd => {
    const placements = getPlacements();
    const out = [];
    for (const pid of herd.placementIds) {
      const live = placements?.findLivePlacementValue?.(pid);
      if (!live || live.isDead || live.isDying || live.isCorpse) out.push(pid);
    }
    return out;
  };

  const respawnHerdPlacements = async ids => {
    const placements = getPlacements();
    if (!placements || !ids.length) return 0;
    for (const id of ids) {
      placements.pendingPlacementStates?.delete?.(id);
      placements.pendingResourceNodeStates?.delete?.(id);
      placements.forgetSpawnedPlacements?.([id]);
    }
    const res = await placements.spawn({ placementIds: ids, authoritative: true });
    if (Array.isArray(res?.outcomes)) {
      return res.outcomes.filter(o => o?.status === 'spawned').length;
    }
    return Math.max(0, Number(res?.counts?.total) || 0);
  };

  const resourceRegrowth = new WorldResourceRegrowth({
    config: logisticsCfg.resourceRegrow || {},
    daysPerMonth: agriCfg.daysPerMonth || 30,
    listResourceEntries,
    restoreResourceEntry,
    listHerds,
    countLiveHerdUnits,
    getMissingHerdPlacementIds,
    respawnHerdPlacements,
    onEvent: (event, payload) => {
      if (scene._showScreenTip) {
        const parts = [];
        if (payload.plantsRestored > 0) parts.push(`${payload.plantsRestored} 处草木复苏`);
        if (payload.beastsRespawned > 0) parts.push(`野兽繁衍 ${payload.beastsRespawned} 只`);
        if (payload.mineralsRestored > 0) parts.push(`矿脉月度回升`);
        if (parts.length > 0) scene._showScreenTip(`跨日地气流转：${parts.join('，')}。`, { title: '物产更生' });
      }
      void event;
    }
  });

  // ── 4. 叙事时钟（advanceDays 逐日循环补结） ──
  const persistClockState = () => {
    const blackboard = bb();
    if (!blackboard) return;
    const story = blackboard.get('storyState') || {};
    blackboard.set('storyState', {
      ...story,
      logisticsCalendar: {
        clock: narrativeClock.serialize(),
        regrowth: resourceRegrowth.serialize()
      }
    });
  };

  const narrativeClock = new NarrativeClockService({
    config: logisticsCfg,
    getDay: () => Number(bb()?.get?.('storyState')?.day) || Number(scene.timeSystem?.getCurrentDay?.()) || 1,
    applyDayAndSettle: async (day, info) => {
      const blackboard = bb();
      if (blackboard) {
        const s = blackboard.get('storyState') || {};
        blackboard.set('storyState', { ...s, day, currentDay: day });
      }
      scene.timeSystem?.setCurrentDay?.(day);
      if (!info?.sameDayOnly) {
        if (scene.armyOrderFlow?.settleLogisticsDay) {
          scene.armyOrderFlow.settleLogisticsDay(day);
        } else {
          syncCityFarmFields();
          ledger.settleFields({ day });
          cityAdmin?.settleDay?.({ day });
          cityAdmin?.commitCities?.();
          ledger.settleDay({ day });
          ledger.settleCampSpoil({ day });
          scene.s02ArmyRescueCoordinator?.playerConvoy?.settleForageDay?.({ day });
        }
      }
      await resourceRegrowth.settleDay(day);
      persistClockState();
    },
    onFinishDay: async ({ targetPeriod }) => {
      if (targetPeriod) scene.timeSystem?.setTimePeriod?.(targetPeriod);
      scene.syncFoodLedgerArmies?.();
      scene.syncWarLogisticsState?.();
      cityAdmin?.commitCities?.();
      persistClockState();
      scene.armyOrderFlow?.requestPersist?.();
    }
  });

  const savedCal = bb()?.get?.('storyState')?.logisticsCalendar;
  if (savedCal) {
    narrativeClock.restore(savedCal.clock || {});
    resourceRegrowth.restore(savedCal.regrowth || {});
  }

  /** 扎营休息 / 过夜休整：清疲劳、推 1 日（先过时段门），天亮回士气 */
  const restAndCamp = async ({ armyId = null, operationId = null, ignorePeriod = false } = {}) => {
    const periodName = scene.timeSystem?.getCurrentPeriod?.() || 'dusk';
    if (!ignorePeriod) {
      const check = narrativeClock.canSleep(periodName);
      if (!check.ok) return check;
    }
    const result = await narrativeClock.advanceDays({
      days: 1, reason: 'campRest', operationId, targetPeriod: 'morning'
    });
    if (!result.ok) return result;

    // 清除行军疲劳（≥100 人军队与对应军团），按日结后非断粮状态恢复额外士气
    const units = armyOrder()?.listUnits?.() || [];
    const recoverExtra = Math.max(0, Number(logisticsCfg.marchFatigue?.campRestExtraMorale ?? 5));
    for (const unit of units) {
      if (!unit || unit.kind !== 'army') continue;
      unit.marchFatigueDistance = 0;
      unit.marchFatigueStage = 0;
      const lArmy = ledger.getArmy(unit.id);
      if (lArmy && lArmy.supply?.starved !== true && recoverExtra > 0) {
        const morale = Math.min(100, Number(lArmy.morale ?? unit.morale ?? 80) + recoverExtra);
        ledger.registerArmy({ id: unit.id, morale });
      }
    }
    if (armyId && ledger.getArmy(armyId)) {
      const lArmy = ledger.getArmy(armyId);
      if (lArmy.supply?.starved !== true) {
        ledger.registerArmy({ id: armyId, morale: Math.min(100, Number(lArmy.morale || 80) + recoverExtra) });
      }
    }
    scene.syncFoodLedgerArmies?.();
    scene.syncWarLogisticsState?.();
    return { ...result, rested: true, calendar: narrativeClock.getCalendarInfo(result.day) };
  };

  /** 白天歇息到黄昏（只推日内光照时段到 dusk，不跨经济日、不触发任何刷新） */
  const passToDusk = () => {
    scene.timeSystem?.setTimePeriod?.('dusk');
    return { ok: true, period: scene.timeSystem?.getCurrentPeriod?.() || 'dusk', day: narrativeClock.getDay(), calendar: narrativeClock.getCalendarInfo() };
  };

  // 物品级粮仓存取（实物物品 ↔ 粮仓数值，1件=1斗 / 1件=1束，绝不凭空增减）
  const resolveTransferInventory = (hostId, kind) => {
    if (kind === 'general') return resolveHostGeneralInventories(hostId, ledger.camps.has(hostId) ? 'camp' : 'city')[0]?.inventory || null;
    if (kind && kind !== 'pack') {
      const pc = scene.s02ArmyRescueCoordinator?.playerConvoy || scene.playerConvoy || null;
      const entry = pc?.carts?.get?.(String(kind));
      if (entry?.cargo && !entry.destroyed) return entry.cargo;
    }
    return playerInv();
  };

  const depositToGranary = ({ granaryId = null, food = 0, forage = 0, from = 'pack' } = {}) => {
    const g = ledger.granaries.get(String(granaryId || ''));
    if (!g) return { ok: false, code: 'unknownGranary', granaryId };
    const foodQty = Math.max(0, Math.floor(Number(food) || 0));
    const forageQty = Math.max(0, Math.floor(Number(forage) || 0));
    if (foodQty + forageQty <= 0) return { ok: false, code: 'invalidAmount' };
    const source = resolveTransferInventory(g.campId, from);
    if (!source) return { ok: false, code: 'sourceUnavailable' };
    if (source.getItemCount('resource.food') < foodQty || source.getItemCount('resource.forage') < forageQty) {
      return { ok: false, code: 'insufficientSourceItems' };
    }
    const foodRoom = Math.max(0, g.capacity - g.food);
    const forageRoom = Math.max(0, ledger._granaryForageCapacity(g) - g.forage);
    if (foodQty > foodRoom || forageQty > forageRoom) {
      return { ok: false, code: 'granaryCapacityExceeded', foodRoom, forageRoom };
    }
    const movedFood = foodQty > 0 ? (source.removeItem('resource.food', foodQty) || 0) : 0;
    const movedForage = forageQty > 0 ? (source.removeItem('resource.forage', forageQty) || 0) : 0;
    g.food = Math.round((g.food + movedFood) * 1000) / 1000;
    g.forage = Math.floor(g.forage + movedForage);
    ledger._syncHostFoodMirror(g.campId);
    supplyChain.invalidate();
    scene.syncWarLogisticsState?.();
    return { ok: true, movedFood, movedForage, stats: ledger.getHostGranaryStats(g.campId) };
  };

  const withdrawFromGranary = ({ granaryId = null, food = 0, forage = 0, to = 'pack' } = {}) => {
    const g = ledger.granaries.get(String(granaryId || ''));
    if (!g) return { ok: false, code: 'unknownGranary', granaryId };
    const foodQty = Math.min(Math.max(0, Math.floor(Number(food) || 0)), Math.floor(g.food));
    const forageQty = Math.min(Math.max(0, Math.floor(Number(forage) || 0)), Math.floor(g.forage));
    if (foodQty + forageQty <= 0) return { ok: false, code: 'insufficientGranaryStock' };
    const dest = resolveTransferInventory(g.campId, to);
    if (!dest) return { ok: false, code: 'destinationUnavailable' };
    const foodDef = dest.definitionResolver?.('resource.food') || { id: 'resource.food', name: '粮食', maxStack: 20 };
    const forageDef = dest.definitionResolver?.('resource.forage') || { id: 'resource.forage', name: '草料', maxStack: 20 };
    // 先向目标容器放（按实际容纳量 added 计），再从粮仓扣等量——零丢失零创造
    const addedFood = foodQty > 0 ? (dest.addItem(foodDef, foodQty) || 0) : 0;
    const addedForage = forageQty > 0 ? (dest.addItem(forageDef, forageQty) || 0) : 0;
    g.food = Math.max(0, Math.round((g.food - addedFood) * 1000) / 1000);
    g.forage = Math.max(0, Math.floor(g.forage - addedForage));
    ledger._syncHostFoodMirror(g.campId);
    supplyChain.invalidate();
    scene.syncWarLogisticsState?.();
    return {
      ok: addedFood + addedForage > 0,
      movedFood: addedFood,
      movedForage: addedForage,
      capacityClamped: addedFood < foodQty || addedForage < forageQty,
      stats: ledger.getHostGranaryStats(g.campId)
    };
  };

  // ── 随行编制规模（右键「跟随主将」二级菜单：全军/1伍/1什/1队/1屯/1曲/1部） ──
  const getPlayerFactionSet = () => {
    const ids = ['player'];
    const pid = playerArmyId();
    const a = pid ? ledger.getArmy(pid) : null;
    if (a?.factionId) ids.push(String(a.factionId));
    const u = pid ? armyOrder()?.getUnit?.(pid) : null;
    if (u?.factionId) ids.push(String(u.factionId));
    const campOwner = [...ledger.camps.values()].find(c => c.ownerArmyId != null)?.ownerFactionId;
    if (campOwner) ids.push(String(campOwner));
    return new Set(ids.map(String));
  };

  const getPlayerMapPosition = () => {
    const p = scene.playerEntity?.getComponent?.('transform')?.position;
    if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) return { x: Number(p.x), y: Number(p.y) };
    const pid = playerArmyId();
    const u = pid ? armyOrder()?.getUnit?.(pid) : null;
    return u?.position || null;
  };

  /** 当前所在的己方营地或己方城池（切换规模只允许在这里；野外返回 null） */
  const resolveCurrentFriendlyHost = () => {
    const friendly = getPlayerFactionSet();
    const pos = getPlayerMapPosition();
    const campF = scene.campFoundation;
    if (campF?.isPlayerInCamp?.() === true) {
      const cid = String(campF.campId || '');
      const campRec = cid ? ledger.camps.get(cid) : null;
      if (cid && (campRec || cid)) return { hostId: cid, hostKind: 'camp', label: campRec?.name || cid };
    }
    if (!pos) return null;

    let bestCamp = null;
    for (const camp of ledger.camps.values()) {
      if (!camp?.campId || !camp.position) continue;
      const isFriendly = camp.ownerArmyId != null || (camp.ownerFactionId != null && friendly.has(String(camp.ownerFactionId)));
      if (!isFriendly) continue;
      const dist = Math.hypot(Number(camp.position.x) - pos.x, Number(camp.position.y) - pos.y);
      if (dist <= 900 && (!bestCamp || dist < bestCamp.dist)) {
        bestCamp = { hostId: String(camp.campId), hostKind: 'camp', label: camp.name || String(camp.campId), dist };
      }
    }

    let bestCity = null;
    if (cityAdmin) {
      for (const city of cityAdmin.listCities()) {
        if (!city?.id || !friendly.has(String(city.factionId))) continue;
        const cp = city.position && Number.isFinite(Number(city.position.x)) ? city.position : resolveHostPosition(city.id);
        if (!cp) continue;
        const dist = Math.hypot(Number(cp.x) - pos.x, Number(cp.y) - pos.y);
        if (dist <= 1800 && (!bestCity || dist < bestCity.dist)) {
          bestCity = { hostId: String(city.id), hostKind: 'city', label: city.name || String(city.id), dist };
        }
      }
    }
    if (bestCamp && (!bestCity || bestCamp.dist <= bestCity.dist)) {
      const { dist, ...rest } = bestCamp; void dist;
      return rest;
    }
    if (bestCity) {
      const { dist, ...rest } = bestCity; void dist;
      return rest;
    }
    return null;
  };

  const getCurrentFollowTroops = () => {
    const squad = scene.companionSquadSystem;
    if (squad && typeof squad.getTroops === 'function') return Math.max(0, Math.floor(Number(squad.getTroops()) || 0));
    const pid = playerArmyId();
    const st = pid ? armyOrder()?.getUnit?.(pid) : null;
    if (st && Number.isFinite(Number(st.manpower))) return Math.max(0, Math.floor(Number(st.manpower)));
    const a = pid ? ledger.getArmy(pid) : null;
    return a ? Math.max(0, Math.floor(Number(a.manpower) || 0)) : 0;
  };

  const getFollowScale = () => normalizeFollowScale(
    bb()?.get?.('storyState')?.playerFollowScale || ledger.playerFollowScale || 'all'
  );

  const persistFollowScale = key => {
    const norm = normalizeFollowScale(key);
    ledger.playerFollowScale = norm;
    const blackboard = bb();
    if (blackboard) {
      const story = blackboard.get('storyState') || {};
      blackboard.set('storyState', { ...story, playerFollowScale: norm });
    }
  };

  /** 应用随行规模档位（同步；不回血、不复活、不刷士气） */
  const applyFollowScale = scaleKey => {
    const key = normalizeFollowScale(scaleKey);
    const def = getFollowScaleDef(key);
    const currentScale = getFollowScale();
    const host = resolveCurrentFriendlyHost();
    if (!host) {
      const curDef = getFollowScaleDef(currentScale);
      return {
        ok: false,
        changed: false,
        code: 'followScaleCampOnly',
        scale: currentScale,
        label: curDef.label,
        message: `整军调编需在己方营地或城池内进行（当前仍为「${curDef.label}」，照常跟随主将）。`
      };
    }

    const pid = playerArmyId();
    const squad = scene.companionSquadSystem || null;
    const armyOrderFlow = scene.armyOrderFlow || ctx.armyOrderFlow || null;
    const unit = pid ? armyOrder()?.getUnit?.(pid) : null;
    const followBefore = getCurrentFollowTroops();
    const garrisonBefore = ledger.getPlayerGarrison(host.hostId)?.count || 0;
    ledger.ensurePlayerGarrison(host.hostId, host.hostKind);
    const localAvailable = followBefore + garrisonBefore;
    const target = resolveTargetFollowCount(key, localAvailable);

    const followMorale = Number(unit?.morale ?? squad?.morale ?? 80) || 80;
    const currentRoster = (unit?.roster && typeof unit.roster === 'object' && !Array.isArray(unit.roster)) ? unit.roster : (ledger.getArmy(pid)?.roster || {});

    if (target < followBefore) {
      const toLeave = followBefore - target;
      let applied = 0;
      if (pid && armyOrderFlow?.withdrawSoldiers) {
        const r = armyOrderFlow.withdrawSoldiers(pid, toLeave, { reason: 'followScaleLeave' });
        applied = Math.max(0, Math.floor(Number(r?.applied) || 0));
      } else if (squad?.applyStrategicLosses) {
        applied = squad.applyStrategicLosses(toLeave).applied || 0;
      } else {
        applied = Math.max(0, toLeave);
      }
      if (applied > 0) {
        const deltaRoster = currentRoster && Object.keys(currentRoster).length > 0 ? null : { melee: applied };
        ledger.addToPlayerGarrison(host.hostId, host.hostKind, applied, deltaRoster || undefined, followMorale);
        // 若按比例分得整数和与 applied 有微小差异（apportionRoster 已保证相等），addToPlayerGarrison 内部兜底 melee=applied
      }
    } else if (target > followBefore) {
      const need = target - followBefore;
      const capRoom = squad?.getCommandCap ? Math.max(0, squad.getCommandCap() - followBefore) : need;
      const plan = Math.min(need, capRoom, garrisonBefore);
      if (plan > 0) {
        const take = ledger.takeFromPlayerGarrison(host.hostId, plan);
        const tryAdd = take.removed;
        let added = 0;
        if (pid && armyOrderFlow?.reinforceArmy) {
          const r = armyOrderFlow.reinforceArmy(pid, tryAdd, { reason: 'followScaleRecall' });
          added = Math.max(0, Math.floor(Number(r?.added) || 0));
        } else if (squad?.addReserve) {
          squad.addReserve(tryAdd);
          added = tryAdd;
        } else {
          added = tryAdd;
        }
        // 未成功入列的差额原样退回留守池，绝不丢失也不刷兵
        if (added < tryAdd) {
          ledger.addToPlayerGarrison(host.hostId, host.hostKind, tryAdd - added, null, followMorale);
        }
      }
    }

    persistFollowScale(key);
    const actualFollow = getCurrentFollowTroops();
    const garrisonLeft = ledger.getPlayerGarrison(host.hostId)?.count || 0;
    scene.companionSquadFlow?.requestPersist?.();
    scene.armyOrderFlow?.requestPersist?.();
    supplyChain.invalidate();

    const modeTag = actualFollow < 100 ? '小股自由' : '成建制';
    return {
      ok: true,
      changed: true,
      scale: key,
      label: def.label,
      actualFollow,
      garrisonLeft,
      hostLabel: host.label,
      message: `随行编制「${def.label}」：本次随行 ${actualFollow} 人（${modeTag}）${garrisonLeft > 0 ? `，留守${host.label} ${garrisonLeft} 人` : ''}。`
    };
  };

  const followScaleApi = {
    getDefs: () => FOLLOW_SCALE_DEFS.map(d => ({ ...d })),
    getScale: getFollowScale,
    apply: applyFollowScale,
    isInFriendlyHost: () => resolveCurrentFriendlyHost() != null,
    getStatus: () => {
      const key = getFollowScale();
      return {
        scale: key,
        label: getFollowScaleDef(key).label,
        canChangeHere: resolveCurrentFriendlyHost() != null,
        host: resolveCurrentFriendlyHost(),
        followTroops: getCurrentFollowTroops()
      };
    }
  };

  const api = {
    followScale: followScaleApi,
    depositToGranary,
    withdrawFromGranary,
    supplyChain,
    narrativeClock,
    resourceRegrowth,
    restAndCamp,
    advanceDays: opts => narrativeClock.advanceDays(opts),
    advanceToHarvest: opts => narrativeClock.advanceToHarvest(opts),
    passToDusk,
    syncMirrors: () => {
      for (const id of new Set([...ledger.granaries.values()].map(g => String(g.campId || '')).filter(Boolean))) {
        ledger._syncHostFoodMirror(id);
      }
    }
  };
  ctx.followScale = followScaleApi;
  scene.followScale = followScaleApi;
  ctx.narrativeClock = narrativeClock;
  ctx.resourceRegrowth = resourceRegrowth;
  ctx.narrativeSupply = api;
  scene.narrativeClock = narrativeClock;
  scene.resourceRegrowth = resourceRegrowth;
  scene.narrativeSupply = api;
  return api;
}
