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
 * SceneMilitaryMeritFlow - 军功商店 / 兑换 / 战旗上交出售 / 商品发放的场景业务流（模块 18）。
 *
 * 从 SceneGameplaySystemAssembler 抽出的独立 Flow：注册 merit.* 场景命令、
 * 维护 UI 直连命令入口 executeMilitaryMeritCommand、按 grants 发放并发失败回滚。
 * 领域规则仍在 MilitaryMeritSystem；本 Flow 只做「命令 → 服务调用 → 背包/粮账落地 → 同步」。
 */
export class SceneMilitaryMeritFlow {
  /**
   * @param {object} scene - 场景实例
   * @param {object} [options]
   * @param {object|null} [options.system] - MilitaryMeritSystem 实例
   * @param {object|null} [options.foodLedgerSystem] - 粮账系统（营地仓发放）
   * @param {() => number} [options.defaultGetDay] - 默认游戏日读取（战旗记录 day 用）
   * @param {(() => void)|null} [options.sync] - 状态同步回调（军需快照镜像 + 军团账本同步）
   * @param {((type: string, handler: Function) => void)|null} [options.register] - 场景命令注册器
   */
  constructor(scene, {
    system = null,
    foodLedgerSystem = null,
    defaultGetDay = () => 1,
    sync = null,
    register = null
  } = {}) {
    this.scene = scene;
    this.system = system;
    this.foodLedgerSystem = foodLedgerSystem;
    this.defaultGetDay = typeof defaultGetDay === 'function' ? defaultGetDay : () => 1;
    this._sync = typeof sync === 'function' ? sync : () => {};
    this._register = typeof register === 'function' ? register : null;
    this._commandSeq = 0;
    this._handlers = new Map();
  }

  /** 注册 merit.* 命令并挂载 scene.executeMilitaryMeritCommand（UI 直连处理器表）。 */
  registerCommands() {
    const scene = this.scene;
    const registerCommand = (type, handler) => {
      this._handlers.set(type, handler);
      if (this._register) this._register(type, handler);
    };
    scene.executeMilitaryMeritCommand = (type, payload = {}) => {
      const handler = this._handlers.get(String(type || ''));
      if (!handler) return Promise.resolve({ ok: false, code: 'meritCommandUnavailable', type });
      try {
        return Promise.resolve(handler(payload || {}));
      } catch (error) {
        return Promise.resolve({ ok: false, code: 'meritCommandFailed', message: String(error?.message || error) });
      }
    };

    registerCommand('merit.shopView', payload => {
      const missing = this._guard();
      if (missing) return missing;
      return {
        ok: true,
        view: this.system.getShopView({
          campId: payload.campId ?? null,
          campLevel: payload.campLevel ?? null
        })
      };
    });
    registerCommand('merit.purchase', payload => {
      const missing = this._guard();
      if (missing) return missing;
      const inventory = this._resolveInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const purchaseOperationId = this._nextOperationId('merit-buy', payload.operationId);
      const result = this.system.purchase({
        entryId: payload.entryId ?? null,
        source: payload.source ?? null,
        quantity: payload.quantity ?? 1,
        buyMax: payload.buyMax === true,
        campId: payload.campId ?? null,
        campLevel: payload.campLevel ?? null,
        operationId: purchaseOperationId,
        applyGrants: ({ entry, quantity, source, campId, operationId }) => this.applyGrants({
          entry,
          quantity,
          source,
          campId,
          operationId: operationId || purchaseOperationId,
          inventory,
          foodLedgerSystem: this.foodLedgerSystem,
          scene
        })
      });
      if (result?.ok) this._sync();
      return result;
    });
    registerCommand('merit.exchange', payload => {
      const missing = this._guard();
      if (missing) return missing;
      const inventory = this._resolveInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const result = this.system.exchangeMerit({
        target: payload.target || 'copper',
        merit: payload.merit ?? payload.amount ?? 0,
        operationId: this._nextOperationId('merit-exchange', payload.operationId),
        applyGrant: ({ target, amount }) => {
          const option = this.system.getExchangeOptions().find(entry => entry.key === target);
          const itemId = option?.itemId || 'currency.copper';
          if (typeof inventory.addLedger !== 'function') return { ok: false, code: 'inventoryUnavailable' };
          inventory.addLedger(itemId, Math.max(0, Math.floor(Number(amount) || 0)));
          return { ok: true, itemId };
        }
      });
      if (result?.ok) this._sync();
      return result;
    });
    registerCommand('merit.turnInTrophy', payload => {
      const missing = this._guard();
      if (missing) return missing;
      const inventory = this._resolveInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const resolved = this._resolveTrophySlot(inventory, payload.slotIndex);
      if (!resolved) return { ok: false, code: 'trophyNotFound' };
      const { slotIndex, item } = resolved;
      const instanceId = item.instanceId || `slot:${slotIndex}`;
      const result = this.system.turnInTrophy({
        itemInstanceId: instanceId,
        tier: payload.tier ?? item.bannerTier ?? null,
        customName: item.customName || item.name || null,
        operationId: this._nextOperationId('merit-trophy', payload.operationId || `merit-turnin:${instanceId}`),
        day: payload.day ?? this.defaultGetDay(),
        applyRemove: () => {
          if (typeof inventory.removeFromSlot !== 'function') return false;
          return Boolean(inventory.removeFromSlot(slotIndex, 1));
        }
      });
      if (result?.ok && result.idempotent !== true) this._sync();
      return result;
    });
    registerCommand('merit.sellTrophy', payload => {
      const missing = this._guard();
      if (missing) return missing;
      const inventory = this._resolveInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const resolved = this._resolveTrophySlot(inventory, payload.slotIndex);
      if (!resolved) return { ok: false, code: 'trophyNotFound' };
      const { slotIndex, item } = resolved;
      const instanceId = item.instanceId || `slot:${slotIndex}`;
      const result = this.system.sellTrophy({
        itemInstanceId: instanceId,
        tier: payload.tier ?? item.bannerTier ?? null,
        customName: item.customName || item.name || null,
        operationId: this._nextOperationId('merit-sell-trophy', payload.operationId || `merit-sell-trophy:${instanceId}`),
        day: payload.day ?? this.defaultGetDay(),
        applySell: ({ value }) => {
          if (typeof inventory.removeFromSlot !== 'function' || typeof inventory.addLedger !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          const removed = inventory.removeFromSlot(slotIndex, 1);
          if (!removed) return { ok: false, code: 'trophyRemoveFailed' };
          inventory.addLedger('currency.copper', Math.max(0, Math.floor(Number(value) || 0)));
          return { ok: true };
        }
      });
      if (result?.ok && result.idempotent !== true) this._sync();
      return result;
    });
  }

  /**
   * 军功商品发放（模块 18）：在军功扣减前执行；任一失败回滚已发资源并返回错误。
   * 支持 grants: item（入背包/账本）、resource（入背包账本或营地仓）、soldier / horse（宿主生成钩子）。
   * 事务口径：先做全量静态预校验（类型/参数/定义/召唤类必须末位），再依次发放；
   * 营地库存 operationId 由外层操作幂等派生（不再使用 Date.now/随机值）。
   */
  applyGrants({
    entry = null,
    quantity = 1,
    campId = null,
    operationId = null,
    inventory = null,
    foodLedgerSystem = null,
    scene = null
  } = {}) {
    const targetScene = scene || this.scene;
    const ledger = foodLedgerSystem || this.foodLedgerSystem;
    const grants = Array.isArray(entry?.grants) ? entry.grants : [];
    const rollbacks = [];
    const runRollbacks = () => {
      for (let index = rollbacks.length - 1; index >= 0; index -= 1) {
        try { rollbacks[index](); } catch (_error) { /* 回滚尽力而为 */ }
      }
    };
    // ── 静态预校验：任何副作用之前拦下非法 / 不支持 / 缺定义 / 顺序非法的 grant ──
    for (let index = 0; index < grants.length; index += 1) {
      const grant = grants[index];
      if (!grant || typeof grant !== 'object') return { ok: false, code: 'grantInvalid' };
      const type = String(grant.type || 'item');
      if (type !== 'resource' && type !== 'ledger' && type !== 'item' && type !== 'soldier' && type !== 'horse') {
        return { ok: false, code: 'grantUnsupported', grantType: type };
      }
      if ((type === 'soldier' || type === 'horse') && index !== grants.length - 1) {
        // 召唤类副作用不可逆（无通用回收接口）：只允许末位，避免后续 grant 失败留下已生成的兵/马
        return { ok: false, code: 'grantOrderInvalid', grantType: type };
      }
      if (type === 'resource' || type === 'ledger') {
        if (!String(grant.resource || grant.itemId || '')) return { ok: false, code: 'grantInvalid' };
        if (String(grant.deliverTo || '') === 'camp') {
          const targetCampId = grant.campId || campId || entry?.campId || targetScene?.campFoundation?.campId || null;
          if (!targetCampId || !ledger?.addCampStock) return { ok: false, code: 'campRequired' };
        }
        continue;
      }
      if (type === 'item') {
        const definitionId = String(grant.itemId || grant.definitionId || '');
        if (!definitionId) return { ok: false, code: 'grantInvalid' };
        const definition = targetScene?.gameLoader?.definitionRepository?.get?.('items', definitionId)
          || targetScene?.itemRuntimeFactory?.resolveDefinition?.(definitionId)
          || null;
        if (!definition) return { ok: false, code: 'grantDefinitionMissing', itemId: definitionId };
        continue;
      }
      if (type === 'soldier' && typeof targetScene?.militaryMeritGrantSoldier !== 'function') {
        return { ok: false, code: 'soldierGrantUnavailable' };
      }
      if (type === 'horse' && typeof targetScene?.militaryMeritGrantHorse !== 'function') {
        return { ok: false, code: 'horseGrantUnavailable' };
      }
    }
    const entryKey = String(entry?.entryId ?? entry?.id ?? 'entry');
    const opBase = operationId ? String(operationId) : `merit-grant:${entryKey}`;
    for (const grant of grants) {
      if (!grant || typeof grant !== 'object') return { ok: false, code: 'grantInvalid' };
      const type = String(grant.type || 'item');
      const perUnit = Math.max(1, Math.floor(Number(grant.quantity ?? grant.count ?? 1) || 1));
      const amount = perUnit * Math.max(1, Math.floor(Number(quantity) || 1));
      if (type === 'resource' || type === 'ledger') {
        const resource = String(grant.resource || grant.itemId || '');
        if (!resource) return { ok: false, code: 'grantInvalid' };
        const deliverTo = String(grant.deliverTo || '');
        if (deliverTo === 'camp') {
          const targetCampId = grant.campId || campId || entry?.campId || targetScene?.campFoundation?.campId || null;
          if (!targetCampId || !ledger?.addCampStock) {
            runRollbacks();
            return { ok: false, code: 'campRequired' };
          }
          const key = resource.replace(/^resource\./, '');
          const added = ledger.addCampStock({
            campId: targetCampId,
            entries: { [key]: amount },
            operationId: `${opBase}:camp:${key}:add`
          });
          if (added?.ok !== true) {
            runRollbacks();
            return { ok: false, code: added?.code || 'campGrantFailed' };
          }
          rollbacks.push(() => ledger.takeFromCamp?.({
            campId: targetCampId,
            entries: { [key]: amount },
            operationId: `${opBase}:camp:${key}:rollback`
          }));
          continue;
        }
        const itemId = resource.startsWith('resource.') || resource.startsWith('currency.')
          ? resource
          : `resource.${resource}`;
        if (typeof inventory.addLedger !== 'function') {
          runRollbacks();
          return { ok: false, code: 'inventoryUnavailable' };
        }
        inventory.addLedger(itemId, amount);
        rollbacks.push(() => inventory.removeLedger?.(itemId, amount));
        continue;
      }
      if (type === 'item') {
        const definitionId = String(grant.itemId || grant.definitionId || '');
        if (!definitionId) {
          runRollbacks();
          return { ok: false, code: 'grantInvalid' };
        }
        const definition = targetScene?.gameLoader?.definitionRepository?.get?.('items', definitionId)
          || targetScene?.itemRuntimeFactory?.resolveDefinition?.(definitionId)
          || null;
        if (!definition) {
          runRollbacks();
          return { ok: false, code: 'grantDefinitionMissing', itemId: definitionId };
        }
        if (String(definitionId).startsWith('resource.') || String(definitionId).startsWith('currency.') || definition.type === 'currency') {
          if (typeof inventory.addLedger !== 'function') {
            runRollbacks();
            return { ok: false, code: 'inventoryUnavailable' };
          }
          inventory.addLedger(definitionId, amount);
          rollbacks.push(() => inventory.removeLedger?.(definitionId, amount));
          continue;
        }
        if (typeof inventory.addItem !== 'function') {
          runRollbacks();
          return { ok: false, code: 'inventoryUnavailable' };
        }
        const added = inventory.addItem({ ...definition }, amount, { limitByCapacity: true });
        if (added < amount) {
          if (added > 0) inventory.removeItem?.(definition.id || definitionId, added);
          runRollbacks();
          return { ok: false, code: 'inventoryFull' };
        }
        const itemKey = definition.id || definitionId;
        rollbacks.push(() => inventory.removeItem?.(itemKey, amount));
        continue;
      }
      if (type === 'soldier') {
        const grantSoldier = targetScene?.militaryMeritGrantSoldier;
        if (typeof grantSoldier !== 'function') {
          runRollbacks();
          return { ok: false, code: 'soldierGrantUnavailable' };
        }
        for (let index = 0; index < amount; index += 1) {
          const spawned = grantSoldier({ entry, index });
          if (spawned?.ok !== true) {
            runRollbacks();
            return { ok: false, code: spawned?.code || 'soldierGrantFailed' };
          }
        }
        continue;
      }
      if (type === 'horse') {
        const grantHorse = targetScene?.militaryMeritGrantHorse;
        if (typeof grantHorse !== 'function') {
          runRollbacks();
          return { ok: false, code: 'horseGrantUnavailable' };
        }
        for (let index = 0; index < amount; index += 1) {
          const spawned = grantHorse({ entry, index, campId });
          if (spawned?.ok !== true) {
            runRollbacks();
            return { ok: false, code: spawned?.code || 'horseGrantFailed' };
          }
        }
        continue;
      }
      runRollbacks();
      return { ok: false, code: 'grantUnsupported', grantType: type };
    }
    return { ok: true };
  }

  _guard() {
    return this.system ? null : { ok: false, code: 'meritUnavailable' };
  }

  _nextOperationId(prefix, provided) {
    if (provided != null && String(provided).trim() !== '') return String(provided);
    this._commandSeq += 1;
    const scene = this.scene;
    const nonce = String(scene.sceneRuntime?.bootNonce || scene.bootNonce || Date.now().toString(36));
    return `${prefix}:${nonce}:${this._commandSeq}`;
  }

  _resolveInventory() {
    const scene = this.scene;
    return scene.playerEntity?.getComponent?.('inventory')
      || scene.context?.player?.entity?.getComponent?.('inventory')
      || null;
  }

  _resolveTrophySlot(inventory, requestedIndex = null) {
    const slots = Array.isArray(inventory?.slots) ? inventory.slots : [];
    const isTrophyItem = item => Boolean(item) && (
      String(item.definitionId || item.id || '') === 'item.main_banner_trophy'
      || item.militaryMerit === true
      || (Array.isArray(item.tags) && item.tags.includes('militaryMerit'))
    );
    let slotIndex = Number.isInteger(requestedIndex) ? Number(requestedIndex) : -1;
    if (slotIndex < 0 || !slots[slotIndex] || !isTrophyItem(slots[slotIndex].item)) {
      slotIndex = slots.findIndex(stack => isTrophyItem(stack?.item));
    }
    if (slotIndex < 0) return null;
    return { slotIndex, item: slots[slotIndex].item || {} };
  }
}

export default SceneMilitaryMeritFlow;
