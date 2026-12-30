/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-10
 *
 * 玩家随军运输车（2026-12-10 用户裁定重做）：
 * - 运输车不进背包：制造/获得即成为场景实体（可制造、可损毁的运输道具）；
 * - 牵引：马 1~2 匹（1 匹 100%、2 匹 200%），或人力 5~10 人（最少 5 人才拉得动，
 *   5 人 50%、10 人 100%）；拉车的人/马必须是实际在场实体（按距离实时计数）；
 * - 控制方式：每辆车独立 follow（跟随军团）/ hold（原地）/ move（自主移动到指定点）；
 * - 货物交互：靠近营地仓库自动交货（resource.* 入仓）；玩家走近车辆自动弹出货舱
 *   面板（与 S01 箱子同款 CargoTransferView，双向装卸）；
 * - 燃烧 debuff：受火伤点燃，持续掉血（BurningStatus）；烧毁时货损 90%~100%，
 *   击毁 30%~60%，每堆至少留 1，剩余货物生成可拾取掉落。
 ************************************************************/

import { StatsComponent } from '../../../src/ecs/components/StatsComponent.js';
import { CombatComponent } from '../../../src/ecs/components/CombatComponent.js';
import { CommandStateComponent } from '../../../src/ecs/components/CommandStateComponent.js';
import { resolveConvoyCargoLoss, CART_CARGO_SLOTS, CART_CARGO_CAPACITY, CART_FOOD_STACK_LIMIT, CART_FOOD_ITEM_ID } from '../../../src/systems/ConvoyCargoLoss.js';
import { resolveCartHaul, CART_MAX_MEN, CART_MAX_HORSES } from '../../../src/systems/ArmyProject.js';
import { ignite, isBurning } from '../../../src/systems/BurningStatus.js';
import { FramePhase } from '../../../src/core/scene/GameSceneRuntime.js';

const CART_DEFINITION_ID = 'vehicle.player.supplyCart';
const CART_ENTITY_PREFIX = 'vehicle.player.supplyCart';
/** 战马（购马入口生成；闲置无骑手时计入牵引计数）。 */
const HORSE_DEFINITION_ID = 'vehicle.player.warHorse';
const HORSE_ENTITY_PREFIX = 'vehicle.player.warHorse';
/** 跟随军团时的保持距离与基准速度（multiplier=1.0 时的速度）。 */
const FOLLOW_DISTANCE = 64;
const CART_BASE_SPEED = 96;
/** 到仓自动交货半径（与押运到达判定同口径）。 */
const AUTO_DELIVER_RADIUS = 48;
/** 拉车人力/马匹计数半径。 */
const HAUL_MEN_RADIUS = 110;
const HAUL_HORSE_RADIUS = 140;
/** 玩家靠近自动弹货舱的半径与冷却。 */
const OPEN_CARGO_RADIUS = 96;
const OPEN_CARGO_COOLDOWN_MS = 3000;
/** 草料消耗：每移动 360px 扣 1 草料（缺草停车）。 */
const FORAGE_DISTANCE_PER_UNIT = 360;
const FORAGE_ITEM_ID = 'resource.forage';
/** 战马草料日结：每匹 2 草料/游戏日；连续 2 日缺草马匹离队。 */
const HORSE_DAILY_FORAGE = 2;
const HORSE_SHORT_DESERT_DAYS = 2;

export class PlayerConvoyFlow {
  constructor(scene) {
    this.scene = scene;
    /** @type {Map<string, {entity:Object, cargo:Object, mode:string, moveTarget:{x,y}|null,
     *   burned:boolean, destroyed:boolean, lastPosition:{x,y}|null, travelAccum:number}>} */
    this.carts = new Map();
    /** @type {Map<string, {entity:Object}>} 战马实体（牵引计数用，不参与战斗）。 */
    this.horses = new Map();
    this._sequence = 0;
    this._unsubscribeDamage = null;
    this._sceneId = scene.currentSceneId || scene.sceneId || null;
    this._openCooldownUntil = 0;
    this._deliverAccum = 0;
    this._forageSettledDay = null;
    this._forageShortStreak = 0;
    /** 已挂世界输入钩子的 runtime 实例（重入重建 runtime 后按实例变化补挂） */
    this._worldInputHookRuntime = null;
    this._hookDamageListener();
  }

  _hookDamageListener() {
    const combat = this.scene.combatSystem || null;
    if (!combat?.addDamageListener) return;
    this._unsubscribeDamage = combat.addDamageListener(event => this._onDamage(event));
  }

  /**
   * 世界输入钩子（AFTER_SCENE 相位：小地图刷新后、inputFlow.flush 清帧前）。
   * update 由 SanguoSceneLifecycleCoordinator 的 updateAfterBase 每帧全场景调用，
   * 该时机在清帧之后——左键点车的点击沿永远收不到。按 runtime 实例懒注册
   * （本类创建于场景构造器，早于 enter() 建 sceneRuntime；重入重建后自动补挂）。
   */
  _ensureWorldInputHook() {
    const runtime = this.scene.sceneRuntime;
    if (!runtime || this._worldInputHookRuntime === runtime) return;
    this._worldInputHookRuntime = runtime;
    runtime.onFramePhase(
      FramePhase.AFTER_SCENE,
      () => this.handleWorldInput(),
      'playerConvoyWorldInput'
    );
  }

  /**
   * 生成运输车实体（制造/获得入口；同一时刻允许多辆，每辆独立控制）。
   * @param {{position?:{x,y}, mode?:'follow'|'hold'}} [options]
   */
  spawnCart({ position = null, mode = 'follow' } = {}) {
    const scene = this.scene;
    const factory = scene.entityFactory;
    if (typeof factory?.createVehicle !== 'function') return { ok: false, code: 'vehicleSpawnUnavailable' };
    const anchor = position || scene.playerEntity?.getComponent?.('transform')?.position || null;
    if (!anchor) return { ok: false, code: 'positionUnavailable' };
    this._sequence += 1;
    const id = `${CART_ENTITY_PREFIX}.${this._sequence}`;
    const definition = scene.gameLoader?.getRegistry?.('vehicles')?.get?.(CART_DEFINITION_ID) || {};
    const maxHp = definition.maxHp || 420;
    const entity = factory.createVehicle({
      ...definition,
      id,
      vehicleType: 'cart',
      name: '运输车',
      imageId: definition.imageId || 's14.vehicle.lastRetreatCart',
      width: definition.width || 132,
      height: definition.height || 132,
      maxHp,
      speed: CART_BASE_SPEED,
      seats: [],
      team: 'yellow_turban',
      position: { x: Number(anchor.x) + 36, y: Number(anchor.y) + 48 },
      // 全链统一 20 斗一格：单车 30 格 × 20 = 600 斗（1000 人军团日耗 100 斗可支 6 天）；背包同为 20 斗/格
      cargo: {
        capacity: Number(definition.cargo?.capacity) || CART_CARGO_CAPACITY,
        maxSlots: Number(definition.cargo?.maxSlots) || CART_CARGO_SLOTS,
        stackLimits: definition.cargo?.stackLimits
          ? { ...definition.cargo.stackLimits }
          : { [CART_FOOD_ITEM_ID]: CART_FOOD_STACK_LIMIT },
        items: []
      }
    });
    if (!entity) return { ok: false, code: 'vehicleSpawnFailed' };
    entity.faction = 'ally';
    entity.factionId = 'yellow_turban';
    entity.type = 'vehicle';
    entity.playerConvoy = true;
    entity.tags = ['battleIntervenor', 'playerConvoy'];
    entity.vehicleDefinitionId = CART_DEFINITION_ID;
    entity.sceneId = scene.currentSceneId || scene.sceneId || null;
    // createVehicle 不挂 stats/combat；补齐后才能进 CombatSystem 伤害与敌军索敌链。
    entity.addComponent(new StatsComponent({
      maxHp, hp: maxHp, maxMp: 1, attack: 0, defense: 4, speed: CART_BASE_SPEED
    }));
    entity.addComponent(new CombatComponent({ attackRange: 0, attackCooldown: 999999 }));
    // 不参与军团姿态机，但保留组件供统一敌我/状态查询；不写 squadMember，避免计入兵力。
    entity.addComponent(new CommandStateComponent({ stance: 'hold' }));
    const cargo = entity.getComponent('cargo');
    if (!cargo) return { ok: false, code: 'cargoUnavailable' };
    scene.entityStore?.add?.(entity);
    scene.context?.systems?.vehicle?.registerVehicle?.(entity);
    const transform = entity.getComponent('transform');
    this.carts.set(id, {
      entity,
      cargo,
      mode: mode === 'hold' ? 'hold' : 'follow',
      moveTarget: null,
      burned: false,
      destroyed: false,
      lastPosition: { x: transform.position.x, y: transform.position.y },
      travelAccum: 0
    });
    return { ok: true, vehicleEntityId: id, cargoId: `${id}:cargo`, slots: CART_CARGO_SLOTS, mode: this.carts.get(id).mode };
  }

  /**
   * 购马：生成战马实体（vehicle.player.warHorse）。马不参与战斗（无 stats/combat），
   * 闲置无骑手时被 _haulCapacity 按 140px 计入牵引；随车档案一起跨场景迁移/存档。
   * @param {{position?:{x,y}}} [options]
   */
  spawnHorse({ position = null } = {}) {
    const scene = this.scene;
    const factory = scene.entityFactory;
    if (typeof factory?.createVehicle !== 'function') return { ok: false, code: 'vehicleSpawnUnavailable' };
    const anchor = position || scene.playerEntity?.getComponent?.('transform')?.position || null;
    if (!anchor) return { ok: false, code: 'positionUnavailable' };
    const definition = scene.gameLoader?.getRegistry?.('vehicles')?.get?.(HORSE_DEFINITION_ID) || {};
    this._sequence += 1;
    const id = `${HORSE_ENTITY_PREFIX}.${this._sequence}`;
    const entity = factory.createVehicle({
      ...definition,
      id,
      vehicleType: 'horse',
      name: definition.name || '战马',
      imageId: definition.imageId || 's11.vehicle.breakoutHorse',
      width: definition.width || 150,
      height: definition.height || 100,
      maxHp: definition.maxHp || 280,
      speed: definition.speed || 210,
      seats: Array.isArray(definition.seats) ? definition.seats : [],
      position: { x: Number(anchor.x) + 30, y: Number(anchor.y) - 10 }
    });
    if (!entity) return { ok: false, code: 'vehicleSpawnFailed' };
    entity.faction = 'ally';
    entity.factionId = 'yellow_turban';
    entity.type = 'vehicle';
    entity.vehicleDefinitionId = HORSE_DEFINITION_ID;
    entity.sceneId = scene.currentSceneId || scene.sceneId || null;
    scene.entityStore?.add?.(entity);
    scene.context?.systems?.vehicle?.registerVehicle?.(entity);
    this.horses.set(id, { entity });
    return { ok: true, horseEntityId: id };
  }

  /**
   * 训练骑兵消耗一匹战马（模块 15 · M15-6）：移除实体并注销车辆登记。
   * @returns {{ok:boolean, horseEntityId?:string, code?:string}}
   */
  consumeHorse() {
    const lastId = [...this.horses.keys()].pop();
    if (!lastId) return { ok: false, code: 'noHorse' };
    const entry = this.horses.get(lastId);
    this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry?.entity);
    if (entry?.entity) this.scene.entityStore?.remove?.(entry.entity);
    this.horses.delete(lastId);
    return { ok: true, horseEntityId: lastId };
  }

  /**
   * 战马草料日结（第 7 批遗留补齐）：每匹 2 草料/游戏日，从玩家随身草料扣；
   * 连续 2 日缺草 → 最晚一匹马离队（牵引退化人力）。幂等：_forageSettledDay。
   */
  settleForageDay({ day = null } = {}) {
    const scene = this.scene;
    if (this.horses.size === 0) return { ok: true, skipped: true, horses: 0 };
    const currentDay = Math.max(1, Math.floor(Number(day)
      || Number(scene.s02ArmyRescueCoordinator?._day?.()) || 1));
    if (this._forageSettledDay != null && this._forageSettledDay >= currentDay) {
      return { ok: true, skipped: true, day: currentDay };
    }
    this._forageSettledDay = currentDay;
    const demand = this.horses.size * HORSE_DAILY_FORAGE;
    // 模块 21：接入统一物资折算链时，挽马草料从「通用仓→运粮车→背包」链自动折抵，不再只扣玩家背包
    const chain = scene.supplyChain || scene.foodLedgerSystem?.supplyChain || null;
    if (chain) {
      const armyId = scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || null;
      const res = chain.consume({ armyId, kind: 'forage', amount: demand, reason: 'cartHorseForage' });
      const consumed = Math.min(demand, Math.max(0, Number(res?.consumed) || 0));
      if (consumed >= demand) {
        this._forageShortStreak = 0;
        return { ok: true, day: currentDay, consumed, demand };
      }
      this._forageShortStreak += 1;
      scene._showScreenTip?.(`草料短缺：${this.horses.size} 匹挽马今日缺草 ${demand - consumed}，请补充草料到粮仓、通用仓或运粮车。`, { title: '草料' });
      if (this._forageShortStreak >= HORSE_SHORT_DESERT_DAYS) {
        const lastId = [...this.horses.keys()].pop();
        const entry = lastId ? this.horses.get(lastId) : null;
        if (entry) {
          scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
          scene.entityStore?.remove?.(entry.entity);
          this.horses.delete(lastId);
          this._forageShortStreak = 0;
          scene._showScreenTip?.('挽马连日缺草，脱力走丢了。', { title: '草料' });
        }
      }
      return { ok: true, day: currentDay, consumed, demand, shortage: demand - consumed };
    }
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    if (!inventory) return { ok: false, code: 'inventoryUnavailable', day: currentDay };
    const have = Math.max(0, Number(inventory.getItemCount?.(FORAGE_ITEM_ID)) || 0);
    const consumed = Math.min(have, demand);
    if (consumed > 0) inventory.removeItem?.(FORAGE_ITEM_ID, consumed);
    if (consumed >= demand) {
      this._forageShortStreak = 0;
      return { ok: true, day: currentDay, consumed, demand };
    }
    this._forageShortStreak += 1;
    scene._showScreenTip?.(
      `草料短缺：${this.horses.size} 匹战马今日缺草 ${demand - consumed}，马匹正在挨饿。`,
      { title: '草料' }
    );
    if (this._forageShortStreak >= HORSE_SHORT_DESERT_DAYS) {
      const lastId = [...this.horses.keys()].pop();
      const entry = lastId ? this.horses.get(lastId) : null;
      if (entry) {
        scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
        scene.entityStore?.remove?.(entry.entity);
        this.horses.delete(lastId);
        this._forageShortStreak = 0;
        scene._showScreenTip?.('战马连日缺草，饿得脱力走丢了。', { title: '草料' });
      }
    }
    return { ok: true, day: currentDay, consumed, demand, shortage: demand - consumed };
  }

  /** 控制方式：follow（跟随军团）/ hold（原地）；move 由 orderCartMove 进入，到达后回 hold。 */
  setMode(vehicleEntityId, mode) {
    const entry = this.carts.get(String(vehicleEntityId || ''));
    if (!entry || entry.destroyed) return { ok: false, code: 'unknownConvoy' };
    if (!['follow', 'hold'].includes(mode)) return { ok: false, code: 'invalidMode' };
    entry.mode = mode;
    entry.moveTarget = null;
    return { ok: true, mode: entry.mode };
  }

  /** 自主移动：下令走目标点（拉车工就位才实际移动），到达后转 hold。 */
  orderCartMove(vehicleEntityId, target) {
    const entry = this.carts.get(String(vehicleEntityId || ''));
    const point = target && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.y))
      ? { x: Number(target.x), y: Number(target.y) }
      : null;
    if (!entry || entry.destroyed || !point) return { ok: false, code: 'invalidMoveOrder' };
    entry.mode = 'move';
    entry.moveTarget = point;
    entry.entity.getComponent('movement')?.setPath?.([point]);
    return { ok: true, mode: 'move', target: point };
  }

  /** 点选最近的运输车（点击交互预留）。 */
  pickAt(worldPos, radius = 64) {
    let best = null;
    let bestDist = Infinity;
    for (const entry of this.carts.values()) {
      if (entry.destroyed) continue;
      const position = entry.entity.getComponent?.('transform')?.position;
      if (!position) continue;
      const distance = Math.hypot(position.x - Number(worldPos?.x), position.y - Number(worldPos?.y));
      if (distance <= radius && distance < bestDist) { best = entry; bestDist = distance; }
    }
    return best;
  }

  /** 燃烧（火伤 debuff / 剧情火攻）。 */
  igniteCart(vehicleEntityId, options = {}) {
    const entry = this.carts.get(String(vehicleEntityId || ''));
    if (!entry || entry.destroyed) return { ok: false, code: 'unknownConvoy' };
    const result = ignite(entry.entity, options);
    if (result.ok) entry.burned = true;
    return result;
  }

  _onDamage(event) {
    const target = event?.target;
    const entry = target && this.carts.get(target.id);
    if (!entry || entry.destroyed) return;
    const damageType = String(event.damageType || event.attackKind || '').toLowerCase();
    if (/fire|burn|flame|火/.test(damageType)) {
      const burning = ignite(target, {});
      if (burning.ok) entry.burned = true;
    }
    if (event.isDead !== true && Number(event.hpAfter) > 0) return;
    this.destroyCart(entry);
  }

  /** 燃烧扣血归零的回调（tickBurnings onEntityDestroyed）。 */
  handleBurnedDown(entity) {
    const entry = entity && this.carts.get(entity.id);
    if (!entry || entry.destroyed) return;
    this.destroyCart(entry);
  }

  /** 拉车工计数：马（1~2 匹闲置马匹实体）优先，人力按 110px 内军团成员数。 */
  _haulCapacity(entry) {
    const scene = this.scene;
    const position = entry.entity.getComponent?.('transform')?.position;
    if (!position) return { canHaul: false, multiplier: 0, men: 0, horses: 0 };
    let horses = 0;
    const armyId = scene.s02ArmyRescueCoordinator?._playerArmyId?.() || scene.playerArmyId || '';
    let men = 0;
    for (const entity of scene.entityStore?.all || []) {
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      if (entity.id === entry.entity.id) continue;
      const transform = entity.getComponent?.('transform');
      if (!transform) continue;
      const distance = Math.hypot(transform.position.x - position.x, transform.position.y - position.y);
      const vehicle = entity.getComponent?.('vehicle');
      if (vehicle && vehicle.vehicleType === 'horse' && !entity.getComponent?.('rider')) {
        if (distance <= HAUL_HORSE_RADIUS) horses += 1;
        continue;
      }
      if (men < CART_MAX_MEN && armyId
        && entity.getComponent?.('squadMember')?.armyId === armyId
        && distance <= HAUL_MEN_RADIUS) {
        men += 1;
      }
    }
    const haul = resolveCartHaul({ men, horses: Math.min(horses, CART_MAX_HORSES) });
    return { ...haul, men, horses: Math.min(horses, CART_MAX_HORSES) };
  }

  /** 最近可交货营地仓：同场景优先，48px 内视为抵达。 */
  _findNearbyCamp(entry) {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    if (!ledger?.camps) return null;
    const position = entry.entity.getComponent?.('transform')?.position;
    if (!position) return null;
    const sceneId = scene.currentSceneId || scene.sceneId || null;
    let best = null;
    for (const camp of ledger.camps.values()) {
      if (!camp?.position || !camp.campId) continue;
      if (camp.sceneId && sceneId && camp.sceneId !== sceneId) continue;
      const distance = Math.hypot(camp.position.x - position.x, camp.position.y - position.y);
      if (distance <= AUTO_DELIVER_RADIUS && (!best || distance < best.distance)) {
        best = { camp, distance };
      }
    }
    return best;
  }

  /** 自动交货：resource.* 入营地仓（幂等 operationId），其余物品保留在货舱。 */
  _autoDeliver(entry, camp) {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    if (!ledger?.addCampStock) return;
    const stacks = entry.cargo.exportItems?.() || [];
    const entries = {};
    for (const stack of stacks) {
      const matched = /^resource\.([a-z_]+)$/i.exec(String(stack?.item?.definitionId || stack?.item?.id || ''));
      const quantity = Math.max(0, Math.floor(Number(stack?.quantity) || 0));
      if (!matched || quantity <= 0) continue;
      const key = matched[1].toLowerCase();
      entries[key] = (entries[key] || 0) + quantity;
    }
    if (Object.keys(entries).length === 0) return;
    const operationId = `convoy-deliver:${entry.entity.id}:${Date.now().toString(36)}`;
    const result = ledger.addCampStock({ campId: camp.campId, entries, operationId });
    if (result?.ok !== true) return;
    for (const stack of stacks) {
      const itemId = stack?.item?.definitionId || stack?.item?.id;
      if (!/^resource\./i.test(String(itemId || ''))) continue;
      const remaining = entry.cargo.getItemCount?.(itemId) || 0;
      if (remaining > 0) entry.cargo.removeItem?.(itemId, remaining);
    }
    scene.syncCampContainers?.();
    scene.syncWarLogisticsState?.();
    scene.floatingTextManager?.addText?.(
      Number(entry.entity.getComponent('transform')?.position?.x) || 0,
      (Number(entry.entity.getComponent('transform')?.position?.y) || 0) - 36,
      '运输车交货入仓', '#59d96b'
    );
  }

  /** 每帧：跟随/移动推进、拉车工牵引、到仓自动交货、靠近自动弹货舱、草料消耗。 */
  update(deltaTime = 0) {
    this._ensureWorldInputHook();
    if (!this._unsubscribeDamage) this._hookDamageListener();
    const scene = this.scene;
    const currentSceneId = scene.currentSceneId || scene.sceneId || null;
    if (currentSceneId && this._sceneId && currentSceneId !== this._sceneId && this.carts.size > 0) {
      this._migrateToScene(currentSceneId);
    }
    if (currentSceneId) this._sceneId = currentSceneId;
    if (this.carts.size === 0) return;
    const dt = Math.min(0.1, Math.max(0, Number(deltaTime) || 0));
    const armyId = scene.s02ArmyRescueCoordinator?._playerArmyId?.() || scene.playerArmyId || '';
    const centroid = armyId ? scene.s02ArmyRescueCoordinator?._armyCentroid?.(armyId) : null;
    const playerPosition = scene.playerEntity?.getComponent?.('transform')?.position || null;
    const anchor = centroid || playerPosition;
    const inCombat = scene.combatSystem?.isInCombat?.() === true;
    this._deliverAccum += dt;
    const slowTick = this._deliverAccum >= 0.5;
    if (slowTick) this._deliverAccum = 0;

    for (const entry of [...this.carts.values()]) {
      if (entry.destroyed) continue;
      const transform = entry.entity.getComponent('transform');
      const movement = entry.entity.getComponent('movement');
      if (!transform || !movement) continue;
      const haul = this._haulCapacity(entry);
      movement.speed = CART_BASE_SPEED * haul.multiplier;

      if (entry.mode === 'follow' && anchor) {
        const dx = anchor.x - transform.position.x;
        const dy = anchor.y - transform.position.y;
        const distance = Math.hypot(dx, dy);
        if (haul.canHaul && distance > FOLLOW_DISTANCE) {
          const speed = Math.min(CART_BASE_SPEED * haul.multiplier, 70 + distance * 0.08);
          movement.velocity = { x: (dx / distance) * speed, y: (dy / distance) * speed };
          entry.entity.getComponent('sprite')?.playAnimation?.('walk');
        } else {
          movement.velocity = { x: 0, y: 0 };
          entry.entity.getComponent('sprite')?.playAnimation?.('idle');
        }
      } else if (entry.mode === 'move') {
        const target = entry.moveTarget;
        const distance = target
          ? Math.hypot(target.x - transform.position.x, target.y - transform.position.y)
          : Infinity;
        if (!haul.canHaul) movement.velocity = { x: 0, y: 0 };
        else if (distance <= 26) {
          movement.velocity = { x: 0, y: 0 };
          movement.setPath?.([]);
          entry.mode = 'hold';
          entry.moveTarget = null;
        }
        // 未到点：velocity 由 MovementSystem path 推进，不在此覆写。
      } else {
        movement.velocity = { x: 0, y: 0 };
      }

      // 草料：按实际位移消耗；缺草停车。
      const moved = Math.hypot(
        transform.position.x - (entry.lastPosition?.x ?? transform.position.x),
        transform.position.y - (entry.lastPosition?.y ?? transform.position.y)
      );
      entry.travelAccum += moved;
      entry.lastPosition = { x: transform.position.x, y: transform.position.y };
      if (entry.travelAccum >= FORAGE_DISTANCE_PER_UNIT) {
        const required = Math.floor(entry.travelAccum / FORAGE_DISTANCE_PER_UNIT);
        const forage = entry.cargo.getItemCount?.(FORAGE_ITEM_ID) || 0;
        if (forage >= required) {
          entry.cargo.removeItem?.(FORAGE_ITEM_ID, required);
          entry.travelAccum -= required * FORAGE_DISTANCE_PER_UNIT;
        } else if (forage > 0) {
          entry.cargo.removeItem?.(FORAGE_ITEM_ID, forage);
          entry.travelAccum = Math.max(0, entry.travelAccum - forage * FORAGE_DISTANCE_PER_UNIT);
        } else {
          movement.velocity = { x: 0, y: 0 };
        }
      }

      if (slowTick) {
        const camp = this._findNearbyCamp(entry);
        if (camp) this._autoDeliver(entry, camp.camp);
      }
    }

    // 玩家靠近运输车：战斗外自动弹货舱（S01 箱子同款交互），关闭后 3 秒冷却。
    if (slowTick && !inCombat && playerPosition
      && (scene.simulationClock?.now?.() || performance.now()) >= this._openCooldownUntil
      && scene.cargoTransferView && scene.cargoTransferView.visible !== true) {
      const near = this.pickAt(playerPosition, OPEN_CARGO_RADIUS);
      if (near) {
        this._openCooldownUntil = (scene.simulationClock?.now?.() || performance.now()) + OPEN_CARGO_COOLDOWN_MS;
        this.openCargo();
      }
    }
  }

  /**
   * 世界输入（左键点击车辆打开货舱），由 AFTER_SCENE 帧钩子驱动（输入清帧前）。
   * update 的旧时机在 updateAfterBase（inputFlow.flush 清帧之后），mouse.clicked
   * 恒为 false，左键点车从未生效。面板打开时点击由 CargoTransferView.handleInput
   * 在模态层先消费，本方法不会双触发。
   */
  handleWorldInput() {
    const scene = this.scene;
    if (this.carts.size === 0) return;
    const input = scene.inputManager;
    if (!input?.isMouseClicked?.() || input.getMouseButton?.() !== 0) return;
    if (!scene.cargoTransferView || scene.cargoTransferView.visible === true) return;
    const world = input.getMouseWorldPosition?.();
    const clicked = this.pickAt(world, 56);
    const nowMs = scene.simulationClock?.now?.() || performance.now();
    if (clicked && nowMs - (Number(this._lastClickAt) || 0) > 400) {
      this._lastClickAt = nowMs;
      this.openCargo();
    }
  }

  /** 击毁：执行货损、把剩余货物生成死亡掉落、实体退场。幂等；掉落失败则恢复存活重试。 */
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
    const burned = isBurning(entity) || entry.burned === true;
    const loss = resolveConvoyCargoLoss(entries, { burned });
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
    // 净粮流销毁账（20 文档 §3.5）：只有掉落已确认生成、车辆正式销毁后才记不可逆损失，回滚路径不记
    let lostFood = 0;
    loss.entries.forEach((row, index) => {
      if (row.itemId !== CART_FOOD_ITEM_ID) return;
      const beforeQty = Math.max(0, Math.floor(Number(stacks[index]?.quantity) || 0));
      lostFood += Math.max(0, beforeQty - Math.max(0, Number(row.quantity) || 0));
    });
    if (lostFood > 0) (this.scene.foodLedgerSystem || null)?.recordDestruction?.(lostFood);
    const position = entity.getComponent('transform')?.position || { x: 0, y: 0 };
    this.scene.floatingTextManager?.addText?.(
      position.x, position.y - 42,
      burned ? '运输车被烧毁，物资大半损失' : '运输车被击毁，货物散落',
      '#ff9b6a'
    );
    this.scene._showScreenTip?.(
      `运输车${burned ? '被烧毁' : '被击毁'}：损失 ${loss.totalLost} 件物资，剩余货物已掉落在地。`,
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

  /** 打开运输车货舱（与营地仓库共用 CargoTransferView，背包 ⇄ 车厢）。 */
  openCargo() {
    const entry = [...this.carts.values()].find(cart => !cart.destroyed) || null;
    if (!entry || !this.scene.cargoTransferView) {
      this.scene._showScreenTip?.('当前没有运输车。', { title: '运输车' });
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
    const modeLabels = { follow: '跟随军团', hold: '原地待命', move: '自主移动' };
    const buildSnapshot = (direction = 'toCargo', statusMessage = '', statusType = 'info') => ({
      title: `运输车（${modeLabels[entry.mode] || entry.mode}）`,
      storageLabel: '运输车',
      direction,
      inventory: {
        items: summarize(playerInventory),
        usedSlots: playerInventory?.getUsedSlotCount?.() || 0,
        maxSlots: playerInventory?.capacitySlots ?? playerInventory?.maxSlots ?? 0
      },
      cargo: {
        items: summarize(entry.cargo),
        total: entry.cargo.getUsedSlotCount?.() || 0,
        capacity: Number(entry.cargo.maxSlots) || CART_CARGO_SLOTS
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
      if (command.type === 'action') {
        // 每辆车自己的控制方式：跟随军团 / 原地驻停（2026-12-10 裁定 1）。
        const result = this.setMode(vehicleId, command.key);
        if (result?.ok === true) {
          this._applyCartActions(view, entry);
        }
        if (this._cargoViewActive && view.visible) {
          view.setSnapshot(buildSnapshot(
            view.direction,
            result?.ok === true
              ? (command.key === 'follow' ? '运输车改为跟随军团。' : '运输车原地驻停。')
              : (result?.code || '切换失败。'),
            result?.ok === true ? 'success' : 'error'
          ));
        }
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
    view.open(buildSnapshot(), { actions: this._cartActions(entry) });
    return { ok: true, vehicleEntityId: vehicleId, cargoId: `${vehicleId}:cargo` };
  }

  /** 货舱面板底部动作按钮（跟随军团/原地驻停，当前模式高亮）。 */
  _cartActions(entry) {
    return [
      { key: 'follow', label: '跟随军团', active: entry.mode === 'follow' },
      { key: 'hold', label: '原地待命', active: entry.mode === 'hold' }
    ];
  }

  /** 动作点击后刷新按钮高亮（面板保持打开，不重开）。 */
  _applyCartActions(view, entry) {
    if (view) view.actions = this._cartActions(entry);
  }

  /** 跨场景：旧实体随旧 chunk 卸载，这里按快照在新场景重建，货物不丢。 */
  _migrateToScene(sceneId) {
    this._pendingMigration = this.serialize();
    for (const entry of [...this.carts.values()]) {
      this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
      this.scene.entityStore?.remove?.(entry.entity);
    }
    this.carts.clear();
    for (const entry of [...this.horses.values()]) {
      this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
      this.scene.entityStore?.remove?.(entry.entity);
    }
    this.horses.clear();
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
    // 战马档案：只记数量，读档/迁移在玩家旁重建（马不自主移动，位置无需持久化）。
    if (snapshot?.kind === 'horse') {
      return this.spawnHorse({ position: null }).ok === true;
    }
    const summoned = this.spawnCart({ position: null, mode: snapshot.mode === 'hold' ? 'hold' : 'follow' });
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

  /** 存档：车辆运行态 + 货舱槽位 + 战马数量（旧档无此字段时由调用方按空数组处理）。 */
  serialize() {
    const carts = [...this.carts.values()].filter(entry => !entry.destroyed).map(entry => ({
      vehicleEntityId: entry.entity.id,
      mode: entry.mode,
      hp: Math.max(0, Math.floor(Number(entry.entity.getComponent('stats')?.hp) || 0)),
      burned: entry.burned === true,
      travelAccum: Math.max(0, Number(entry.travelAccum) || 0),
      // 与 CargoComponent.serialize 同口径：无实例物品带 quantity，实例物品带 mutable。
      cargo: entry.cargo.exportRuntimeStates()
    }));
    const horses = [...this.horses.values()].map(() => ({ kind: 'horse' }));
    return [...carts, ...horses];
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

  /** 制造/事务回滚：静默移除刚生成的车，不执行击毁货损/掉落。 */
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
    for (const entry of this.horses.values()) {
      this.scene.context?.systems?.vehicle?.unregisterVehicle?.(entry.entity);
      this.scene.entityStore?.remove?.(entry.entity);
    }
    this.horses.clear();
    this._pendingMigration = null;
  }
}

export default PlayerConvoyFlow;
