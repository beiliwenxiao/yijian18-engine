/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-09
 *
 * 玩家随行运输车（§12.2）：
 * - 使用道具「运输车」在玩家身后生成一辆 20 栏货车；
 * - 跟随玩家军团质心，可被敌军索敌/攻击（stats + combat + vehicle + cargo）；
 * - 击毁时普通损失每堆 30%~60%，燃烧状态下损失 90%~100%，每堆至少留 1；
 * - 损失后的剩余货物原箱生成可拾取死亡掉落，不静默删除。
 *
 * 本类只拥有玩家运输车的实体生命周期；通用押运订单仍归 ConvoySystem。
 ************************************************************/

import { StatsComponent } from '../../../src/ecs/components/StatsComponent.js';
import { CombatComponent } from '../../../src/ecs/components/CombatComponent.js';
import { CommandStateComponent } from '../../../src/ecs/components/CommandStateComponent.js';
import {
  resolveConvoyCargoLoss,
  CART_CARGO_SLOTS
} from '../../../src/systems/ConvoyCargoLoss.js';

const CART_DEFINITION_ID = 'vehicle.player.supplyCart';
const CART_ENTITY_PREFIX = 'vehicle.player.supplyCart';
const FOLLOW_DISTANCE = 72;
const FOLLOW_SPEED = 132;

export class PlayerConvoyFlow {
  constructor(scene) {
    this.scene = scene;
    /** @type {Map<string, {entity:Object, cargo:Object, burned:boolean, destroyed:boolean, lastPosition:{x,y}|null, travelAccum:number}>} */
    this.carts = new Map();
    this._sequence = 0;
    this._unsubscribeDamage = null;
    this._sceneId = scene.currentSceneId || scene.sceneId || null;
    this._hookDamageListener();
  }

  _hookDamageListener() {
    const combat = this.scene.combatSystem || null;
    if (!combat?.addDamageListener) return;
    this._unsubscribeDamage = combat.addDamageListener(event => this._onDamage(event));
  }

  /** 使用运输车道具：幂等由调用方物品事务保证；同一时刻最多一辆随军运输车。 */
  summon({ position = null, operationId = null } = {}) {
    const existing = [...this.carts.values()].find(entry => !entry.destroyed);
    if (existing) return { ok: false, code: 'convoyAlreadyActive', vehicleEntityId: existing.entity.id };
    const scene = this.scene;
    const factory = scene.entityFactory;
    if (typeof factory?.createVehicle !== 'function') return { ok: false, code: 'vehicleSpawnUnavailable' };
    const anchor = position || scene.playerEntity?.getComponent?.('transform')?.position || null;
    if (!anchor) return { ok: false, code: 'positionUnavailable' };
    this._sequence += 1;
    const id = `${CART_ENTITY_PREFIX}.${this._sequence}`;
    const definition = scene.gameLoader?.getRegistry?.('vehicles')?.get?.(CART_DEFINITION_ID) || {};
    const entity = factory.createVehicle({
      ...definition,
      id,
      vehicleType: 'cart',
      name: '随军运输车',
      imageId: definition.imageId || 's14.vehicle.lastRetreatCart',
      width: definition.width || 132,
      height: definition.height || 132,
      maxHp: definition.maxHp || 420,
      speed: FOLLOW_SPEED,
      seats: [],
      team: 'yellow_turban',
      position: { x: Number(anchor.x) + 36, y: Number(anchor.y) + 48 },
      cargo: { capacity: CART_CARGO_SLOTS * 99, maxSlots: CART_CARGO_SLOTS, items: [] }
    });
    if (!entity) return { ok: false, code: 'vehicleSpawnFailed' };
    entity.faction = 'ally';
    entity.factionId = 'yellow_turban';
    entity.type = 'vehicle';
    entity.playerConvoy = true;
    // 战役 canonical 阵营判定只接受 battleParticipant/battleIntervenor；运输车是玩家方介入目标。
    entity.tags = ['battleIntervenor', 'playerConvoy'];
    entity.vehicleDefinitionId = CART_DEFINITION_ID;
    entity.sceneId = scene.currentSceneId || scene.sceneId || null;
    // createVehicle 不挂 stats/combat；补齐后才能进 CombatSystem 伤害与敌军索敌链。
    entity.addComponent(new StatsComponent({
      maxHp: definition.maxHp || 420,
      hp: definition.maxHp || 420,
      maxMp: 1,
      attack: 0,
      defense: 4,
      speed: FOLLOW_SPEED
    }));
    entity.addComponent(new CombatComponent({ attackRange: 0, attackCooldown: 999999 }));
    // 不参与军团姿态机，但保留组件供统一敌我/状态查询；不写 squadMember，避免计入兵力。
    entity.addComponent(new CommandStateComponent({ stance: 'hold' }));
    const cargo = entity.getComponent('cargo');
    if (!cargo) return { ok: false, code: 'cargoUnavailable' };
    scene.entityStore?.add?.(entity);
    scene.context?.systems?.vehicle?.registerVehicle?.(entity);
    const entry = {
      entity,
      cargo,
      burned: false,
      destroyed: false,
      lastPosition: { x: entity.getComponent('transform').position.x, y: entity.getComponent('transform').position.y },
      travelAccum: 0,
      operationId: operationId || null
    };
    this.carts.set(id, entry);
    return { ok: true, vehicleEntityId: id, cargoId: `${id}:cargo`, slots: CART_CARGO_SLOTS };
  }

  /** 烧毁标记：火伤/剧情火攻可显式调用；下次被击毁按 90%~100% 损失。 */
  ignite(vehicleEntityId, burning = true) {
    const entry = this.carts.get(String(vehicleEntityId || ''));
    if (!entry || entry.destroyed) return { ok: false, code: 'unknownConvoy' };
    entry.burned = burning !== false;
    const vehicle = entry.entity.getComponent('vehicle');
    if (vehicle) vehicle.burning = entry.burned;
    return { ok: true, burning: entry.burned };
  }

  _onDamage(event) {
    const target = event?.target;
    const entry = target && this.carts.get(target.id);
    if (!entry || entry.destroyed) return;
    const damageType = String(event.damageType || event.attackKind || '').toLowerCase();
    if (/fire|burn|flame|火/.test(damageType)) entry.burned = true;
    if (event.isDead !== true && Number(event.hpAfter) > 0) return;
    this.destroyCart(entry);
  }

  /** 击毁：执行货损、把剩余货物生成死亡掉落、实体退场。幂等。 */
  destroyCart(entry) {
    if (!entry || entry.destroyed) return { ok: false, code: 'alreadyDestroyed' };
    entry.destroyed = true;
    const { entity, cargo } = entry;
    const stacks = (cargo.exportItems?.() || []).filter(stack => {
      const itemId = stack?.item?.definitionId || stack?.item?.id;
      return itemId && Math.max(0, Math.floor(Number(stack?.quantity) || 0)) > 0;
    });
    const entries = stacks.map(stack => ({
      itemId: stack.item.definitionId || stack.item.id,
      quantity: Math.max(0, Math.floor(Number(stack.quantity) || 0))
    }));
    const loss = resolveConvoyCargoLoss(entries, { burned: entry.burned });
    const remaining = loss.entries.map((row, index) => {
      // 按货堆原始顺序对应，不能按 itemId 查找：同定义的实例物品各有 instanceId。
      const original = stacks[index];
      return { item: original?.item || { id: row.itemId }, quantity: row.quantity };
    }).filter(row => row.quantity > 0);
    // 先尝试生成散落袋，成功后才清空货舱/移除车辆；生成失败则恢复存活，等待下一次击毁。
    let drop = null;
    try { drop = this._spawnCargoDrop(entity, remaining); }
    catch (error) {
      console.error('[PlayerConvoyFlow] 货物掉落生成失败，保留车辆与货舱', error);
    }
    if (remaining.length > 0 && !drop) {
      entry.destroyed = false;
      entity.isDead = false;
      entity.isDying = false;
      const stats = entity.getComponent('stats');
      if (stats) stats.hp = 1;
      const vehicle = entity.getComponent('vehicle');
      if (vehicle) { vehicle.destroyed = false; vehicle.hp = 1; }
      return { ok: false, code: 'cargoDropFailed' };
    }
    cargo.clear?.();
    const position = entity.getComponent('transform')?.position || { x: 0, y: 0 };
    this.scene.floatingTextManager?.addText?.(
      position.x, position.y - 42,
      entry.burned ? '运输车被烧毁，物资大半损失' : '运输车被击毁，货物散落',
      '#ff9b6a'
    );
    this.scene._showScreenTip?.(
      `运输车${entry.burned ? '被烧毁' : '被击毁'}：损失 ${loss.totalLost} 件物资，剩余货物已掉落在地。`,
      { title: '运输车' }
    );
    this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entity);
    this.scene.entityStore?.remove?.(entity);
    try { entity.destroy?.(); } catch { /* best-effort lifecycle cleanup */ }
    this.carts.delete(entity.id);
    return { ok: true, lost: loss.totalLost, remaining: remaining.reduce((sum, row) => sum + row.quantity, 0) };
  }

  _spawnCargoDrop(vehicleEntity, stacks) {
    if (!stacks.length) return null;
    const factory = this.scene.entityFactory;
    const position = vehicleEntity.getComponent('transform')?.position || { x: 0, y: 0 };
    if (typeof factory?.createDeathDrop !== 'function') return null;
    const deathId = `convoy-drop:${vehicleEntity.id}`;
    const entity = factory.createDeathDrop({
      entityId: `${deathId}:bag`,
      deathId,
      stacks: stacks.map((stack, index) => ({
        id: `${vehicleEntity.id}:cargo:${index}`,
        runtimeState: stack.item?.instanceId
          ? {
            definitionId: stack.item.definitionId || stack.item.id,
            instanceId: stack.item.instanceId,
            mutable: Object.fromEntries(['durability', 'binding', 'charges', 'container']
              .filter(key => stack.item[key] !== undefined)
              .map(key => [key, stack.item[key]]))
          }
          : {
            definitionId: stack.item.definitionId || stack.item.id,
            quantity: stack.quantity
          }
      })),
      transform: { x: position.x + 18, y: position.y + 18 },
      presentation: { name: '运输车散落物资' }
    });
    if (!entity) return null;
    this.scene.entityStore?.add?.(entity);
    this.scene.entityStore?.addEquipmentItem?.(entity);
    return entity;
  }

  /** 每帧跟随军团；与军团质心过远时赶上来，到达跟随距离内停止。 */
  update(deltaTime = 0) {
    if (!this._unsubscribeDamage) this._hookDamageListener();
    const currentSceneId = this.scene.currentSceneId || this.scene.sceneId || null;
    if (currentSceneId && this._sceneId && currentSceneId !== this._sceneId && this.carts.size > 0) {
      this._migrateToScene(currentSceneId);
    }
    if (currentSceneId) this._sceneId = currentSceneId;
    if (this._pendingMigration?.length) this._retryMigration();
    if (this.carts.size === 0) return;
    const scene = this.scene;
    const armyId = scene.s02ArmyRescueCoordinator?._playerArmyId?.() || scene.playerArmyId || '';
    const centroid = armyId ? scene.s02ArmyRescueCoordinator?._armyCentroid?.(armyId) : null;
    const playerPosition = scene.playerEntity?.getComponent?.('transform')?.position || null;
    const anchor = centroid || playerPosition;
    if (!anchor) return;
    const dt = Math.min(0.1, Math.max(0, Number(deltaTime) || 0));
    for (const entry of [...this.carts.values()]) {
      if (entry.destroyed) continue;
      const transform = entry.entity.getComponent('transform');
      const movement = entry.entity.getComponent('movement');
      if (!transform || !movement) continue;
      const dx = anchor.x - transform.position.x;
      const dy = anchor.y - transform.position.y;
      const distance = Math.hypot(dx, dy);
      if (distance > FOLLOW_DISTANCE) {
        const speed = Math.min(FOLLOW_SPEED, 70 + distance * 0.08);
        movement.velocity = { x: (dx / distance) * speed, y: (dy / distance) * speed };
        entry.entity.getComponent('sprite')?.playAnimation?.('walk');
      } else {
        movement.velocity = { x: 0, y: 0 };
        entry.entity.getComponent('sprite')?.playAnimation?.('idle');
      }
      const moved = Math.hypot(
        transform.position.x - (entry.lastPosition?.x ?? transform.position.x),
        transform.position.y - (entry.lastPosition?.y ?? transform.position.y)
      );
      entry.travelAccum += moved;
      entry.lastPosition = { x: transform.position.x, y: transform.position.y };
      // 马匹草料：每 360px 消耗 1 草料；不足则停车（§12.2 有马才有骑兵的同项消耗口径）。
      if (entry.travelAccum >= 360) {
        const required = Math.floor(entry.travelAccum / 360);
        const forage = entry.cargo.getItemCount?.('resource.forage') || 0;
        if (forage >= required) {
          entry.cargo.removeItem?.('resource.forage', required);
          entry.travelAccum -= required * 360;
        } else if (forage > 0) {
          entry.cargo.removeItem?.('resource.forage', forage);
          entry.travelAccum = Math.max(0, entry.travelAccum - forage * 360);
        } else {
          movement.velocity = { x: 0, y: 0 };
        }
      }
    }
  }

  /** 打开运输车货舱（与营地仓库共用 CargoTransferView，背包 ⇄ 车辆）。 */
  openCargo() {
    const entry = [...this.carts.values()].find(cart => !cart.destroyed) || null;
    if (!entry || !this.scene.cargoTransferView) {
      this.scene._showScreenTip?.('当前没有随行运输车。', { title: '运输车' });
      return { ok: false, code: 'convoyUnavailable' };
    }
    const scene = this.scene;
    const view = scene.cargoTransferView;
    const playerInventory = scene.playerEntity?.getComponent?.('inventory');
    const summarize = inventory => (inventory?.exportItems?.() || []).map(stack => ({
      itemId: stack?.item?.id || '',
      name: stack?.item?.name || stack?.item?.id || '未知物品',
      imageId: stack?.item?.imageId || stack?.item?.assetId || null,
      quantity: Math.max(0, Math.floor(Number(stack?.quantity) || 0))
    })).filter(row => row.itemId && row.quantity > 0);
    const vehicleId = entry.entity.id;
    const buildSnapshot = (direction = 'toCargo', statusMessage = '', statusType = 'info') => ({
      title: '随军运输车',
      storageLabel: '运输车',
      direction,
      inventory: {
        items: summarize(playerInventory),
        usedSlots: playerInventory?.getUsedSlotCount?.() || 0,
        maxSlots: playerInventory?.maxSlots || 0
      },
      cargo: {
        items: summarize(entry.cargo),
        total: entry.cargo.getUsedSlotCount?.() || 0,
        capacity: CART_CARGO_SLOTS
      },
      statusMessage,
      statusType
    });
    this._cargoViewActive = true;
    view.onCommand = command => {
      if (!view.visible || this._cargoViewActive !== true) return false;
      if (command.type === 'close') {
        this._cargoViewActive = false;
        view.close();
        return true;
      }
      if (command.type !== 'transfer') return true;
      const direction = command.direction === 'toInventory' ? 'toInventory' : 'toCargo';
      const sourceId = direction === 'toCargo' ? scene.playerEntity.id : `${vehicleId}:cargo`;
      const targetId = direction === 'toCargo' ? `${vehicleId}:cargo` : scene.playerEntity.id;
      void Promise.resolve(scene.submitItemIntent('item.transfer', {
        sourceId,
        targetId,
        itemId: command.itemId,
        quantity: Math.max(1, Math.floor(Number(command.quantity) || 1)),
        context: { sceneId: scene.currentSceneId, containerId: `${vehicleId}:cargo`, direction }
      })).then(result => {
        if (this._cargoViewActive && view.visible) {
          view.setSnapshot(buildSnapshot(
            direction,
            result?.ok ? `已转移 ${result.value?.accepted || command.quantity} 件物品。` : (result?.code || '转移失败。'),
            result?.ok ? 'success' : 'error'
          ));
        }
      });
      return true;
    };
    view.open(buildSnapshot());
    return { ok: true, vehicleEntityId: vehicleId, cargoId: `${vehicleId}:cargo` };
  }

  /** 跨场景：旧实体随旧 chunk 卸载，这里按快照在新场景重建，货物不丢。 */
  _migrateToScene(sceneId) {
    this._pendingMigration = this.serialize();
    for (const entry of [...this.carts.values()]) {
      this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
      this.scene.entityStore?.remove?.(entry.entity);
    }
    this.carts.clear();
    this._migrationSceneId = sceneId;
    this._retryMigration();
  }

  /** 新场景工厂/玩家尚未就绪时保留快照，下一帧重试，绝不丢车丢货。 */
  _retryMigration() {
    if (!this._pendingMigration?.length) return;
    const remaining = [];
    for (const snapshot of this._pendingMigration) {
      const restored = this._restoreSnapshot(snapshot, this._migrationSceneId);
      if (!restored) remaining.push(snapshot);
    }
    this._pendingMigration = remaining;
  }

  _restoreSnapshot(snapshot, sceneId = null) {
    const summoned = this.summon({});
    if (summoned.ok !== true) return false;
    const entry = this.carts.get(summoned.vehicleEntityId);
    if (!entry) return false;
    if (sceneId) entry.entity.sceneId = sceneId;
    const stats = entry.entity.getComponent('stats');
    if (stats) stats.hp = Math.max(1, Number(snapshot.hp) || 1);
    entry.burned = snapshot.burned === true;
    entry.travelAccum = snapshot.travelAccum || 0;
    if (Array.isArray(snapshot.cargo) && snapshot.cargo.length > 0) {
      // 优先走库存正式恢复（保留实例 mutable）；旧格式 {item,quantity} 逐堆兼容。
      if (snapshot.cargo.every(row => row?.definitionId)) {
        try { entry.cargo.loadItems(snapshot.cargo); }
        catch (error) {
          console.warn('[PlayerConvoyFlow] 货舱定义恢复失败，保留空货舱', error?.message || error);
          return false;
        }
      } else {
        for (const row of snapshot.cargo || []) {
          const definition = row.item
            || this.scene.itemRuntimeFactory?.resolveDefinition?.(row.definitionId)
            || this.scene.gameLoader?.registries?.items?.get?.(row.definitionId)
            || { id: row.definitionId, maxStack: 99 };
          entry.cargo.addItem(definition, row.quantity);
        }
      }
    }
    return true;
  }

  /** 存档：车辆运行态 + 货舱槽位（旧档无此字段时由调用方按空数组处理）。 */
  serialize() {
    return [...this.carts.values()].filter(entry => !entry.destroyed).map(entry => ({
      vehicleEntityId: entry.entity.id,
      hp: Math.max(0, Math.floor(Number(entry.entity.getComponent('stats')?.hp) || 0)),
      burned: entry.burned === true,
      travelAccum: Math.max(0, Number(entry.travelAccum) || 0),
      // 与 CargoComponent.serialize 同口径：无实例物品带 quantity，实例物品带 mutable。
      cargo: entry.cargo.exportRuntimeStates()
    }));
  }

  /** 读档恢复：在玩家附近重建；返回恢复数量。货物按定义重新解析，未知物品跳过并告警。 */
  restore(snapshots = []) {
    if (!Array.isArray(snapshots)) return { ok: false, code: 'invalidConvoySnapshot', restored: 0 };
    this.dispose();
    let restored = 0;
    for (const snapshot of snapshots) {
      if (!this._restoreSnapshot(snapshot, this.scene.currentSceneId || this.scene.sceneId || null)) {
        return { ok: false, code: 'restoreFailed', restored };
      }
      restored += 1;
    }
    return { ok: true, restored };
  }

  /** 物品事务回滚：静默移除刚生成的车，不执行击毁货损/掉落。 */
  removeVehicle(vehicleEntityId) {
    const entry = this.carts.get(String(vehicleEntityId || ''));
    if (!entry) return { ok: true, removed: false };
    this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
    this.scene.entityStore?.remove?.(entry.entity);
    try { entry.entity.destroy?.(); } catch { /* best-effort */ }
    this.carts.delete(entry.entity.id);
    return { ok: true, removed: true };
  }

  dispose() {
    try { this._unsubscribeDamage?.(); } catch { /* best-effort */ }
    this._unsubscribeDamage = null;
    for (const entry of this.carts.values()) {
      this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
      this.scene.entityStore?.remove?.(entry.entity);
    }
    this.carts.clear();
    this._pendingMigration = null;
  }
}

export default PlayerConvoyFlow;
