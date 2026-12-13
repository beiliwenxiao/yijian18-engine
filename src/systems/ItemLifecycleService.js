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

import { LootResolver } from './resolvers/LootResolver.js';
import { SceneEquipmentFlow } from '../core/scene/SceneEquipmentFlow.js';
import { TOOL_SLOT_BY_TYPE } from '../ecs/components/EquipmentComponent.js';
import { normalizeCapabilities } from './items/CapabilityStrategyRegistry.js';

export const ITEM_LIFECYCLE_COMMANDS = Object.freeze({
  PICKUP: 'item.pickup',
  USE: 'item.use',
  DROP: 'item.drop',
  EQUIP: 'item.equip',
  UNEQUIP: 'item.unequip',
  TRANSFER: 'item.transfer',
  MOVE_TO_SLOT: 'item.moveToSlot',
  DEATH_DROP: 'item.deathDrop'
});

const clone = value => value == null ? value : (typeof structuredClone === 'function'
  ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
const quantityOf = value => Math.max(0, Math.floor(Number(value) || 0));
const mutableStateOf = item => {
  const mutable = {};
  for (const key of ['durability', 'binding', 'charges', 'container']) {
    if (item?.[key] !== undefined) mutable[key] = clone(item[key]);
  }
  return mutable;
};
const rejected = (command, code, error = null) => ({
  ok: false, operationId: command.operationId, status: 'rejected', committed: false,
  code, stateId: null, stateRevision: null, eventFrom: null, eventTo: null,
  value: null, error: error || { message: code }
});

function inventorySnapshot(inventory) {
  return clone(inventory?.exportItems?.() || []);
}

function restoreInventory(inventory, snapshot) {
  inventory?.loadItems?.(clone(snapshot || []));
}

function equipmentSnapshot(equipment) {
  return clone(equipment?.exportRuntimeState?.() || equipment?.exportEquipment?.() || {});
}

function restoreEquipment(equipment, snapshot) {
  if (!equipment?.slots) return;
  for (const slot of Object.keys(equipment.slots)) equipment.slots[slot] = null;
  equipment.loadEquipment?.(clone(snapshot || {}));
  equipment.recalculateBonusStats?.();
}

function actorSnapshot(actor) {
  const stats = actor?.getComponent?.('stats');
  const transform = actor?.getComponent?.('transform');
  return {
    stats: stats ? clone(Object.fromEntries(Object.entries(stats).filter(([, value]) => (
      value == null || ['string', 'number', 'boolean'].includes(typeof value)
      || Array.isArray(value) || value?.constructor === Object
    )))) : null,
    transform: transform ? {
      position: clone(transform.position), rotation: transform.rotation, scale: clone(transform.scale), floorId: transform.floorId
    } : null
  };
}

function restoreActor(actor, snapshot) {
  const stats = actor?.getComponent?.('stats');
  const transform = actor?.getComponent?.('transform');
  if (stats && snapshot?.stats) Object.assign(stats, clone(snapshot.stats));
  if (transform && snapshot?.transform) {
    Object.assign(transform.position, clone(snapshot.transform.position));
    transform.rotation = snapshot.transform.rotation;
    if (snapshot.transform.scale) Object.assign(transform.scale, clone(snapshot.transform.scale));
    transform.floorId = snapshot.transform.floorId;
  }
}

/** pickup/use/drop/equip/unequip/transfer/death-drop 的唯一普通 command handler。 */
export class ItemLifecycleService {
  constructor(config = {}) {
    if (!config.inventoryTransactions) throw new TypeError('ItemLifecycleService requires inventoryTransactions');
    if (!config.equipmentSystem) throw new TypeError('ItemLifecycleService requires EquipmentSystem');
    this.inventoryTransactions = config.inventoryTransactions;
    this.equipmentSystem = config.equipmentSystem;
    this.effectResolver = config.effectResolver || null;
    this.lootResolver = config.lootResolver || LootResolver;
    this.resolveActor = config.resolveActor || (() => null);
    this.resolveInventory = config.resolveInventory || (() => null);
    this.resolveWorldItem = config.resolveWorldItem || (() => null);
    this.resolveDefinition = config.resolveDefinition || (() => null);
    this.createGroundDrop = config.createGroundDrop || (() => null);
    this.addWorldEntity = config.addWorldEntity || (() => false);
    this.removeWorldEntity = config.removeWorldEntity || (() => false);
    this.createCheckpoint = config.createCheckpoint || (async () => ({ ok: true, skipped: true }));
    this.playerDefeatService = config.playerDefeatService || null;
    this.canUseItem = typeof config.canUseItem === 'function' ? config.canUseItem : () => true;
    this.onEquipmentChanged = config.onEquipmentChanged || (() => {});
    this.onEquipmentChanged = config.onEquipmentChanged || (() => {});
    this.onItemUsed = config.onItemUsed || (() => {});
    this.onItemGained = config.onItemGained || (() => {});
    this.stateType = 'itemLifecycle';
    this.stateId = command => `item-lifecycle:${command.actorId}`;
  }

  async execute(command, context) {
    const actor = this.resolveActor(command.actorId, command);
    if (!actor) return rejected(command, 'actorMissing');
    let prepared;
    try { prepared = this._prepare(command, actor, context); }
    catch (error) { return rejected(command, error.code || 'validationFailed', { message: error.message }); }
    if (!prepared?.ok) return rejected(command, prepared?.code || 'validationFailed', prepared?.error);

    let committed;
    try { committed = await prepared.commit(); }
    catch (error) { committed = { ok: false, code: 'commitFailed', error }; }
    if (!committed?.ok) {
      await prepared.rollback?.();
      this._forget(prepared.transactionIds);
      return rejected(command, committed?.code || 'commitFailed', {
        message: committed?.error?.message || committed?.message || committed?.code || 'commitFailed'
      });
    }

    const checkpoint = await this._checkpoint(command, committed.value);
    if (!checkpoint.ok) {
      await prepared.rollback?.();
      this._forget(prepared.transactionIds);
      return rejected(command, checkpoint.code, { message: checkpoint.message || checkpoint.code });
    }

    const revision = context.commitStateRevision(context.preparedStateRevision);
    if (!revision.ok) {
      await prepared.rollback?.();
      this._forget(prepared.transactionIds);
      return rejected(command, revision.code);
    }

    // 装备反馈可能同步触发内容逻辑；只能在 authority 校验、事件发布和账本封账后执行。
    const postCommit = typeof committed.finalize === 'function'
      ? () => committed.finalize()
      : null;

    const stateId = context.preparedStateRevision.stateId;
    const value = { ...clone(committed.value), projection: this._project(actor) };
    const result = {
      ok: true, operationId: command.operationId, status: 'committed', committed: true,
      code: null, stateId, stateRevision: revision.stateRevision,
      eventFrom: null, eventTo: null, value, error: null
    };
    const eventBase = { stateId, stateType: this.stateType, stateRevision: revision.stateRevision };
    return {
      result,
      committedEvents: [{ ...eventBase, type: `${command.commandType}.committed`, payload: value }],
      applicationEvents: (committed.applicationEvents || []).map(event => ({ ...eventBase, ...event })),
      postCommit
    };
  }

  _prepare(command, actor, context) {
    // 扣减源解析（M2-4，2026-12-07 D4 口径）：背包区显示谁的背包就从谁扣——
    // payload.inventoryId 优先（将领独立背包 `${id}:inventory`），缺省/解析失败回 actor 本人背包
    const actorInventory = actor.getComponent?.('inventory') || null;
    const inventoryId = command.payload?.inventoryId;
    const resolvedInventory = inventoryId && this.resolveInventory
      ? this.resolveInventory(inventoryId, command)
      : null;
    // 全队共用一个背包：ID 指向的实体已切将/无 inventory 时，优先使用命令
    // 显式指定的 stable 主角背包，最后才回 actor 当前背包，不能因解析失败拒单。
    const inventory = resolvedInventory
      || (command.payload?.teamInventoryId && this.resolveInventory
        ? this.resolveInventory(command.payload.teamInventoryId, command)
        : null)
      || actorInventory;
    const handlers = {
      [ITEM_LIFECYCLE_COMMANDS.PICKUP]: () => this._preparePickup(command, actor, inventory),
      [ITEM_LIFECYCLE_COMMANDS.USE]: () => this._prepareUse(command, actor, inventory),
      [ITEM_LIFECYCLE_COMMANDS.DROP]: () => this._prepareDrop(command, actor, inventory),
      [ITEM_LIFECYCLE_COMMANDS.EQUIP]: () => this._prepareEquip(command, actor, inventory),
      [ITEM_LIFECYCLE_COMMANDS.UNEQUIP]: () => this._prepareUnequip(command, actor, inventory),
      [ITEM_LIFECYCLE_COMMANDS.TRANSFER]: () => this._prepareTransfer(command, actor),
      [ITEM_LIFECYCLE_COMMANDS.MOVE_TO_SLOT]: () => this._prepareMoveToSlot(command),
      [ITEM_LIFECYCLE_COMMANDS.DEATH_DROP]: () => this._prepareDeathDrop(command, actor, context)
    };
    return handlers[command.commandType]?.() || { ok: false, code: 'unsupportedItemCommand' };
  }

  _definition(definitionId) {
    return definitionId ? this.resolveDefinition(definitionId) : null;
  }

  /**
   * 判定物品是否具备某能力。capabilities 显式声明与 legacy 类型语义（如
   * type 'equipment' → equippable、usable → consumable）取并集：声明了部分
   * capability（如 durable/tool）不得屏蔽物品类型自带的行为语义，否则
   * 「配了耐久却忘了 equippable」这类物品会静默失去装备能力。
   */
  _hasCapability(definition, capabilityId, legacyPredicate = false) {
    const capabilities = normalizeCapabilities(definition);
    return capabilities.some(value => (value?.id || value?.capabilityId) === capabilityId) || legacyPredicate;
  }

  _itemFromInventory(inventory, itemId, instanceId = null, slotIndex = null) {
    const slots = inventory?.slots || [];
    // 优先使用命令带来源格；该格失配时，只有全背包仅剩唯一匹配物品才允许
    // 重新定位（兼容筛选/滚动后的过期索引）。多份同名物品禁止猜测，避免扣错格。
    if (Number.isInteger(slotIndex)) {
      const stack = slots[slotIndex];
      if (stack?.item?.id === itemId && (!instanceId || stack.item.instanceId === instanceId)) {
        return { stack, item: stack.item, index: slotIndex };
      }
      // 筛选/滚动视图可能给出过期索引（首次打开、物品刚移动过）。只有在全背包
      // 仍恰好存在一件匹配物品时才回退到真实槽位；多份同名物品禁止猜测。
      const matches = slots.map((value, index) => ({ value, index })).filter(({ value }) =>
        value?.item?.id === itemId && (!instanceId || value.item.instanceId === instanceId));
      if (matches.length !== 1) return null;
      const only = matches[0];
      return { stack: only.value, item: only.value.item, index: only.index, revalidated: true };
    }
    const index = slots.findIndex(value => value?.item?.id === itemId
      && (!instanceId || value.item.instanceId === instanceId));
    if (index < 0) return null;
    return { stack: slots[index], item: slots[index].item, index };
  }

  _preparePickup(command, actor, inventory) {
    const worldItem = this.resolveWorldItem(command.payload.groundId, command);
    if (!inventory || !worldItem) return { ok: false, code: inventory ? 'groundItemMissing' : 'missingInventory' };
    const deathDrop = worldItem.getComponent?.('deathDrop');
    const projection = worldItem.getComponent?.('itemProjection');
    const beforeInventory = inventorySnapshot(inventory);
    const beforeWorld = deathDrop?.serialize?.() || clone({
      quantity: worldItem.quantity,
      picked: worldItem.picked,
      projection: projection?.serialize?.() || null
    });
    const transactionIds = [];

    if (deathDrop) {
      const entries = deathDrop.stacks.map(stack => ({ item: stack.item, quantity: stack.quantity })).filter(entry => entry.item);
      if (!entries.length) return { ok: false, code: 'emptyDeathDrop' };
      const preview = this.inventoryTransactions.previewBatchAdd(inventory, entries);
      if (preview.accepted <= 0) return { ok: false, code: preview.reason || 'inventoryFull' };
      return {
        ok: true, transactionIds,
        commit: () => {
          const transactionId = `${command.operationId}:inventory`;
          transactionIds.push(transactionId);
          const result = this.inventoryTransactions.commit({
            type: 'batchAdd', inventory, entries, allowPartial: true, operationId: transactionId
          });
          if (!result.ok) return result;
          const picked = [];
          result.entries.forEach(entry => {
            const stack = deathDrop.stacks.find(value => value.definitionId === (entry.item.definitionId || entry.item.id)
              && (!entry.item.instanceId || value.instanceId === entry.item.instanceId));
            if (stack) {
              deathDrop.take(stack.id, entry.accepted);
              picked.push({
                definitionId: stack.definitionId,
                item: clone(entry.item),
                quantity: entry.accepted
              });
            }
          });
          worldItem.picked = deathDrop.isEmpty();
          return {
            ok: true,
            value: { action: 'pickup', groundId: command.payload.groundId, accepted: result.accepted,
              remainder: deathDrop.stacks.reduce((sum, stack) => sum + stack.quantity, 0), picked },
            applicationEvents: this._createPickupEvents({
              worldItem,
              picked,
              complete: worldItem.picked,
              groundId: command.payload.groundId
            }),
            finalize: () => this._finalizePickup({
              worldItem,
              actor,
              picked,
              complete: worldItem.picked,
              operationId: command.operationId,
              groundId: command.payload.groundId
            })
          };
        },
        rollback: () => {
          restoreInventory(inventory, beforeInventory);
          deathDrop.deserialize(beforeWorld);
          worldItem.picked = false;
        }
      };
    }

    const definitionId = projection?.definitionId || worldItem.definitionId || worldItem.itemId || worldItem.itemData?.id || worldItem.id;
    const definition = this._definition(definitionId);
    if (!definition) return { ok: false, code: 'itemDefinitionMissing' };
    const requested = Math.min(quantityOf(command.payload.quantity) || Infinity,
      quantityOf(projection?.quantity ?? worldItem.quantity) || 1);
    const rawInstanceId = projection?.instanceId ?? worldItem.instanceId ?? null;
    if (rawInstanceId !== null && (typeof rawInstanceId !== 'string' || !rawInstanceId.trim())) {
      return { ok: false, code: 'invalidInstanceId' };
    }
    const instanceId = typeof rawInstanceId === 'string' ? rawInstanceId.trim() : null;
    if (instanceId && requested !== 1) return { ok: false, code: 'invalidInstanceQuantity' };
    if (instanceId && (inventory.slots || []).some(stack => stack?.item?.instanceId === instanceId)) {
      return { ok: false, code: 'duplicateInstanceId' };
    }
    const runtimeItem = {
      ...definition,
      definitionId,
      ...(worldItem.imageId !== undefined ? { imageId: worldItem.imageId } : {}),
      ...(worldItem.assetId !== undefined ? { assetId: worldItem.assetId } : {}),
      ...(worldItem.sprite !== undefined ? { sprite: clone(worldItem.sprite) } : {}),
      ...mutableStateOf(definition),
      ...mutableStateOf(worldItem),
      ...mutableStateOf(projection?.mutable),
      ...(instanceId ? { instanceId } : {})
    };
    // 货币直入个人钱包（2026-12-05 用户裁定：拾取后直接进入背包金钱数值）：
    // currency 类型不占物品栏——stats.gold += 数量，投影扣量/移除复用现有
    // finalize 链（item.picked 事件照发，表现层零改动）。
    if (definition.type === 'currency') {
      const total = Math.max(1, quantityOf(projection?.quantity ?? worldItem.quantity) || requested);
      return {
        ok: true, transactionIds,
        commit: () => {
          const stats = actor.getComponent?.('stats');
          if (!stats) return { ok: false, code: 'walletMissing' };
          stats.gold = Math.max(0, Math.floor(Number(stats.gold) || 0)) + total;
          if (projection) {
            projection.quantity = Math.max(0, quantityOf(projection.quantity) - total);
            projection.pickupState = projection.quantity <= 0 ? 'picked' : 'available';
          }
          worldItem.quantity = Math.max(0, quantityOf(worldItem.quantity || total) - total);
          worldItem.picked = (projection ? projection.quantity : worldItem.quantity) <= 0;
          const picked = [{
            definitionId,
            item: clone({ ...definition, definitionId, quantity: total }),
            quantity: total
          }];
          return {
            ok: true,
            value: { action: 'pickup', groundId: command.payload.groundId,
              accepted: total, remainder: 0, picked, wallet: 'gold' },
            applicationEvents: this._createPickupEvents({
              worldItem,
              picked,
              complete: worldItem.picked,
              groundId: command.payload.groundId
            }),
            finalize: () => this._finalizePickup({
              worldItem,
              actor,
              picked,
              complete: worldItem.picked,
              operationId: command.operationId,
              groundId: command.payload.groundId
            })
          };
        },
        rollback: () => {
          const stats = actor.getComponent?.('stats');
          if (stats) stats.gold = Math.max(0, Math.floor(Number(stats.gold) || 0) - total);
          if (projection && beforeWorld.projection) {
            projection.quantity = beforeWorld.projection.runtimeState?.quantity || 1;
            projection.pickupState = beforeWorld.projection.pickupState || 'available';
          }
          worldItem.quantity = beforeWorld.quantity;
          worldItem.picked = beforeWorld.picked;
        }
      };
    }
    const preview = this.inventoryTransactions.previewAdd(inventory, runtimeItem, requested);
    if (preview.accepted <= 0) return { ok: false, code: preview.reason || 'inventoryFull' };
    return {
      ok: true, transactionIds,
      commit: () => {
        const transactionId = `${command.operationId}:inventory`;
        transactionIds.push(transactionId);
        const result = this.inventoryTransactions.commit({
          type: 'add', inventory, item: runtimeItem, quantity: requested,
          allowPartial: true, operationId: transactionId
        });
        if (!result.ok) return result;
        const remainder = requested - result.accepted;
        if (projection) {
          projection.quantity -= result.accepted;
          projection.pickupState = projection.quantity <= 0 ? 'picked' : 'available';
        }
        worldItem.quantity = Math.max(0, quantityOf(worldItem.quantity || requested) - result.accepted);
        worldItem.picked = (projection ? projection.quantity : worldItem.quantity) <= 0;
        const picked = [{ definitionId, item: clone(runtimeItem), quantity: result.accepted }];
        return {
          ok: true,
          value: { action: 'pickup', groundId: command.payload.groundId,
            accepted: result.accepted, remainder, picked },
          applicationEvents: this._createPickupEvents({
            worldItem,
            picked,
            complete: worldItem.picked,
            groundId: command.payload.groundId
          }),
          finalize: () => this._finalizePickup({
            worldItem,
            actor,
            picked,
            complete: worldItem.picked,
            operationId: command.operationId,
            groundId: command.payload.groundId
          })
        };
      },
      rollback: () => {
        restoreInventory(inventory, beforeInventory);
        if (projection && beforeWorld.projection) {
          projection.quantity = beforeWorld.projection.runtimeState?.quantity || 1;
          projection.pickupState = beforeWorld.projection.pickupState || 'available';
        }
        worldItem.quantity = beforeWorld.quantity;
        worldItem.picked = beforeWorld.picked;
      }
    };
  }

  _createPickupEvents({ worldItem, picked, complete, groundId }) {
    const placementId = worldItem?.placementId || null;
    const entityId = worldItem?.entityId || worldItem?.id || null;
    const position = worldItem?.getComponent?.('transform')?.position || worldItem;
    const worldPosition = Number.isFinite(position?.x) && Number.isFinite(position?.y)
      ? { x: position.x, y: position.y }
      : null;
    return (picked || []).map(entry => {
      const runtimeItem = entry.item || {};
      const definitionId = entry.definitionId || runtimeItem.definitionId || runtimeItem.id;
      return {
        type: 'item.picked',
        payload: {
          groundId,
          placementId,
          entityId,
          complete: complete === true,
          definitionId,
          itemId: runtimeItem.id || definitionId,
          instanceId: runtimeItem.instanceId || null,
          name: runtimeItem.name || definitionId,
          imageId: runtimeItem.imageId || runtimeItem.assetId || null,
          quantity: entry.quantity,
          position: worldPosition,
          worldPosition,
          tutorialSignal: 'itemPicked',
          item: {
            id: runtimeItem.id || definitionId,
            definitionId,
            instanceId: runtimeItem.instanceId || null,
            name: runtimeItem.name || definitionId,
            type: runtimeItem.type || null,
            subType: runtimeItem.subType || null,
            imageId: runtimeItem.imageId || null,
            assetId: runtimeItem.assetId || null,
            quantity: entry.quantity,
            ...mutableStateOf(runtimeItem)
          }
        }
      };
    });
  }

  _finalizePickup({ worldItem, actor, picked, complete, operationId, groundId }) {
    const placementId = worldItem?.placementId || null;
    const entityId = worldItem?.entityId || worldItem?.id || null;
    if (complete) this.removeWorldEntity(worldItem);
    for (let index = 0; index < picked.length; index++) {
      const entry = picked[index];
      const definition = this._definition(entry.definitionId) || {};
      const runtimeItem = entry.item ? clone(entry.item) : {};
      const definitionId = entry.definitionId || runtimeItem.definitionId || runtimeItem.id;
      const item = {
        ...definition,
        ...runtimeItem,
        definitionId,
        quantity: entry.quantity,
        pickupCommitted: true,
        operationId,
        pickupEventId: `${operationId}:${definitionId}:${index}`,
        groundId,
        placementId,
        entityId,
        picked: complete === true
      };
      try { this.onItemGained(item, actor); } catch (error) { console.warn('Item gained presentation failed', error); }
      // 生活工具默认装备（2026-12-12 用户裁定）：拾取剥皮刀/斧头等生活工具时，
      // 对应生活槽（剥皮/伐木/采矿/钓鱼）为空则默认穿上
      try { this._autoEquipLifeTool(actor, runtimeItem); } catch (error) { console.warn('Life tool auto equip failed', error); }
    }
  }

  /**
   * 拾取收尾的生活工具自动装备：subType='tool' 且 toolType 有生活槽映射
   * （skinningKnife→剥皮 / axe→伐木 / pickaxe→采矿 / fishingRod→钓鱼）时，
   * 对应槽位为空则把刚拾取的物品从背包穿上。事务已提交后执行，任何失败
   * （槽已占用 / 装备失败 / 背包移除异常）只保持背包持有，不丢物品。
   */
  _autoEquipLifeTool(actor, item) {
    if (!actor || item?.subType !== 'tool') return;
    const slot = TOOL_SLOT_BY_TYPE[item.toolType];
    if (!slot) return;
    const equipment = actor.getComponent?.('equipment');
    const inventory = actor.getComponent?.('inventory');
    if (!equipment || !inventory || equipment.getEquipment?.(slot)) return;
    const found = this._itemFromInventory(inventory, item.definitionId || item.id, item.instanceId || null);
    if (!found) return;
    const equipItem = found.stack.item;
    if (!this.equipmentSystem?.equipItem?.(actor, slot, equipItem)) return;
    if (inventory.removeItem(equipItem.id, 1) < 1) {
      // 背包移除异常：卸下放回，保持物品不丢
      this.equipmentSystem?.unequipItem?.(actor, slot);
    }
  }

  _prepareUse(command, actor, inventory) {
    const permission = this.canUseItem(actor, command);
    if (permission === false || permission?.ok === false) {
      return {
        ok: false,
        code: permission?.code || 'itemUseBlocked',
        error: permission?.message ? { message: permission.message } : undefined
      };
    }
    const found = this._itemFromInventory(inventory, command.payload.itemId, command.payload.instanceId);
    if (!found) return { ok: false, code: 'itemMissing' };
    const definition = this._definition(found.item.definitionId || found.item.id) || found.item;
    if (!this._hasCapability(definition, 'consumable', found.item.usable === true)) return { ok: false, code: 'itemNotConsumable' };
    const stats = actor.getComponent?.('stats');
    if (!stats) return { ok: false, code: 'statsMissing' };
    const beforeInventory = inventorySnapshot(inventory);
    const beforeActor = actorSnapshot(actor);
    const transactionIds = [];
    return {
      ok: true, transactionIds,
      commit: () => {
        const effect = definition.effect || found.item.effect || {};
        const baseAmount = Number(effect.value) || 0;
        const amount = this.effectResolver?.getValue?.(actor.id, `item.${definition.id}.effect.${effect.type}`, baseAmount,
          { actor, item: definition }) ?? baseAmount;
        let heal = 0;
        let mana = 0;
        if (effect.type === 'heal') {
          const old = stats.hp;
          stats.hp = Math.min(stats.maxHp, stats.hp + amount);
          heal = stats.hp - old;
        } else if (effect.type === 'restore_mana') {
          const old = stats.mp;
          stats.mp = Math.min(stats.maxMp, stats.mp + amount);
          mana = stats.mp - old;
        }
        const transactionId = `${command.operationId}:inventory`;
        transactionIds.push(transactionId);
        const removed = this.inventoryTransactions.commit({ type: 'remove', inventory,
          itemId: found.item.id, quantity: 1, allowPartial: false, operationId: transactionId });
        if (!removed.ok) return removed;
        return { ok: true, value: { action: 'use', itemId: definition.id, quantity: 1, heal, mana },
          finalize: () => this.onItemUsed({ item: definition, actor, heal, mana }) };
      },
      rollback: () => { restoreInventory(inventory, beforeInventory); restoreActor(actor, beforeActor); }
    };
  }

  _prepareDrop(command, actor, inventory) {
    const found = this._itemFromInventory(inventory, command.payload.itemId, command.payload.instanceId);
    if (!found) return { ok: false, code: 'itemMissing' };
    const definitionId = found.item.definitionId || found.item.id;
    const definition = this._definition(definitionId) || found.item;
    if (this._hasCapability(definition, 'questBound', found.item.questBound === true)) {
      return { ok: false, code: 'itemQuestBound' };
    }
    const requested = Math.min(quantityOf(command.payload.quantity) || 1, found.stack.quantity);
    const position = command.payload.position || actor.getComponent?.('transform')?.position;
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) {
      return { ok: false, code: 'dropPositionMissing' };
    }
    const runtimeState = found.item.instanceId
      ? { definitionId, instanceId: found.item.instanceId, mutable: mutableStateOf(found.item) }
      : { definitionId, quantity: requested };
    const draft = this.createGroundDrop({
      entityId: command.payload.groundId || `ground-drop-${command.operationId}`,
      runtimeState,
      transform: { x: position.x, y: position.y },
      pickupState: 'available'
    });
    if (!draft) return { ok: false, code: 'dropCreationFailed' };
    const beforeInventory = inventorySnapshot(inventory);
    const transactionIds = [];
    let added = false;
    return {
      ok: true,
      transactionIds,
      commit: () => {
        const transactionId = `${command.operationId}:inventory`;
        transactionIds.push(transactionId);
        const removed = this.inventoryTransactions.commit({
          type: 'remove', inventory, itemId: found.item.id, quantity: requested,
          allowPartial: false, operationId: transactionId
        });
        if (!removed.ok) return removed;
        added = this.addWorldEntity(draft) !== false;
        if (!added) return { ok: false, code: 'worldCommitFailed' };
        return {
          ok: true,
          value: {
            action: 'drop', groundId: draft.id, definitionId,
            instanceId: found.item.instanceId || null, quantity: requested,
            position: { x: position.x, y: position.y }
          },
          applicationEvents: [{
            type: 'item.dropped',
            payload: {
              groundId: draft.id,
              entityId: draft.id,
              definitionId,
              itemId: found.item.id || definitionId,
              instanceId: found.item.instanceId || null,
              name: found.item.name || definition.name || definitionId,
              quantity: requested,
              position: { x: position.x, y: position.y },
              reason: command.payload.reason || 'manualDrop'
            }
          }]
        };
      },
      rollback: () => {
        if (added) this.removeWorldEntity(draft);
        restoreInventory(inventory, beforeInventory);
      }
    };
  }

  /** 装备归属实体：payload.targetId 指向左侧展示的角色；缺省回 actor 本人。 */
  _resolveEquipTarget(command, actor) {
    const targetId = command.payload?.targetId;
    if (!targetId) return actor;
    // 不能用 targetId === actorId 提前返回：actor 是命令提交时的操控者，
    // 而目标可能是另一个当前操控实体；统一交给 resolveActor 的当前实体优先级。
    return this.resolveActor?.(targetId, command)
      || (targetId === actor?.id ? actor : null);
  }

  _prepareEquip(command, actor, inventory) {
    const rawFromIndex = command.payload.fromIndex;
    const fromIndex = Number.isInteger(rawFromIndex) && rawFromIndex >= 0 ? rawFromIndex : null;
    const found = this._itemFromInventory(
      inventory, command.payload.itemId, command.payload.instanceId, fromIndex
    );
    if (!found) return { ok: false, code: fromIndex !== null ? 'sourceSlotChanged' : 'itemMissing' };
    const definition = this._definition(found.item.definitionId || found.item.id) || found.item;
    if (!this._hasCapability(definition, 'equippable', found.item.type === 'equipment' || found.item.type === 'tool')) {
      return { ok: false, code: 'itemNotEquippable' };
    }
    const target = this._resolveEquipTarget(command, actor);
    if (!target) return { ok: false, code: 'targetMissing' };
    const equipment = target.getComponent?.('equipment');
    if (!equipment) return { ok: false, code: 'equipmentMissing' };
    // 运行时旧物品可能只存了 id/subType，缺少后来补充的 toolType、stats 等字段；
    // 装备时以当前定义补齐，保留实例的 mutable 数据（耐久/绑定等）。
    const item = {
      ...definition,
      ...found.item,
      definitionId: found.item.definitionId || found.item.id
    };
    if (item.subType === 'tool' && !item.toolType) {
      const toolCapability = normalizeCapabilities(definition)
        .find(value => (value?.id || value?.capabilityId) === 'tool');
      const toolType = toolCapability?.parameters?.toolType || toolCapability?.toolType;
      if (toolType) item.toolType = toolType;
    }
    const slot = command.payload.slot || SceneEquipmentFlow.resolveSlot(item);
    if (!slot || !equipment.isValidEquipmentForSlot?.(item, slot)) {
      return { ok: false, code: 'invalidEquipmentSlot' };
    }
    const equipQuantity = item.subType === 'ammo' ? found.stack.quantity : 1;
    if (item.subType === 'ammo') item.quantity = equipQuantity;
    // 拖拽来源格在 commit 前发生变化时，预检必须失败而不是扣到别的同名格。
    const removePreview = this.inventoryTransactions.previewRemove(
      inventory, found.item.id, equipQuantity, found.index
    );
    if (removePreview.remainder > 0) {
      return { ok: false, code: 'sourceSlotChanged', ...removePreview };
    }
    const oldItem = equipment.getEquipment?.(slot) || null;
    const autoAmmo = slot === 'mainhand' && !item.ranged
      ? equipment.getEquipment?.('offhand') : null;
    const autoUnequipAmmo = autoAmmo?.subType === 'ammo' ? autoAmmo : null;
    const beforeInventory = inventorySnapshot(inventory);
    const beforeEquipment = equipmentSnapshot(equipment);
    const beforeActor = actorSnapshot(actor);
    const beforeTarget = target !== actor ? actorSnapshot(target) : null;
    const transactionIds = [];
    const oldStats = SceneEquipmentFlow._snapshotStats(target.getComponent?.('stats'));
    const addBack = (value, suffix) => {
      if (!value) return { ok: true };
      const transactionId = `${command.operationId}:${suffix}`;
      transactionIds.push(transactionId);
      // 换下的旧装备放回背包是内部搬动：不受格数限制（超额期间也能换装），没有空格时补一个
      inventory.ensurePhysicalSlot?.();
      return this.inventoryTransactions.commit({
        type: 'add', inventory, item: value, quantity: value.quantity || 1,
        allowPartial: false, internal: true, operationId: transactionId
      });
    };
    return {
      ok: true,
      transactionIds,
      commit: () => {
        const removeId = `${command.operationId}:remove`;
        transactionIds.push(removeId);
        const removed = this.inventoryTransactions.commit({
          type: 'remove', inventory, itemId: found.item.id, quantity: equipQuantity,
          allowPartial: false, slotIndex: found.index, operationId: removeId
        });
        if (!removed.ok) return removed;
        const replaced = this.equipmentSystem.equipItem(target, slot, item);
        if (equipment.getEquipment?.(slot) !== item) return { ok: false, code: 'equipFailed' };
        const oldResult = addBack(replaced, 'old-item');
        if (!oldResult.ok) return { ...oldResult, code: oldResult.code || 'inventoryFull' };
        let removedAmmo = null;
        if (autoUnequipAmmo) {
          removedAmmo = this.equipmentSystem.unequipItem(target, 'offhand');
          if (!removedAmmo) return { ok: false, code: 'ammoUnequipFailed' };
          const ammoResult = addBack(removedAmmo, 'auto-ammo');
          if (!ammoResult.ok) return { ...ammoResult, code: ammoResult.code || 'inventoryFull' };
        }
        const changeText = SceneEquipmentFlow.statChangeText(oldStats, target.getComponent?.('stats'));
        const messages = [`装备了 ${item.name || definition.name || definition.id}`];
        if (replaced) messages.push(`卸下了 ${replaced.name || replaced.id}`);
        if (removedAmmo) messages.push(`卸下了 ${removedAmmo.name || removedAmmo.id}`);
        if (changeText) messages.push(changeText);
        const info = { slot, item, oldItem: replaced || null, action: 'equip' };
        return {
          ok: true,
          value: { action: 'equip', slot, itemId: definition.id || item.id, oldItemId: replaced?.id || null },
          applicationEvents: [{ type: 'item.equipped', payload: { messages, info } }],
          finalize: () => this.onEquipmentChanged(messages, info)
        };
      },
      rollback: () => {
        restoreInventory(inventory, beforeInventory);
        restoreEquipment(equipment, beforeEquipment);
        if (beforeTarget) restoreActor(target, beforeTarget);
        restoreActor(actor, beforeActor);
      }
    };
  }

  _prepareUnequip(command, actor, inventory) {
    const target = this._resolveEquipTarget(command, actor);
    if (!target) return { ok: false, code: 'targetMissing' };
    const equipment = target.getComponent?.('equipment');
    // 2026-12-13 用户裁定：全队共用一个背包，将领只有装备栏。卸下只回指定的
    // 队伍背包（拖拽 toInventoryId / 点击 inventoryId），不再回将领私包。
    const { candidates, fallbackInventory } = equipment
      ? this._unequipCandidates(command, actor, inventory)
      : { candidates: [], fallbackInventory: inventory };
    if (!equipment) return { ok: false, code: 'equipmentMissing' };
    if (candidates.length === 0 && !fallbackInventory) {
      return { ok: false, code: 'missingInventory' };
    }
    // 背包已满时不丢弃：卸下失败，物品继续留在装备槽。
    const slot = command.payload.slot;
    const item = slot ? equipment.getEquipment?.(slot) : null;
    if (!item) return { ok: false, code: 'equipmentSlotEmpty' };
    const quantity = item.quantity || 1;
    // 卸下回背包是内部搬动：不受格数限制（2026-12-12 用户裁定：超额期间只限制新增物品），
    // 背包没有空格时先补一个超出格数的格子
    for (const candidate of candidates) {
      if (candidate.slotIndex === null) candidate.inventory.ensurePhysicalSlot?.();
    }
    let chosen = null;
    for (const candidate of candidates) {
      const attempt = candidate.slotIndex === null
        ? this.inventoryTransactions.previewAdd(candidate.inventory, item, quantity, { internal: true })
        : this.inventoryTransactions.previewAddToSlot(candidate.inventory, candidate.slotIndex, item, quantity);
      if (attempt.accepted === quantity) { chosen = candidate; break; }
    }
    if (!chosen) {
      console.warn(`[ItemUnequip] 无可用回填格 target=${target.id} slot=${slot} to=${command.payload.toInventoryId || command.payload.inventoryId || 'actor'}`, {
        candidates: candidates.map(candidate => ({
          slotIndex: candidate.slotIndex,
          accepted: candidate.slotIndex === null
            ? this.inventoryTransactions.previewAdd(candidate.inventory, item, quantity, { internal: true }).accepted
            : this.inventoryTransactions.previewAddToSlot(candidate.inventory, candidate.slotIndex, item, quantity).accepted
        }))
      });
      return { ok: false, code: 'inventoryFull' };
    }
    console.log(`[ItemUnequip] 预检通过 actor=${actor.id} target=${target.id} slot=${slot} toSlot=${chosen.slotIndex ?? 'auto'}`);
    const backfillInventory = chosen.inventory;
    // 格位级快照保留槽位位置：回滚后玩家整理过的背包不乱位
    const beforeInventory = clone(backfillInventory.exportSlots());
    const beforeEquipment = equipmentSnapshot(equipment);
    const beforeActor = actorSnapshot(actor);
    const beforeTarget = target !== actor ? actorSnapshot(target) : null;
    const oldStats = SceneEquipmentFlow._snapshotStats(target.getComponent?.('stats'));
    const transactionIds = [];
    return {
      ok: true,
      transactionIds,
      commit: () => {
        const removed = this.equipmentSystem.unequipItem(target, slot);
        if (!removed) return { ok: false, code: 'unequipFailed' };
        const transactionId = `${command.operationId}:inventory`;
        transactionIds.push(transactionId);
        const added = this.inventoryTransactions.commit({
          type: chosen.slotIndex === null ? 'add' : 'addToSlot',
          inventory: backfillInventory, slotIndex: chosen.slotIndex,
          item: removed, quantity, allowPartial: false, internal: true, operationId: transactionId
        });
        if (!added.ok) return { ...added, code: added.code || 'inventoryFull' };
        const changeText = SceneEquipmentFlow.statChangeText(oldStats, target.getComponent?.('stats'));
        const messages = [`卸下了 ${removed.name || removed.id}`];
        if (changeText) messages.push(changeText);
        const info = { slot, item: null, oldItem: removed, action: 'unequip' };
        return {
          ok: true,
          value: { action: 'unequip', slot, itemId: removed.definitionId || removed.id },
          applicationEvents: [{ type: 'item.unequipped', payload: { messages, info } }],
          finalize: () => this.onEquipmentChanged(messages, info)
        };
      },
      rollback: () => {
        backfillInventory.restoreSlots(clone(beforeInventory));
        restoreEquipment(equipment, beforeEquipment);
        if (beforeTarget) restoreActor(target, beforeTarget);
        restoreActor(actor, beforeActor);
      }
    };
  }

  /**
   * 卸下回填候选：只有队伍共用背包。拖拽命中格子时先尝试该格，格子被占用或
   * 放不下则在同一背包内自动找位；不切换到将领私包或第二个背包。
   */
  _unequipCandidates(command, actor, inventory) {
    const payload = command.payload || {};
    const fallbackInventory = payload.inventoryId && this.resolveInventory
      ? (this.resolveInventory(payload.inventoryId, command) || inventory)
      : inventory;
    const dropInventory = payload.toInventoryId && this.resolveInventory
      ? (this.resolveInventory(payload.toInventoryId, command) || null)
      : null;
    const dropSlotIndex = Number.isInteger(payload.toSlotIndex) ? payload.toSlotIndex : null;
    // 只选择一个队伍背包：拖拽目标优先，否则使用 inventoryId / actor 背包。
    // 即使调用方同时传了两个 ID，也不再在背包之间转移。
    const selectedInventory = dropInventory || fallbackInventory;
    const candidates = [];
    if (selectedInventory) {
      if (dropInventory && dropSlotIndex !== null) {
        candidates.push({ inventory: selectedInventory, slotIndex: dropSlotIndex, label: '目标格' });
      }
      candidates.push({ inventory: selectedInventory, slotIndex: null, label: '队伍背包' });
    }
    return { candidates, fallbackInventory: selectedInventory };
  }

  /**
   * 拖拽落到格子（M4-2，2026-12-07 D8/D10）：source 的 fromIndex 格 → target 的 toIndex 格，
   * 整组转移。空格放置、同类合并（放不下的留原格）、不同物品互换，均可跨背包。
   */
  _prepareMoveToSlot(command) {
    const sourceId = command.payload.sourceId;
    const targetId = command.payload.targetId;
    const source = this.resolveInventory(sourceId, command);
    const target = this.resolveInventory(targetId, command);
    if (!source || !target) return { ok: false, code: 'invalidTransfer' };
    const { fromIndex, toIndex } = command.payload;
    const stack = source.slots?.[fromIndex];
    const found = stack?.item?.id === command.payload.itemId
      && (stack.item.instanceId || null) === (command.payload.instanceId || null) ? stack : null;
    if (!found) return { ok: false, code: 'itemMissing' };
    const quantity = quantityOf(command.payload.quantity) || found.quantity;
    const preview = this.inventoryTransactions.previewMoveToSlot(source, target, found.item, quantity, fromIndex, toIndex);
    if (preview.accepted <= 0) return { ok: false, code: preview.reason || 'moveToSlotRejected' };
    // 格位级快照保留槽位位置：回滚后玩家整理过的背包不乱位
    const beforeSource = clone(source.exportSlots());
    const beforeTarget = source !== target ? clone(target.exportSlots()) : null;
    const transactionIds = [];
    return {
      ok: true,
      transactionIds,
      commit: () => {
        const transactionId = `${command.operationId}:inventory`;
        transactionIds.push(transactionId);
        const result = this.inventoryTransactions.commit({
          type: 'moveToSlot', source, target, item: found.item, quantity, fromIndex, toIndex,
          operationId: transactionId
        });
        if (!result.ok) return result;
        return {
          ok: true,
          value: {
            action: 'moveToSlot', sourceId, targetId, fromIndex, toIndex,
            itemId: found.item.definitionId || found.item.id,
            accepted: result.accepted, remainder: result.remainder, mode: result.mode
          }
        };
      },
      rollback: () => {
        source.restoreSlots(clone(beforeSource));
        if (beforeTarget) target.restoreSlots(clone(beforeTarget));
      }
    };
  }

  _prepareTransfer(command) {
    const source = this.resolveInventory(command.payload.sourceId, command);
    const target = this.resolveInventory(command.payload.targetId, command);
    if (!source || !target || source === target) return { ok: false, code: 'invalidTransfer' };
    const found = this._itemFromInventory(source, command.payload.itemId, command.payload.instanceId);
    if (!found) return { ok: false, code: 'itemMissing' };
    let requested = quantityOf(command.payload.quantity) || 1;
    if (typeof target.getAvailableCapacity === 'function') {
      requested = Math.min(requested, target.getAvailableCapacity());
    }
    if (requested <= 0) return { ok: false, code: 'cargoCapacityFull' };
    const preview = this.inventoryTransactions.previewTransfer(source, target, found.item, requested);
    if (preview.accepted <= 0) return { ok: false, code: preview.reason || 'transferRejected' };
    const beforeSource = inventorySnapshot(source);
    const beforeTarget = inventorySnapshot(target);
    const transactionIds = [];
    return {
      ok: true,
      transactionIds,
      commit: () => {
        const transactionId = `${command.operationId}:inventory`;
        transactionIds.push(transactionId);
        const result = this.inventoryTransactions.commit({
          type: 'transfer', source, target, item: found.item, quantity: requested,
          allowPartial: true, operationId: transactionId
        });
        if (!result.ok) return result;
        return {
          ok: true,
          value: {
            action: 'transfer', sourceId: command.payload.sourceId, targetId: command.payload.targetId,
            itemId: found.item.definitionId || found.item.id,
            accepted: result.accepted, remainder: result.remainder
          }
        };
      },
      rollback: () => {
        restoreInventory(source, beforeSource);
        restoreInventory(target, beforeTarget);
      }
    };
  }

  _prepareDeathDrop(command, actor, context) {
    if (!this.playerDefeatService) return { ok: false, code: 'defeatServiceMissing' };
    const inventory = actor.getComponent?.('inventory');
    const beforeInventory = inventorySnapshot(inventory);
    const beforeActor = actorSnapshot(actor);
    const beforeResolved = new Set(this.playerDefeatService.resolvedDeathIds || []);
    const beforeSequence = this.playerDefeatService.nextDeathSequence;
    const deathId = command.payload.deathId || `player-death-${beforeSequence}`;
    const resolution = command.payload.resolution || { type: 'normalDeath' };
    const loot = this.lootResolver?.roll?.(command.payload.lootTable || [], { rng: context.rng }) || [];
    const transactionIds = [`death:${deathId}:remove`];
    let result = null;
    return {
      ok: true,
      transactionIds,
      commit: () => {
        result = this.playerDefeatService.resolve({
          player: actor, deathId, resolution, deferFinalize: true,
          deferRespawn: command.payload.deferRespawn === true
        });
        if (!result?.ok) return result || { ok: false, code: 'defeatCommitFailed' };
        const dropPosition = result.drop?.getComponent?.('transform')?.position
          || result.drop?.position
          || null;
        // 死亡不掉落（normalDeath 无掉落物）时不再发布 deathDropCreated，
        // 避免出现「遗失物资掉落在地上」的误导提示；specialFaint 事件保留。
        const applicationEvents = [];
        if (result.type === 'specialFaint') {
          applicationEvents.push({
            type: 'item.specialFaintResolved',
            payload: {
              deathId: result.deathId,
              dropId: result.drop?.id || null,
              entityId: result.drop?.id || null,
              name: '遗失物资',
              loot,
              stacks: clone(result.stacks || []),
              position: dropPosition ? { x: dropPosition.x, y: dropPosition.y } : null,
              reason: 'specialFaint',
              announce: false
            }
          });
        } else if (result.drop) {
          applicationEvents.push({
            type: 'item.deathDropCreated',
            payload: {
              deathId: result.deathId,
              dropId: result.drop?.id || null,
              entityId: result.drop?.id || null,
              name: '遗失物资',
              loot,
              stacks: clone(result.stacks || []),
              position: dropPosition ? { x: dropPosition.x, y: dropPosition.y } : null,
              reason: 'deathDrop',
              announce: true
            }
          });
        }
        return {
          ok: true,
          value: {
            action: 'deathDrop', type: result.type, deathId: result.deathId,
            dropId: result.drop?.id || null, stacks: clone(result.stacks || []), loot,
            respawnPosition: clone(result.respawnPosition || null)
          },
          applicationEvents,
          finalize: () => result.finalize?.()
        };
      },
      rollback: () => {
        if (result?.drop) this.removeWorldEntity(result.drop);
        restoreInventory(inventory, beforeInventory);
        restoreActor(actor, beforeActor);
        this.playerDefeatService.resolvedDeathIds = new Set(beforeResolved);
        this.playerDefeatService.nextDeathSequence = beforeSequence;
      }
    };
  }

  async _checkpoint(command, value) {
    const checkpointId = command.payload?.checkpointId;
    if (!checkpointId) return { ok: true, skipped: true };
    try {
      const result = await this.createCheckpoint({
        checkpointId, command, value, operationId: command.operationId
      });
      if (result === false || result?.ok === false) {
        return { ok: false, code: result?.code || 'checkpointFailed', message: result?.message };
      }
      return { ok: true, result };
    } catch (error) {
      return { ok: false, code: 'checkpointFailed', message: error?.message || String(error) };
    }
  }

  _forget(transactionIds = []) {
    for (const operationId of transactionIds) this.inventoryTransactions.forgetOperation?.(operationId);
  }

  _project(actor) {
    const inventory = actor?.getComponent?.('inventory');
    const equipment = actor?.getComponent?.('equipment');
    const stats = actor?.getComponent?.('stats');
    const projectedStats = {};
    for (const key of ['level', 'hp', 'maxHp', 'mp', 'maxMp', 'attack', 'defense', 'speed', 'gold']) {
      if (stats?.[key] !== undefined) projectedStats[key] = stats[key];
    }
    return {
      actorId: actor?.id || null,
      inventory: {
        maxSlots: inventory?.maxSlots || 0,
        slots: (inventory?.slots || []).map(stack => stack
          ? { item: clone(stack.item), quantity: stack.quantity }
          : null)
      },
      equipment: clone(equipment?.getAllEquipment?.() || equipment?.slots || {}),
      stats: projectedStats
    };
  }

  seedProjection(actor) {
    return this._project(actor);
  }
}

export default ItemLifecycleService;
