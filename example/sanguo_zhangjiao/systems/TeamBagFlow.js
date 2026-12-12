/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-12
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

/**
 * 队伍背包（2026-12-12 用户裁定「全队共用一个背包，角色只有装备栏」，参考骑砍）。
 *
 * 归属：全队只有一个背包实例。
 * - 主角本体始终持有它——存档、任务物品判断等按「主角本体」读写的流程照常可用；
 * - 操控将领时，被操控的将领持有同一个实例——拾取、快捷用药等按「当前操控实体」
 *   读写的流程无需改动；不再操控的将领移除引用（将领只有装备栏）。
 *
 * 格数：主角自身格数 + 每名在册将领提供的格数（普通信众士兵不算）。
 * 将领阵亡或离队后格数减少；已有物品保留，超额期间不能再放入新增物品
 * （卸下装备、换装、整理不受限，见 InventoryComponent 与物品事务的格数规则）。
 */

/** 每名在册将领为队伍背包提供的格数 */
export const GENERAL_BAG_SLOTS = 8;

/** 格数同步间隔（秒）：将领入列或阵亡后，最迟在这个时长内生效 */
const CAPACITY_SYNC_INTERVAL = 1;

export class TeamBagFlow {
  /**
   * @param {Object} scene
   * @param {Object} [options]
   * @param {() => Array<{entity:Object}>} [options.getGenerals] - 在册将领列表
   */
  constructor(scene, options = {}) {
    this.scene = scene;
    this.getGenerals = typeof options.getGenerals === 'function' ? options.getGenerals : () => [];
    /** 曾挂上队伍背包引用的实体；不再属于持有者时移除引用 */
    this._holders = new Set();
    this._capacityTimer = 0;
  }

  update(deltaTime) {
    this.syncHolders();
    this._capacityTimer -= Number(deltaTime) || 0;
    if (this._capacityTimer > 0) return;
    this._capacityTimer = CAPACITY_SYNC_INTERVAL;
    this.syncCapacity();
  }

  /** 主角本体（稳定锚点 isProtagonistBody）；本体不在场时退回场景的玩家引用。 */
  protagonistBody() {
    const scene = this.scene;
    const reference = scene.context?.player?.entity || null;
    if (reference?.isProtagonistBody === true) return reference;
    return (scene.entityStore?.all || []).find(entity => entity?.isProtagonistBody === true) || reference;
  }

  /** 队伍背包实例（主角本体优先；本体不在场时取当前操控实体）。 */
  bag() {
    return this.protagonistBody()?.getComponent?.('inventory')
      || this.scene.playerEntity?.getComponent?.('inventory')
      || null;
  }

  /** 主角本体与当前操控实体持有同一个队伍背包实例，其余实体移除引用。 */
  syncHolders() {
    const bag = this.bag();
    if (!bag) return;
    const keep = new Set([this.protagonistBody(), this.scene.playerEntity || null].filter(Boolean));
    for (const holder of [...this._holders]) {
      if (keep.has(holder)) continue;
      if (holder.getComponent?.('inventory') === bag) holder.removeComponent('inventory');
      this._holders.delete(holder);
    }
    for (const entity of keep) {
      if (typeof entity.getComponent !== 'function' || entity.getComponent('inventory') === bag) continue;
      // 实体自带的旧随身背包（旧流程创建的）先并入队伍背包
      this.absorbLegacyInventory(entity);
      entity.addComponent(bag);
      this._holders.add(entity);
    }
  }

  /**
   * 把实体自带的随身背包并入队伍背包并移除该组件（物品全部保留，不受格数限制）。
   * 队伍背包尚不存在时保持原样，等下次同步再处理。
   * @returns {boolean} 是否已并入
   */
  absorbLegacyInventory(entity) {
    const own = entity?.getComponent?.('inventory');
    const bag = this.bag();
    if (!own || !bag || own === bag) return false;
    for (const { slot } of own.getAllItems?.() || []) {
      if (!slot?.item) continue;
      bag.ensurePhysicalSlot();
      bag.addItem(slot.item, slot.quantity);
    }
    if (typeof own.exportLedger === 'function') {
      for (const [itemId, quantity] of Object.entries(own.exportLedger())) bag.addLedger(itemId, quantity);
    }
    own.clear?.();
    entity.removeComponent('inventory');
    return true;
  }

  /**
   * 把旧存档将领段里的随身背包并入队伍背包（读档迁移）：物品全部保留，不受格数限制。
   * @param {Object} state
   * @param {Array<Object>} [state.items] - exportRuntimeStates 格式的物品
   * @param {Object} [state.ledger] - 账本
   * @param {(id:string) => Object} [state.resolveDefinition] - 物品定义解析器
   * @returns {boolean} 是否有物品并入
   */
  mergeLegacyState(state = {}) {
    const bag = this.bag();
    if (!bag) return false;
    let merged = false;
    for (const entry of Array.isArray(state.items) ? state.items : []) {
      const definition = state.resolveDefinition?.(entry?.definitionId);
      if (!definition) continue;
      const item = entry.instanceId
        ? { ...definition, instanceId: entry.instanceId, ...(entry.mutable || {}) }
        : definition;
      bag.ensurePhysicalSlot();
      if (bag.addItem(item, entry.instanceId ? 1 : Math.max(1, Number(entry.quantity) || 1)) > 0) merged = true;
    }
    for (const [itemId, quantity] of Object.entries(state.ledger || {})) bag.addLedger(itemId, quantity);
    return merged;
  }

  /** 同步格数：主角自身格数 + 在册将领提供的格数（主角自身的格数已计入基数）。 */
  syncCapacity() {
    const bag = this.bag();
    if (!bag) return;
    // 基数 = 队伍背包第一次参与同步时的格数（即主角自身格数）
    if (!Number.isFinite(bag.baseCapacitySlots)) bag.baseCapacitySlots = bag.capacitySlots;
    const body = this.protagonistBody();
    let capacity = bag.baseCapacitySlots;
    for (const general of this.getGenerals() || []) {
      const entity = general?.entity;
      if (!entity || entity === body || entity.isDead === true || entity.isDying === true) continue;
      capacity += Math.max(0, Math.floor(Number(entity.bagSlots ?? GENERAL_BAG_SLOTS) || 0));
    }
    if (bag.capacitySlots !== capacity) bag.setCapacitySlots(capacity);
  }
}
