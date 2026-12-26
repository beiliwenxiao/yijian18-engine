/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * SceneBanditLairFlow - 盗匪老巢 / 劫掠队 / 野外盗匪小队的场景业务流（模块 13 配套）。
 *
 * 从 SceneGameplaySystemAssembler 抽出的独立 Flow：守军补员、日切劫掠派兵、
 * 劫掠结算（抢粮/俘虏并池）、老巢剿灭奖励发放、野外盗匪实体生成。
 * 与 SceneArmyOrderFlow 同范式：assembler 只负责创建与注入回调，业务规则集中在本文件。
 */
export class SceneBanditLairFlow {
  /**
   * @param {object} scene - 场景实例（读取 banditLairSystem / armyOrderSystem / foodLedgerSystem 等）
   * @param {{ resolveInventory?: (id: string) => object|null }} [options]
   */
  constructor(scene, { resolveInventory = null } = {}) {
    this.scene = scene;
    this._resolveInventory = typeof resolveInventory === 'function' ? resolveInventory : () => null;
    /** 日切游标：上次处理劫掠派兵的游戏日 */
    this._lairDay = null;
  }

  /** 读档/恢复后同步日切游标，避免把已结算的当天再派一次劫掠。 */
  markDay(day) {
    this._lairDay = day == null ? null : Number(day);
  }

  /** 注册/恢复老巢守军；重建时若已被战损清零则补满，剿灭期不注册。 */
  spawnGarrisons(system, armyOrderSystem, layer = this.scene.worldRouteLayer) {
    if (!system || !armyOrderSystem) return;
    const day = system.getDay();
    for (const definition of system.listDefinitions()) {
      const lairId = String(definition.id);
      if (!system.isActive(lairId, day)) continue;
      const existing = armyOrderSystem.getUnit?.(lairId);
      const manpower = Math.max(1, Math.floor(Number(definition.garrisonManpower) || 80));
      if (existing) {
        existing.factionId = definition.factionId || system.config.factionId;
        existing.banditLairId = lairId;
        existing.kind = 'banditLair';
        continue;
      }
      const node = layer?.getNode?.(lairId) || null;
      armyOrderSystem.registerUnit({
        id: lairId,
        kind: 'banditLair',
        factionId: definition.factionId || system.config.factionId,
        position: definition.position || node?.position || { x: 0, y: 0 },
        roster: { count: manpower },
        manpower,
        initialManpower: manpower,
        morale: Math.max(20, Math.floor(Number(definition.morale) || 70)),
        commanderHeroId: definition.leaderHeroId || null,
        banditLairId: lairId
      });
    }
  }

  /** 日切：老巢重建补守军，并按间隔向最近的玩家/运输军团派出劫掠队。 */
  settleIfNeeded() {
    const system = this.scene.banditLairSystem;
    const armyOrderSystem = this.scene.armyOrderSystem;
    if (!system || !armyOrderSystem) return;
    const day = system.getDay();
    if (this._lairDay == null) {
      this._lairDay = day;
      return;
    }
    if (day <= this._lairDay) return;
    this._lairDay = day;
    const settled = system.settleDay({ day });
    if (settled.rebuilt.length > 0) {
      for (const rebuilt of settled.rebuilt) armyOrderSystem.disbandUnit?.(rebuilt.lairId);
      this.spawnGarrisons(system, armyOrderSystem, this.scene.worldRouteLayer);
      this.scene.worldRouteLayer?.invalidate?.('banditLairRebuilt');
    }
    for (const definition of system.listDefinitions()) {
      const lairId = definition.id;
      if (!system.isActive(lairId, day)) continue;
      const activeRaids = armyOrderSystem.listUnits().filter(unit =>
        unit?.banditRaid === true && unit?.banditLairId === lairId
        && unit.order?.state === 'executing' && !this.isArmyDefeated(unit)).length;
      if (system.canSpawnRaid(lairId, { day, activeRaids }).ok !== true) continue;
      const target = this.selectRaidTarget(definition);
      if (!target?.nodeId) continue;
      const created = system.createRaid({
        lairId,
        targetNodeId: target.nodeId,
        targetPosition: target.position,
        day
      });
      if (created?.ok !== true) continue;
      const raid = created.raid;
      const registered = armyOrderSystem.registerUnit({
        id: raid.raidId,
        kind: 'army',
        factionId: definition.factionId || system.config.factionId,
        position: definition.position || target.position || { x: 0, y: 0 },
        roster: { count: raid.manpower },
        manpower: raid.manpower,
        initialManpower: raid.manpower,
        morale: 70,
        banditLairId: lairId,
        banditRaid: true,
        raidTargetNodeId: target.nodeId || null
      });
      if (registered?.ok === false) continue;
      const orderTarget = target.nodeId ? { nodeId: target.nodeId } : { position: target.position };
      const issued = armyOrderSystem.issueOrder({
        unitId: raid.raidId,
        order: 'attack',
        target: orderTarget,
        issuedDay: day
      });
      if (issued?.ok !== true) {
        // 无路径/无目标时不保留一股永远不动的“劫掠队”，并允许次日重新选择。
        armyOrderSystem.disbandUnit?.(raid.raidId);
        system.resolveRaidDefeated?.({ armyId: raid.raidId, day, escaped: true });
      }
    }
    this.scene.syncWarLogisticsState?.();
  }

  isArmyDefeated(unit) {
    return unit?.manpower != null && Number(unit.manpower) <= 0;
  }

  /** 选择最近的非盗匪军团；优先运输中/玩家直属，避免老巢互相攻击。 */
  selectRaidTarget(definition) {
    const system = this.scene.armyOrderSystem;
    const origin = definition.position || this.scene.worldRouteLayer?.getNode?.(definition.id)?.position;
    if (!system || !origin) return null;
    const playerArmyId = this.scene.playerArmyId || null;
    const candidates = system.listUnits().filter(unit => {
      if (!unit || this.isArmyDefeated(unit)) return false;
      if (['bandit', 'banditLair'].includes(String(unit.factionId))) return false;
      if (unit.kind === 'city' || unit.kind === 'pass' || unit.kind === 'banditLair') return false;
      return unit.position && Number.isFinite(Number(unit.position.x));
    }).map(unit => ({
      unit,
      distance: Math.hypot(Number(unit.position.x) - Number(origin.x), Number(unit.position.y) - Number(origin.y))
        * (String(unit.id) === String(playerArmyId) || unit.order?.type === 'transport' ? 0.8 : 1)
    })).sort((a, b) => a.distance - b.distance);
    const nearest = candidates[0]?.unit || null;
    if (!nearest) return null;
    const node = this.scene.worldRouteLayer?.findNearestNode?.(nearest.position, { maxDistance: 320 })?.nodeId || null;
    if (!node) return null;
    // 路径层只接受逻辑节点目标；第一期不支持对移动中军团做无节点追击。
    const path = this.scene.worldRouteLayer?.shortestPath?.(definition.id, node) || null;
    if (path?.ok === false) return null;
    return { unitId: nearest.id, nodeId: node, position: { ...nearest.position } };
  }

  /** 劫掠成功：从败方军团粮账扣粮，实际抢到的数量计入老巢宝藏。 */
  onRaidResolved({ raidId, lairId, winnerArmyId, loserArmyId, outcome, day } = {}) {
    const system = this.scene.banditLairSystem;
    const armyOrderSystem = this.scene.armyOrderSystem;
    if (!system || !raidId) return { ok: false, code: 'raidUnavailable' };
    if (outcome === 'defeated') {
      const result = system.resolveRaidDefeated({ armyId: raidId, day });
      const prisoners = this.scene.prisonerSystem;
      const rescued = prisoners?.rescuePool?.({
        armyId: raidId, winnerArmyId, day
      });
      if (lairId && (rescued?.ok !== true || Number(rescued.remaining) > 0)) {
        prisoners?.mergePrisonPools?.({ fromArmyId: raidId, toArmyId: lairId });
      }
      armyOrderSystem?.disbandUnit?.(raidId);
      this.scene.syncWarLogisticsState?.();
      return { ...result, rescued };
    }
    const ledger = this.scene.foodLedgerSystem;
    const target = loserArmyId ? ledger?.getArmy?.(loserArmyId) : null;
    const availableFood = Math.max(0, Number(target?.supply?.food) || 0);
    const settled = system.resolveRaidSuccess({ armyId: raidId, availableFood, day });
    if (settled?.ok === true && settled.stolenFood > 0 && target) {
      const consumed = ledger.consume({
        armyId: loserArmyId,
        entries: { 'resource.food': settled.stolenFood },
        operationId: `banditRaid:${raidId}:${day}`
      });
      if (consumed?.ok === false) {
        console.warn('[BanditLair] 劫掠军粮扣除失败', { raidId, loserArmyId, consumed });
      }
      this.scene.commitArmyStateToFoodLedger?.(loserArmyId);
      this.scene.syncFoodLedgerArmies?.();
    }
    // 劫掠成功：被俘人员随队回老巢，不能因劫掠队解散而变成无主池。
    this.scene.prisonerSystem?.mergePrisonPools?.({ fromArmyId: raidId, toArmyId: lairId });
    armyOrderSystem?.disbandUnit?.(raidId);
    this.scene.syncWarLogisticsState?.();
    return settled;
  }

  /** 剿灭：清掉守军/在外劫掠队，发一次性宝藏，7 日后由日切重建。 */
  onLairCleared({ lairId, armyId, day } = {}) {
    const scene = this.scene;
    const system = scene.banditLairSystem;
    if (!system || !lairId) return { ok: false, code: 'lairUnavailable' };
    if (!system.definitions?.has?.(String(lairId))) {
      return { ok: true, skipped: true, code: 'notBanditLair', lairId };
    }
    const result = system.clearLair({ lairId, armyId, day });
    if (result?.ok !== true || result.idempotent === true) return result;
    const armyOrderSystem = scene.armyOrderSystem;
    const rescued = scene.prisonerSystem?.rescuePool?.({
      armyId: lairId, winnerArmyId: armyId, day
    });
    if (rescued?.ok === false) {
      console.warn('[BanditLair] 老巢俘虏营救未完成，保留俘虏池', { lairId, rescued });
    }
    for (const unit of armyOrderSystem?.listUnits?.() || []) {
      if (unit?.banditLairId === lairId) armyOrderSystem.disbandUnit?.(unit.id);
    }
    const reward = result.reward || {};
    const isPlayerWinner = String(armyId) === String(scene.playerArmyId);
    const inventory = isPlayerWinner
      ? scene.teamBagFlow?.bag?.()
        || scene.playerEntity?.getComponent?.('inventory')
        || this._resolveInventory(armyId)
      : null;
    const unresolvedItems = [];
    const overflowItems = [];
    const grantedFood = Math.max(0, Number(reward.food) || 0)
      + Math.max(0, Number(reward.recoveredStolenFood) || 0);
    if (inventory) {
      if (reward.copper > 0) inventory.addLedger('currency.copper', reward.copper);
      if (grantedFood > 0) inventory.addLedger('resource.food', grantedFood);
      for (const entry of reward.items || []) {
        const quantity = Math.max(1, Number(entry.quantity) || 1);
        const definition = scene.gameLoader?.definitionRepository?.get?.('items', entry.itemId)
          || scene.itemRuntimeFactory?.resolveDefinition?.(entry.itemId)
          || null;
        if (!definition) {
          unresolvedItems.push({ itemId: entry.itemId, quantity, code: 'definitionMissing' });
          continue;
        }
        // 资源/货币走无格账本；装备与可堆叠实物走背包。
        if (String(entry.itemId).startsWith('resource.') || String(entry.itemId).startsWith('currency.')) {
          inventory.addLedger(entry.itemId, quantity);
          continue;
        }
        const added = typeof inventory.addItem === 'function'
          ? inventory.addItem({ ...definition }, quantity)
          : 0;
        if (added < quantity) overflowItems.push({ itemId: entry.itemId, quantity: quantity - added });
      }
    } else {
      // AI 军方剿灭：宝藏折入该军团粮账/城市资源由既有后勤后续处理；禁止凭空发玩家背包。
      const ledgerArmy = scene.foodLedgerSystem?.getArmy?.(armyId);
      if (ledgerArmy && grantedFood > 0) {
        scene.foodLedgerSystem.registerArmy({
          ...ledgerArmy,
          supply: { ...(ledgerArmy.supply || {}), food: Number(ledgerArmy.supply?.food || 0) + grantedFood }
        });
      }
    }
    scene.worldRouteLayer?.invalidate?.('banditLairCleared');
    scene.publishApplicationEvent?.('banditLair.reward', {
      lairId, armyId, day, reward: { ...reward, grantedFood }, deliveredToPlayer: Boolean(inventory),
      unresolvedItems, overflowItems
    });
    if (unresolvedItems.length > 0 || overflowItems.length > 0) {
      console.warn('[BanditLair] 部分剿灭奖励未入包，请处理背包/物品定义', {
        lairId, unresolvedItems, overflowItems
      });
    }
    scene.syncWarLogisticsState?.();
    return result;
  }

  /**
   * 生成一小队敌视所有阵营的盗匪（野外释放俘虏 / 押送队被击溃四散共用）。
   * 无实体工厂（大地图纯数据/无场景）时返回 spawned:0 与明确 code。
   */
  spawnSquad({ anchor = null, count = 1, prefix = 'bandit' } = {}) {
    const scene = this.scene;
    const factory = scene.entityFactory;
    const definition = scene.gameLoader?.getRegistry?.('enemies')?.get?.('enemy.s01_bandit');
    if (!factory || typeof factory.createEnemy !== 'function' || !definition) {
      return { ok: true, spawned: 0, code: 'fieldSpawnUnavailable' };
    }
    const origin = anchor || scene.playerEntity?.getComponent?.('transform')?.position || { x: 0, y: 0 };
    const spawnCount = Math.max(1, Math.min(12, Math.ceil(Math.max(1, Number(count) || 1) / 10)));
    let spawned = 0;
    for (let index = 0; index < spawnCount; index += 1) {
      const unitId = `prisoner.${prefix}.${Date.now()}.${index}`;
      const entity = factory.createEnemy({
        ...JSON.parse(JSON.stringify(definition)),
        id: unitId,
        contentId: definition.id,
        templateId: definition.templateId || definition.id,
        position: { x: origin.x + 40 + index * 18, y: origin.y + 30 + (index % 3) * 16 },
        faction: 'bandit'
      });
      if (!entity) continue;
      entity.faction = 'bandit';
      entity.factionId = 'bandit';
      if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(entity);
      else scene.entityStore?.add?.(entity);
      scene.aiSystem?.activateAI?.(entity, definition.aiType || 'aggressive');
      spawned += 1;
    }
    return { ok: true, spawned };
  }
}

export default SceneBanditLairFlow;
