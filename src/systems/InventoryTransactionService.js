/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

let nextInventoryId = 1;

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

function itemKey(item) {
  return `${item?.id || ''}:${item?.instanceId || ''}`;
}

function isCompatible(stack, item) {
  if (!stack?.item || stack.item.id !== item?.id) return false;
  const left = stack.item.instanceId || '';
  const right = item.instanceId || '';
  return left === right && !left;
}

function cloneItem(item) {
  if (!item || typeof item !== 'object') return item;
  if (typeof structuredClone === 'function') return structuredClone(item);
  return JSON.parse(JSON.stringify(item));
}

function snapshotInventory(inventory) {
  return inventory.slots
    .filter(Boolean)
    .map(stack => ({ item: cloneItem(stack.item), quantity: stack.quantity }));
}

function restoreInventory(inventory, snapshot) {
  inventory.loadItems(snapshot);
}

function isResourceItem(item) {
  return item?.type === 'material' || item?.type === 'resource';
}

/**
 * 对 InventoryComponent 提供预检、原子提交与 operationId 幂等。
 * 事务使用组件公开 API，并在任一步数量不符时恢复提交前快照。
 */
export class InventoryTransactionService {
  constructor({ effectResolver = null, getEntityId = null, baseResourceCapacity = 120 } = {}) {
    this.results = new Map();
    this.inventoryIds = new WeakMap();
    this.configureEffects({ effectResolver, getEntityId, baseResourceCapacity });
  }

  /** 运行时可在 GameLoader 完成后注入共享 EffectResolver。 */
  configureEffects({ effectResolver = null, getEntityId = null, baseResourceCapacity = this.baseResourceCapacity } = {}) {
    this.effectResolver = effectResolver || null;
    this.getEntityId = typeof getEntityId === 'function' ? getEntityId : () => null;
    const capacity = Math.floor(Number(baseResourceCapacity));
    this.baseResourceCapacity = Number.isFinite(capacity) && capacity >= 0 ? capacity : 120;
    return this;
  }

  _resourceCapacity(inventory) {
    if (!this.effectResolver) return Infinity;
    const entityId = this.getEntityId(inventory);
    if (!entityId) return Infinity;
    const resolved = this.effectResolver.getValue(entityId, 'resourceCapacity', this.baseResourceCapacity, { inventory });
    return Math.max(0, Math.floor(Number(resolved) || 0));
  }

  _resourceCount(inventory) {
    return (inventory?.slots || []).reduce((sum, stack) => (
      stack && isResourceItem(stack.item) ? sum + Math.max(0, Math.floor(Number(stack.quantity) || 0)) : sum
    ), 0);
  }

  _resourceAvailable(inventory, item) {
    if (!isResourceItem(item)) return Infinity;
    return Math.max(0, this._resourceCapacity(inventory) - this._resourceCount(inventory));
  }

  /**
   * 能否再占用一个新格子（2026-12-12 用户裁定「全队共用一个背包」）：背包配置了格数且已用
   * 格数达到格数后，不能再放入会占用新格子的新增物品（队伍 backpack 格数随在册将领减少时，
   * 已有物品保留）。卸下装备、换装放回等内部搬动由调用方传 internal 放行。
   * 未提供格数或已用格数接口的容器（如货运舱）不受限制。
   */
  _canTakeSlot(inventory, { internal = false } = {}) {
    if (internal || !Number.isFinite(inventory?.capacitySlots)) return true;
    const used = inventory.getUsedSlotCount?.();
    return !Number.isFinite(used) || used < inventory.capacitySlots;
  }

  previewAdd(inventory, item, quantity = 1, { internal = false } = {}) {
    const requested = positiveInteger(quantity);
    if (!inventory || !item?.id || requested === 0) {
      return { requested, accepted: 0, remainder: requested, reason: 'invalidInput' };
    }
    const maxStack = this.maxStackIn(inventory, item);
    // 格数用满后空格不再接收新增物品；仍可堆叠到已有物品上
    const takeSlot = this._canTakeSlot(inventory, { internal });
    let capacity = 0;
    for (const stack of inventory.slots || []) {
      if (!stack) capacity += takeSlot ? maxStack : 0;
      else if (isCompatible(stack, item)) capacity += Math.max(0, maxStack - stack.quantity);
    }
    const slotAccepted = Math.min(requested, capacity);
    const accepted = Math.min(slotAccepted, this._resourceAvailable(inventory, item));
    const reason = accepted
      ? null
      : (slotAccepted > 0 && isResourceItem(item) ? 'resourceCapacityFull' : 'inventoryFull');
    return { requested, accepted, remainder: requested - accepted, reason };
  }

  previewRemove(inventory, itemId, quantity = 1, slotIndex = null) {
    const requested = positiveInteger(quantity);
    // 指定来源格（装备拖拽）时只计算该格数量，不能用全背包同名物品兜底。
    const available = Number.isInteger(slotIndex)
      ? (inventory?.slots?.[slotIndex]?.item?.id === itemId
        ? (Number(inventory.slots[slotIndex].quantity) || 0) : 0)
      : (inventory?.getItemCount?.(itemId) || 0);
    const accepted = Math.min(requested, available);
    return { requested, accepted, remainder: requested - accepted, reason: accepted ? null : 'itemMissing' };
  }

  previewTransfer(source, target, item, quantity = 1) {
    const remove = this.previewRemove(source, item?.id, quantity);
    const add = this.previewAdd(target, item, remove.accepted);
    const accepted = Math.min(remove.accepted, add.accepted);
    return { requested: remove.requested, accepted, remainder: remove.requested - accepted, reason: accepted ? null : (remove.reason || add.reason) };
  }

  maxStackOf(item) {
    return item?.instanceId ? 1 : Math.max(1, positiveInteger(item?.maxStack) || 1);
  }

  /** 容器内实际堆叠上限：优先读容器 getStackLimit（如货舱散装粮放宽），缺省用物品定义 maxStack。 */
  maxStackIn(inventory, item) {
    if (item?.instanceId) return 1;
    if (typeof inventory?.getStackLimit === 'function') {
      return Math.max(1, Math.floor(Number(inventory.getStackLimit(item)) || 1));
    }
    return this.maxStackOf(item);
  }

  /**
   * 格位级放入预检（拖拽互传 M4-1，2026-12-07）：目标格为空或同类可堆叠时能放多少。
   * 资源类物品跨背包放入时受目标背包的资源容量约束。
   */
  previewAddToSlot(inventory, slotIndex, item, quantity = 1) {
    const requested = positiveInteger(quantity);
    if (!inventory || !item?.id || requested === 0 || !Number.isInteger(slotIndex)) {
      return { requested, accepted: 0, remainder: requested, reason: 'invalidInput' };
    }
    const slot = inventory.slots?.[slotIndex];
    const maxStack = this.maxStackIn(inventory, item);
    let capacity = 0;
    let blockedReason = 'invalidSlot';
    if (slot === undefined) capacity = 0;
    else if (!slot) { capacity = maxStack; blockedReason = 'resourceCapacityFull'; }
    else if (isCompatible(slot, item)) { capacity = Math.max(0, maxStack - slot.quantity); blockedReason = 'slotFull'; }
    else blockedReason = 'slotOccupied';
    const slotAccepted = Math.min(requested, capacity);
    const accepted = Math.min(slotAccepted, this._resourceAvailable(inventory, item));
    return {
      requested, accepted, remainder: requested - accepted,
      reason: accepted ? null : blockedReason
    };
  }

  /**
   * 格位级移动预检（拖拽互传 M4-1）：source 的 fromIndex 格 → target 的 toIndex 格。
   * 目标格为空=放置（place）、同类可堆叠=合并（merge，放不下的留在原格）、
   * 不同物品=整组互换（swap，可跨背包）。
   */
  previewMoveToSlot(source, target, item, quantity, fromIndex, toIndex) {
    const requested = positiveInteger(quantity);
    const invalid = reason => ({ valid: false, requested, accepted: 0, remainder: requested, reason, mode: null });
    if (!source || !target || !item?.id || requested === 0
      || !Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return invalid('invalidInput');
    const fromStack = source.slots?.[fromIndex];
    if (!isCompatible(fromStack, item)) return invalid('itemMissing');
    if (fromStack.quantity < requested) return invalid('insufficientItems');
    const toStack = target.slots?.[toIndex];
    if (toStack === undefined) return invalid('invalidSlot');
    let mode;
    let accepted;
    if (!toStack) {
      mode = 'place';
      accepted = Math.min(requested, this.maxStackIn(target, item));
    } else if (isCompatible(toStack, item)) {
      mode = 'merge';
      accepted = Math.min(requested, Math.max(0, this.maxStackIn(target, item) - toStack.quantity));
    } else {
      // 互换只能整组进行：部分数量无法与另一组物品对调
      if (requested !== fromStack.quantity) return invalid('partialSwapRejected');
      mode = 'swap';
      accepted = requested;
    }
    // 跨背包放入等于目标背包新增物品：格数用满后不能再放入；互换是一出一进，不受限
    if (source !== target && mode !== 'swap' && !this._canTakeSlot(target)) {
      return { ...invalid('inventoryFull'), mode };
    }
    // 跨背包时资源类物品受目标背包资源容量约束；互换时被换出的同类资源腾出的容量可用
    if (source !== target && isResourceItem(item)) {
      const outgoing = mode === 'swap' && isResourceItem(toStack.item) ? toStack.quantity : 0;
      accepted = Math.min(accepted, this._resourceAvailable(target, item) + outgoing);
      if (accepted === 0) return { ...invalid('resourceCapacityFull'), mode };
    }
    return { valid: true, requested, accepted, remainder: requested - accepted, reason: null, mode };
  }

  /** 格位级快照：保留槽位位置（回滚后不乱位）。 */
  _snapshotSlots(inventory) {
    return inventory.exportSlots().map(entry => (entry ? { item: cloneItem(entry.item), quantity: entry.quantity } : null));
  }

  _restoreSlots(inventory, snapshot) {
    inventory.restoreSlots(snapshot.map(entry => (entry ? { item: cloneItem(entry.item), quantity: entry.quantity } : null)));
  }

  /** 在不修改库存的影子槽位上预演一组入库，避免多个条目争用同一空槽。 */
  previewBatchAdd(inventory, entries = [], { internal = false } = {}) {
    if (!inventory || !Array.isArray(entries) || entries.length === 0) {
      return { valid: false, requested: 0, accepted: 0, remainder: 0, reason: 'invalidInput', entries: [] };
    }

    const occupiedInstanceIds = new Set((inventory.slots || [])
      .map(stack => typeof stack?.item?.instanceId === 'string' ? stack.item.instanceId.trim() : '')
      .filter(Boolean));
    const normalized = entries.map(entry => {
      const item = entry?.item;
      const requested = positiveInteger(entry?.quantity);
      const declaresInstanceId = item?.instanceId !== undefined
        && item?.instanceId !== null && item?.instanceId !== '';
      const instanceId = typeof item?.instanceId === 'string' ? item.instanceId.trim() : '';
      let reason = null;
      if (!item?.id || requested === 0 || (declaresInstanceId && !instanceId)) reason = 'invalidInput';
      else if (instanceId && requested !== 1) reason = 'invalidInstanceQuantity';
      else if (instanceId && occupiedInstanceIds.has(instanceId)) reason = 'duplicateInstanceId';
      if (!reason && instanceId) occupiedInstanceIds.add(instanceId);
      return { item, requested, instanceId, reason };
    });
    const requested = normalized.reduce((sum, entry) => sum + entry.requested, 0);
    const invalid = normalized.find(entry => entry.reason);
    if (invalid) {
      return {
        valid: false,
        requested,
        accepted: 0,
        remainder: requested,
        reason: invalid.reason,
        entries: normalized.map(entry => ({
          item: entry.item,
          requested: entry.requested,
          accepted: 0,
          remainder: entry.requested,
          reason: entry.reason || invalid.reason
        }))
      };
    }

    const shadow = (inventory.slots || []).map(stack => stack
      ? { item: cloneItem(stack.item), quantity: stack.quantity }
      : null);
    let resourceRemaining = Math.max(0, this._resourceCapacity(inventory) - this._resourceCount(inventory));
    // 格数用满后空格不再接收新增物品；仍可堆叠到已有物品上
    const takeSlot = this._canTakeSlot(inventory, { internal });
    const results = [];
    for (const entry of normalized) {
      const { item } = entry;
      const maxStack = this.maxStackIn(inventory, item);
      const capacityRequest = isResourceItem(item)
        ? Math.min(entry.requested, resourceRemaining)
        : entry.requested;
      let remaining = capacityRequest;
      for (const stack of shadow) {
        if (remaining <= 0) break;
        if (!isCompatible(stack, item)) continue;
        const added = Math.min(remaining, Math.max(0, maxStack - stack.quantity));
        stack.quantity += added;
        remaining -= added;
      }
      if (takeSlot) {
        for (let index = 0; index < shadow.length && remaining > 0; index++) {
          if (shadow[index]) continue;
          const added = Math.min(remaining, maxStack);
          shadow[index] = { item: cloneItem(item), quantity: added };
          remaining -= added;
        }
      }
      const accepted = capacityRequest - remaining;
      if (isResourceItem(item)) resourceRemaining = Math.max(0, resourceRemaining - accepted);
      const blockedByResourceCapacity = isResourceItem(item) && capacityRequest === 0;
      results.push({ item, requested: entry.requested, accepted, remainder: entry.requested - accepted,
        reason: accepted === 0 ? (blockedByResourceCapacity ? 'resourceCapacityFull' : 'inventoryFull') : null });
    }
    const accepted = results.reduce((sum, result) => sum + result.accepted, 0);
    return { valid: true, requested, accepted, remainder: requested - accepted,
      reason: accepted ? null : (results.find(result => result.reason)?.reason || 'inventoryFull'), entries: results };
  }

  /** 外层复合事务回滚后释放 operationId，允许完整事务安全重试。 */
  forgetOperation(operationId) {
    return typeof operationId === 'string' && operationId ? this.results.delete(operationId) : false;
  }

  commit(operation = {}) {
    const fingerprint = this._fingerprint(operation);
    if (operation.operationId && this.results.has(operation.operationId)) {
      const previous = this.results.get(operation.operationId);
      return previous.fingerprint === fingerprint
        ? { ...previous.result, idempotent: true }
        : { ok: false, code: 'operationIdConflict', operationId: operation.operationId };
    }

    let result;
    if (operation.type === 'add') result = this._commitAdd(operation);
    else if (operation.type === 'remove') result = this._commitRemove(operation);
    else if (operation.type === 'transfer') result = this._commitTransfer(operation);
    else if (operation.type === 'batchAdd') result = this._commitBatchAdd(operation);
    else if (operation.type === 'batchRemove') result = this._commitBatchRemove(operation);
    else if (operation.type === 'batchExchange') result = this._commitBatchExchange(operation);
    else if (operation.type === 'addToSlot') result = this._commitAddToSlot(operation);
    else if (operation.type === 'moveToSlot') result = this._commitMoveToSlot(operation);
    else if (operation.type === 'ledgerAdd') result = this._commitLedgerAdd(operation);
    else if (operation.type === 'ledgerRemove') result = this._commitLedgerRemove(operation);
    else result = { ok: false, code: 'unsupportedOperation', accepted: 0 };

    if (operation.operationId) this.results.set(operation.operationId, { fingerprint, result: { ...result } });
    return result;
  }

  /** internal=true 表示内部搬动（卸下装备、换装放回、旧随身包并入等），不受格数限制。 */
  _commitAdd({ inventory, item, quantity = 1, allowPartial = true, internal = false } = {}) {
    const preview = this.previewAdd(inventory, item, quantity, { internal });
    if (preview.accepted === 0 || (!allowPartial && preview.remainder > 0)) {
      return { ok: false, code: preview.reason || 'insufficientCapacity', ...preview };
    }
    const before = snapshotInventory(inventory);
    const accepted = inventory.addItem(item, preview.accepted);
    if (accepted !== preview.accepted) {
      restoreInventory(inventory, before);
      return { ok: false, code: 'commitMismatch', requested: preview.requested, accepted: 0, remainder: preview.requested };
    }
    return { ok: true, code: null, requested: preview.requested, accepted, remainder: preview.requested - accepted };
  }

  _commitRemove({ inventory, itemId, quantity = 1, allowPartial = false, slotIndex = null } = {}) {
    const preview = this.previewRemove(inventory, itemId, quantity, slotIndex);
    if (preview.accepted === 0 || (!allowPartial && preview.remainder > 0)) {
      return { ok: false, code: preview.reason || 'insufficientItems', ...preview };
    }
    // 来源格移除用槽位快照，避免 removeItem 全背包扫描误删其他同名格。
    if (Number.isInteger(slotIndex) && typeof inventory.removeFromSlot === 'function') {
      const before = this._snapshotSlots(inventory);
      const removed = inventory.removeFromSlot(slotIndex, preview.accepted);
      if (!removed || removed.quantity !== preview.accepted) {
        this._restoreSlots(inventory, before);
        return { ok: false, code: 'commitMismatch', requested: preview.requested, accepted: 0, remainder: preview.requested };
      }
      return { ok: true, code: null, requested: preview.requested, accepted: removed.quantity, remainder: preview.requested - removed.quantity };
    }
    const before = snapshotInventory(inventory);
    const accepted = inventory.removeItem(itemId, preview.accepted);
    if (accepted !== preview.accepted) {
      restoreInventory(inventory, before);
      return { ok: false, code: 'commitMismatch', requested: preview.requested, accepted: 0, remainder: preview.requested };
    }
    return { ok: true, code: null, requested: preview.requested, accepted, remainder: preview.requested - accepted };
  }

  _commitTransfer({ source, target, item, quantity = 1, allowPartial = true } = {}) {
    const preview = this.previewTransfer(source, target, item, quantity);
    if (preview.accepted === 0 || (!allowPartial && preview.remainder > 0)) {
      return { ok: false, code: preview.reason || 'transferRejected', ...preview };
    }
    const sourceBefore = snapshotInventory(source);
    const targetBefore = snapshotInventory(target);
    const removed = source.removeItem(item.id, preview.accepted);
    const added = removed === preview.accepted ? target.addItem(item, removed) : 0;
    if (removed !== preview.accepted || added !== preview.accepted) {
      restoreInventory(source, sourceBefore);
      restoreInventory(target, targetBefore);
      return { ok: false, code: 'commitMismatch', requested: preview.requested, accepted: 0, remainder: preview.requested };
    }
    return { ok: true, code: null, requested: preview.requested, accepted: added, remainder: preview.requested - added };
  }

  _commitBatchAdd({ inventory, entries = [], allowPartial = false, internal = false } = {}) {
    const preview = this.previewBatchAdd(inventory, entries, { internal });
    // allowPartial：尽力放入、放不下的丢弃，容量不足（含满到 0 件）不算失败；条目本身非法仍然失败。
    if (!preview.valid || (!allowPartial && (preview.accepted === 0 || preview.remainder > 0))) {
      return { ok: false, code: preview.reason || 'insufficientCapacity', ...preview };
    }
    const before = snapshotInventory(inventory);
    const committed = [];
    for (const entry of preview.entries) {
      const quantity = allowPartial ? entry.accepted : entry.requested;
      if (quantity <= 0) continue;
      const accepted = inventory.addItem(entry.item, quantity);
      if (accepted !== quantity) {
        restoreInventory(inventory, before);
        return { ok: false, code: 'commitMismatch', requested: preview.requested,
          accepted: 0, remainder: preview.requested, entries: [] };
      }
      committed.push({ item: entry.item, requested: entry.requested, accepted, remainder: entry.requested - accepted });
    }
    const accepted = committed.reduce((sum, entry) => sum + entry.accepted, 0);
    return { ok: true, code: null, requested: preview.requested, accepted,
      remainder: preview.requested - accepted, entries: committed };
  }

  _commitBatchRemove({ inventory, entries = [] } = {}) {
    if (!inventory || !Array.isArray(entries) || entries.length === 0) {
      return { ok: false, code: 'invalidInput', accepted: 0, entries: [] };
    }
    const totals = new Map();
    for (const entry of entries) {
      const quantity = positiveInteger(entry?.quantity);
      if (!entry?.itemId || quantity === 0) continue;
      totals.set(entry.itemId, (totals.get(entry.itemId) || 0) + quantity);
    }
    const normalized = [...totals].map(([itemId, quantity]) => ({ itemId, quantity }));
    if (normalized.length === 0) return { ok: false, code: 'invalidInput', accepted: 0, entries: [] };
    for (const entry of normalized) {
      if (this.previewRemove(inventory, entry.itemId, entry.quantity).remainder > 0) {
        return { ok: false, code: 'insufficientItems', accepted: 0, entries: normalized };
      }
    }
    const before = snapshotInventory(inventory);
    const removed = [];
    for (const entry of normalized) {
      const accepted = inventory.removeItem(entry.itemId, entry.quantity);
      if (accepted !== entry.quantity) {
        restoreInventory(inventory, before);
        return { ok: false, code: 'commitMismatch', accepted: 0, entries: [] };
      }
      removed.push({ ...entry, accepted });
    }
    return {
      ok: true, code: null,
      accepted: removed.reduce((sum, entry) => sum + entry.accepted, 0),
      entries: removed
    };
  }

  /** 战略物资入账（不占槽位的账本资源；无容量上限）。 */
  /** 格位级放入（拖拽互传 M4-1）：装备槽物品落到背包指定格。默认必须整份放入。 */
  _commitAddToSlot({ inventory, slotIndex, item, quantity = 1, allowPartial = false } = {}) {
    const preview = this.previewAddToSlot(inventory, slotIndex, item, quantity);
    if (preview.accepted === 0 || (!allowPartial && preview.remainder > 0)) {
      return { ok: false, code: preview.reason || 'insufficientCapacity', ...preview };
    }
    const before = this._snapshotSlots(inventory);
    const accepted = inventory.addToSlot(slotIndex, item, preview.accepted);
    if (accepted !== preview.accepted) {
      this._restoreSlots(inventory, before);
      return { ok: false, code: 'commitMismatch', requested: preview.requested, accepted: 0, remainder: preview.requested };
    }
    return { ok: true, code: null, requested: preview.requested, accepted, remainder: preview.requested - accepted };
  }

  /** 格位级移动（拖拽互传 M4-1）：预检决定放置/合并/互换，提交结果与预检不符即原位回滚。 */
  _commitMoveToSlot({ source, target, item, quantity = 1, fromIndex, toIndex } = {}) {
    const preview = this.previewMoveToSlot(source, target, item, quantity, fromIndex, toIndex);
    if (preview.accepted === 0) return { ok: false, code: preview.reason || 'moveToSlotRejected', ...preview };
    const sameInventory = source === target;
    const sourceBefore = this._snapshotSlots(source);
    const targetBefore = sameInventory ? null : this._snapshotSlots(target);
    try {
      if (preview.mode === 'swap') {
        const fromStack = source.slots[fromIndex];
        const toStack = target.slots[toIndex];
        if (sameInventory) {
          if (!source.swapSlots(fromIndex, toIndex)) throw new Error('swapFailed');
        } else {
          source.setSlot(fromIndex, toStack);
          target.setSlot(toIndex, fromStack);
        }
        if (source.slots[fromIndex] !== toStack || target.slots[toIndex] !== fromStack) throw new Error('swapFailed');
      } else {
        const moved = source.removeFromSlot(fromIndex, preview.accepted);
        if (!moved || moved.quantity !== preview.accepted) throw new Error('removeCommitMismatch');
        if (target.addToSlot(toIndex, moved.item, moved.quantity) !== preview.accepted) throw new Error('addCommitMismatch');
      }
      return {
        ok: true, code: null, mode: preview.mode, requested: preview.requested,
        accepted: preview.accepted, remainder: preview.requested - preview.accepted
      };
    } catch (error) {
      this._restoreSlots(source, sourceBefore);
      if (targetBefore) this._restoreSlots(target, targetBefore);
      return { ok: false, code: 'commitMismatch', requested: preview.requested, accepted: 0, remainder: preview.requested };
    }
  }

  _commitLedgerAdd({ inventory, entries = [] } = {}) {
    if (!inventory || !Array.isArray(entries) || entries.length === 0
      || typeof inventory.addLedger !== 'function') {
      return { ok: false, code: 'invalidInput', accepted: 0, entries: [] };
    }
    const committed = [];
    for (const entry of entries) {
      const quantity = positiveInteger(entry?.quantity);
      if (!entry?.itemId || quantity === 0) continue;
      const total = inventory.addLedger(entry.itemId, quantity);
      committed.push({ itemId: entry.itemId, quantity, accepted: quantity, total });
    }
    if (committed.length === 0) return { ok: false, code: 'invalidInput', accepted: 0, entries: [] };
    return {
      ok: true, code: null,
      accepted: committed.reduce((sum, entry) => sum + entry.accepted, 0),
      entries: committed
    };
  }

  /** 战略物资扣账（原子：任一条目不足额整体不扣）。 */
  _commitLedgerRemove({ inventory, entries = [] } = {}) {
    if (!inventory || !Array.isArray(entries) || entries.length === 0
      || typeof inventory.removeLedger !== 'function') {
      return { ok: false, code: 'invalidInput', accepted: 0, entries: [] };
    }
    const totals = new Map();
    for (const entry of entries) {
      const quantity = positiveInteger(entry?.quantity);
      if (!entry?.itemId || quantity === 0) continue;
      totals.set(entry.itemId, (totals.get(entry.itemId) || 0) + quantity);
    }
    const normalized = [...totals].map(([itemId, quantity]) => ({ itemId, quantity }));
    if (normalized.length === 0) return { ok: false, code: 'invalidInput', accepted: 0, entries: [] };
    for (const entry of normalized) {
      if ((inventory.getLedgerCount?.(entry.itemId) || 0) < entry.quantity) {
        return { ok: false, code: 'insufficientLedger', accepted: 0, entries: normalized };
      }
    }
    const removed = [];
    for (const entry of normalized) {
      if (inventory.removeLedger(entry.itemId, entry.quantity) !== true) {
        return { ok: false, code: 'commitMismatch', accepted: 0, entries: [] };
      }
      removed.push({ ...entry, accepted: entry.quantity });
    }
    return {
      ok: true, code: null,
      accepted: removed.reduce((sum, entry) => sum + entry.accepted, 0),
      entries: removed
    };
  }

  _commitBatchExchange({ inventory, removeEntries = [], addEntries = [] } = {}) {    if (!inventory || !Array.isArray(removeEntries) || !Array.isArray(addEntries)
      || removeEntries.length === 0 || addEntries.length === 0) {
      return { ok: false, code: 'invalidInput', accepted: 0 };
    }
    const removals = removeEntries
      .map(entry => ({ itemId: entry?.itemId, quantity: positiveInteger(entry?.quantity) }))
      .filter(entry => entry.itemId && entry.quantity > 0);
    const additions = addEntries
      .map(entry => ({ item: entry?.item, quantity: positiveInteger(entry?.quantity) }))
      .filter(entry => entry.item?.id && entry.quantity > 0);
    if (removals.length === 0 || additions.length === 0) {
      return { ok: false, code: 'invalidInput', accepted: 0 };
    }
    for (const entry of removals) {
      if (this.previewRemove(inventory, entry.itemId, entry.quantity).remainder > 0) {
        return { ok: false, code: 'insufficientItems', accepted: 0, removeEntries: removals };
      }
    }

    const before = snapshotInventory(inventory);
    try {
      for (const entry of removals) {
        if (inventory.removeItem(entry.itemId, entry.quantity) !== entry.quantity) {
          throw Object.assign(new Error('removeCommitMismatch'), { code: 'commitMismatch' });
        }
      }
      const preview = this.previewBatchAdd(inventory, additions);
      if (preview.remainder > 0) {
        throw Object.assign(new Error('insufficientCapacity'), { code: preview.reason || 'insufficientCapacity' });
      }
      for (const entry of additions) {
        if (inventory.addItem(entry.item, entry.quantity) !== entry.quantity) {
          throw Object.assign(new Error('addCommitMismatch'), { code: 'commitMismatch' });
        }
      }
      return {
        ok: true,
        code: null,
        accepted: additions.reduce((sum, entry) => sum + entry.quantity, 0),
        removed: removals,
        added: additions.map(entry => ({ itemId: entry.item.id, quantity: entry.quantity }))
      };
    } catch (error) {
      restoreInventory(inventory, before);
      return { ok: false, code: error.code || 'commitMismatch', accepted: 0 };
    }
  }

  _inventoryId(inventory) {
    if (!inventory || typeof inventory !== 'object') return 'none';
    if (!this.inventoryIds.has(inventory)) this.inventoryIds.set(inventory, `inventory-${nextInventoryId++}`);
    return this.inventoryIds.get(inventory);
  }

  _fingerprint(operation) {
    return JSON.stringify({
      type: operation.type || '', source: this._inventoryId(operation.source),
      target: this._inventoryId(operation.target), inventory: this._inventoryId(operation.inventory),
      item: itemKey(operation.item || { id: operation.itemId }), quantity: positiveInteger(operation.quantity),
      entries: Array.isArray(operation.entries)
        ? operation.entries.map(entry => ({
          item: itemKey(entry?.item || { id: entry?.itemId }),
          quantity: positiveInteger(entry?.quantity)
        }))
        : [],
      removeEntries: Array.isArray(operation.removeEntries)
        ? operation.removeEntries.map(entry => ({ itemId: entry?.itemId, quantity: positiveInteger(entry?.quantity) }))
        : [],
      addEntries: Array.isArray(operation.addEntries)
        ? operation.addEntries.map(entry => ({ item: itemKey(entry?.item), quantity: positiveInteger(entry?.quantity) }))
        : [],
      allowPartial: operation.allowPartial !== false,
      // 格位级操作：同一 operationId 下槽位不同即为不同操作
      slots: [operation.fromIndex ?? null, operation.toIndex ?? null, operation.slotIndex ?? null]
    });
  }
}

export default InventoryTransactionService;