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
 * SceneConvoyFlow - 押运队场景业务流（粮道二期/三期 + M3 3A）。
 *
 * 从 SceneGameplaySystemAssembler 抽出的独立 Flow：
 * - convoy.* 命令注册（装配/装车/出发/指令/伏击结算/追回/卸货）
 * - 押运闭环命令 army.escortConvoy（粮道三期 D）
 * - 载具实体生成与落点可通行校验（ConvoySystem 适配回调）
 * - 押运到达检测（每帧 AFTER_SCENE 距目标仓 48px 自动卸货入仓）
 */
export class SceneConvoyFlow {
  /**
   * @param {object} scene - 场景实例
   * @param {object} [options]
   * @param {(id: string) => object|null} [options.resolveInventory] - 背包容器解析
   * @param {(type: string, handler: Function) => void} [options.register] - 场景命令注册器
   */
  constructor(scene, { resolveInventory = null, register = null } = {}) {
    this.scene = scene;
    this._resolveInventory = typeof resolveInventory === 'function' ? resolveInventory : () => null;
    this._register = typeof register === 'function' ? register : null;
    /** 押运到达登记：convoyId → { campId, campName, position } */
    this._marchTargets = new Map();
  }

  /** 押运命令：装配/装车/出发/指令/卸货/伏击结算/追回。 */
  registerCommands(convoySystem) {
    const scene = this.scene;
    const register = (type, handler) => {
      if (this._register) this._register(type, handler);
    };
    register('convoy.assemble', payload => convoySystem.assemble({
      templateId: payload.templateId,
      convoyId: payload.convoyId,
      vehicleEntityId: payload.vehicleEntityId,
      cargoId: payload.cargoId || (payload.vehicleEntityId ? `${payload.vehicleEntityId}:cargo` : null),
      escortIds: payload.escortIds,
      vehicleDefinitionId: payload.vehicleDefinitionId,
      position: payload.position,
      spawnPosition: payload.spawnPosition,
      vehicleRadius: payload.vehicleRadius,
      operationId: payload.operationId
    }));
    register('convoy.load', payload => convoySystem.load(payload));
    register('convoy.dispatch', payload => convoySystem.dispatch(payload));
    register('convoy.order', payload => convoySystem.setOrder(payload));
    register('convoy.resolveAmbush', payload => convoySystem.resolveAmbush(payload));
    register('convoy.recover', payload => convoySystem.recover(payload));
    register('convoy.unload', payload => {
      const characterId = payload.characterId || scene.playerEntity?.id;
      const inventory = payload.target === 'stash'
        ? null
        : this._resolveInventory(payload.inventoryId || `${characterId}:inventory`);
      return convoySystem.unload({ ...payload, inventory });
    });
  }

  /**
   * 押运闭环（粮道三期 D）：从源仓押运粮草到目标仓——
   * 仓扣粮 → 载具真实生成 → 装货舱 → 出发 → MovementSystem 推进 → 到达自动入仓。
   * 出现位置双模式：源仓与目标仓同场景 → 队从源仓出发；跨场景 → 源仓账面扣粮，
   * 队从目标仓进入点（entryPosition）出现，模拟「从其他场景押粮进来」；
   * 改配置里的 entryPosition 即可构造任意来向的押运。
   */
  registerEscortCommand({ register, convoySystem, foodLedgerSystem, guard, sync }) {
    const scene = this.scene;
    register('army.escortConvoy', payload => {
      const missingConvoy = guard(convoySystem, 'convoyUnavailable');
      if (missingConvoy) return missingConvoy;
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const source = foodLedgerSystem.camps.get(String(payload.sourceCampId || ''));
      const target = foodLedgerSystem.camps.get(String(payload.targetCampId || ''));
      if (!source) return { ok: false, code: 'unknownCamp', campId: payload.sourceCampId };
      if (!target) return { ok: false, code: 'unknownCamp', campId: payload.targetCampId };
      if (String(source.campId) === String(target.campId)) return { ok: false, code: 'sameCamp' };
      // 押运终点必须在当前场景（跨场景行军表现留后续批）；源仓任意场景
      const currentSceneId = scene.currentSceneId || scene.sceneId || null;
      if (!target.position) return { ok: false, code: 'campPositionUnavailable', campId: target.campId };
      if (!currentSceneId || target.sceneId !== currentSceneId) {
        return { ok: false, code: 'targetSceneMismatch', targetSceneId: target.sceneId, currentSceneId };
      }
      const sameScene = source.sceneId != null
        && source.sceneId === target.sceneId
        && source.position != null;
      const spawnPosition = sameScene
        ? { x: source.position.x, y: source.position.y }
        : (target.entryPosition || target.position);
      const stockFood = Math.max(0, Math.floor(Number(source.stock?.food) || 0));
      if (stockFood <= 0) return { ok: false, code: 'campEmpty', campId: source.campId };
      const template = scene.gameLoader?.getRegistry?.('convoys')?.get?.('convoy.light_cart') || null;
      const capacity = Math.max(1, Math.floor(Number(template?.cargoCapacity) || 80));
      const want = Math.min(capacity, stockFood);
      const opId = payload.operationId
        || `escort:${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
      // ① 仓扣粮（幂等；跨场景源仓为账面扣粮）
      const took = foodLedgerSystem.takeFromCamp({
        campId: source.campId, entries: { food: want }, operationId: `${opId}:take`
      });
      if (!took.ok) return took;
      const delivered = Math.max(0, Math.floor(Number(took.delivered?.food) || 0));
      if (delivered <= 0) return { ok: false, code: 'campEmpty', campId: source.campId };
      const rollback = () => foodLedgerSystem.addCampStock({
        campId: source.campId, entries: { food: delivered }, operationId: `${opId}:rollback`
      });
      // ② 装配押运队（载具真实生成：同场景从源仓，跨场景从目标仓进入点）
      const assembled = convoySystem.assemble({
        templateId: 'convoy.light_cart',
        convoyId: `convoy-${opId}`,
        position: spawnPosition,
        operationId: `${opId}:assemble`
      });
      if (!assembled.ok) { rollback(); return assembled; }
      const convoyId = String(assembled.convoyId);
      // ③ 粮入货舱（失败回滚入仓）
      const loaded = convoySystem.loadCargoDirect({
        convoyId, itemId: 'resource.food', quantity: delivered, operationId: `${opId}:load`
      });
      if (!loaded.ok) { rollback(); return loaded; }
      // ④ 出发行军
      const dispatched = convoySystem.dispatch({ convoyId, operationId: `${opId}:dispatch` });
      if (!dispatched.ok) { rollback(); return dispatched; }
      // ⑤ 载具沿路径移动（MovementSystem 对所有实体推进 path，现有机制接管）
      const vehicle = scene.entityStore?.get?.(convoySystem.getConvoy?.(convoyId)?.vehicleEntityId) || null;
      vehicle?.getComponent?.('movement')?.setPath?.([{ x: target.position.x, y: target.position.y }]);
      // ⑥ 登记到达检测（march tick 距目标 48px 自动卸货入仓）
      this._marchTargets.set(convoyId, {
        campId: target.campId,
        campName: target.campId,
        position: { x: target.position.x, y: target.position.y }
      });
      sync();
      return {
        ok: true, convoyId, delivered, mode: sameScene ? 'sameScene' : 'entryPoint',
        sourceCampId: source.campId, targetCampId: target.campId, status: 'MARCHING'
      };
    });
  }

  /**
   * 押运到达检测（粮道三期 D，AFTER_SCENE 每帧）：MARCHING 押运队载具距目标仓
   * 48px 内 → 自动 unload target:'camp' 入仓；押运终结/载具丢失时清除登记。
   */
  updateMarch() {
    const scene = this.scene;
    const convoySystem = scene.convoySystem;
    const targets = this._marchTargets;
    if (!convoySystem || targets.size === 0) return;
    for (const [convoyId, march] of [...targets]) {
      const convoy = convoySystem.convoys?.get?.(convoyId) || null;
      if (!convoy || ['DELIVERED', 'LOST', 'DESTROYED'].includes(convoy.status)) {
        targets.delete(convoyId);
        continue;
      }
      if (convoy.status !== 'MARCHING') continue;
      const position = scene.entityStore?.get?.(convoy.vehicleEntityId)
        ?.getComponent?.('transform')?.position || null;
      if (!position) { targets.delete(convoyId); continue; }
      const dx = march.position.x - Number(position.x);
      const dy = march.position.y - Number(position.y);
      if (Math.hypot(dx, dy) > 48) continue;
      targets.delete(convoyId);
      const result = convoySystem.unload({
        convoyId,
        target: 'camp',
        campId: march.campId,
        operationId: `arrive:${convoyId}`
      });
      if (result?.ok) {
        scene.syncFoodLedgerArmies?.();
        scene.syncWarLogisticsState?.();
        scene.floatingTextManager?.addText?.(
          Number(position.x), Number(position.y) - 28, '押运抵达', '#59d96b'
        );
      }
    }
  }

  /** 载具落点可通行校验：无移动系统（纯测试/无地形场景）时原样放行。 */
  resolveVehicleSpawnPosition(candidate, radius) {
    if (!candidate) return null;
    const movementSystem = this.scene.context?.systems?.movement || this.scene.movementSystem;
    if (typeof movementSystem?.canMoveTo !== 'function') return { x: candidate.x, y: candidate.y };
    return movementSystem.canMoveTo(candidate.x, candidate.y, null)
      ? { x: candidate.x, y: candidate.y }
      : null;
  }

  /**
   * 载具实体生成适配器（模块 3 3A 薄适配）：按 vehicles 定义经 EntityFactory 生成，
   * 挂入实体仓库与 VehicleSystem（货舱由定义 cargo 字段生成 CargoComponent）。
   */
  spawnVehicle({ definitionId, position, convoyId } = {}) {
    const scene = this.scene;
    const definition = scene.gameLoader?.getRegistry?.('vehicles')?.get?.(definitionId);
    if (!definition) return { ok: false, code: 'unknownVehicle' };
    const factory = scene.entityFactory;
    if (typeof factory?.createVehicle !== 'function') return { ok: false, code: 'vehicleSpawnUnavailable' };
    const entityId = `${convoyId}:vehicle`;
    const entity = factory.createVehicle({
      ...JSON.parse(JSON.stringify(definition)),
      id: entityId,
      position: { x: position.x, y: position.y },
      team: 'friendly'
    });
    if (!entity) return { ok: false, code: 'vehicleSpawnUnavailable' };
    entity.vehicleDefinitionId = definitionId;
    entity.sceneId = scene.currentSceneId || scene.sceneId || null;
    scene.entityStore?.add?.(entity);
    scene.context?.systems?.vehicle?.registerVehicle?.(entity);
    return {
      ok: true,
      vehicleEntityId: entity.id,
      cargoId: `${entity.id}:cargo`,
      position: { x: position.x, y: position.y }
    };
  }
}

export default SceneConvoyFlow;
