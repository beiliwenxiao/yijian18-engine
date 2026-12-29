/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * InventoryComponent.js
 * 背包组件 - 管理实体的物品存储
 */

import { Component } from '../Component.js';

/**
 * 物品堆叠信息
 */
class ItemStack {
  constructor(item, quantity = 1, maxStack = null) {
    this.item = item;
    this.quantity = quantity;
    this.maxStack = Math.max(1, Math.floor(Number(maxStack) || Number(item?.maxStack) || 1));
  }

  /**
   * 是否可以堆叠更多物品
   * @param {number} amount - 要添加的数量
   * @returns {boolean}
   */
  canStack(amount = 1) {
    return this.quantity + amount <= this.maxStack;
  }

  /**
   * 添加物品到堆叠
   * @param {number} amount - 添加数量
   * @returns {number} 实际添加的数量
   */
  addToStack(amount) {
    const canAdd = Math.min(amount, this.maxStack - this.quantity);
    this.quantity += canAdd;
    return canAdd;
  }

  /**
   * 从堆叠中移除物品
   * @param {number} amount - 移除数量
   * @returns {number} 实际移除的数量
   */
  removeFromStack(amount) {
    const canRemove = Math.min(amount, this.quantity);
    this.quantity -= canRemove;
    return canRemove;
  }

  /**
   * 是否为空堆叠
   * @returns {boolean}
   */
  isEmpty() {
    return this.quantity <= 0;
  }

  /**
   * 是否为满堆叠
   * @returns {boolean}
   */
  isFull() {
    return this.quantity >= this.maxStack;
  }
}

/**
 * 背包组件
 */
export class InventoryComponent extends Component {
  /**
   * @param {Object} options - 背包配置
   * @param {number} options.maxSlots - 最大槽位数量
   * @param {Array} options.items - 初始物品
   */
  constructor(options = {}) {
    super('inventory');
    this.definitionResolver = typeof options.definitionResolver === 'function' ? options.definitionResolver : null;
    
    this.maxSlots = options.maxSlots || 24; // 默认24个槽位（6x4）
    this.slots = new Array(this.maxSlots).fill(null); // 槽位数组

    // 格数（2026-12-12 用户裁定「全队共用一个背包」）：可用格子的数量上限。
    // 普通背包的格数恒等于物理格数，行为不变；队伍背包的格数随在册将领增减——
    // 格数减少时已用物品保留，物理格数只保证放得下已有物品，超出格数的部分由界面标红。
    this.capacitySlots = Math.max(this.maxSlots, Math.floor(Number(options.capacitySlots) || 0));

    // 战略物资账本（不占槽位的数值资源：粮草/饷银等战略级物资按数值记账）
    this.ledger = new Map();
    
    // 物品分类过滤器
    this.filters = {
      all: () => true,
      equipment: (item) => item.type === 'equipment' || ['weapon', 'armor', 'helmet', 'boots', 'gloves', 'accessory'].includes(item.type),
      consumable: (item) => item.type === 'consumable',
      material: (item) => item.type === 'material',
      quest: (item) => item.type === 'quest'
    };
    
    this.currentFilter = 'all';
    
    // 初始化物品
    if (options.items) {
      this.loadItems(options.items);
    }
  }

  setDefinitionResolver(definitionResolver) {
    this.definitionResolver = typeof definitionResolver === 'function' ? definitionResolver : null;
    return this;
  }

  /**
   * 只扩不缩地确保背包具有至少指定数量的槽位，保留全部现有物品。
   * @param {number} minimumSlots
   * @returns {boolean} 是否扩容
   */
  ensureSlotCapacity(minimumSlots) {
    const target = Math.max(0, Math.floor(Number(minimumSlots) || 0));
    if (target <= this.maxSlots) return false;
    this.slots.push(...new Array(target - this.maxSlots).fill(null));
    this.maxSlots = target;
    this.capacitySlots = Math.max(this.capacitySlots, target);
    return true;
  }

  /**
   * 设置格数（队伍背包随在册将领增减）。只影响之后能否放入新物品：
   * 已用物品全部保留，物理格数保持在「格数」与「已用物品的最高格」中的较大者。
   * @param {number} capacitySlots - 格数
   * @returns {InventoryComponent}
   */
  setCapacitySlots(capacitySlots) {
    this.capacitySlots = Math.max(0, Math.floor(Number(capacitySlots) || 0));
    this._fitPhysicalSlots();
    return this;
  }

  /** 已用格数是否小于格数（已用格数达到格数后，不能再放入会占用新格子的物品）。 */
  hasFreeCapacity() {
    return this.getUsedSlotCount() < this.capacitySlots;
  }

  /** 是否处于超额状态（已用格数超过格数）。 */
  isOverCapacity() {
    return this.getUsedSlotCount() > this.capacitySlots;
  }

  /**
   * 为「内部搬动」（卸下装备、换装时放回旧装备等）准备空位：没有空格时在末尾补一个
   * 超出格数的格子。卸下装备不受格数限制（2026-12-12 用户裁定：超额期间只限制新增物品）。
   * @returns {boolean} 是否补了新格子
   */
  ensurePhysicalSlot() {
    if (this.slots.includes(null)) return false;
    this.slots.push(null);
    this.maxSlots = this.slots.length;
    return true;
  }

  /** 物理格数收敛到「格数」与「已用物品最高格」中的较大者：只裁掉末尾空格，不动物品。 */
  _fitPhysicalSlots() {
    let highestUsed = this.slots.length - 1;
    while (highestUsed >= 0 && !this.slots[highestUsed]) highestUsed--;
    const size = Math.max(this.capacitySlots, highestUsed + 1);
    if (size < this.slots.length) this.slots.length = size;
    else while (this.slots.length < size) this.slots.push(null);
    this.maxSlots = this.slots.length;
  }

  /** 当前容器内物品的堆叠上限（货舱可覆写放宽散装物资；默认与物品定义 maxStack 一致）。 */
  getStackLimit(item) {
    if (!item || item.instanceId) return 1;
    return Math.max(1, Math.floor(Number(item.maxStack) || 1));
  }

  /**
   * 添加物品到背包
   * @param {Object} item - 物品数据
   * @param {number} quantity - 数量
   * @param {Object} [options]
   * @param {boolean} [options.limitByCapacity=false] - 按「格数」限制（新增物品：拾取、获得等）。
   *   格数已用满时只能堆叠到已有物品上，不再占用新格子；卸下装备等内部搬动不传此项
   * @returns {number} 实际添加的数量
   */
  addItem(item, quantity = 1, { limitByCapacity = false } = {}) {
    let remainingQuantity = quantity;
    const canTakeSlot = !limitByCapacity || this.hasFreeCapacity();
    const maxStack = this.getStackLimit(item);

    // 首先尝试堆叠到现有物品
    if (maxStack > 1) {
      for (let i = 0; i < this.slots.length && remainingQuantity > 0; i++) {
        const slot = this.slots[i];
        if (slot && slot.item.id === item.id && !slot.item.instanceId && !item.instanceId) {
          slot.maxStack = maxStack;
          if (!slot.isFull()) {
            const added = slot.addToStack(remainingQuantity);
            remainingQuantity -= added;
          }
        }
      }
    }

    // 然后添加到空槽位（新增物品在格数用满后不能再占用新格子）
    if (!canTakeSlot) return quantity - remainingQuantity;
    for (let i = 0; i < this.slots.length && remainingQuantity > 0; i++) {
      if (this.slots[i] === null) {
        const stackSize = Math.min(remainingQuantity, maxStack);
        this.slots[i] = new ItemStack(item, stackSize, maxStack);
        remainingQuantity -= stackSize;
      }
    }

    return quantity - remainingQuantity;
  }

  /**
   * 移除物品
   * @param {string} itemId - 物品ID
   * @param {number} quantity - 移除数量
   * @returns {number} 实际移除的数量
   */
  removeItem(itemId, quantity = 1) {
    let remainingQuantity = quantity;
    
    for (let i = 0; i < this.slots.length && remainingQuantity > 0; i++) {
      const slot = this.slots[i];
      if (slot && slot.item.id === itemId) {
        const removed = slot.removeFromStack(remainingQuantity);
        remainingQuantity -= removed;
        
        if (slot.isEmpty()) {
          this.slots[i] = null;
        }
      }
    }
    this._fitPhysicalSlots();

    return quantity - remainingQuantity;
  }

  /**
   * 移除指定槽位的物品
   * @param {number} slotIndex - 槽位索引
   * @param {number} quantity - 移除数量
   * @returns {Object|null} 移除的物品信息
   */
  removeFromSlot(slotIndex, quantity = 1) {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return null;
    
    const slot = this.slots[slotIndex];
    if (!slot) return null;
    
    const actualQuantity = Math.min(quantity, slot.quantity);
    const removedItem = {
      item: slot.item,
      quantity: actualQuantity
    };
    
    slot.removeFromStack(actualQuantity);
    if (slot.isEmpty()) {
      this.slots[slotIndex] = null;
      this._fitPhysicalSlots();
    }

    return removedItem;
  }

  /**
   * 获取物品数量
   * @param {string} itemId - 物品ID
   * @returns {number}
   */
  getItemCount(itemId) {
    let count = 0;
    for (const slot of this.slots) {
      if (slot && slot.item.id === itemId) {
        count += slot.quantity;
      }
    }
    return count;
  }

  /**
   * 检查是否有足够的物品
   * @param {string} itemId - 物品ID
   * @param {number} quantity - 需要的数量
   * @returns {boolean}
   */
  hasItem(itemId, quantity = 1) {
    return this.getItemCount(itemId) >= quantity;
  }

  /**
   * 获取指定槽位的物品
   * @param {number} slotIndex - 槽位索引
   * @returns {ItemStack|null}
   */
  getSlot(slotIndex) {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return null;
    return this.slots[slotIndex];
  }

  /**
   * 设置槽位物品
   * @param {number} slotIndex - 槽位索引
   * @param {ItemStack|null} itemStack - 物品堆叠
   */
  setSlot(slotIndex, itemStack) {
    if (slotIndex >= 0 && slotIndex < this.slots.length) {
      this.slots[slotIndex] = itemStack;
      if (!itemStack) this._fitPhysicalSlots();
    }
  }

  /**
   * 交换两个槽位的物品
   * @param {number} fromIndex - 源槽位
   * @param {number} toIndex - 目标槽位
   * @returns {boolean} 是否成功交换
   */
  swapSlots(fromIndex, toIndex) {
    if (fromIndex < 0 || fromIndex >= this.slots.length ||
        toIndex < 0 || toIndex >= this.slots.length) {
      return false;
    }
    
    const temp = this.slots[fromIndex];
    this.slots[fromIndex] = this.slots[toIndex];
    this.slots[toIndex] = temp;
    return true;
  }

  /**
   * 移动物品到指定槽位
   * @param {number} fromIndex - 源槽位
   * @param {number} toIndex - 目标槽位
   * @param {number} quantity - 移动数量
   * @returns {boolean} 是否成功移动
   */
  moveItem(fromIndex, toIndex, quantity = null) {
    const fromSlot = this.getSlot(fromIndex);
    if (!fromSlot) return false;
    
    const toSlot = this.getSlot(toIndex);
    const moveQuantity = quantity || fromSlot.quantity;
    
    // 如果目标槽位为空
    if (!toSlot) {
      const newStack = new ItemStack(fromSlot.item, moveQuantity, this.getStackLimit(fromSlot.item));
      this.setSlot(toIndex, newStack);
      fromSlot.removeFromStack(moveQuantity);
      
      if (fromSlot.isEmpty()) {
        this.setSlot(fromIndex, null);
      }
      return true;
    }
    
    // 如果目标槽位有相同物品且可以堆叠
    toSlot.maxStack = this.getStackLimit(toSlot.item);
    if (toSlot.item.id === fromSlot.item.id && toSlot.canStack(moveQuantity)) {
      const actualMoved = toSlot.addToStack(moveQuantity);
      fromSlot.removeFromStack(actualMoved);
      
      if (fromSlot.isEmpty()) {
        this.setSlot(fromIndex, null);
      }
      return true;
    }
    
    // 否则交换位置
    return this.swapSlots(fromIndex, toIndex);
  }

  /**
   * 把物品放入指定槽位（拖拽互传的格位级事务用，2026-12-07 M4-1）：
   * 空槽新建堆叠；同类可堆叠则合并；其他情况不放入。
   * @param {number} slotIndex - 目标槽位索引
   * @param {Object} item - 物品数据
   * @param {number} quantity - 数量
   * @returns {number} 实际放入的数量
   */
  addToSlot(slotIndex, item, quantity = 1) {
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= this.slots.length) return 0;
    if (!item || !(quantity > 0)) return 0;
    const slot = this.slots[slotIndex];
    const maxStack = this.getStackLimit(item);
    if (!slot) {
      const placed = Math.min(quantity, maxStack);
      this.slots[slotIndex] = new ItemStack(item, placed, maxStack);
      return placed;
    }
    if (slot.item.id !== item.id || slot.item.instanceId || item.instanceId) return 0;
    slot.maxStack = this.getStackLimit(slot.item);
    return slot.addToStack(quantity);
  }

  /**
   * 按槽位位置导出（含空位），供格位级事务做快照——与 exportItems 不同，
   * 保留物品所在格位，回滚后不会打乱玩家整理过的背包。
   * @returns {Array<{item: Object, quantity: number}|null>}
   */
  exportSlots() {
    return this.slots.map(slot => (slot ? { item: slot.item, quantity: slot.quantity } : null));
  }

  /**
   * 按 exportSlots 的快照原位恢复（整体替换）。
   * @param {Array} snapshot - exportSlots 的返回值
   */
  restoreSlots(snapshot = []) {
    // 快照可能比当前物理格数长（超额状态下移除物品后末尾空格已裁掉）：先补齐再原位恢复
    while (this.slots.length < (snapshot || []).length) this.slots.push(null);
    this.slots.fill(null);
    (snapshot || []).forEach((entry, index) => {
      if (entry) this.addToSlot(index, entry.item, entry.quantity);
    });
    this._fitPhysicalSlots();
  }

  /**
   * 获取空槽位数量
   * @returns {number}
   */
  getEmptySlotCount() {
    return this.slots.filter(slot => slot === null).length;
  }

  /**
   * 获取已使用槽位数量
   * @returns {number}
   */
  getUsedSlotCount() {
    return this.slots.filter(slot => slot !== null).length;
  }

  /**
   * 检查背包是否已满
   * @returns {boolean}
   */
  isFull() {
    return this.getEmptySlotCount() === 0;
  }

  /**
   * 检查背包是否为空
   * @returns {boolean}
   */
  isEmpty() {
    return this.getUsedSlotCount() === 0;
  }

  /**
   * 根据当前过滤器获取物品
   * @returns {Array} 过滤后的物品列表
   */
  getFilteredItems() {
    const filter = this.filters[this.currentFilter] || this.filters.all;
    return this.slots
      .map((slot, index) => ({ slot, index }))
      .filter(({ slot }) => slot && filter(slot.item));
  }

  /**
   * 设置物品过滤器
   * @param {string} filterName - 过滤器名称
   */
  setFilter(filterName) {
    if (this.filters[filterName]) {
      this.currentFilter = filterName;
    }
  }

  /**
   * 获取所有物品（不包括空槽位）
   * @returns {Array}
   */
  getAllItems() {
    return this.slots
      .map((slot, index) => ({ slot, index }))
      .filter(({ slot }) => slot !== null);
  }

  /**
   * 使用物品
   * @param {number} slotIndex - 槽位索引
   * @param {number} quantity - 使用数量
   * @returns {Object|null} 使用的物品信息
   */
  useItem(slotIndex, quantity = 1) {
    const slot = this.getSlot(slotIndex);
    if (!slot || !slot.item.usable) return null;

    const usedItem = {
      item: slot.item,
      quantity: Math.min(quantity, slot.quantity)
    };

    slot.removeFromStack(usedItem.quantity);
    if (slot.isEmpty()) {
      this.setSlot(slotIndex, null);
    }

    return usedItem;
  }

  // ─── 战略物资账本（不占槽位的数值资源）─────────────────────────────────────

  /**
   * 读取账本物资数量
   * @param {string} itemId
   * @returns {number}
   */
  getLedgerCount(itemId) {
    return this.ledger.get(itemId) || 0;
  }

  /**
   * 账本物资入账（无上限——战略级物资不占格子）
   * @param {string} itemId
   * @param {number} quantity
   * @returns {number} 入账后的总量
   */
  addLedger(itemId, quantity) {
    const amount = Math.max(0, Math.floor(Number(quantity) || 0));
    if (!itemId || amount <= 0) return this.getLedgerCount(itemId);
    const next = this.getLedgerCount(itemId) + amount;
    this.ledger.set(itemId, next);
    return next;
  }

  /**
   * 账本物资扣账（原子：不足额整体不扣）
   * @param {string} itemId
   * @param {number} quantity
   * @returns {boolean} 是否扣账成功
   */
  removeLedger(itemId, quantity) {
    const amount = Math.max(0, Math.floor(Number(quantity) || 0));
    if (!itemId || amount <= 0) return true;
    if (this.getLedgerCount(itemId) < amount) return false;
    const next = this.getLedgerCount(itemId) - amount;
    if (next === 0) this.ledger.delete(itemId);
    else this.ledger.set(itemId, next);
    return true;
  }

  /**
   * 账本条目列表（itemId 升序稳定排序，供 UI 展示）
   * @returns {Array<{itemId:string, quantity:number}>}
   */
  getLedgerEntries() {
    return [...this.ledger.entries()]
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
      .map(([itemId, quantity]) => ({ itemId, quantity }));
  }

  /** 账本导出（存档快照；普通对象便于 JSON 序列化）。 */
  exportLedger() {
    return Object.fromEntries(this.ledger.entries());
  }

  /** 账本恢复（存档读档；整体替换）。 */
  loadLedger(source) {
    this.ledger = new Map();
    if (!source || typeof source !== 'object') return this;
    for (const [itemId, quantity] of Object.entries(source)) {
      const amount = Math.max(0, Math.floor(Number(quantity) || 0));
      if (itemId && amount > 0) this.ledger.set(itemId, amount);
    }
    return this;
  }

  /**
   * 加载物品数据
   * @param {Array} items - 物品数据数组
   */
  loadItems(items) {
    this.slots.fill(null);
    
    for (const itemData of items) {
      if (itemData?.definitionId) {
        const definition = this.definitionResolver?.(itemData.definitionId);
        if (!definition) throw new Error(`inventoryDefinitionMissing:${itemData.definitionId}`);
        const item = itemData.instanceId
          ? { ...definition, instanceId: itemData.instanceId, ...(itemData.mutable || {}) }
          : definition;
        if (item.customName) item.name = String(item.customName);
        this.addItem(item, itemData.instanceId ? 1 : itemData.quantity);
      } else if (itemData.item && itemData.quantity) {
        this.addItem(itemData.item, itemData.quantity);
      }
    }
    this._fitPhysicalSlots();
  }

  /** 正式快照只导出稳定定义/实例引用、数量与最小 mutable state。 */
  exportRuntimeStates() {
    return this.slots.filter(Boolean).map(slot => {
      const definitionId = slot.item.definitionId || slot.item.id;
      if (!slot.item.instanceId) return { definitionId, quantity: slot.quantity };
      const mutable = {};
      for (const key of ['durability', 'binding', 'charges', 'container', 'customName', 'bannerTier']) {
        if (slot.item[key] !== undefined) mutable[key] = structuredClone(slot.item[key]);
      }
      return { definitionId, instanceId: slot.item.instanceId, mutable };
    });
  }

  /**
   * 导出背包数据
   * @returns {Array} 背包数据
   */
  exportItems() {
    return this.slots
      .filter(slot => slot !== null)
      .map(slot => ({
        item: slot.item,
        quantity: slot.quantity
      }));
  }

  /**
   * 清空背包
   */
  clear() {
    this.slots.fill(null);
  }

  /**
   * 整理背包（合并相同物品）
   */
  organize() {
    const items = this.exportItems();
    this.clear();
    
    for (const itemData of items) {
      this.addItem(itemData.item, itemData.quantity);
    }
    this._fitPhysicalSlots();
  }
}