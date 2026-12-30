/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://github.com/coderaaa/yijian18-engine`
 ************************************************************/

/**
 * CampStockContainerAdapter - 军营粮草容器（M9 9B）与 CargoTransferView 的接线适配器。
 *
 * 权威数据仍在 FoodLedgerSystem：军营库存 camp.stock、军团随身粮 army.supply.food。
 * 本适配器只做两件事：
 * 1. 按 CargoTransferView 的快照契约导出「军团粮草 ↔ 军营存粮」两侧面板；
 * 2. 把面板转移命令翻译为 FoodLedgerSystem.deposit / withdraw。
 *
 * 目前只开放粮草（food）——deposit/withdraw 对非食物资源没有扣减来源，
 * 放开会让资源凭空增减，因此显式拒绝其它资源。
 */

const RESOURCE_LABELS = Object.freeze({ food: '军粮', wood: '木料', iron: '铁料' });
const FOOD_ITEM_ID = 'resource.food';

function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function resourceItemId(resource) {
  return `resource.${resource}`;
}

function parseResource(itemId) {
  const matched = /^resource\.([a-z_]+)$/i.exec(String(itemId || ''));
  return matched ? matched[1].toLowerCase() : null;
}

export class CampStockContainerAdapter {
  constructor({ foodLedger = null, campId = null, nonce = 'camp', inventoryTransactions = null } = {}) {
    if (!foodLedger || typeof foodLedger.deposit !== 'function') {
      throw new TypeError('CampStockContainerAdapter requires a FoodLedgerSystem');
    }
    if (campId == null || !String(campId)) throw new TypeError('CampStockContainerAdapter requires a campId');
    this.foodLedger = foodLedger;
    this.campId = String(campId);
    this.nonce = String(nonce || 'camp');
    // M6：木料/铁料走玩家背包存取（food 仍走军团随身粮链）——需要 inventoryTransactions
    this.inventoryTransactions = inventoryTransactions || null;
    this._sequence = 0;
  }

  getCamp() {
    return this.foodLedger.getCamp?.(this.campId) || null;
  }

  /** 容器契约：军营库存 → 物品数组（CargoTransferView 右侧面板）。 */
  exportItems() {
    const camp = this.getCamp();
    return Object.entries(camp?.stock || {})
      .map(([resource, amount]) => ({
        itemId: resourceItemId(resource),
        name: RESOURCE_LABELS[resource] || resource,
        quantity: Math.max(0, Math.floor(toNumber(amount, 0)))
      }))
      .filter(entry => entry.quantity > 0);
  }

  /** 容器契约：物品数组 → 军营库存（注册表恢复路径；军营权威在 FoodLedger，正常不调用）。 */
  loadItems(items = []) {
    const camp = this.foodLedger.camps?.get?.(this.campId) || null;
    if (!camp) return { ok: false, code: 'unknownCamp', campId: this.campId };
    const stock = {};
    for (const entry of Array.isArray(items) ? items : []) {
      const resource = parseResource(entry?.itemId);
      if (!resource) continue;
      stock[resource] = Math.max(0, Math.floor(toNumber(entry?.quantity, 0)));
    }
    // 模块 21：粮写回粮仓数值并同步只读镜像，非粮仍写 camp.stock（避免后续粮仓变动冲掉 loadItems 写入的粮）
    const nonFood = {};
    for (const [k, v] of Object.entries(stock)) {
      if (k !== 'food') nonFood[k] = v;
    }
    camp.stock = { ...(camp.stock || {}), ...nonFood };
    if (typeof this.foodLedger.setHostGranaryFood === 'function') {
      this.foodLedger.setHostGranaryFood(this.campId, stock.food || 0);
    } else {
      camp.stock.food = stock.food || 0;
    }
    return { ok: true, camp: this.getCamp() };
  }

  /** 每次转移独立幂等键：boot nonce 避免读档后序号重置撞上旧账本。 */
  nextOperationId() {
    this._sequence += 1;
    return `camp-supply:${this.campId}:${this.nonce}:${this._sequence}`;
  }

  /**
   * CargoTransferView 快照：左「军团军粮 + 背包木料/铁料」、右「军营存粮」。
   * @param {Object} options
   * @param {Object|null} [options.army] - 军团账本对象（读 supply.food）
   * @param {Object|null} [options.playerInventory] - 玩家背包（M6：读背包木料/铁料行）
   * @param {'toCargo'|'toInventory'} [options.direction]
   * @param {string} [options.statusMessage]
   * @param {'info'|'error'} [options.statusType]
   */
  buildSnapshot({ army = null, playerInventory = null, direction = null, statusMessage = '', statusType = 'info' } = {}) {
    const camp = this.getCamp();
    const armyFood = Math.max(0, Math.floor(toNumber(army?.supply?.food, 0)));
    const cargoItems = this.exportItems();
    // M6：背包木料/铁料行（军粮仍单独一行走军团随身粮口径）
    const bagRows = ['resource.wood', 'resource.iron']
      .map(itemId => ({
        itemId,
        name: RESOURCE_LABELS[parseResource(itemId)] || itemId,
        quantity: Math.max(0, Math.floor(toNumber(playerInventory?.getItemCount?.(itemId), 0)))
      }))
      .filter(entry => entry.quantity > 0);
    const inventoryRows = [
      ...(armyFood > 0
        ? [{ itemId: FOOD_ITEM_ID, name: RESOURCE_LABELS.food, quantity: armyFood }]
        : []),
      ...bagRows
    ];
    return {
      campId: this.campId,
      title: `军营 ${this.campId} · 军粮`,
      storageLabel: '军营',
      inventoryLabel: '军团军粮',
      direction: direction === 'toInventory' ? 'toInventory' : 'toCargo',
      inventory: {
        items: inventoryRows,
        usedSlots: inventoryRows.length,
        maxSlots: Math.max(1, inventoryRows.length)
      },
      cargo: {
        items: cargoItems,
        total: cargoItems.reduce((total, entry) => total + entry.quantity, 0),
        capacity: Math.max(0, Math.floor(toNumber(camp?.capacity, 0)))
      },
      statusMessage,
      statusType
    };
  }

  /**
   * 面板转移命令 → 军营存取。
   * @param {Object} options
   * @param {string} [options.armyId]
   * @param {'toCargo'|'toInventory'} [options.direction] - toCargo=存入军营，toInventory=取回军团
   * @param {string} [options.itemId] - 仅支持 resource.food
   * @param {number} [options.quantity]
   * @param {string|null} [options.operationId]
   */
  transfer({ armyId = null, direction = 'toCargo', itemId = FOOD_ITEM_ID, quantity = 0, operationId = null } = {}) {
    const resource = parseResource(itemId);
    if (resource !== 'food') return { ok: false, code: 'unsupportedResource', itemId };
    const amount = Math.floor(toNumber(quantity, 0));
    if (amount <= 0) return { ok: false, code: 'invalidQuantity', quantity };
    const entries = { food: amount };
    const opId = operationId != null ? String(operationId) : this.nextOperationId();
    const result = direction === 'toInventory'
      ? this.foodLedger.withdraw({ armyId, campId: this.campId, entries, operationId: opId })
      : this.foodLedger.deposit({ armyId, campId: this.campId, entries, operationId: opId });
    return { ...result, direction: direction === 'toInventory' ? 'toInventory' : 'toCargo', operationId: opId };
  }

  /**
   * 木料/铁料存取（M6）：玩家背包 ↔ 军营存粮（food 不走此路——军团随身粮口径见 transfer）。
   * 存入：背包 batchRemove（预检存量+营帐容量预检）→ addCampStock 入账；
   * 取回：takeFromCamp 划扣库存 → 背包 batchAdd（失败则补偿回库存）。
   * @param {Object} options
   * @param {'toCargo'|'toInventory'} [options.direction]
   * @param {string} [options.itemId] - resource.wood / resource.iron
   * @param {number} [options.quantity]
   * @param {Object|null} [options.inventory] - 玩家背包组件
   * @param {string|null} [options.operationId]
   */
  transferWithInventory({ direction = 'toCargo', itemId = '', quantity = 0, inventory = null, operationId = null } = {}) {
    const resource = parseResource(itemId);
    if (resource !== 'wood' && resource !== 'iron') {
      return { ok: false, code: 'unsupportedResource', itemId };
    }
    const amount = Math.floor(toNumber(quantity, 0));
    if (amount <= 0) return { ok: false, code: 'invalidQuantity', quantity };
    if (!inventory || !this.inventoryTransactions) {
      return { ok: false, code: 'inventoryUnavailable' };
    }
    const opId = operationId != null ? String(operationId) : this.nextOperationId();
    const camp = this.getCamp();
    if (!camp) return { ok: false, code: 'unknownCamp', campId: this.campId };
    const commit = (type, entries) => this.inventoryTransactions.commit({
      type,
      inventory,
      entries,
      allowPartial: false,
      operationId: `${opId}:${type}`
    });
    if (direction === 'toCargo') {
      // 容量预检（超容直接拒绝，背包不扣）
      const total = Object.values(camp.stock || {}).reduce((sum, value) => sum + toNumber(value, 0), 0);
      if (total + amount > toNumber(camp.capacity, 0)) {
        return { ok: false, code: 'campCapacityExceeded', capacity: camp.capacity, direction: 'toCargo' };
      }
      const removed = commit('batchRemove', [{ itemId, quantity: amount }]);
      if (!removed?.ok) return { ...removed, direction: 'toCargo' };
      const granted = this.foodLedger.addCampStock({
        campId: this.campId,
        entries: { [resource]: amount },
        operationId: `${opId}:stock`
      });
      if (!granted?.ok) {
        // 容量竞态兜底：背包扣减已发生，退还背包（极端并发场景，记日志）
        console.warn('[CampStockContainerAdapter] 入账失败，退还背包', granted?.code);
        commit('batchAdd', [{ itemId, quantity: amount }]);
        return { ...granted, direction: 'toCargo' };
      }
      return { ok: true, direction: 'toCargo', entries: { [resource]: amount }, operationId: opId };
    }
    // 取回：先划扣库存（幂等），再入背包；背包失败则补偿回库存
    const taken = this.foodLedger.takeFromCamp({
      campId: this.campId,
      entries: { [resource]: amount },
      operationId: `${opId}:take`
    });
    if (!taken?.ok) return { ...taken, direction: 'toInventory' };
    const added = commit('batchAdd', [{ itemId, quantity: amount }]);
    if (!added?.ok) {
      this.foodLedger.addCampStock({
        campId: this.campId,
        entries: { [resource]: amount },
        operationId: `${opId}:compensate`
      });
      return { ...added, direction: 'toInventory' };
    }
    return { ok: true, direction: 'toInventory', entries: { [resource]: amount }, operationId: opId };
  }
}

export default CampStockContainerAdapter;
