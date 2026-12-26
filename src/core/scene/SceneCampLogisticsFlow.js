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

import { CampStockContainerAdapter } from './CampStockContainerAdapter.js';

/**
 * SceneCampLogisticsFlow - 军营粮草容器与 camp.* 命令的场景业务流（粮道二期/三期）。
 *
 * 从 SceneGameplaySystemAssembler 抽出的独立 Flow：
 * - 每个军营一个易失容器适配器（同步/幂等复用/解析 camp:xxx）
 * - camp.register / camp.transfer 命令注册（注册军营、军营↔军团/背包转运）
 */
export class SceneCampLogisticsFlow {
  /**
   * @param {object} scene - 场景实例
   * @param {{ foodLedgerSystem?: object|null }} [options]
   */
  constructor(scene, { foodLedgerSystem = null } = {}) {
    this.scene = scene;
    this.foodLedgerSystem = foodLedgerSystem;
    /** camp:xxx → CampStockContainerAdapter */
    this._containers = new Map();
    /** 容器适配器幂等 nonce（装配期一次生成） */
    this._nonce = `camp${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  }

  /**
   * 军营粮草容器同步：账本里的每个军营一个易失容器适配器。
   * 幂等复用已建适配器；容器注册表可能晚于装配创建，因此每次同步都尝试登记。
   */
  syncContainers() {
    const foodLedgerSystem = this.foodLedgerSystem;
    if (!foodLedgerSystem) return this._containers;
    const registry = this.scene.context?.services?.containerInventories;
    for (const camp of foodLedgerSystem.camps.values()) {
      const id = `camp:${camp.campId}`;
      let adapter = this._containers.get(id);
      if (!adapter) {
        adapter = new CampStockContainerAdapter({
          foodLedger: foodLedgerSystem,
          campId: camp.campId,
          nonce: this._nonce,
          // M6：木料/铁料走玩家背包存取——需要背包事务服务
          inventoryTransactions: this.scene.inventoryTransactions || null
        });
        this._containers.set(id, adapter);
      }
      registry?.registerVolatile?.(id, adapter);
    }
    return this._containers;
  }

  /** 按 campId 取军营容器适配器（未同步过返回 null）。 */
  resolveContainer(campId) {
    return this._containers.get(`camp:${String(campId ?? '')}`) || null;
  }

  /** 注册 camp.register / camp.transfer 命令。 */
  registerCommands({ register, guard, sync } = {}) {
    if (typeof register !== 'function') return;
    const guardService = typeof guard === 'function'
      ? guard
      : (service, code) => (service ? null : { ok: false, code });
    const doSync = typeof sync === 'function' ? sync : () => {};

    // 7：军营粮草容器（容器注册表只在运行时可见，不写旧档 containerInventories 段）
    register('camp.register', payload => {
      const missing = guardService(this.foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      if (payload?.campId == null) return { ok: false, code: 'campIdRequired' };
      const result = this.foodLedgerSystem.registerCamp({
        campId: payload.campId,
        level: payload.level ?? 1,
        stock: payload.stock ?? null
      });
      if (result?.ok !== false) {
        this.scene.syncCampContainers?.();
        doSync();
      }
      return result;
    });
    register('camp.transfer', payload => {
      const missing = guardService(this.foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const adapter = this.scene.resolveCampContainer?.(payload?.campId);
      if (!adapter) return { ok: false, code: 'unknownCamp', campId: payload?.campId ?? null };
      const result = adapter.transfer({
        armyId: payload.armyId ?? null,
        direction: payload.direction === 'toInventory' ? 'toInventory' : 'toCargo',
        itemId: payload.itemId || 'resource.food',
        quantity: payload.quantity ?? 0,
        operationId: payload.operationId ?? null
      });
      if (result?.ok) doSync();
      return result;
    });
  }
}

export default SceneCampLogisticsFlow;
