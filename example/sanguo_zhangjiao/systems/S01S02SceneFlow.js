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

import { Logger } from '../../../src/core/Logger.js';
import { InventoryComponent } from '../../../src/ecs/components/InventoryComponent.js';
import { SceneContainerInventoryRegistry } from '../../../src/core/scene/SceneContainerInventoryRegistry.js';

const SPECIAL_FAINT_LABELS = Object.freeze({
  passerby: '路人救援', patrol: '小股官兵救援', temporaryCamp: '临时扎营'
});

const REFUEL_PROGRESS_OWNER = 'campfireRefuel';
const REFUEL_DURATION_SECONDS = 1;
const SHELTER_CONSTRUCTION_PROGRESS_OWNER = 's01ShelterConstruction';
const RECIPE_ACTION_PROGRESS_OWNER = 's01RecipeAction';
const OVERNIGHT_SLEEP_PROGRESS_OWNER = 's01OvernightSleep';
const OVERNIGHT_SLEEP_DURATION_SECONDS = 6;
const OVERNIGHT_SLEEP_ZZZ_INTERVAL_SECONDS = 1.1;
const RECIPE_ACTION_RANGE = 96;
const RECIPE_ACTIONS = Object.freeze({
  's01.roastedWolfMeat': Object.freeze({
    workstationId: 's01.cookingRack', placementId: 'S01-prop-cooking-rack', duration: 3,
    kind: 'cooking', inputImageId: 's01.item.rawWolfMeat', outputImageId: 's01.food.roastedWolfMeat',
    outputItemId: 'food.roasted_wolf_meat',
    inputSize: Object.freeze({ width: 42, height: 34 }), outputSize: Object.freeze({ width: 44, height: 36 })
  }),
  's01.roastedRabbitMeat': Object.freeze({
    workstationId: 's01.cookingRack', placementId: 'S01-prop-cooking-rack', duration: 2,
    kind: 'cooking', inputImageId: 's01.item.rawWolfMeat', outputImageId: 's01.food.roastedWolfMeat',
    outputItemId: 'food.roasted_rabbit_meat',
    inputSize: Object.freeze({ width: 34, height: 26 }), outputSize: Object.freeze({ width: 36, height: 28 })
  }),
  's01.wolfHideVest': Object.freeze({
    workstationId: 's01.tanningRack', placementId: 'S01-prop-tanning-rack', duration: 3,
    kind: 'tanning', inputImageId: 's01.item.wolfHide', outputImageId: 's01.equipment.wolfHideVest',
    outputItemId: 'equipment.s01.wolf_hide_vest',
    inputSize: Object.freeze({ width: 48, height: 38 }), outputSize: Object.freeze({ width: 46, height: 52 })
  }),
  's01.wolfHideBracers': Object.freeze({
    workstationId: 's01.tanningRack', placementId: 'S01-prop-tanning-rack', duration: 2,
    kind: 'tanning', inputImageId: 's01.item.wolfHide', outputImageId: 's01.equipment.wolfHideBracers',
    outputItemId: 'equipment.s01.wolf_hide_bracers',
    inputSize: Object.freeze({ width: 48, height: 38 }), outputSize: Object.freeze({ width: 48, height: 40 })
  }),
  's01.wolfHideSkirt': Object.freeze({
    workstationId: 's01.tanningRack', placementId: 'S01-prop-tanning-rack', duration: 3,
    kind: 'tanning', inputImageId: 's01.item.wolfHide', outputImageId: 's01.equipment.wolfHideSkirt',
    outputItemId: 'equipment.s01.wolf_hide_skirt',
    inputSize: Object.freeze({ width: 48, height: 38 }), outputSize: Object.freeze({ width: 46, height: 44 })
  }),
  's01.wolfHideBoots': Object.freeze({
    workstationId: 's01.tanningRack', placementId: 'S01-prop-tanning-rack', duration: 3,
    kind: 'tanning', inputImageId: 's01.item.wolfHide', outputImageId: 's01.equipment.wolfHideBoots',
    outputItemId: 'equipment.s01.wolf_hide_boots',
    inputSize: Object.freeze({ width: 48, height: 38 }), outputSize: Object.freeze({ width: 42, height: 34 })
  })
});
const LEGACY_WORKSTATIONS = new Set(Object.values(RECIPE_ACTIONS).map(action => action.workstationId));
const FIRST_WOLF_PREFIX = 'S01-first-wolf-';
const FIRST_WOLF_CORPSE_RETRY_INTERVAL_SECONDS = 0.1;
const FIRST_WOLF_CORPSE_MAX_ATTEMPTS = 30;
const SHELTER_CHEST_INVENTORY_ID = 's01-shelter-chest:inventory';
/** 玩家储物箱（2026-12-10 用户裁定）：全局唯一容器——所有营地的储物箱互通同一份；
 *  与营地仓（FoodLedgerSystem.camps，公用外部可见）不同，储物箱私有只有玩家能用。 */
const PLAYER_STASH_INVENTORY_ID = 'player-stash:inventory';

/** P1.1/P1.3 S01 生存流程协调器；领域写入统一提交 canonical command。 */
export class S01S02Coordinator {
  constructor(scene) {
    if (!scene) throw new TypeError('S01S02Coordinator requires scene');
    this.scene = scene;
    this.shelterChestInventories = new SceneContainerInventoryRegistry();
    this.shelterChestInventory = this.shelterChestInventories.register(
      SHELTER_CHEST_INVENTORY_ID,
      new InventoryComponent({ maxSlots: 12 })
    );
    // 玩家储物箱：30 栏全局共享（跨场景/跨据点同一容器，随 containerInventories 全量段入档）
    this.playerStashInventory = this.shelterChestInventories.register(
      PLAYER_STASH_INVENTORY_ID,
      new InventoryComponent({ maxSlots: 30 })
    );
    this.playerStashContext = false;
    this.scene.context.services.containerInventories = this.shelterChestInventories;
    // 军营粮草容器是易失登记（不参与存档校验）；注册表可能晚于装配创建，这里补一次同步。
    this.scene.syncCampContainers?.();
    this.shelterChestTransferBusy = false;
    // 启动随机数：操作账本随存档持久化（TTL 24h），重载后递增序号重置会与旧账本条目
    // 同 id 不同 payload 冲突（operationConflict），或同 payload 误重放旧结果。
    this.sequenceBootNonce = `b${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.sequence = 0;
    this.refuelCampfireInFlight = null;
    this.refuelCampfireProgress = null;
    this.overnightSleepInFlight = null;
    this.overnightSleepProgress = null;
    this._sleepPoseState = null;
    this.shelterConstructionProgressActive = false;
    this.recipeActionInFlight = null;
    this.recipeActionProgress = null;
    // 生产工位（ProductionSystem）在本场景的进行中会话；null = 无生产。
    this.productionProgressStationId = null;
    this.productionCollectInFlight = false;
    this.productionRetryElapsed = 0;
    this.pendingAxeDiscovery = false;
    this.cookingRackRecoveryElapsed = 0;
    this.cookingRackRecoveryInFlight = false;
    this.initialToolRevealPending = false;
    this.initialToolRevealRetryElapsed = 0;
    this.pendingWolfDiscovery = false;
    this.firstWolfRetreatDone = false;
    this.pendingClimb = false;
    this.climbCompletionInFlight = false;
    this.pendingPlacementReveals = new Map();
    // 当前 S01 会话中已确认的放置后续，避免健康对象被每帧重新加入补偿队列。
    this.resolvedPlacementContinuations = new Set();
    this.pendingRevealRetryElapsed = 0;
    this.pendingRevealRetryInFlight = false;
    this.s01TimePhaseInitialized = false;
    this.s01WeatherPhaseInitialized = false;
    this.s01TimePauseOwned = false;
    this.shelterWeatherSystem = null;
    this.shelterWeatherPaused = false;
    this.firstWolfCorpsePending = null;
    this.firstWolfCorpseRetryElapsed = 0;
    this.firstWolfCorpseRetryInFlight = false;
    this.backpackOpenedInFlight = null;
  }

  _story() {
    return this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
  }

  /**
   * 玩家脚下世界格的场景归属（物理事实）。
   * currentSceneId 是传送回调维护的运行时变量，enterStreamedScene 投影失败时的
   * restore 会让它停留在旧值（玩家已被传进新场景）——场景判定不能只信它。
   */
  _playerChunkSceneId() {
    const position = this.scene.playerEntity?.getComponent?.('transform')?.position;
    const manager = this.scene.worldStreamingManager;
    if (!position || !manager?.worldToChunk || !manager?.getSceneId) return null;
    const center = manager.worldToChunk(position.x, position.y);
    return center ? (manager.getSceneId(center.col, center.row) || null) : null;
  }

  _isInShelterInterior() {
    if (this.scene.currentSceneId === 'S01-C01') return true;
    return this._playerChunkSceneId() === 'S01-C01';
  }

  _isInMainScene() {
    if (this.scene.currentSceneId === 'S01') return true;
    return this._playerChunkSceneId() === 'S01';
  }

  /** 室内不绘制也不推进天气；Region 切换重建 WeatherSystem 时按实例重新应用。 */
  _syncShelterWeatherPause() {
    const weatherSystem = this.scene.weatherSystem || null;
    const shouldPause = this._isInShelterInterior();
    if (this.shelterWeatherSystem === weatherSystem && this.shelterWeatherPaused === shouldPause) return false;
    this.shelterWeatherSystem = weatherSystem;
    this.shelterWeatherPaused = shouldPause;
    weatherSystem?.setPaused?.(shouldPause);
    return true;
  }

  _buildShelterChestSnapshot({ direction = null, statusMessage = '', statusType = 'info' } = {}) {
    const summarize = inventory => (inventory?.exportItems?.() || []).map(stack => ({
      itemId: stack?.item?.id || '', name: stack?.item?.name || stack?.item?.id || '未知物品',
      imageId: stack?.item?.imageId || stack?.item?.assetId || null,
      quantity: Math.max(0, Math.floor(Number(stack?.quantity) || 0))
    })).filter(entry => entry.itemId && entry.quantity > 0);
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    return {
      title: '小庇护所 · 储物箱', storageLabel: '箱子',
      direction: direction || this.scene.cargoTransferView?.direction || 'toCargo',
      inventory: { items: summarize(inventory), usedSlots: inventory?.getUsedSlotCount?.() || 0, maxSlots: inventory?.capacitySlots ?? inventory?.maxSlots ?? 0 },
      cargo: { items: summarize(this.shelterChestInventory), total: this.shelterChestInventory.getUsedSlotCount?.() || 0, capacity: this.shelterChestInventory.maxSlots || 0 },
      statusMessage, statusType
    };
  }

  openShelterChest() {
    // 不在室内是 interact 无差别监听的正常分支，不是执行错误（避免污染失败诊断）
    if (!this._isInShelterInterior()) return { ok: true, skipped: true, status: 'notInShelterInterior' };
    if (!this.scene.cargoTransferView) return false;
    this.scene.cargoTransferView.open(this._buildShelterChestSnapshot());
    return true;
  }

  async handleShelterChestCommand(command = {}) {
    if (!this.scene.cargoTransferView?.visible || !this._isInShelterInterior()) return false;
    if (command.type === 'close') {
      if (!this.shelterChestTransferBusy) this.scene.cargoTransferView.close();
      return true;
    }
    if (command.type !== 'transfer' || this.shelterChestTransferBusy) return true;
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const direction = command.direction === 'toInventory' ? 'toInventory' : 'toCargo';
    const quantity = Math.max(1, Math.floor(Number(command.quantity) || 1));
    const sourceId = direction === 'toCargo' ? `${this.scene.playerEntity?.id}:inventory` : SHELTER_CHEST_INVENTORY_ID;
    const targetId = direction === 'toCargo' ? SHELTER_CHEST_INVENTORY_ID : `${this.scene.playerEntity?.id}:inventory`;
    if (!inventory) return false;
    this.shelterChestTransferBusy = true;
    this.scene.cargoTransferView.setBusy(true);
    let result;
    try {
      result = await this.scene.submitItemIntent('item.transfer', { sourceId, targetId, itemId: command.itemId, quantity,
        checkpointId: 'checkpoint.S01.shelterChest', context: { sceneId: 'S01', containerId: SHELTER_CHEST_INVENTORY_ID, direction } },
      { operationId: this.shelterChestInventories.nextOperationId(SHELTER_CHEST_INVENTORY_ID) });
    } finally {
      this.shelterChestTransferBusy = false;
      this.scene.cargoTransferView.setBusy(false);
    }
    this.scene.cargoTransferView.setSnapshot(this._buildShelterChestSnapshot({ direction,
      statusMessage: result?.ok ? `已转移 ${result.value?.accepted || 0} 件物品。` : (result?.code || '转移失败，状态未改变。'),
      statusType: result?.ok ? 'success' : 'error' }));
    return true;
  }

  /**
   * 玩家储物箱（2026-12-10 用户裁定）：所有营地的储物箱互通同一全局容器（30 栏，
   * 私有——只有玩家能存取）。走近箱子按 E 打开（CargoTransferView，背包 ⇄ 储物箱）。
   */
  _buildStashSnapshot({ direction = null, statusMessage = '', statusType = 'info' } = {}) {
    const summarize = inventory => (inventory?.exportItems?.() || []).map(stack => ({
      itemId: stack?.item?.id || '', name: stack?.item?.name || stack?.item?.id || '未知物品',
      imageId: stack?.item?.imageId || stack?.item?.assetId || null,
      quantity: Math.max(0, Math.floor(Number(stack?.quantity) || 0))
    })).filter(entry => entry.itemId && entry.quantity > 0);
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    return {
      title: '储物箱（私人·各营地互通）', storageLabel: '储物箱',
      direction: direction || this.scene.cargoTransferView?.direction || 'toCargo',
      inventory: { items: summarize(inventory), usedSlots: inventory?.getUsedSlotCount?.() || 0, maxSlots: inventory?.capacitySlots ?? inventory?.maxSlots ?? 0 },
      cargo: { items: summarize(this.playerStashInventory), total: this.playerStashInventory.getUsedSlotCount?.() || 0, capacity: this.playerStashInventory.maxSlots || 0 },
      statusMessage, statusType
    };
  }

  openStash() {
    if (!this.scene.cargoTransferView) return false;
    this.playerStashContext = true;
    this.stashTransferBusy = false;
    this.scene.cargoTransferView.open(this._buildStashSnapshot());
    return true;
  }

  closeStash() {
    this.playerStashContext = false;
    this.scene.cargoTransferView?.close?.();
  }

  async handleStashCommand(command = {}) {
    if (!this.scene.cargoTransferView?.visible || this.playerStashContext !== true) return false;
    if (command.type === 'close') {
      if (!this.stashTransferBusy) this.closeStash();
      return true;
    }
    if (command.type !== 'transfer' || this.stashTransferBusy) return true;
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const direction = command.direction === 'toInventory' ? 'toInventory' : 'toCargo';
    const quantity = Math.max(1, Math.floor(Number(command.quantity) || 1));
    const sourceId = direction === 'toCargo' ? `${this.scene.playerEntity?.id}:inventory` : PLAYER_STASH_INVENTORY_ID;
    const targetId = direction === 'toCargo' ? PLAYER_STASH_INVENTORY_ID : `${this.scene.playerEntity?.id}:inventory`;
    if (!inventory) return false;
    this.stashTransferBusy = true;
    this.scene.cargoTransferView.setBusy(true);
    let result;
    try {
      result = await this.scene.submitItemIntent('item.transfer', { sourceId, targetId, itemId: command.itemId, quantity,
        checkpointId: 'checkpoint.S02.playerStash', context: { sceneId: this.scene.currentSceneId, containerId: PLAYER_STASH_INVENTORY_ID, direction } },
      { operationId: this.shelterChestInventories.nextOperationId(PLAYER_STASH_INVENTORY_ID) });
    } finally {
      this.stashTransferBusy = false;
      this.scene.cargoTransferView.setBusy(false);
    }
    this.scene.cargoTransferView.setSnapshot(this._buildStashSnapshot({ direction,
      statusMessage: result?.ok ? `已转移 ${result.value?.accepted || 0} 件物品。` : (result?.code || '转移失败，状态未改变。'),
      statusType: result?.ok ? 'success' : 'error' }));
    return true;
  }

  _eventOperationId(eventData = {}, suffix) {
    const eventId = typeof eventData?.eventId === 'string' ? eventData.eventId.trim() : '';
    return eventId
      ? `${eventId}:s01:${suffix}`
      : `s01:${suffix}:${++this.sequence}`;
  }

  /** 进入独立庇护所 Region；保留跨区加载的稳定错误码供 Trigger 诊断。 */
  async enterShelter(eventData = {}) {
    // interact 触发器无差别监听：不在主场景（如在室内交互）属于正常分支，良性消费不写失败诊断
    // 场景判定带世界格兜底：currentSceneId 失同步时以玩家脚下世界格为准
    if (!this._isInMainScene()) {
      return { ok: true, skipped: true, status: 'notInMainScene' };
    }
    const entered = await this.scene.travelToRegion({
      sceneId: 'S01-C01',
      spawnRef: 'S01-C01-spawn-door',
      operationId: this._eventOperationId(eventData, 'enterShelter.teleport')
    });
    this._syncShelterWeatherPause();
    // 进屋成功即解除「出门」冷却：spawn 点就在门边，玩家原路返回不应被 1 秒冷却静默拒绝
    if (entered?.ok) this.scene.gameLoader?.triggerSystem?.clearCooldown?.('trg_s01_leave_shelter');
    return entered;
  }

  async leaveShelter(eventData = {}) {
    // interact 触发器无差别监听：不在室内属于正常分支，良性消费不写失败诊断（对齐下方 blockedUntilOvernight）
    if (!this._isInShelterInterior()) {
      Logger.info('[S01Flow] leaveShelter 跳过：currentSceneId =', this.scene.currentSceneId,
        '，玩家脚下世界格 =', this._playerChunkSceneId(), '（均非室内）');
      return { ok: true, skipped: true, status: 'notInShelter' };
    }
    const survival = this._story().s01Survival || {};
    if (survival.overnightCompleted !== true) {
      console.warn('[S01Flow] leaveShelter 拦截：overnightCompleted ≠ true（story.s01Survival =',
        JSON.stringify(survival), '）——玩家无法出门将无法自救，请检查存档/回滚链路');
      this.scene._showScreenTip('先靠近床睡觉。', { title: '仍需过夜' });
      // 这是被明确提示的流程前置，不是触发器执行错误；保持交互被消费但不写失败诊断。
      // skipped：前置拦截不占冷却名额，玩家睡完回来立刻出门不受冷却影响。
      return { ok: true, skipped: true, status: 'blockedUntilOvernight' };
    }
    const returned = await this.scene.travelToRegion({
      sceneId: 'S01',
      spawnRef: 'S01-spawn-shelter-rest',
      operationId: this._eventOperationId(eventData, 'leaveShelter.teleport')
    });
    this._syncShelterWeatherPause();
    if (!returned?.ok) {
      console.warn('[S01Flow] leaveShelter 传送失败:', JSON.stringify(returned || { code: 'shelterReturnFailed' }));
      return returned || { ok: false, code: 'shelterReturnFailed' };
    }
    // 出门成功即解除「进屋」冷却（对称握手）：门口立刻折返不应被冷却静默拒绝
    this.scene.gameLoader?.triggerSystem?.clearCooldown?.('trg_s01_enter_shelter');
    if (survival.shelterExitedAfterOvernight === true) return true;
    const committed = await this._submit(
      'story.s01.leaveShelter',
      {},
      this._eventOperationId(eventData, 'leaveShelter.story')
    );
    if (!committed?.ok) return committed;
    this.scene._campfireService?.extinguish?.();
    return true;
  }

  _submit(definitionId, payload = {}, operationId = null) {
    const gateway = this.scene.sceneRuntime?.commandGateway;
    const actorRef = this.scene.playerEntity?.id;
    if (!gateway || !actorRef) return Promise.resolve({ ok: false, code: 'commandGatewayUnavailable' });
    return gateway.execute({
      intentType: 'state.transaction', actorRef,
      operationId: operationId || `story:${definitionId}:${this.sequenceBootNonce}:${++this.sequence}`,
      payload: { definitionId, ...payload }
    });
  }

  markBackpackOpened() {
    if (this.scene.currentSceneId !== 'S01') return Promise.resolve({ ok: true, status: 'notApplicable' });
    if (this._story().s01Survival?.backpackOpened === true) {
      return Promise.resolve({ ok: true, status: 'alreadyCommitted' });
    }
    if (this.backpackOpenedInFlight) return this.backpackOpenedInFlight;

    const operationId = `story:s01:backpack-opened:${++this.sequence}`;
    const request = this._submit('story.s01.backpackOpened', {}, operationId)
      .then(result => {
        if (result?.ok === false && result.code === 'preconditionFailed'
          && this._story().s01Survival?.backpackOpened === true) {
          return { ok: true, status: 'alreadyCommitted' };
        }
        return result;
      })
      .finally(() => {
        if (this.backpackOpenedInFlight === request) this.backpackOpenedInFlight = null;
      });
    this.backpackOpenedInFlight = request;
    return request;
  }

  _spawnGroup(group) {
    // 权威生成：剧情流程补发（退避补偿/对账）与触发动作同权，story 模式组越过账本门
    return this.scene.context.services.placements?.spawn?.({ group, authoritative: true });
  }

  /** 玩家背包/装备中是否已持有指定 instanceId 的物品（用于防止世界放置在持有后重复生成）。 */
  _heldInstance(instanceId) {
    if (!instanceId) return false;
    const player = this.scene.playerEntity;
    if (!player) return false;
    const inventory = player.getComponent?.('inventory');
    if (inventory && (inventory.slots || []).some(stack => stack?.item?.instanceId === instanceId)) return true;
    const equipment = player.getComponent?.('equipment');
    if (equipment) {
      const equipped = equipment.getAllEquipment?.() || equipment.slots || {};
      for (const value of Object.values(equipped)) {
        if (value && value.instanceId === instanceId) return true;
      }
    }
    return false;
  }

  /** 新链序：只投放破旧斧头（旧剥皮刀改由首狼死亡时随 lootTable 在尸体旁掉落）。 */
  async _revealWornAxe() {
    const survival = this._story().s01Survival || {};
    const axe = survival.axeFound === true || this._heldInstance('S01-tool-axe-1')
      ? { ok: true, created: false }
      : await this._ensureSpawnedPlacement('S01-worn-axe', 'S01-pickup-worn-axe');
    if (!axe.ok) return false;
    this.initialToolRevealPending = false;
    this.initialToolRevealRetryElapsed = 0;
    return true;
  }

  _releaseS01TimePause() {
    if (!this.s01TimePauseOwned) return false;
    if (this.scene.timeSystem?.paused === true) this.scene.timeSystem.setPaused(false);
    this.s01TimePauseOwned = false;
    return true;
  }

  _resetS01AtmosphereProjection() {
    this._releaseS01TimePause();
    this.s01TimePhaseInitialized = false;
    this.s01WeatherPhaseInitialized = false;
  }

  _applyS01WeatherPhase(survival = this._story().s01Survival || {}, { force = false } = {}) {
    if (this.scene.currentSceneId !== 'S01') return false;
    const applyTime = force || !this.s01TimePhaseInitialized;
    const applyWeather = force || !this.s01WeatherPhaseInitialized;
    if (!applyTime && !applyWeather) return false;

    const overnightCompleted = survival.overnightCompleted === true;
    let applied = false;
    if (applyTime && this.scene.timeSystem?.setTimePeriod) {
      const periodApplied = this.scene.timeSystem.setTimePeriod(overnightCompleted ? 'morning' : 'lateNight');
      if (periodApplied !== false) {
        // S01 拥有这次暂停：默认深夜（过夜后为上午）不会自然漂移，
        // setTimePeriod 仍可由代码或 Trigger 显式改期；离开 S01 时释放暂停。
        this.scene.timeSystem.setPaused?.(true);
        this.s01TimePauseOwned = true;
        this.s01TimePhaseInitialized = true;
        applied = true;
      }
    }
    if (applyWeather && this.scene.weatherSystem?.setWeather) {
      const weatherApplied = this.scene.weatherSystem.setWeather(
        overnightCompleted ? 'clear' : 'heavyFog',
        { immediate: true }
      );
      if (weatherApplied !== false) {
        this.s01WeatherPhaseInitialized = true;
        applied = true;
      }
    }
    return applied;
  }

  /** 读档后接管 S01 氛围；有合法快照时保留其时刻与天气，只重建暂停所有权。 */
  projectRestoredAtmosphere({ hasTimeState = false, hasWeatherState = false } = {}) {
    // 旧所有权属于被替换状态，不能在反序列化之后再 release，否则会篡改存档 paused。
    this.s01TimePauseOwned = false;
    this.s01TimePhaseInitialized = false;
    this.s01WeatherPhaseInitialized = false;
    if (this.scene.currentSceneId !== 'S01') return false;

    if (hasTimeState && this.scene.timeSystem) {
      this.scene.timeSystem.setPaused?.(true);
      this.s01TimePauseOwned = true;
      this.s01TimePhaseInitialized = true;
    }
    if (hasWeatherState && this.scene.weatherSystem) {
      this.s01WeatherPhaseInitialized = true;
    }
    this._applyS01WeatherPhase(this._story().s01Survival || {});
    return true;
  }

  _deriveRestoredTutorialId(survival = this._story().s01Survival || {}) {
    if (survival.firstWolfKilled === true && survival.wolfSkinned !== true) return 's01.durability';
    if (survival.firstWolfSpotted === true && survival.firstWolfKilled !== true) return 's01.attack';
    // 新链序：点火→采野果→吃野果→拾斧头→砍柴→杀首狼→发现剥皮刀→剥皮，读档按最近未完成环节推导
    if (survival.axeFound === true && survival.woodGathered !== true) return 's01.chopWood';
    if (survival.berryEaten === true && survival.axeFound !== true) return 's01.pickup';
    if (survival.berriesGathered === true && survival.berryEaten !== true) return 'tutorial-001';
    if (survival.campfireLit === true && survival.berriesGathered !== true) return 's01.gather';
    if (survival.campfireLit !== true) return 's01.move';
    return null;
  }

  /** 存档没有可恢复的活动教程时，仅按已提交 StoryState 投影当前目标，不重放 Trigger。 */
  projectRestoredProgress() {
    if (this.scene.currentSceneId === 'S02') return this.reconcileS02RestoredState();
    if (this.scene.currentSceneId !== 'S01' || this.scene.tutorialSystem?.getCurrentTutorial?.()) return false;
    const tutorialId = this._deriveRestoredTutorialId();
    if (!tutorialId || this.scene._tutorialFlow?.isCompleted?.(tutorialId) === true) return false;
    const shown = this.scene._tutorialFlow?.show?.(tutorialId, {
      restored: true,
      derivedFromStory: true
    }) === true;
    if (shown) Logger.log('[S01S02Coordinator] 已按存档 StoryState 重投影当前目标', tutorialId);
    return shown;
  }

  /**
   * S02 读档/回滚后的剧情碎片重放（v3）：附身与围剿恢复由 sceneEnter 触发器
   * （trg_s02_story_possess_restore / trg_s02_raid_restore 等）按剧情事实处理，
   * 此处只补放三类残留——开场救援对话、20 信众随军入列、倒地状态清理。
   * - 未裁决 → 重放开场对话第一句（dialogue.s02.prologue，2026-12-21 拆分）；
   *   播完由 possessAfterCollapse 事件触发器接棒：切换张角 + 接播救援对话
   *   （dialogue.s02.rescueOrder），对话结束触发器提交救人事实，无玩家选择。
   * - 已裁决且未起事 → 补放 20 信众（army-column 生成 + 入村行军）
   * - 倒地残留（v2 担架救援已废弃）→ 解除倒地，避免操作硬锁
   */
  reconcileS02RestoredState() {
    const scene = this.scene;
    if (scene.currentSceneId !== 'S02') return false;
    const choice = this._readStoryPath('s02ZhangjiaoChoice');
    const downed = scene.playerDowned === true || scene.playerEntity?.plotDowned === true;
    const rescue = scene.s02ArmyRescueCoordinator || null;

    if (!choice) {
      if (scene.dialogueSystem?.isDialogueActive?.() !== true) {
        const started = scene.dialogueSystem?.startDialogue?.('dialogue.s02.prologue', { sceneId: 'S02' }) === true;
        if (started) Logger.log('[S01S02Coordinator] S02 读档重放开场对话（张角救人）');
        return started;
      }
      return false;
    }
    if (this._readStoryPath('s02RevoltConfirmed') === true) {
      if (downed) rescue?.awakenFromRescue?.();
      return false;
    }
    const spawned = scene.context?.services?.placements?.spawnGroup?.('S02-army-column') || null;
    const marched = rescue?.marchArmy?.({
      armyId: 'army.s02.column',
      routeId: 'path.s02.column.entry',
      scenarioId: 'scenario.command.army.march'
    });
    if (downed) rescue?.awakenFromRescue?.();
    if (spawned?.ok === true || marched?.ok === true) {
      Logger.log('[S01S02Coordinator] S02 读档补放 20 信众随军入列', { spawned: spawned?.ok === true, marched: marched?.ok === true });
      return true;
    }
    return false;
  }

  _activateWolf(wolf) {
    const player = this.scene.playerEntity;
    if (!wolf || !player || wolf.isDead || wolf.isDying) return false;
    const combat = wolf.getComponent?.('combat');
    if (!combat || this.scene.aiSystem?.activateAI?.(wolf, 'aggressive') !== true) return false;
    if (!combat.hasTarget?.() || combat.target !== player) combat.setTarget?.(player);
    return true;
  }

  _activateFirstWolf(wolf = this.scene.entityStore?.getById?.('S01-first-wolf-1')) {
    return this._activateWolf(wolf);
  }

  /** 首狼个体（含尸体）：经 _ensureSpawnedPlacement 单独生成、不经组管理，场景存档需显式捕获。 */
  captureFirstWolfEntities() {
    if (this.scene.currentSceneId !== 'S01') return [];
    const count = this._firstWolfCount();
    const entities = [];
    for (let index = 1; index <= count; index += 1) {
      const entity = this.scene.entityStore?.getById?.(`${FIRST_WOLF_PREFIX}${index}`);
      if (entity) entities.push(entity);
    }
    return entities;
  }

  /** 首狼数量：由触发器参数经 firstWolfSpotted 事务写入 StoryState；旧档缺省 1，不设上限。 */
  _firstWolfCount() {
    const value = Number(this._readStoryPath('s01Survival.firstWolfCount'));
    return Math.max(1, Math.floor(Number.isFinite(value) ? value : 1));
  }

  _createFirstWolfContinuation() {
    return {
      mode: 'spawnContinuation',
      group: 'S01-first-wolf',
      placementId: 'S01-first-wolf-1',
      attempts: 0,
      onRecovered: wolf => this._activateFirstWolf(wolf)
    };
  }

  async _ensureFirstWolfFromCommittedState() {
    if (this.pendingWolfDiscovery) return true;
    this.pendingWolfDiscovery = true;
    try {
      const survival = this._story().s01Survival || {};
      if (survival.firstWolfSpotted !== true) return false;
      if (survival.firstWolfKilled === true) {
        // 击杀事实已成立：清掉哨兵补偿，不再补生成（含已退散个体）。
        this.pendingPlacementReveals.delete(`${FIRST_WOLF_PREFIX}1`);
        return true;
      }

      const count = this._firstWolfCount();
      let allSettled = true;
      for (let index = 1; index <= count; index += 1) {
        const placementId = `${FIRST_WOLF_PREFIX}${index}`;
        const existing = this.scene.entityStore?.getById?.(placementId);
        if (existing) {
          this._activateFirstWolf(existing);
          this.pendingPlacementReveals.delete(placementId);
          continue;
        }
        // 已退散个体的 tombstone 参与快照，视为已结算，不重试生成。
        if (this.scene.context.services.placements?.inspectPlacement?.(placementId)?.tombstoned === true) {
          continue;
        }
        const placement = await this._ensureSpawnedPlacement('S01-first-wolf', placementId);
        const activated = placement.ok ? this._activateFirstWolf(placement.target) : false;
        if (!placement.ok || !activated) {
          allSettled = false;
          // 纯等待类提示降级为 log：有界补偿会自动重试，仅异常终止时用 warn/error
          Logger.log('[S01S02Coordinator] 首狼放置进入退避补偿', {
            placementId,
            code: placement.ok ? 'firstWolfActivateFailed' : (placement.code || 'placementSpawnFailed')
          });
          continue;
        }
        this.pendingPlacementReveals.delete(placementId);
      }
      if (!allSettled) {
        // 哨兵 = 首狼个体；补偿重跑整体幂等，onRecovered 再走整群补齐。
        this._rememberPendingReveal({
          ...this._createFirstWolfContinuation(),
          onRecovered: () => this._ensureFirstWolfFromCommittedState()
        });
      } else {
        this.pendingPlacementReveals.delete(`${FIRST_WOLF_PREFIX}1`);
      }
      return true;
    } finally {
      this.pendingWolfDiscovery = false;
    }
  }

  async _ensureSpawnedPlacement(group, placementId) {
    const placements = this.scene.context.services.placements;
    if (!placements) {
      return { ok: false, code: 'placementRuntimeUnavailable', result: null, target: null };
    }

    // 已登记但实体异常丢失时，才释放幂等登记后重建；正常 live 对象不会重生。
    const beforeSpawn = placements.inspectPlacement?.(placementId) || null;
    if (beforeSpawn?.placement
      && beforeSpawn.spawned === true
      && beforeSpawn.live !== true
      && beforeSpawn.tombstoned !== true) {
      placements.forgetSpawnedPlacements?.([placementId]);
    }

    let result;
    try {
      result = await this._spawnGroup(group);
    } catch (error) {
      return { ok: false, code: 'placementSpawnFailed', error, result: null, target: null };
    }

    const outcome = (result?.outcomes || []).find(
      entry => entry?.placementId === placementId
    ) || null;
    if (result?.ok !== true || (result.errors || []).length > 0 || !outcome) {
      return { ok: false, code: 'placementSpawnFailed', result, target: null };
    }
    if (outcome.status !== 'spawned' && outcome.status !== 'alreadySpawned') {
      return {
        ok: false,
        code: outcome.status === 'conditionFalse'
          ? 'placementConditionFalse'
          : 'placementSpawnRejected',
        result,
        target: null
      };
    }

    const inspection = placements.inspectPlacement?.(placementId) || null;
    if (!inspection?.placement) {
      return { ok: false, code: 'placementNotFound', result, target: null };
    }
    if (!inspection.live) {
      return {
        ok: false,
        code: inspection.tombstoned ? 'placementAlreadyRemoved' : 'placementLiveObjectMissing',
        result,
        target: null
      };
    }
    if (inspection.matchesProjection !== true) {
      return {
        ok: false,
        code: 'placementCoordinateMismatch',
        result,
        target: null,
        actual: inspection.actual || null,
        expected: inspection.expected || null
      };
    }

    this.resolvedPlacementContinuations.add(placementId);
    return {
      ok: true,
      created: outcome.status === 'spawned',
      result,
      target: inspection.value
    };
  }

  _createWoodGatherContinuation() {
    return {
      mode: 'spawnContinuation',
      group: 'S01-wood',
      placementId: 'S01-node-wood-1',
      attempts: 0
    };
  }

  _createCampfireContinuation() {
    return {
      mode: 'spawnContinuation',
      group: 'S01-berries',
      placementId: 'S01-node-berry-1',
      attempts: 0
    };
  }

  _rememberPendingReveal(request) {
    this.resolvedPlacementContinuations.delete(request.placementId);
    const previous = this.pendingPlacementReveals.get(request.placementId);
    this.pendingPlacementReveals.set(request.placementId, {
      ...request,
      attempts: previous?.attempts || request.attempts || 0
    });
  }

  async _revealPlacement(group, placementId, payload = {}, operationId = null, options = {}) {
    const pending = this.pendingPlacementReveals.get(placementId);
    const request = {
      group,
      placementId,
      payload,
      operationId: operationId || `world-item:revealed:${placementId}`,
      target: pending?.target || null,
      onRecovered: pending?.onRecovered || options.onRecovered || null,
      revealed: pending?.revealed === true,
      attempts: pending?.attempts || 0
    };
    if (request.revealed) {
      this.pendingPlacementReveals.delete(placementId);
      return true;
    }
    let target = request.target;
    if (!target) {
      let result;
      try {
        result = await this._spawnGroup(group);
      } catch (error) {
        this._rememberPendingReveal(request);
        console.warn('[S01S02Coordinator] 物品放置执行失败', { group, placementId, error });
        return false;
      }
      target = result?.entities?.find?.(
        entity => entity?.placementId === placementId || entity?.id === placementId
      ) || null;
      if (result?.ok !== true || (result.errors || []).length > 0
        || Number(result?.counts?.total) <= 0 || !target) {
        this._rememberPendingReveal(request);
        console.warn('[S01S02Coordinator] 物品放置未完整成立', { group, placementId, result });
        return false;
      }
      request.target = target;
    }

    const position = target.getComponent?.('transform')?.position || target;
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) {
      this._rememberPendingReveal(request);
      console.warn('[S01S02Coordinator] 物品放置缺少世界坐标', { group, placementId });
      return false;
    }

    let published;
    try {
      published = await this.scene.publishApplicationEvent?.('worldItem.revealed', {
        placementId,
        entityId: target.entityId || target.id || null,
        groundId: target.entityId || target.id || placementId,
        definitionId: target.definitionId || target.itemId || target.id || null,
        name: target.name || payload.name || '物品',
        position: { x: position.x, y: position.y },
        reason: payload.reason || 'discovery',
        ...payload
      }, {
        operationId: request.operationId,
        sceneId: this.scene.currentSceneId
      });
    } catch (error) {
      this._rememberPendingReveal(request);
      console.warn('[S01S02Coordinator] 物品发现事件发布异常', placementId, error);
      return false;
    }
    if (published?.ok !== true) {
      this._rememberPendingReveal(request);
      console.warn('[S01S02Coordinator] 物品发现事件发布失败', placementId, published?.code);
      return false;
    }
    this.pendingPlacementReveals.delete(placementId);
    return true;
  }

  async _retryPendingPlacementReveal() {
    if (this.pendingRevealRetryInFlight || this.pendingPlacementReveals.size === 0) return false;
    const request = this.pendingPlacementReveals.values().next().value;
    request.attempts += 1;
    this.pendingPlacementReveals.set(request.placementId, request);
    this.pendingRevealRetryInFlight = true;
    try {
      if (request.mode === 'spawnContinuation') {
        const placement = await this._ensureSpawnedPlacement(request.group, request.placementId);
        if (!placement.ok) {
          this._rememberPendingReveal(request);
          return false;
        }
        if (request.onRecovered) {
          try {
            const recovered = await request.onRecovered(placement.target);
            if (recovered === false) {
              this._rememberPendingReveal(request);
              return false;
            }
          } catch (error) {
            this._rememberPendingReveal(request);
            console.warn('[S01S02Coordinator] 放置后续补偿异常', request.placementId, error);
            return false;
          }
        }
        this.pendingPlacementReveals.delete(request.placementId);
        return true;
      }
      if (request.revealed !== true) {
        const revealed = await this._revealPlacement(
          request.group,
          request.placementId,
          request.payload,
          request.operationId,
          { onRecovered: request.onRecovered }
        );
        if (!revealed) return false;
        request.revealed = true;
      }
      if (request.onRecovered) {
        try {
          const recovered = await request.onRecovered();
          if (recovered === false) {
            this._rememberPendingReveal(request);
            return false;
          }
        } catch (error) {
          this._rememberPendingReveal(request);
          console.warn('[S01S02Coordinator] 物品发现后续补偿异常', request.placementId, error);
          return false;
        }
      }
      this.pendingPlacementReveals.delete(request.placementId);
      return true;
    } finally {
      this.pendingRevealRetryInFlight = false;
    }
  }

  resolve() {
    const story = this._story();
    // v3 任务链：⑨ 起事（张角主控）与围剿（张角/主角）中的倒下走剧情昏迷，
    // 让触发器承接结局（expedition-failed）或围剿失败处理，不生成真实掉落。
    if (story.s02RevoltFight === true || story.s02RaidFight === true) {
      return { type: 'specialFaint', rescueType: 'battlefield' };
    }
    return story.pendingDefeatResolution === 'specialFaint'
      ? { type: 'specialFaint', rescueType: story.specialFaintRescueType || 'passerby' }
      : { type: 'normalDeath' };
  }

  handleResolved(result = {}) {
    if (result.type !== 'specialFaint') return false;
    const label = SPECIAL_FAINT_LABELS[result.rescueType] || SPECIAL_FAINT_LABELS.passerby;
    const location = result.respawnPosition?.label || '安全处';
    this.scene._showScreenTip(`${label}：你在${location}醒来，未扣除资源，也未生成遗失物资`);
    return true;
  }

  _readStoryPath(path) {
    return String(path || '').split('.').filter(Boolean)
      .reduce((value, key) => value?.[key], this._story());
  }

  async _commitStoryWhenReady(params = {}, eventData = {}) {
    if (this.scene.currentSceneId !== 'S01') return { ok: true, status: 'notApplicable' };
    const definitionId = String(params.definitionId || '').trim();
    if (!definitionId) return { ok: false, code: 'definitionIdMissing' };
    if (params.completedPath && this._readStoryPath(params.completedPath) === true) {
      return { ok: true, status: 'alreadyCommitted' };
    }
    if (params.storyPath) {
      const value = this._readStoryPath(params.storyPath);
      if (params.gte !== undefined && Number(value) < Number(params.gte)) {
        return { ok: true, status: 'notReady' };
      }
      if (params.equals !== undefined && value !== params.equals) {
        return { ok: true, status: 'notReady' };
      }
    }
    if (params.inventoryItemId) {
      const inventory = this.scene.playerEntity?.getComponent?.('inventory');
      if (!inventory?.getItemCount) return { ok: false, code: 'inventoryUnavailable' };
      const quantity = Math.max(0, Number(inventory.getItemCount(params.inventoryItemId)) || 0);
      if (quantity < Math.max(0, Number(params.minimumQuantity) || 0)) {
        return { ok: true, status: 'notReady' };
      }
    }
    const sourceOperationId = eventData.operationId || eventData.eventId;
    if (!sourceOperationId) return { ok: false, code: 'sourceOperationIdMissing' };
    // firstWolfCount 是策划在触发器参数里调节的首狼群数量；
    // 触发器定义不入存档，因此必须随事务写入 StoryState 才能跨会话恢复。
    const payload = params.firstWolfCount !== undefined
      ? { firstWolfCount: params.firstWolfCount }
      : {};
    const result = await this._submit(
      definitionId,
      payload,
      `${sourceOperationId}:state:${definitionId}`
    );
    // 幂等护栏：commitStoryWhenReady 的契约是「条件就绪才提交、未就绪则跳过」。
    // 提交瞬间事务前置条件不满足（preconditionFailed）只有两种良性含义：
    //   - 其它路径已抢先提交该事实（completedPath 已为 true）→ alreadyCommitted；
    //   - 事实前置条件尚未达成（如前置步骤未完成）→ notReady。
    // 两者都不应视为硬失败（否则会刷红 DebugPanel 并触发事件重试）。
    if (result.ok === false && result.code === 'preconditionFailed') {
      const achieved = params.completedPath
        && this._readStoryPath(params.completedPath) === true;
      return { ok: true, status: achieved ? 'alreadyCommitted' : 'notReady' };
    }
    if (result.ok === true) {
      // 事实提交后重评估场景放置点：spawnWhen 因本事实新满足的 placement 此刻补刷。
      // chunk 首次加载时条件未满足的 placement 不会自动重试（剥皮刀「杀了狼却不出」的根因），
      // 这里做统一的「事实提交 → 出现」时机；幂等：已生成的走 alreadySpawned 短路。
      void this.scene.context?.services?.placements?.spawn?.({ sceneId: this.scene.currentSceneId })
        ?.catch?.(error => console.warn('[S01S02Coordinator] 事实提交后放置点补刷失败', error));
    }
    if (result.ok === true && params.successTip) {
      const accepted = Math.max(0, Number(eventData.accepted) || 0);
      this.scene._showScreenTip(String(params.successTip).replaceAll('{accepted}', String(accepted)), {
        title: params.successTitle || '目标更新'
      });
    }
    return result;
  }

  _presentWoodGatheredCommitted() {
    if (this._story().s01Survival?.woodGathered !== true) return false;
    this.scene._showScreenTip('木材已经够三根了。靠近火堆，{interact}可以添柴。', {
      title: '返回火堆'
    });
    return true;
  }

  _presentWolfSkinnedCommitted() {
    if (this._story().s01Survival?.wolfSkinned !== true) return false;
    void this._spawnWorkstation('S01-cooking-rack');
    this.scene._showScreenTip('狼皮已经剥下。去烤肉架烤制狼肉。', {
      title: '获得狼皮'
    });
    return true;
  }

  _requestFirstWolfRecovery(sourceOperationId) {
    if (!sourceOperationId) return Promise.resolve({ ok: false, code: 'sourceOperationIdMissing' });
    return this.scene.publishApplicationEvent('s01.firstWolfRecoveryRequested', {
      reason: 'refuelRecovery'
    }, {
      operationId: `${sourceOperationId}:first-wolf-recovery`,
      sceneId: 'S01'
    });
  }

  /** 点火段编排（after.lightCampfire.1）：启动燃料倒计时 + 权威投放野果丛。 */
  async openBerryGathering() {
    if (this.scene.currentSceneId !== 'S01') return false;
    const fuelStarted = this.scene._campfireService?.startFuelCountdown?.() === true;
    const continuation = this._createCampfireContinuation();
    const placement = await this._ensureSpawnedPlacement(continuation.group, continuation.placementId);
    if (!placement.ok) {
      this._rememberPendingReveal(continuation);
      Logger.log('[S01S02Coordinator] 点火后野果放置进入退避补偿', placement);
      return fuelStarted;
    }
    this.pendingPlacementReveals.delete(continuation.placementId);
    return true;
  }

  async onBerriesGatheredCommitted() {
    // 新链序：木材改在找到斧头（axeFound）后由 spawnWhen + 事实提交重评估生成，
    // 此处不再权威 eager spawn（权威通道会越过 spawnWhen 造成提前显示）；仅保留燃料倒计时启动。
    if (this.scene.currentSceneId !== 'S01'
      || this._story().s01Survival?.berriesGathered !== true) return false;
    return this.scene._campfireService?.startFuelCountdown?.() === true;
  }

  /**
   * 新链序（eatBerry 段）：吃下野果后投放破旧斧头。
   * 提交 story.s01.findAxe（事务 when 挂 berryEaten）→ 权威生成斧头；
   * 生成失败进入退避补偿（每帧恢复在 axeDropped 提交后兜底重试）。
   * 剥皮刀不再在此投放——改由首狼死亡时 lootTable 在尸体旁直接掉落。
   */
  async dropWornAxe() {
    if (this.scene.currentSceneId !== 'S01') return false;
    const survival = this._story().s01Survival || {};
    if (survival.axeDropped !== true) {
      const toolState = await this._submit('story.s01.findAxe', {}, `story:s01:find-axe:${this.sequenceBootNonce}:${++this.sequence}`);
      if (toolState.ok !== true) return false;
    }
    this.initialToolRevealPending = true;
    try {
      await this._revealWornAxe();
    } catch (error) {
      Logger.log('[S01S02Coordinator] 斧头放置进入退避补偿', error);
    }
    return true;
  }

  async handleItemUsed(item = {}) {
    if (this.scene.currentSceneId !== 'S01') return false;
    if (item.id === 'resource.wild_berry') {
      const result = await this._submit('story.s01.berryEaten', {}, 'story:s01:berry-eaten');
      return result.ok === true;
    }
    if (item.id === 'food.roasted_wolf_meat') {
      this.scene._showScreenTip('烤狼肉恢复了生命。', {
        title: '恢复生命'
      });
      return true;
    }
    return false;
  }

  _captureFirstWolfCorpse(entity) {
    const corpses = this.scene.context.services.corpses || this.scene.corpseRuntime;
    const corpse = corpses?.capture?.(entity);
    const position = corpse?.position;
    const resourceNode = entity?.getComponent?.('resourceNode');
    if (corpse?.kind !== 'corpse'
      || !Number.isFinite(position?.x) || !Number.isFinite(position?.y)
      || !corpse.resourceNode || !resourceNode) return null;
    return corpse;
  }

  _publishEnemyKilled(entity, enemyRole, corpseReady) {
    return this.scene.publishApplicationEvent('enemy.killed', {
      entityId: entity.id,
      enemyRole,
      corpseReady: corpseReady === true
    }, {
      operationId: `application:enemy.killed:${entity.id}`,
      sceneId: 'S01'
    });
  }

  _queueFirstWolfCorpseCommit(entity) {
    if (!entity?.id) return false;
    if (!this.firstWolfCorpsePending) {
      this.firstWolfCorpsePending = { entity, entityId: entity.id, attempts: 0 };
      this.firstWolfCorpseRetryElapsed = 0;
      // 纯等待类提示降级为 log：有界补偿会自动重试，仅达上限时用 error
      Logger.log('[S01S02Coordinator] 首狼尸体或采集节点尚未完整成立，等待有界补偿', {
        entityId: entity.id,
        maxAttempts: FIRST_WOLF_CORPSE_MAX_ATTEMPTS
      });
    } else {
      this.firstWolfCorpsePending.entity = entity;
    }
    return true;
  }

  async _publishFirstWolfKillWhenReady(entity) {
    if (this._story().s01Survival?.firstWolfKilled === true) {
      this.firstWolfCorpsePending = null;
      return true;
    }
    const corpse = this._captureFirstWolfCorpse(entity);
    if (!corpse) return false;
    const published = await this._publishEnemyKilled(entity, 'firstWolf', true);
    if (published?.ok === true) {
      this.firstWolfCorpsePending = null;
      // 击杀事实已发布：其余教学狼退散（tombstone + 销毁），只保留击杀个体的可采集尸体。
      this._retreatRemainingFirstWolves(entity.id);
    }
    return published?.ok === true;
  }

  /** 首杀事实发布后其余教学狼退散；tombstone 保证读档/重进不再复活。 */
  _retreatRemainingFirstWolves(keepEntityId) {
    this.firstWolfRetreatDone = true;
    const placements = this.scene.context.services.placements;
    const count = this._firstWolfCount();
    for (let index = 1; index <= count; index += 1) {
      const placementId = `${FIRST_WOLF_PREFIX}${index}`;
      if (placementId === keepEntityId) continue;
      const wolf = this.scene.entityStore?.getById?.(placementId);
      if (!wolf) continue;
      const result = placements?.tombstonePlacement?.(placementId, {
        removed: true,
        retreatedAfterFirstWolfKilled: true
      });
      if (result?.ok !== true) {
        // tombstone 失败时兜底清理，避免退散狼残留攻击玩家。
        this.scene.aiSystem?.unregisterAI?.(wolf);
        this.scene.entityStore?.removeMany?.([wolf]);
        try { wolf?.destroy?.(); } catch (error) { /* best-effort retreat */ }
        console.warn('[S01S02Coordinator] 首狼退散 tombstone 失败，已兜底移除', { placementId, result });
      }
    }
  }

  _updateFirstWolfCorpseCommit(deltaTime) {
    const pending = this.firstWolfCorpsePending;
    if (!pending || pending.exhausted === true || this.firstWolfCorpseRetryInFlight) return;
    if (this._story().s01Survival?.firstWolfKilled === true) {
      this.firstWolfCorpsePending = null;
      return;
    }
    this.firstWolfCorpseRetryElapsed += Math.max(0, Number(deltaTime) || 0);
    if (this.firstWolfCorpseRetryElapsed < FIRST_WOLF_CORPSE_RETRY_INTERVAL_SECONDS) return;
    this.firstWolfCorpseRetryElapsed = 0;
    if (pending.attempts >= FIRST_WOLF_CORPSE_MAX_ATTEMPTS) {
      console.error('[S01S02Coordinator] 首狼可采集尸体补偿已达上限，拒绝提交击杀剧情', {
        entityId: pending.entityId,
        attempts: pending.attempts
      });
      pending.exhausted = true;
      return;
    }

    pending.attempts += 1;
    const entity = this.scene.entityStore?.getById?.(pending.entityId) || pending.entity;
    this.firstWolfCorpseRetryInFlight = true;
    void this._publishFirstWolfKillWhenReady(entity).then(committed => {
      if (committed || this.firstWolfCorpsePending !== pending) return;
      if (pending.attempts >= FIRST_WOLF_CORPSE_MAX_ATTEMPTS) {
        console.error('[S01S02Coordinator] 首狼尸体始终未形成有效采集节点，剧情保持未提交', {
          entityId: pending.entityId,
          attempts: pending.attempts
        });
        pending.exhausted = true;
      }
    }).catch(error => {
      console.warn('[S01S02Coordinator] 首狼尸体击杀事实补偿失败', {
        entityId: pending.entityId,
        attempt: pending.attempts,
        error
      });
    }).finally(() => {
      this.firstWolfCorpseRetryInFlight = false;
    });
  }

  async handleEnemyKilled(entity) {
    if (this.scene.currentSceneId !== 'S01' || !entity?.id) return false;
    // 首狼群：任意一只教学狼死亡即进入首杀管线；击杀事实提交后其余狼退散。
    const isFirstWolf = entity.id.startsWith(FIRST_WOLF_PREFIX);
    if (!isFirstWolf) return false;
    // 退散已执行：同帧双杀等竞态下不再重复进入首杀管线。
    if (this.firstWolfRetreatDone) return true;

    if (this.firstWolfCorpseRetryInFlight) {
      this._queueFirstWolfCorpseCommit(entity);
      return true;
    }
    this.firstWolfCorpseRetryInFlight = true;
    try {
      if (await this._publishFirstWolfKillWhenReady(entity)) return true;
      this._queueFirstWolfCorpseCommit(entity);
      return true;
    } finally {
      this.firstWolfCorpseRetryInFlight = false;
    }
  }

  async handleConstructionEvent(event, data = {}) {
    const siteId = data?.siteId || data?.structure?.siteId;
    const structure = data?.structure || null;
    if (this.scene.currentSceneId !== 'S01' || event !== 'constructionCompleted'
      || siteId !== 'site.s01.small_shelter') {
      return { ok: true, status: 'notApplicable' };
    }
    if (data?.status !== 'completed'
      || structure?.status !== 'completed'
      || structure.siteId !== siteId
      || structure.definitionId !== 'construction.s01.small_shelter') {
      return {
        ok: false,
        code: 'notApplicable',
        error: { message: '庇护所完成事件缺少一致的结构事实', details: [{ siteId }] }
      };
    }
    const liveStructure = this.scene.constructionSystem?.getStructure?.(siteId);
    if (!liveStructure
      || liveStructure.status !== 'completed'
      || liveStructure.operationId !== structure.operationId) {
      return {
        ok: false,
        code: 'constructionStateUnavailable',
        error: { message: '庇护所完成事件没有匹配的 ConstructionSystem 结构' }
      };
    }
    const survival = this._story().s01Survival || {};
    if (survival.shelterCompleted === true) {
      this.pendingConstructionRollback = null;
      return { ok: true, status: 'alreadyCommitted' };
    }
    const rollback = this.pendingConstructionRollback;
    const operationId = data.eventId
      ? `${data.eventId}:state:story.s01.shelterCompleted`
      : 'story:s01:shelter-completed';
    const result = await this._submit('story.s01.shelterCompleted', {}, operationId);
    this.pendingConstructionRollback = null;
    if (result?.ok !== true) {
      this.scene.s10ConstructionCoordinator?._restoreConstructionRollback?.(rollback);
      this.scene._showScreenTip(
        `庇护所结算失败：${result?.code || result?.error?.message || 'unknown'}。材料和施工状态已经回滚。`,
        { title: '施工回滚' }
      );
      // 保留 CommandResult，不能降级成裸 false，否则诊断会丢失 errors/details。
      return result || { ok: false, code: 'shelterCompletionUnavailable' };
    }
    try {
      const spawned = await this._spawnGroup('S01-small-shelter');
      if (spawned?.ok === false) {
        console.warn('[S01S02Coordinator] 庇护所表现放置失败，业务事实已提交', spawned);
      }
    } catch (error) {
      // 庇护所剧情事实已经提交；表现放置失败进入后续恢复，不得让 Trigger 重复结算。
      console.warn('[S01S02Coordinator] 庇护所表现放置失败，业务事实已提交', error);
    }
    this.scene._showScreenTip('小庇护所搭好了。烤肉、木墙和余火让你终于可以熬过这一夜。', {
      title: '庇护所完成'
    });
    return result;
  }

  async startShelterConstruction() {
    if (this.scene.currentSceneId !== 'S01') {
      return { ok: false, code: 'shelterSceneMismatch' };
    }
    if (!this.scene.constructionSystem) {
      return { ok: false, code: 'constructionUnavailable' };
    }
    const survival = this._story().s01Survival || {};
    if (!survival.meatCooked || !survival.wolfGearCrafted) {
      this.scene._showScreenTip('先烤制狼肉，再制作狼皮背心，之后才能搭建庇护所。', { title: '准备不足' });
      return { ok: true, status: 'blocked', code: 'shelterPrerequisitesMissing' };
    }
    const siteId = 'site.s01.small_shelter';
    if (this.scene.constructionSystem.getStructure(siteId)) {
      this.scene._showScreenTip('小庇护所已经搭好，可以在这里过夜。');
      return { ok: true, status: 'blocked', code: 'shelterAlreadyCompleted', siteId };
    }
    const pending = this.scene.constructionSystem.getPending(siteId);
    if (pending) {
      this.scene._showScreenTip(`庇护所施工进度 ${Math.floor(pending.progress * 100)}%。`, { title: '正在施工' });
      return {
        ok: true,
        status: 'blocked',
        code: 'shelterConstructionActive',
        siteId,
        progress: pending.progress
      };
    }
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const operationId = 'construction:S01:smallShelter';
    const rollback = this.scene.s10ConstructionCoordinator?._captureConstructionRollback?.();
    const result = this.scene.constructionSystem.start({
      characterId: this.scene.playerEntity?.id,
      inventory,
      definitionId: 'construction.s01.small_shelter',
      siteId,
      operationId,
      context: { sceneId: 'S01' }
    });
    if (!result.ok) {
      const ownedMaterial = result.itemId && inventory?.getItemCount
        ? inventory.getItemCount(result.itemId)
        : 0;
      const missingMaterial = Math.max(1, (Number(result.quantity) || 0) - ownedMaterial);
      const messages = {
        materialsRequired: `木材不足：还需要 ${missingMaterial} 份。`,
        proficiencyRequired: `营建熟练度不足：需要 ${result.required || 0} 级。`,
        toolRequired: '缺少搭建庇护所所需的有效工具。',
        toolReserved: '所需工具正在用于其他施工。',
        siteBusy: '小庇护所正在施工。',
        siteOccupied: '小庇护所已经搭好。',
        invalidSite: '只能在篝火旁的平地搭建小庇护所。',
        constructionSiteLocked: '小庇护所施工点尚未开放。'
      };
      this.scene._showScreenTip(messages[result.code] || `无法施工：${result.code || 'unknown'}`, { title: '施工未开始' });
      const playerCorrectableCodes = new Set([
        'materialsRequired', 'proficiencyRequired', 'toolRequired', 'toolReserved',
        'siteBusy', 'siteOccupied', 'invalidSite', 'constructionSiteLocked'
      ]);
      return playerCorrectableCodes.has(result.code)
        ? { ...result, ok: true, status: 'blocked', blocked: true }
        : result;
    }
    // 注意：不在触发器动作中调用 requestAutoSave
    // 触发器框架会在动作完成后自动创建 checkpoint
    // 如果动作返回 ok: true，框架会记录并继续执行后续步骤
    this.scene._showScreenTip(`开始搭建小庇护所，预计 ${Math.ceil(result.duration)} 秒完成。`, {
      title: '搭建庇护所'
    });
    const startedPending = this.scene.constructionSystem.getPending(siteId);
    this.shelterConstructionProgressActive = true;
    this._showShelterConstructionProgress('started', startedPending);
    return result;
  }

  /** 只读投影 ConstructionSystem 的实际施工进度，不拥有施工计时或结算。 */
  _showShelterConstructionProgress(event, pending = null) {
    const progress = event === 'completed' ? 1 : Number(pending?.progress) || 0;
    const banner = (event === 'completed' || event === 'interrupted')
      ? null
      : this._getShelterConstructionBanner(progress);
    return this.scene.context?.presentation?.gatheringProgress?.handleEvent?.(
      event,
      { progress, banner },
      this.scene.playerEntity,
      SHELTER_CONSTRUCTION_PROGRESS_OWNER
    ) === true;
  }

  /** 按需预载施工动图与窝棚图（运行时图片不经 placement 预载，需显式 loadAsset）。 */
  _ensureShelterConstructionImages() {
    if (this._shelterImagesRequested) return;
    const assetManager = this.scene.assetManager;
    if (typeof assetManager?.loadAsset !== 'function') return;
    this._shelterImagesRequested = true;
    Promise.all([
      Promise.resolve(assetManager.loadAsset('units.worker-build', { mode: '2d', required: false })),
      Promise.resolve(assetManager.loadAsset('s01.environment.smallShelter', { mode: '2d', required: false }))
    ]).catch(() => { this._shelterImagesRequested = false; });
  }

  /** 屏幕中央「建筑作业」插图+动图卡片（描述对象与闭包复用，逐帧零分配）。 */
  _getShelterConstructionBanner(progress = 0) {
    this._ensureShelterConstructionImages();
    if (this._shelterBannerDescriptor) {
      this._shelterBannerDescriptor.progress = progress;
      return this._shelterBannerDescriptor;
    }
    const scene = this.scene;
    const shelterItemName = scene.constructionSystem?.getDefinition?.('construction.s01.small_shelter')?.name || '小庇护所';
    const drawImage = (ctx, image, x, y, w, h) => {
      if (!image || !(image.naturalWidth || image.width)) return false;
      ctx.drawImage(image, x, y, w, h);
      return true;
    };
    const descriptor = {
      width: 268,
      height: 152,
      progress,
      render: (ctx, bx, by, bw, bh) => {
        if (!ctx) return;
        const assetManager = scene.assetManager;
        const shelterImg = assetManager?.getImage?.('s01.environment.smallShelter') || null;
        const workerImg = assetManager?.getImage?.('units.worker-build') || null;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = 'bold 14px Microsoft YaHei, Arial';
        ctx.fillStyle = '#f0d080';
        ctx.fillText(`建筑作业：搭建${shelterItemName}`, bx + bw / 2, by + 10);

        const stageTop = by + 32;
        const stageH = bh - 62;
        // 左侧窝棚大图 + 右侧抡锤动图（4 帧雪碧图循环）
        const shelterW = 126;
        const shelterH = shelterImg
          ? shelterW * ((shelterImg.naturalHeight || shelterImg.height || 1) / (shelterImg.naturalWidth || shelterImg.width || 1))
          : 86;
        if (!drawImage(ctx, shelterImg, bx + 16, stageTop + Math.max(0, stageH - shelterH), shelterW, Math.min(stageH, shelterH))) {
          ctx.fillStyle = '#6b4a26';
          ctx.fillRect(bx + 22, stageTop + stageH - 48, shelterW - 12, 48);
        }
        const frameSize = 48;
        const workerSize = 72;
        const wx = bx + bw - workerSize - 18;
        const wy = stageTop + stageH - workerSize + 6;
        if (workerImg && (workerImg.naturalWidth || workerImg.width)) {
          const frame = Math.floor(performance.now() / 180) % 4;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(workerImg, frame * frameSize, 0, frameSize, frameSize, wx, wy, workerSize, workerSize);
          ctx.imageSmoothingEnabled = true;
          if (frame === 2) {
            ctx.fillStyle = '#e8d49a';
            ctx.fillRect(wx - 2, wy + workerSize - 16, 5, 5);
            ctx.fillRect(wx - 10, wy + workerSize - 8, 4, 4);
          }
        } else {
          ctx.fillStyle = '#d8a878';
          ctx.fillRect(wx + 24, wy + 14, 24, 42);
          ctx.font = '12px Microsoft YaHei, Arial';
          ctx.fillStyle = '#e8d49a';
          ctx.fillText('施工中', wx + workerSize / 2, wy + workerSize - 4);
        }

        ctx.font = '12px Microsoft YaHei, Arial';
        ctx.fillStyle = '#d8e6c3';
        ctx.fillText(`正在搭建${shelterItemName}… ${Math.round(descriptor.progress * 100)}%`, bx + bw / 2, by + bh - 24);
        ctx.restore();
      }
    };
    this._shelterBannerDescriptor = descriptor;
    return descriptor;
  }

  _canShowRefuelProgress() {
    if (this.scene.currentSceneId !== 'S01' || !this.scene.playerEntity) return false;
    const fuel = this.scene._campfireService;
    const currentFuel = fuel?.getFuelSnapshot?.();
    if (fuel?.isLit?.() !== true && Number(currentFuel?.units) > 0) return false;
    const survival = this._story().s01Survival || {};
    if (survival.firstWolfSpotted === true && survival.firstWolfKilled !== true) return false;
    if (survival.firstWolfKilled !== true && Number(survival.campfireRefuelCount) >= 3) return false;
    if (fuel?.canAddFuelUnits?.(1) !== true) return false;
    const inventory = this.scene.playerEntity.getComponent?.('inventory');
    return inventory?.getItemCount?.('resource.wood') >= 1
      && Boolean(this.scene.context?.presentation?.gatheringProgress);
  }

  _showRefuelProgress(event, progress = 0, actor = this.scene.playerEntity) {
    return this.scene.context?.presentation?.gatheringProgress?.handleEvent?.(
      event,
      { progress },
      actor,
      REFUEL_PROGRESS_OWNER
    ) === true;
  }

  refuelCampfire(eventData = {}) {
    if (this.refuelCampfireInFlight) return this.refuelCampfireInFlight;
    const operationId = eventData.operationId || eventData.eventId || null;
    if (!this._canShowRefuelProgress()) {
      const pending = this._refuelCampfireOnce(operationId).finally(() => {
        if (this.refuelCampfireInFlight === pending) this.refuelCampfireInFlight = null;
      });
      this.refuelCampfireInFlight = pending;
      return pending;
    }

    let resolveAction;
    let rejectAction;
    const action = new Promise((resolve, reject) => {
      resolveAction = resolve;
      rejectAction = reject;
    });
    const session = {
      actor: this.scene.playerEntity,
      operationId,
      elapsed: 0,
      duration: REFUEL_DURATION_SECONDS,
      committing: false,
      resolve: resolveAction,
      reject: rejectAction
    };
    this.refuelCampfireProgress = session;
    this._showRefuelProgress('started', 0, session.actor);

    const pending = action.finally(() => {
      if (this.refuelCampfireProgress === session) {
        this._showRefuelProgress('completed', 1, session.actor);
        this.refuelCampfireProgress = null;
      }
      if (this.refuelCampfireInFlight === pending) this.refuelCampfireInFlight = null;
    });
    this.refuelCampfireInFlight = pending;
    return pending;
  }

  _updateRefuelProgress(deltaTime) {
    const session = this.refuelCampfireProgress;
    if (!session || session.committing) return;
    if (!session.actor || this.scene.currentSceneId !== 'S01') {
      this._showRefuelProgress('interrupted', 0, session.actor);
      this.refuelCampfireProgress = null;
      session.resolve({ ok: false, code: 'refuelInterrupted' });
      return;
    }
    session.elapsed = Math.min(session.duration, session.elapsed + Math.max(0, Number(deltaTime) || 0));
    const progress = session.duration > 0 ? session.elapsed / session.duration : 1;
    this._showRefuelProgress('progress', progress, session.actor);
    if (progress < 1) return;

    session.committing = true;
    void this._refuelCampfireOnce(session.operationId).then(session.resolve, session.reject);
  }

  /** 入睡计时条：复用采集进度表现，独立 owner 与添柴/搭建互不干扰。 */
  _showSleepProgress(event, progress = 0) {
    return this.scene.context?.presentation?.gatheringProgress?.handleEvent?.(
      event,
      { progress },
      this.scene.playerEntity,
      OVERNIGHT_SLEEP_PROGRESS_OWNER
    ) === true;
  }

  /** 睡觉动画：玩家头顶冒「Z」，缓慢右上漂移渐隐（世界坐标飘字）。 */
  _spawnSleepZzz() {
    const transform = this.scene.playerEntity?.getComponent?.('transform');
    const floating = this.scene.floatingTextManager
      || this.scene.context?.presentation?.floatingTextManager;
    if (!transform || !floating) return;
    const jitterX = Math.round((Math.random() - 0.5) * 24);
    floating.add({
      x: transform.position.x + 14 + jitterX,
      y: transform.position.y - 56,
      text: 'Z',
      color: '#cfd8ff',
      fontSize: 17 + Math.floor(Math.random() * 9),
      duration: 1.8,
      velocity: { x: 7, y: -34 },
      fadeStart: 0.45
    });
  }

  /** 供 BaseGameSceneGameplayHooks / MovementSystem 查询：睡觉期间锁定角色控制与移动。 */
  isOvernightSleepActive() {
    return this.overnightSleepProgress != null;
  }

  _shelterTerrain() {
    const candidates = [
      this.scene.terrain,
      this.scene._terrainBinding?.terrain,
      ...(Array.isArray(this.scene.context?.world?.terrains) ? this.scene.context.world.terrains : [])
    ];
    for (const terrain of candidates) {
      if (terrain && typeof terrain.getDecorationInfo === 'function' && terrain.getDecorationInfo('S01-C01-bed')) {
        return terrain;
      }
    }
    return this.scene.terrain || this.scene._terrainBinding?.terrain || null;
  }

  /** 躺上床：角色头朝左枕在枕头上，被盖覆盖层叠画在角色身体之上（床 → 角色 → 被盖）。 */
  _beginOvernightSleepPose() {
    const player = this.scene.playerEntity;
    const transform = player?.getComponent?.('transform');
    const sprite = player?.getComponent?.('sprite');
    const state = {
      direction: sprite?.direction || 'down',
      flipX: sprite?.flipX === true,
      sortYOffset: Number(player?.sortYOffset) || 0,
      returnX: transform?.position?.x ?? 0,
      returnY: transform?.position?.y ?? 0,
      bedRootX: transform?.position?.x ?? 0,
      bedRootY: transform?.position?.y ?? 0
    };
    const terrain = this._shelterTerrain();
    const bed = terrain?.getDecorationInfo?.('S01-C01-bed') || null;
    if (transform && bed) {
      // sleep 循环剪辑头朝根右侧 +37px；flipX 后头在根左侧约 -37~-43px，对齐床图内枕头中心（局部约 30,38）。
      state.bedRootX = bed.x + 70.5;
      state.bedRootY = bed.y + 42;
      transform.position.x = state.bedRootX;
      transform.position.y = state.bedRootY;
      // 床底边默认 sortY = bed.y + 84；玩家抬至 bed.y + 86 画在床面上，被盖覆盖层放 bed.y + 88 盖在角色上。
      if (player) player.sortYOffset = 44;
      terrain.setDecorationSortY?.('S01-C01-bed-sleeping', bed.y + 88);
      terrain.setDecorationVisible?.('S01-C01-bed-sleeping', true);
    }
    const movement = player?.getComponent?.('movement');
    if (movement?.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
    movement?.clearPath?.();
    if (sprite) {
      sprite.isWalking = false;
      sprite.isStopping = false;
      sprite.direction = 'left';
      sprite.flipX = true;
      sprite.playAnimation?.('sleep', true);
    }
    this._sleepPoseState = state;
    return state;
  }

  /** 结束睡卧：收起睡觉时叠放的被盖覆盖层（床自身仍只有床和被盖），恢复角色站位/排序/朝向与待机。 */
  _endOvernightSleepPose() {
    const state = this._sleepPoseState;
    this._sleepPoseState = null;
    const terrain = this._shelterTerrain();
    terrain?.setDecorationVisible?.('S01-C01-bed-sleeping', false);
    const player = this.scene.playerEntity;
    if (!player) return;
    const transform = player.getComponent?.('transform');
    const sprite = player.getComponent?.('sprite');
    if (player.sortYOffset !== undefined) {
      player.sortYOffset = state ? state.sortYOffset : 0;
    }
    // 仍在庇护所内才恢复睡前床前位置（若已切场景，绝不覆盖新场景出生点坐标）。
    if (state && transform && this.scene.currentSceneId === 'S01-C01') {
      transform.position.x = state.returnX;
      transform.position.y = state.returnY;
    }
    const movement = player.getComponent?.('movement');
    if (movement?.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
    movement?.clearPath?.();
    if (sprite) {
      sprite.isWalking = false;
      sprite.isStopping = false;
      if (state) {
        sprite.direction = state.direction;
        sprite.flipX = state.flipX;
      }
      sprite.playAnimation?.('idle', true);
    }
  }

  /** 每帧推进入睡演出；期间钉在床面并锁移动；离开室内/切场景中断，满 6 秒才提交过夜事务。 */
  _updateSleepProgress(deltaTime) {
    const session = this.overnightSleepProgress;
    if (!session || session.committing) return;
    const delta = Math.max(0, Number(deltaTime) || 0);
    if (this.scene.currentSceneId !== 'S01-C01' || !this.scene.playerEntity) {
      this._showSleepProgress('interrupted', 0);
      this.overnightSleepProgress = null;
      // 睡眠中断：起身回待机并收起临时被盖
      this._endOvernightSleepPose();
      session.resolve({ ok: true, status: 'sleepInterrupted' });
      return;
    }
    // 睡眠期间位置钉在床上：任何残余速度/碰撞分离/输入都不能把角色推下床
    const player = this.scene.playerEntity;
    const transform = player.getComponent?.('transform');
    if (transform) {
      transform.position.x = session.bedRootX;
      transform.position.y = session.bedRootY;
    }
    const movement = player.getComponent?.('movement');
    if (movement?.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
    const sprite = player.getComponent?.('sprite');
    if (sprite) { sprite.isWalking = false; sprite.isStopping = false; }

    session.elapsed = Math.min(session.duration, session.elapsed + delta);
    this._showSleepProgress('progress', session.duration > 0 ? session.elapsed / session.duration : 1);
    session.zzzElapsed += delta;
    if (session.zzzElapsed >= OVERNIGHT_SLEEP_ZZZ_INTERVAL_SECONDS) {
      session.zzzElapsed = 0;
      this._spawnSleepZzz();
    }
    if (session.elapsed < session.duration) return;

    session.committing = true;
    this._showSleepProgress('completed', 1);
    this.overnightSleepProgress = null;
    // 睡满起床：收被盖、回床前、切回待机（起床表现）
    this._endOvernightSleepPose();
    void this._completeOvernightSleep(session.operationId).then(session.resolve, session.reject);
  }

  /** 睡满 6 秒后的过夜提交：原 overnight 事务 + 第二天氛围。 */
  async _completeOvernightSleep(operationId) {
    const result = await this._submit('story.s01.overnight', {}, operationId);
    if (result?.ok !== true) return result || { ok: false, code: 'overnightCommitUnavailable' };
    this.scene.timeSystem?.setCurrentDay?.(2);
    // 剧情过夜同样触发俘虏招降（P1）；S01 早期通常尚无俘虏，系统返回 noPrisoners。
    const recruited = this.scene.prisonerSystem?.recruitOvernight?.({
      armyId: this.scene.playerArmyId || this.scene.companionSquadSystem?.getArmyId?.(),
      day: this.scene.timeSystem?.getCurrentDay?.()
    });
    if (recruited?.ok === true && Number(recruited.processed) > 0) {
      this.scene._showScreenTip?.(
        `俘虏招降：成功 ${recruited.recruited} 人，逃跑 ${recruited.escaped} 人，剩余 ${recruited.remaining} 人。`,
        { title: '过夜招降' }
      );
    }
    this._applyS01WeatherPhase(this._story().s01Survival || {}, { force: true });
    // 床上常态只有床与被盖（S01-C01-bed 纯床+被盖图），睡觉时叠放的盖身被盖已在起床时收起。
    this._shelterTerrain()?.setDecorationVisible?.('S01-C01-bed-sleeping', false);
    this.scene._showScreenTip('你钻进被窝沉沉睡去。天亮后，先从门口离开庇护所。', { title: '安稳的一夜' });
    return result;
  }

  async _refuelCampfireOnce(sourceOperationId = null) {
    if (this.scene.currentSceneId !== 'S01') return false;
    const fuel = this.scene._campfireService;
    const currentFuel = fuel?.getFuelSnapshot?.();
    if (fuel?.isLit?.() !== true && Number(currentFuel?.units) > 0) {
      const ignited = fuel.ignite({ runtime: { particleSystem: this.scene.particleSystem } });
      if (ignited) {
        this.scene._showScreenTip('余烬重新燃起，火焰再次照亮了周围。', { title: '篝火重燃' });
        const reignitedSurvival = this._story().s01Survival || {};
        if (Number(reignitedSurvival.campfireRefuelCount) >= 3
          && reignitedSurvival.firstWolfSpotted !== true) {
          const recovery = await this._requestFirstWolfRecovery(sourceOperationId);
          if (recovery?.ok !== true) return recovery;
        }
        return { ok: true, status: 'reignited' };
      }
      this.scene._showScreenTip('篝火暂时无法点燃，请稍后再试。', { title: '点燃失败' });
      return { ok: false, code: 'campfireIgniteFailed' };
    }
    const survival = this._story().s01Survival || {};
    // 首狼出现期间（尚未击杀）锁定添柴；击杀后恢复自由添柴/重燃。
    if (survival.firstWolfSpotted === true && survival.firstWolfKilled !== true) {
      this.scene._showScreenTip('野狼正在逼近，无暇添柴！先解决眼前的野狼。', { title: '无法添柴' });
      return { ok: true, status: 'blocked' };
    }
    if (survival.firstWolfKilled !== true && Number(survival.campfireRefuelCount) >= 3) {
      const recovery = await this._requestFirstWolfRecovery(sourceOperationId);
      if (recovery?.ok === true) return { ok: true, recovered: true };
      this.scene._showScreenTip('篝火已经添足木材，野狼出现事件暂未提交，请再次交互。', {
        title: '事件提交失败'
      });
      return recovery;
    }
    if (fuel?.canAddFuelUnits?.(1) !== true) {
      this.scene._showScreenTip('篝火燃料已满，暂时不需要再添木材。', { title: '无需添柴' });
      return { ok: true, status: 'blocked' };
    }
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    if (!inventory?.getItemCount || inventory.getItemCount('resource.wood') < 1) {
      this.scene._showScreenTip('背包里没有可用木材，先用破旧斧头砍些枯木。', { title: '木材不足' });
      return { ok: true, status: 'blocked' };
    }
    let result = await this._submit(
      'story.s01.refuelCampfire',
      {},
      sourceOperationId ? `${sourceOperationId}:state:story.s01.refuelCampfire` : `story:s01:refuel:${++this.sequence}`
    );
    // 首狼阶段的事务（refuelCount≤2、狼未出现）在前置校验失败时，
    // 击杀首狼后改走自由添柴事务，保证篝火熄灭后可以继续添柴和点燃。
    if (result.ok !== true && survival.firstWolfKilled === true) {
      result = await this._submit(
        'story.s01.refuelCampfireAfterWolf',
        {},
        sourceOperationId
          ? `${sourceOperationId}:state:story.s01.refuelCampfireAfterWolf`
          : `story:s01:refuel-after-wolf:${++this.sequence}`
      );
    }
    if (result.ok !== true) {
      this.scene._showScreenTip(`添柴结算失败：${result.code || 'unknown'}。木材没有被消耗。`, { title: '添柴失败' });
      return result;
    }
    // 容量已在提交前预检；失败不回滚已提交木材，而是保留明确诊断。
    if (fuel.addFuelUnits(1) !== true) {
      console.error('[S01S02Coordinator] 添柴事务已提交但燃料投影未写入');
      return { ok: true, warning: 'fuelProjectionFailed' };
    }
    // 火焰熄灭时投入木柴后立即重新点燃（不再要求再交互一次）。
    let reignitedByFuel = false;
    if (fuel.isLit() !== true && fuel.canIgnite?.()) {
      reignitedByFuel = fuel.ignite({ runtime: { particleSystem: this.scene.particleSystem } });
    }
    this.scene._showScreenTip(reignitedByFuel || fuel.isLit()
      ? reignitedByFuel
        ? '你把木柴投入余烬，火焰腾地重新燃起。'
        : '你把一份枯木投入火堆，火焰又旺了一些。'
      : '你把一份枯木放进余烬中。再次靠近火堆，{interact}即可重新点燃。', {
      title: reignitedByFuel ? '篝火重燃' : (fuel.isLit() ? '添柴成功' : '木柴已放入')
    });
    return { ok: true, status: reignitedByFuel ? 'reignited' : 'refueled' };
  }

  /** 烤制只要求篝火点燃，不再消耗木柴；篝火服务缺席时视为可用（无火表现层）。 */
  _isCampfireLit() {
    const campfire = this.scene._campfireService;
    return campfire?.isLit?.() !== false;
  }

  _createRecipeSnapshot(workstationId, { statusMessage = '', statusType = 'info' } = {}) {
    if (!LEGACY_WORKSTATIONS.has(workstationId)) {
      return this._createProductionSnapshot(workstationId, { statusMessage, statusType });
    }
    const survival = this._story().s01Survival || {};
    const inventory = this.scene.playerEntity?.getComponent?.('inventory');
    const count = itemId => Math.max(0, Number(inventory?.getItemCount?.(itemId)) || 0);
    const recipes = workstationId === 's01.cookingRack'
      ? [{
        id: 's01.roastedWolfMeat',
        name: '烤狼肉',
        description: '恢复生命 50 点。',
        summary: '狼肉 ×1（需篝火点燃）',
        enabled: count('resource.raw_wolf_meat') >= 1 && this._isCampfireLit(),
        disabledReason: count('resource.raw_wolf_meat') < 1
          ? '需要生狼肉 1 块。'
          : '篝火尚未点燃，先点燃篝火再烤制。',
        materials: [
          { name: '生狼肉', available: count('resource.raw_wolf_meat'), quantity: 1 }
        ]
      },
      {
        id: 's01.roastedRabbitMeat',
        name: '烤兔肉',
        description: '恢复生命 25 点。',
        summary: '兔肉 ×1（需篝火点燃）',
        enabled: count('resource.raw_rabbit_meat') >= 1 && this._isCampfireLit(),
        disabledReason: count('resource.raw_rabbit_meat') < 1
          ? '需要生兔肉 1 块。'
          : '篝火尚未点燃，先点燃篝火再烤制。',
        materials: [
          { name: '生兔肉', available: count('resource.raw_rabbit_meat'), quantity: 1 }
        ]
      }]
      : [
        {
          id: 's01.wolfHideVest',
          name: '狼皮背心',
          description: '防御 +10，生命 +5。',
          summary: '狼皮 ×2',
          enabled: count('resource.wolf_hide') >= 2,
          disabledReason: '需要狼皮 2 张。',
          materials: [{ name: '狼皮', available: count('resource.wolf_hide'), quantity: 2 }]
        },
        {
          id: 's01.wolfHideBracers',
          name: '狼皮护腕',
          description: '防御 +3，攻击 +1。',
          summary: '狼皮 ×1',
          enabled: count('resource.wolf_hide') >= 1,
          disabledReason: '需要狼皮 1 张。',
          materials: [{ name: '狼皮', available: count('resource.wolf_hide'), quantity: 1 }]
        },
        {
          id: 's01.wolfHideSkirt',
          name: '狼皮裙',
          description: '防御 +6，生命 +4。',
          summary: '狼皮 ×2',
          enabled: count('resource.wolf_hide') >= 2,
          disabledReason: '需要狼皮 2 张。',
          materials: [{ name: '狼皮', available: count('resource.wolf_hide'), quantity: 2 }]
        },
        {
          id: 's01.wolfHideBoots',
          name: '狼皮靴',
          description: '防御 +4，生命 +3。',
          summary: '狼皮 ×2',
          enabled: count('resource.wolf_hide') >= 2,
          disabledReason: '需要狼皮 2 张。',
          materials: [{ name: '狼皮', available: count('resource.wolf_hide'), quantity: 2 }]
        }
      ];
    return Object.freeze({
      title: workstationId === 's01.cookingRack' ? '烤肉架' : '制皮木支架',
      workstationId,
      actionLabel: workstationId === 's01.cookingRack' ? '烤制' : '制作',
      statusMessage,
      statusType,
      recipes: Object.freeze(recipes.map(recipe => Object.freeze({
        ...recipe,
        materials: Object.freeze(recipe.materials.map(material => Object.freeze({ ...material })))
      })))
    });
  }

  /** 数据驱动工位：从 ProductionSystem 生成 UI 快照（与 legacy 快照同构）。 */
  _createProductionSnapshot(workstationId, { statusMessage = '', statusType = 'info' } = {}) {
    const system = this.scene.productionSystem;
    const inventory = this.scene.playerEntity?.getComponent?.('inventory') || null;
    const characterId = this.scene.playerEntity?.id || null;
    const itemRegistry = this.scene.gameLoader?.getRegistry?.('items');
    const itemName = itemId => itemRegistry?.get?.(itemId)?.name || itemId;
    const count = itemId => Math.max(0, Number(inventory?.getItemCount?.(itemId)) || 0);
    const view = system?.getStationRecipes?.(workstationId, { characterId, inventory })
      || { ok: false, code: 'stationUnavailable', recipes: [] };
    const reasonText = code => {
      if (!code) return '当前不能制作该物品。';
      if (code === 'stationUnavailable') return '工位尚未建成或已损毁。';
      if (code === 'stationBusy') return '工位正在作业中，等这一件做完。';
      if (code === 'materialsRequired') return '材料不足。';
      if (code === 'proficiencyRequired') return '熟练度不足，先做几件简单的。';
      if (code === 'recipeNotAllowed') return '该工位不支持此配方。';
      return `当前不能制作该物品（${code}）。`;
    };
    const recipes = (view.recipes || []).map(entry => {
      const materials = entry.inputs.map(input => ({
        name: itemName(input.itemId),
        available: count(input.itemId),
        quantity: input.quantity
      }));
      if (Number(entry.wage?.copper) > 0) {
        materials.push({
          name: itemName('currency.copper'),
          available: count('currency.copper'),
          quantity: Math.floor(Number(entry.wage.copper))
        });
      }
      const outputs = entry.outputs
        .map(output => `${itemName(output.itemId)} ×${output.quantity}`)
        .join('、');
      return {
        id: entry.recipeId,
        name: entry.name,
        description: `产出：${outputs}。`,
        summary: materials.map(material => `${material.name} ×${material.quantity}`).join(' + '),
        enabled: entry.enabled === true,
        disabledReason: entry.enabled ? '' : reasonText(entry.disabledReason),
        materials
      };
    });
    const unavailableMessage = view.ok === false ? reasonText(view.code) : statusMessage;
    return Object.freeze({
      title: view.station?.name || '生产工位',
      workstationId,
      actionLabel: '制作',
      statusMessage: unavailableMessage || '',
      statusType: view.ok === false ? 'error' : statusType,
      recipes: Object.freeze(recipes.map(recipe => Object.freeze({
        ...recipe,
        materials: Object.freeze(recipe.materials.map(material => Object.freeze({ ...material })))
      })))
    });
  }

  openRecipeSelection(workstationId) {
    if (this.recipeActionInFlight) return { ok: true, status: 'blocked', code: 'recipeActionActive' };
    const view = this.scene.recipeSelectionView;
    if (!view) return { ok: false, code: 'recipeViewUnavailable' };
    view.open(this._createRecipeSnapshot(workstationId));
    return { ok: true };
  }

  async _spawnWorkstation(group) {
    try {
      const result = await this._spawnGroup(group);
      if (result?.ok === false) console.warn('[S01S02Coordinator] 工作站放置失败，将由状态重建恢复', result);
      return result || { ok: true };
    } catch (error) {
      console.warn('[S01S02Coordinator] 工作站放置异常，将由状态重建恢复', error);
      return { ok: false, code: 'workstationSpawnFailed' };
    }
  }

  _refreshRecipeView(workstationId, options = {}) {
    const view = this.scene.recipeSelectionView;
    if (view?.visible) view.setSnapshot(this._createRecipeSnapshot(workstationId, options));
  }

  isRecipeActionActiveFor(actor = null) {
    const session = this.recipeActionProgress;
    return Boolean(session && (!actor || session.actor === actor));
  }

  _resolveRecipeWorkstation(placementId) {
    return this.scene.context?.services?.placements?.inspectPlacement?.(placementId)?.value || null;
  }

  _validateRecipeAction(session) {
    if (this.scene.currentSceneId !== 'S01') return 'sceneChanged';
    if (!session.actor || session.actor.isDead === true || session.actor.isSoulState === true) return 'actorUnavailable';
    if (this._resolveRecipeWorkstation(session.action.placementId) !== session.workstation) return 'workstationUnavailable';
    const actorPosition = session.actor.getComponent?.('transform')?.position;
    const workstationPosition = session.workstation.getComponent?.('transform')?.position;
    if (!actorPosition || !workstationPosition) return 'workstationUnavailable';
    if (Math.hypot(actorPosition.x - workstationPosition.x, actorPosition.y - workstationPosition.y) > RECIPE_ACTION_RANGE) {
      return 'outOfRange';
    }
    const inventory = session.actor?.getComponent?.('inventory');
    if (!inventory) return 'inventoryUnavailable';
    if (session.recipeId === 's01.roastedWolfMeat') {
      if ((inventory.getItemCount?.('resource.raw_wolf_meat') || 0) < 1) return 'insufficientItems';
      if (!this._isCampfireLit()) return 'campfireUnlit';
    } else if (session.recipeId === 's01.roastedRabbitMeat') {
      if ((inventory.getItemCount?.('resource.raw_rabbit_meat') || 0) < 1) return 'insufficientItems';
      if (!this._isCampfireLit()) return 'campfireUnlit';
    } else {
      const hideRequired = {
        's01.wolfHideVest': 2,
        's01.wolfHideBracers': 1,
        's01.wolfHideSkirt': 2,
        's01.wolfHideBoots': 2
      }[session.recipeId];
      if (hideRequired && (inventory.getItemCount?.('resource.wolf_hide') || 0) < hideRequired) {
        return 'insufficientItems';
      }
    }
    // 成品入库预检：背包满会让制作动画播完后结算失败（材料不消耗、只报"制作结算失败"），
    // 在开始前与制作中逐帧预演入库，提前拦下并给出明确原因。
    const outputItem = this.scene.gameLoader?.getRegistry?.('items')?.get?.(session.action.outputItemId);
    const preview = outputItem
      ? this.scene.inventoryTransactions?.previewAdd?.(inventory, outputItem, 1)
      : null;
    return preview && preview.accepted < 1 ? (preview.reason || 'inventoryFull') : null;
  }

  _showRecipeActionProgress(event, session, progress = 0) {
    return this.scene.context?.presentation?.gatheringProgress?.handleEvent?.(
      event,
      { progress },
      session?.actor || null,
      RECIPE_ACTION_PROGRESS_OWNER
    ) === true;
  }

  _showRecipeActionVisual(event, session, progress = 0) {
    const action = session?.action;
    return this.scene.context?.presentation?.worldAction?.handleEvent?.(
      event,
      event === 'started'
        ? {
          progress,
          anchorEntity: session.workstation,
          kind: action.kind,
          inputImageId: action.inputImageId,
          outputImageId: action.outputImageId,
          inputSize: action.inputSize,
          outputSize: action.outputSize
        }
        : { progress },
      RECIPE_ACTION_PROGRESS_OWNER
    ) === true;
  }

  /** 常见失败码的玩家可读文案；返回 null 表示交给通用"结算失败"提示。 */
  _recipeFailureText(code) {
    if (code === 'inventoryFull' || code === 'insufficientCapacity') return '背包已满，无法放入成品，先腾出空间再制作。';
    if (code === 'resourceCapacityFull') return '资源栏已满，无法放入成品，先整理资源再制作。';
    if (code === 'insufficientItems') return '材料不足，无法完成制作。';
    if (code === 'campfireUnlit') return '篝火尚未点燃，先点燃篝火再烤制。';
    if (code === 'outOfRange') return '离工位太远，请靠近后再制作。';
    if (code === 'workstationUnavailable') return '工位尚未生成或已失效，请重新靠近交互。';
    if (code === 'inventoryUnavailable') return '背包尚未就绪，暂时无法制作。';
    return null;
  }

  interruptRecipeAction(reason = 'interrupted') {
    const session = this.recipeActionProgress;
    if (!session || session.committing) return false;
    this.recipeActionProgress = null;
    this._showRecipeActionProgress('interrupted', session);
    this._showRecipeActionVisual('interrupted', session);
    session.resolve({ ok: false, code: 'recipeActionInterrupted', reason });
    if (reason === 'damaged') {
      this.scene._showScreenTip('受到攻击，制作已中断，材料没有被消耗。', { title: '制作中断' });
    } else {
      const friendly = this._recipeFailureText(reason);
      if (friendly) this.scene._showScreenTip(friendly, { title: '制作中断' });
    }
    return true;
  }

  _startRecipeAction(workstationId, recipeId) {
    if (this.recipeActionInFlight) return this.recipeActionInFlight;
    const action = RECIPE_ACTIONS[recipeId];
    const actor = this.scene.playerEntity;
    const workstation = action && this._resolveRecipeWorkstation(action.placementId);
    if (!action || action.workstationId !== workstationId) return Promise.resolve({ ok: false, code: 'recipeUnknown' });
    if (!actor || !workstation) return Promise.resolve({ ok: false, code: 'workstationUnavailable' });
    if (this.scene.gatheringSystem?.isActiveFor?.(actor)) return Promise.resolve({ ok: false, code: 'playerBusy' });

    let resolveAction;
    const completion = new Promise(resolve => { resolveAction = resolve; });
    const session = {
      actor,
      workstation,
      workstationId,
      recipeId,
      action,
      // 操作 ID 必须带本次进程 nonce：读档后 sequence 归零，固定序号会重放
      // 交易账本里同 ID 的旧失败结果，表现为「制作按钮点了没反应」。
      operationId: `s01:recipe:${this.sequenceBootNonce}:${recipeId}:${++this.sequence}`,
      elapsed: 0,
      duration: action.duration,
      committing: false,
      resolve: resolveAction
    };
    const validationError = this._validateRecipeAction(session);
    if (validationError) return Promise.resolve({ ok: false, code: validationError });

    this.recipeActionProgress = session;
    this._showRecipeActionProgress('started', session, 0);
    this._showRecipeActionVisual('started', session, 0);
    this.scene.recipeSelectionView?.close?.();
    const pending = completion.finally(() => {
      if (this.recipeActionProgress === session) this.recipeActionProgress = null;
      if (this.recipeActionInFlight === pending) this.recipeActionInFlight = null;
    });
    this.recipeActionInFlight = pending;
    return pending;
  }

  async _commitRecipeAction(session) {
    if (this.scene.currentSceneId !== 'S01') return { ok: false, code: 'sceneChanged' };
    const beforeCraft = this._story().s01Survival || {};
    if (session.recipeId === 's01.roastedWolfMeat') {
      const firstCook = beforeCraft.meatCooked !== true;
      // 首次与重复烤制共用同一可重复事务：每次成功都发布 story.s01.cookMeat
      // 应用事件，任务目标不会因首次通知丢失而永久卡住。
      const result = await this._submit(
        'story.s01.cookMeat',
        {},
        `${session.operationId}:cook`
      );
      if (result.ok !== true) return result;
      if (firstCook) await this._spawnWorkstation('S01-tanning-rack');
      this.scene._showScreenTip('烤狼肉完成，已放入背包。', { title: '烤制完成' });
      return { ...result, crafted: true };
    }
    if (session.recipeId === 's01.roastedRabbitMeat') {
      const result = await this._submit(
        'craft.s01.roastedRabbitMeat',
        {},
        `${session.operationId}:cook`
      );
      if (result.ok !== true) return result;
      this.scene._showScreenTip('烤兔肉完成，已放入背包。', { title: '烤制完成' });
      return { ...result, crafted: true };
    }

    const recipeLabels = {
      's01.wolfHideVest': '狼皮背心',
      's01.wolfHideBracers': '狼皮护腕',
      's01.wolfHideSkirt': '狼皮裙',
      's01.wolfHideBoots': '狼皮靴'
    };
    const recipeLabel = recipeLabels[session.recipeId];
    let definitionId = null;
    let firstStoryCraft = false;
    let isStoryRecipe = false;
    if (session.recipeId === 's01.wolfHideVest') {
      // 主线只需制作狼皮背心；护腕/裙/靴为可选制作，不阻塞庇护所解锁。
      isStoryRecipe = true;
      firstStoryCraft = beforeCraft.wolfVestCrafted !== true;
      definitionId = firstStoryCraft ? 'story.s01.craftWolfVest' : 'craft.s01.wolfHideVest';
    } else if (session.recipeId === 's01.wolfHideBracers') {
      isStoryRecipe = true;
      firstStoryCraft = beforeCraft.wolfBracersCrafted !== true;
      definitionId = firstStoryCraft ? 'story.s01.craftWolfBracers' : 'craft.s01.wolfHideBracers';
    } else if (session.recipeId === 's01.wolfHideSkirt') {
      definitionId = 'craft.s01.wolfHideSkirt';
    } else if (session.recipeId === 's01.wolfHideBoots') {
      definitionId = 'craft.s01.wolfHideBoots';
    }
    const result = definitionId
      ? await this._submit(definitionId, {}, `${session.operationId}:craft`)
      : { ok: false, code: 'recipeUnknown' };
    if (result.ok !== true) return result;

    const survival = this._story().s01Survival || {};
    let shelterConstructionUnlocked = false;
    if (isStoryRecipe
      && firstStoryCraft
      && survival.wolfVestCrafted === true
      && survival.wolfGearCrafted !== true) {
      const aggregate = await this._submit(
        'story.s01.wolfGearCrafted',
        {},
        `${session.operationId}:story-wolf-gear-crafted`
      );
      if (aggregate.ok !== true) return { ...aggregate, crafted: true };
      shelterConstructionUnlocked = true;
    }
    this.scene._showScreenTip(shelterConstructionUnlocked
      ? `${recipeLabel}制作完成，已放入背包。天气寒冷，需要建立一个庇护所，才能度过寒冷的夜晚。`
      : `${recipeLabel || '物品'}制作完成，已放入背包。`, {
      title: shelterConstructionUnlocked ? '寒夜将至' : '制作完成'
    });
    return { ...result, crafted: true };
  }

  _updateRecipeActionProgress(deltaTime) {
    const session = this.recipeActionProgress;
    if (!session || session.committing) return;
    const validationError = this._validateRecipeAction(session);
    if (validationError) {
      this.interruptRecipeAction(validationError);
      return;
    }
    session.elapsed = Math.min(session.duration, session.elapsed + Math.max(0, Number(deltaTime) || 0));
    const progress = session.duration > 0 ? session.elapsed / session.duration : 1;
    this._showRecipeActionProgress('progress', session, progress);
    this._showRecipeActionVisual('progress', session, progress);
    if (progress < 1) return;

    session.committing = true;
    void this._commitRecipeAction(session).then(result => {
      const crafted = result?.ok === true || result?.crafted === true;
      if (crafted) {
        this._showRecipeActionProgress('completed', session, 1);
        this._showRecipeActionVisual('completed', session, 1);
      } else {
        this._showRecipeActionProgress('interrupted', session);
        this._showRecipeActionVisual('interrupted', session);
        const friendly = this._recipeFailureText(result?.code);
        if (friendly) {
          this.scene._showScreenTip(friendly, { title: '制作失败' });
        } else {
          this.scene._showScreenTip(`制作结算失败：${result?.code || 'unknown'}。材料和剧情状态未改变。`, { title: '制作失败' });
        }
        console.warn('[S01S02] 制作结算失败', { recipeId: session.recipeId, operationId: session.operationId, result });
      }
      if (this.recipeActionProgress === session) this.recipeActionProgress = null;
      session.resolve(result);
    }).catch(error => {
      this._showRecipeActionProgress('interrupted', session);
      this._showRecipeActionVisual('interrupted', session);
      if (this.recipeActionProgress === session) this.recipeActionProgress = null;
      session.resolve({ ok: false, code: 'recipeCommitFailed', error });
    });
  }

  async handleRecipeCommand(command = {}) {
    const view = this.scene.recipeSelectionView;
    if (!view?.visible) return { ok: false, code: 'recipeViewClosed' };
    if (command.type === 'close') {
      view.close();
      return { ok: true };
    }
    const workstationId = command.workstationId;
    const recipeId = command.recipeId;
    if (command.type !== 'selectRecipe' || !workstationId || !recipeId) {
      return { ok: false, code: 'recipeCommandInvalid' };
    }
    // 旧工位（烤肉架/制皮架）走原路径；其余工位交给 ProductionSystem。
    if (!LEGACY_WORKSTATIONS.has(workstationId)) {
      return this._handleProductionCommand(workstationId, recipeId);
    }
    const recipe = this._createRecipeSnapshot(workstationId).recipes.find(entry => entry.id === recipeId);
    if (!recipe?.enabled) {
      this._refreshRecipeView(workstationId, { statusMessage: recipe?.disabledReason || '当前不能制作该物品。', statusType: 'error' });
      return { ok: true, status: 'blocked' };
    }
    const pending = this._startRecipeAction(workstationId, recipeId);
    const actionStarted = this.recipeActionInFlight === pending;
    const result = await pending;
    if (!actionStarted && result?.ok === false) {
      const friendly = this._recipeFailureText(result.code);
      this.scene._showScreenTip(friendly || `无法开始制作：${result.code || 'unknown'}。`, {
        title: '制作未开始'
      });
    }
    return result;
  }

  async _handleProductionCommand(workstationId, recipeId) {
    const snapshot = this._createRecipeSnapshot(workstationId);
    const recipe = snapshot.recipes.find(entry => entry.id === recipeId);
    if (!recipe?.enabled) {
      this._refreshRecipeView(workstationId, {
        statusMessage: recipe?.disabledReason || '当前不能制作该物品。',
        statusType: 'error'
      });
      return { ok: true, status: 'blocked' };
    }
    const result = this._startProductionAction(workstationId, recipeId);
    if (result.ok !== true) {
      this._refreshRecipeView(workstationId, {
        statusMessage: `无法开始制作：${result.code || 'unknown'}。`,
        statusType: 'error'
      });
      return { ok: true, status: 'blocked', code: result.code };
    }
    this.scene.recipeSelectionView?.close?.();
    return result;
  }

  _startProductionAction(workstationId, recipeId) {
    const system = this.scene.productionSystem;
    const actor = this.scene.playerEntity;
    if (!system) return { ok: false, code: 'productionUnavailable' };
    if (!actor) return { ok: false, code: 'actorUnavailable' };
    if (this.productionProgressStationId) {
      return {
        ok: false,
        code: system.pending?.has?.(this.productionProgressStationId) ? 'stationBusy' : 'productionActive'
      };
    }
    if (this.recipeActionInFlight) return { ok: false, code: 'recipeActionActive' };
    if (this.scene.gatheringSystem?.isActiveFor?.(actor)) return { ok: false, code: 'playerBusy' };
    const result = system.start({
      characterId: actor.id,
      inventory: actor.getComponent?.('inventory'),
      stationId: workstationId,
      recipeId,
      operationId: `s01:production:${recipeId}:${++this.sequence}`
    });
    if (result.ok !== true) return result;
    this.productionProgressStationId = workstationId;
    this.productionRetryElapsed = 0;
    this._showRecipeActionProgress('started', { actor }, 0);
    return { ok: true, status: 'started', stationId: workstationId, recipeId };
  }

  /**
   * 读档后接管先前会话的生产工单：`ProductionSystem.pending` 随 `gameplay.production`
   * 快照恢复，但本场景的进度会话（`productionProgressStationId`）是运行时字段——
   * 不接管则工位一直 busy、成品也没人领取。只接管玩家本人发起、且工位仍可用的工单。
   */
  _adoptPendingProductionStation() {
    const system = this.scene.productionSystem;
    const actor = this.scene.playerEntity;
    if (!system?.pending?.size || !actor) return null;
    for (const [stationId, pending] of system.pending) {
      if (pending?.characterId !== actor.id) continue;
      const station = system.resolveStation?.(stationId, { characterId: actor.id });
      if (!station || station.ok === false) continue;
      this.productionProgressStationId = stationId;
      this.productionRetryElapsed = 0;
      return stationId;
    }
    return null;
  }

  _updateProductionProgress(deltaTime) {
    const stationId = this.productionProgressStationId || this._adoptPendingProductionStation();
    if (!stationId) return;
    const system = this.scene.productionSystem;
    const pending = system?.pending?.get?.(stationId);
    const actor = this.scene.playerEntity;
    if (!pending) {
      this.productionProgressStationId = null;
      this._showRecipeActionProgress('interrupted', { actor });
      return;
    }
    const dt = Math.max(0, Number(deltaTime) || 0);
    const progress = pending.duration > 0 ? Math.min(1, pending.elapsed / pending.duration) : 1;
    this._showRecipeActionProgress('progress', { actor }, progress);
    if (pending.status !== 'ready' || this.productionCollectInFlight) return;
    this.productionRetryElapsed += dt;
    if (this.productionRetryElapsed < 1.2) return;
    this.productionRetryElapsed = 0;
    void this._collectProduction(stationId);
  }

  async _collectProduction(stationId) {
    const system = this.scene.productionSystem;
    const pending = system?.pending?.get?.(stationId);
    if (!pending || this.productionCollectInFlight) return;
    this.productionCollectInFlight = true;
    try {
      const result = await this._submit(
        `craft.production.${pending.recipeId}`,
        {},
        `${pending.operationId}:output`
      );
      if (result?.ok !== true) {
        system.commitOutput(stationId, { ok: false, code: result?.code || 'outputCommitFailed' });
        void this.scene.publishApplicationEvent?.('production.failed', {
          stationId,
          recipeId: pending.recipeId,
          reason: result?.code || 'outputCommitFailed'
        }, { operationId: `${pending.operationId}:failed` });
        this.scene._showScreenTip(
          `成品入库失败：${result?.code || 'unknown'}，稍后自动重试。`,
          { title: '制作完成' }
        );
        return;
      }
      const committed = system.commitOutput(stationId, result);
      if (committed?.ok !== true) return;
      this._publishProductionCompleted(stationId, pending, committed);
      const itemRegistry = this.scene.gameLoader?.getRegistry?.('items');
      const labels = (committed.outputs || [])
        .map(output => itemRegistry?.get?.(output.itemId)?.name || output.itemId);
      this.productionProgressStationId = null;
      this._showRecipeActionProgress('completed', { actor: this.scene.playerEntity }, 1);
      this.scene._showScreenTip(
        `${labels.join('、') || '物品'}制作完成，已放入背包。`,
        { title: '制作完成' }
      );
    } catch (error) {
      console.warn('[S01S02] 生产结算异常', { stationId, error });
      this.scene._showScreenTip('制作结算异常，成品保留在工位上，稍后自动重试。', { title: '制作失败' });
    } finally {
      this.productionCollectInFlight = false;
    }
  }

  /**
   * 产出入库成功后发布 `production.completed`（每件产出一条，payload 带 itemId/quantity），
   * 供任务目标 `craft.item` 按数量累计；事件名与 ObjectiveTypeRegistry 的 matcherType 对齐。
   */
  _publishProductionCompleted(stationId, pending, committed) {
    const publish = this.scene.publishApplicationEvent;
    if (typeof publish !== 'function') return;
    (committed.outputs || []).forEach((output, index) => {
      void publish.call(this.scene, 'production.completed', {
        stationId,
        recipeId: pending.recipeId,
        itemId: output.itemId,
        quantity: Math.max(1, Math.floor(Number(output.quantity) || 1)),
        outputs: committed.outputs,
        source: 'craft'
      }, { operationId: `${pending.operationId}:completed:${output.itemId}:${index}` });
    });
  }

  async handleAction(params = {}, eventData = {}) {
    const operation = params.operation || params.type;
    if (operation === 'openCookingRecipes' || operation === 'cookMeat') {
      return this.openRecipeSelection('s01.cookingRack');
    }
    if (operation === 'openTanningRecipes' || operation === 'craftWolfGear') {
      return this.openRecipeSelection('s01.tanningRack');
    }
    if (operation === 'openProductionStation') {
      const stationId = params.stationId || eventData.stationId;
      if (!stationId) return { ok: false, code: 'stationUnavailable' };
      return this.openRecipeSelection(stationId);
    }
    if (operation === 'commitStoryWhenReady') {
      return this._commitStoryWhenReady(params, eventData);
    }
    if (operation === 'afterBerriesGathered') {
      await this.onBerriesGatheredCommitted();
      return { ok: true };
    }
    if (operation === 'openBerryGathering') {
      await this.openBerryGathering();
      return { ok: true };
    }
    if (operation === 'dropWornAxe') {
      await this.dropWornAxe();
      return { ok: true };
    }
    if (operation === 'afterWoodGathered') {
      this._presentWoodGatheredCommitted();
      return { ok: true };
    }
    if (operation === 'afterWolfSkinned') {
      this._presentWolfSkinnedCommitted();
      return { ok: true };
    }
    if (operation === 'ensureFirstWolf') {
      await this._ensureFirstWolfFromCommittedState();
      return { ok: true };
    }
    if (operation === 'presentEntry') {
      const survival = this._story().s01Survival || {};
      this._applyS01WeatherPhase(survival);
      if (survival.campfireLit === true) return true;
      const moved = this.scene._tutorialFlow?.isCompleted?.('s01.move') === true;
      const wakeDialogueId = 'dialogue.s01.wake';
      if (!moved && !this.scene.dialogueSystem?.hasCompleted?.(wakeDialogueId)) {
        if (this.scene.dialogueSystem?.isDialogueActive?.()) return true;
        if (this.scene.dialogueSystem?.startDialogue?.(wakeDialogueId, { sceneId: 'S01' })) return true;
      }
      this.scene._showScreenTip(moved
        ? '身体已经活动开了。四下看看，寻找能取暖的东西。'
        : '寒风吹过荒原，你被冻醒了。使用 {move} 起身活动。', {
        title: moved ? '寻找取暖处' : '寒风中醒来'
      });
      return true;
    }
    if (operation === 'ensureMovedAfterWake') {
      if (this.scene._tutorialFlow?.isCompleted?.('s01.move') === true) return true;
      this.scene._showScreenTip('寒风让四肢僵硬。先使用 {move} 活动身体。', {
        title: '先活动身体'
      });
      return false;
    }
    if (operation === 'campfireLit') {
      // 幂等续跑：事实已提交（如读档边界/调试补账）时跳过事务但继续表现链——
      // 点燃表现必须完成。新链序下破旧斧头改由 dropWornAxe（吃果段）投放，剥皮刀由首狼败后 spawnWhen 出现，点火链不再负责。
      const survival = this._story().s01Survival || {};
      if (survival.campfireLit !== true) {
        const result = await this._submit('story.s01.campfireLit', {}, 'story:s01:campfire-lit');
        if (result.ok !== true) return false;
      }
      try {
        this.scene._campfireService?.ignite?.({ runtime: { particleSystem: this.scene.particleSystem } });
      } catch (error) {
        console.warn('[S01S02Coordinator] 篝火表现启动失败，业务状态已提交', error);
      }
      return true;
    }
    if (operation === 'refuelCampfire') return this.refuelCampfire(eventData);
    if (operation === 'craftWolfGear') {
      const survival = this._story().s01Survival || {};
      if (survival.wolfGearCrafted === true) {
        this.scene._showScreenTip('狼皮背心已经制作完成。', { title: '制作已完成' });
        return { ok: true, status: 'blocked' };
      }
      if (survival.meatCooked !== true) {
        this.scene._showScreenTip('先回到篝火旁烤制狼肉，再处理剩余狼皮。', { title: '先烤狼肉' });
        return { ok: true, status: 'blocked' };
      }
      const inventory = this.scene.playerEntity?.getComponent?.('inventory');
      if (!inventory?.getItemCount) {
        this.scene._showScreenTip('背包系统尚未就绪，制作没有开始。', { title: '制作失败' });
        return { ok: false, code: 'inventoryUnavailable' };
      }
      const hideCount = inventory.getItemCount('resource.wolf_hide');
      if (hideCount < 2) {
        this.scene._showScreenTip(`制作狼皮背心需要狼皮 2 份，现有 ${hideCount}/2。`, { title: '材料不足' });
        return { ok: true, status: 'blocked' };
      }
      const result = await this._submit('story.s01.craftWolfGear', {}, 'story:s01:craft-wolf-gear');
      if (!result.ok) {
        this.scene._showScreenTip(`制作结算失败：${result.code || 'unknown'}。狼皮和剧情状态未改变，请重试。`, { title: '制作失败' });
        return result;
      }
      this.scene._showScreenTip('你将狼皮裁成背心。背心已经放入背包，可以在装备栏中穿戴；接下来搭建小庇护所。', {
        title: '狼皮装备完成'
      });
      return { ok: true };
    }
    if (operation === 'cookMeat') {
      const survival = this._story().s01Survival || {};
      if (survival.meatCooked === true) {
        this.scene._showScreenTip('狼肉已经烤熟，不需要重复烤制。', { title: '烹饪已完成' });
        return { ok: true, status: 'blocked' };
      }
      if (survival.wolfSkinned !== true) {
        this.scene._showScreenTip('先靠近第一只野狼的尸体，用剥皮刀取下狼皮。', { title: '先处理狼尸' });
        return { ok: true, status: 'blocked' };
      }
      if (this._isCampfireLit() !== true) {
        this.scene._showScreenTip('篝火尚未点燃，先点燃篝火再烤制狼肉。', { title: '篝火未点燃' });
        return { ok: true, status: 'blocked' };
      }
      const inventory = this.scene.playerEntity?.getComponent?.('inventory');
      if (!inventory?.getItemCount) {
        this.scene._showScreenTip('背包系统尚未就绪，烹饪没有开始。', { title: '烹饪失败' });
        return { ok: false, code: 'inventoryUnavailable' };
      }
      const meatCount = inventory.getItemCount('resource.raw_wolf_meat');
      if (meatCount < 1) {
        this.scene._showScreenTip(`烤制狼肉需要生狼肉 1 份；生狼肉还缺 ${1 - meatCount} 份（现有 ${meatCount}/1）。`, { title: '材料不足' });
        return { ok: true, status: 'blocked' };
      }
      const result = await this._submit('story.s01.cookMeat', {}, 'story:s01:cook-meat');
      if (!result.ok) {
        this.scene._showScreenTip(`烹饪结算失败：${result.code || 'unknown'}。材料和剧情状态未改变，请重试。`, { title: '烹饪失败' });
        return result;
      }
      this.scene._showScreenTip('篝火上的狼肉滋滋作响，狼肉已经烤熟。接下来到制作点把两份狼皮做成背心。', { title: '烤狼肉' });
      return { ok: true };
    }
    if (operation === 'buildShelter') return this.startShelterConstruction(params);
    if (operation === 'shelterCompleted') return this.handleConstructionEvent('constructionCompleted', eventData);
    if (operation === 'enterShelter') return this.enterShelter(eventData);
    if (operation === 'leaveShelter') return this.leaveShelter(eventData);
    if (operation === 'openShelterChest') return this.openShelterChest();
    if (operation === 'openStash') return this.openStash();
    if (operation === 'overnight') {
      // interact 触发器无差别监听：不在室内属于正常分支，良性消费不写失败诊断
      if (!this._isInShelterInterior()) {
        return { ok: true, skipped: true, status: 'notInShelterInterior' };
      }
      const survival = this._story().s01Survival || {};
      if (survival.overnightCompleted === true) {
        return { ok: true, skipped: true, status: 'alreadyCommitted' };
      }
      if (this.overnightSleepProgress || this.overnightSleepInFlight) {
        return { ok: true, skipped: true, status: 'alreadySleeping' };
      }
      const operationId = eventData.eventId
        ? `${eventData.eventId}:state:story.s01.overnight`
        : 'story:s01:overnight';
      // 入睡演出：躺上床+盖被+锁移动 + 6 秒计时条 + 头顶 Zzz 飘字；期间离开室内即中断，不写任何事实。
      let resolveAction;
      let rejectAction;
      const action = new Promise((resolve, reject) => {
        resolveAction = resolve;
        rejectAction = reject;
      });
      const pose = this._beginOvernightSleepPose();
      this.overnightSleepProgress = {
        operationId,
        elapsed: 0,
        duration: OVERNIGHT_SLEEP_DURATION_SECONDS,
        zzzElapsed: OVERNIGHT_SLEEP_ZZZ_INTERVAL_SECONDS,
        bedRootX: pose.bedRootX,
        bedRootY: pose.bedRootY,
        committing: false,
        resolve: resolveAction,
        reject: rejectAction
      };
      this._showSleepProgress('started', 0);
      this._spawnSleepZzz();
      const pending = action.finally(() => {
        if (this.overnightSleepInFlight === pending) this.overnightSleepInFlight = null;
      });
      this.overnightSleepInFlight = pending;
      return pending;
    }
    if (operation === 'riverCrossed') {
      const result = await this._submit('story.s01.riverCrossed', {}, 'story:s01:river-crossed');
      if (result.ok) this.scene._showScreenTip('你踩着河中石块跳到对岸。顺着上坡道路跑向山崖。', { title: '越过河道' });
      return result.ok === true;
    }
    if (operation === 'cliffReached') {
      const result = await this._submit('story.s01.cliffReached', {}, 'story:s01:cliff-reached');
      if (!result.ok) {
        // 失败必须可见：此前静默吞掉，玩家表现为「按 E 无响应」无从排查
        this.scene._showScreenTip(`攀藤状态提交失败：${result.code || 'unknown'}。剧情进度未改变，请稍后再试。`, { title: '提交失败' });
      }
      return result.ok === true;
    }
    return false;
  }

  /** S01 藤蔓只有抵达山崖后才作为 baseline jump 攀爬面开放。 */
  filterClimbTarget(target) {
    if (target?.id !== 'S01-cliff-vine') return target;
    return this.scene.currentSceneId === 'S01' && this._story().s01Survival?.cliffReached === true
      ? target
      : null;
  }

  update(deltaTime) {
    this._syncShelterWeatherPause();
    // 入睡演出在室内子场景 S01-C01 进行，必须先于下方 S01 主场景早退分支推进。
    this._updateSleepProgress(deltaTime);
    if (this.scene.currentSceneId !== 'S01') {
      this.resolvedPlacementContinuations.clear();
      if (this.s01TimePhaseInitialized || this.s01WeatherPhaseInitialized || this.s01TimePauseOwned) {
        this._resetS01AtmosphereProjection();
      }
      const session = this.refuelCampfireProgress;
      if (session && !session.committing) {
        this._showRefuelProgress('interrupted', 0, session.actor);
        this.refuelCampfireProgress = null;
        session.resolve({ ok: false, code: 'refuelInterrupted' });
      }
      this.interruptRecipeAction('sceneChanged');
      if (this.shelterConstructionProgressActive) {
        this._showShelterConstructionProgress('interrupted');
        this.shelterConstructionProgressActive = false;
      }
      this._clearShelterConstructionFx();
      return;
    }
    const dt = Math.max(0, Number(deltaTime) || 0);
    this._updateRefuelProgress(dt);
    this._updateRecipeActionProgress(dt);
    this._updateProductionProgress(dt);
    const survival = this._story().s01Survival || {};
    this._applyS01WeatherPhase(survival);
    this._updateFirstWolfCorpseCommit(dt);
    const pickupNeedsRecovery = survival.campfireLit === true
      && survival.axeDropped === true
      && survival.axeFound !== true;
    if (pickupNeedsRecovery) this.initialToolRevealPending = true;
    if (this.initialToolRevealPending) {
      this.initialToolRevealRetryElapsed += dt;
      if (this.initialToolRevealRetryElapsed >= 0.75) {
        this.initialToolRevealRetryElapsed = 0;
        void this._revealWornAxe().catch(error => {
          console.warn('[S01S02Coordinator] 篝火斧头补偿失败', error);
        });
      }
    } else {
      this.initialToolRevealRetryElapsed = 0;
    }
    // 烤肉架恢复：剥皮事实已成立但工位缺失（旧档错过一次性 afterWolfSkinned
    // 或流式重建失败）时，按组幂等补发；实体已存在时 spawnMatching 走 alreadySpawned。
    if (survival.wolfSkinned === true && this.recipeActionInFlight === null) {
      this.cookingRackRecoveryElapsed += dt;
      if (this.cookingRackRecoveryElapsed >= 0.75 && !this.cookingRackRecoveryInFlight) {
        this.cookingRackRecoveryElapsed = 0;
        if (this._resolveRecipeWorkstation('S01-prop-cooking-rack') === null) {
          this.cookingRackRecoveryInFlight = true;
          void this._spawnWorkstation('S01-cooking-rack')
            .catch?.(() => ({ ok: false }))
            .finally?.(() => { this.cookingRackRecoveryInFlight = false; });
        }
      }
    } else {
      this.cookingRackRecoveryElapsed = 0;
    }
    if (survival.firstWolfSpotted === true && survival.firstWolfKilled !== true) {
      const placements = this.scene.context.services.placements;
      let firstWolfPackMissing = false;
      for (let index = 1; index <= this._firstWolfCount(); index += 1) {
        const placementId = `${FIRST_WOLF_PREFIX}${index}`;
        const wolf = this.scene.entityStore?.getById?.(placementId);
        if (wolf?.isCorpse === true) this._queueFirstWolfCorpseCommit(wolf);
        else if (wolf) this._activateFirstWolf(wolf);
        else if (placements?.inspectPlacement?.(placementId)?.tombstoned !== true) {
          firstWolfPackMissing = true;
        }
      }
      if (firstWolfPackMissing && !this.pendingWolfDiscovery
        && !this.pendingPlacementReveals.has(`${FIRST_WOLF_PREFIX}1`)) {
        void this._ensureFirstWolfFromCommittedState().catch(error => {
          console.warn('[S01S02Coordinator] 已提交首狼事实的表现恢复失败', error);
        });
      }
    }
    // 新链序恢复窗：野果丛在点火后（campfireLit）开放，木材在找到斧头（axeFound）后开放
    const gatherPlacementNeedsRecovery = survival.campfireLit === true
      && survival.berriesGathered !== true;
    if (gatherPlacementNeedsRecovery) {
      if (!this.resolvedPlacementContinuations.has('S01-node-berry-1')
        && !this.pendingPlacementReveals.has('S01-node-berry-1')) {
        this._rememberPendingReveal(this._createCampfireContinuation());
      }
    } else {
      this.resolvedPlacementContinuations.delete('S01-node-berry-1');
    }
    const woodPlacementNeedsRecovery = survival.axeFound === true
      && survival.woodGathered !== true;
    if (woodPlacementNeedsRecovery) {
      if (!this.resolvedPlacementContinuations.has('S01-node-wood-1')
        && !this.pendingPlacementReveals.has('S01-node-wood-1')) {
        this._rememberPendingReveal(this._createWoodGatherContinuation());
      }
    } else {
      this.resolvedPlacementContinuations.delete('S01-node-wood-1');
    }
    if (this.pendingPlacementReveals.size > 0 && !this.pendingRevealRetryInFlight) {
      const pending = this.pendingPlacementReveals.values().next().value;
      const retryInterval = Math.min(5, 0.75 * (2 ** Math.min(3, pending?.attempts || 0)));
      this.pendingRevealRetryElapsed += dt;
      if (this.pendingRevealRetryElapsed >= retryInterval) {
        this.pendingRevealRetryElapsed = 0;
        void this._retryPendingPlacementReveal().catch(error => {
          console.warn('[S01S02Coordinator] 待发布物品发现补偿失败', error);
        });
      }
    } else if (this.pendingPlacementReveals.size === 0) {
      this.pendingRevealRetryElapsed = 0;
    }
    if (this.scene.constructionSystem && !this.scene._constructionCheckpointBusy) {
      const pending = this.scene.constructionSystem.getPending('site.s01.small_shelter');
      if (pending?.status === 'active') {
        if (!this.shelterConstructionProgressActive) {
          this.shelterConstructionProgressActive = true;
          this._showShelterConstructionProgress('started', pending);
        }
        this._showShelterConstructionProgress('progress', pending);
      } else if (this.shelterConstructionProgressActive) {
        this._showShelterConstructionProgress('interrupted');
        this.shelterConstructionProgressActive = false;
      }
      // 任一施工 pending 将达终态时捕获回滚快照（S01 庇护所 / S02 军营营帐共用一条通道）
      const pendingSites = this.scene.constructionSystem.serialize?.()?.pending || [];
      const willComplete = pendingSites.some(entry => (
        entry?.status === 'active'
        && Number(entry.elapsed) + Math.max(0, Number(dt) || 0) >= Number(entry.duration)
      ));
      if (willComplete && !this.pendingConstructionRollback) {
        this.pendingConstructionRollback = this.scene.s10ConstructionCoordinator?._captureConstructionRollback?.();
      }
      const terminal = this.scene.constructionSystem.update(dt);
      const shelterTerminal = terminal.find(result => (
        (result?.siteId || result?.structure?.siteId) === 'site.s01.small_shelter'
      ));
      if (shelterTerminal) {
        // 施工终态（完成/失败）：工人作业表现随进度条一起收场
        this._clearShelterConstructionFx();
      }
      if (shelterTerminal && this.shelterConstructionProgressActive) {
        this._showShelterConstructionProgress(shelterTerminal.ok === true ? 'completed' : 'interrupted');
        this.shelterConstructionProgressActive = false;
      }
      // 工人生灭与施工 pending 严格同步（含存档读回后按 pending 自动重建）；
      // pending 是 update 前的快照，本帧已结算终态时不再重建，保证完成瞬间工人即消失。
      if (pending?.status === 'active' && !shelterTerminal) {
        this._ensureShelterConstructionFx();
      } else {
        this._clearShelterConstructionFx();
      }
      if (terminal.length > 0) {
        // S02 军营营帐升级链终态（庇护所→营帐换装/营地升级/检查点）；庇护所终态走
        // handleConstructionEvent 事件通道结算，两链共用同一回滚快照。
        void Promise.resolve(
          this.scene.s02ArmyRescueCoordinator?.handleCampConstructionTerminal?.(
            terminal, this.pendingConstructionRollback
          )
        ).then(consumed => {
          if (consumed === true) this.pendingConstructionRollback = null;
        }).catch(error => {
          console.warn('[S01S02Coordinator] 营地施工终态处理失败', error);
          this.pendingConstructionRollback = null;
        });
      }
    }
    this._updateControlledVineClimb();
  }

  /**
   * 施工表现：在施工点旁生成建筑工人作业动画（纯表现，不进存档；
   * 每帧由本方法按 pending 保活，pending 消失即同步移除）。
   * 工人站在施工点 region 内偏右前（成品庇护所出现在中后区域，避免重叠）。
   */
  _ensureShelterConstructionFx() {
    const scene = this.scene;
    this._ensureShelterConstructionImages();
    const pending = scene.constructionSystem?.getPending?.('site.s01.small_shelter');
    if (scene.shelterConstructionFx) {
      scene.shelterConstructionFx.progress = Number(pending?.progress) || 0;
      return;
    }
    const region = scene.context?.services?.placements?.findLivePlacementValue?.('S01-shelter-site') || null;
    const rx = Number(region?.x);
    const ry = Number(region?.y);
    const rw = Number(region?.width);
    const rh = Number(region?.height);
    // region 中心底部偏右下；取不到 region 时用 S01 施工点标称坐标兜底
    const x = Number.isFinite(rx) && Number.isFinite(rw) ? rx + rw * 0.68 : 436;
    const y = Number.isFinite(ry) && Number.isFinite(rh) ? ry + rh * 0.92 : 478;
    scene.shelterConstructionFx = {
      x,
      y,
      sortY: y,
      scale: 1.65,
      progress: Number(pending?.progress) || 0,
      shelterImageId: 's01.environment.smallShelter',
      startedAtMs: performance.now(),
      render: ctx => scene.entityRenderer2D?.drawConstructionWorker?.(ctx, scene.shelterConstructionFx)
    };
  }

  _clearShelterConstructionFx() {
    this.scene.shelterConstructionFx = null;
  }

  _updateControlledVineClimb() {
    const player = this.scene.playerEntity;
    const locomotion = this.scene.locomotionSystem;
    const presentation = locomotion?.getClimbPresentation?.(player);
    if (presentation?.surfaceId !== 'S01-cliff-vine') {
      this.pendingClimb = false;
      this.climbCompletionInFlight = false;
      return;
    }
    this.pendingClimb = true;
    if (!presentation.isAtExit || this.climbCompletionInFlight) return;
    // 失败退避：事务被拒后至少间隔 2.5s 再重试，避免每帧刷提交与提示。
    if (this.climbRetryNotBefore > performance.now()) return;
    this.climbRetryNotBefore = undefined;

    this.climbCompletionInFlight = true;
    void this.completeS01AndTravel().then(result => {
      if (result?.ok === true) {
        // 跨 chunk 传送后玩家已不在藤蔓出口，出口校验必然失败；
        // 必须强制结束受控攀爬，否则残留攀爬态会把下一帧跳跃输入当作「跳离藤蔓」，
        // 把玩家从 S02 出生点弹回 S01 藤蔓落点。
        if (!locomotion?.finishControlledClimb?.(player)) {
          locomotion?.cancelClimb?.(player);
        }
      } else {
        console.warn('[S01S02Coordinator] 藤蔓出口旅行未完成', result);
        this.climbRetryNotBefore = performance.now() + 2500;
        this.scene._showScreenTip('离开荒原的旅行事务未完成，藤蔓状态保持不变，请稍后重试。', { title: '暂时无法离开' });
      }
    }).catch(error => {
      console.warn('[S01S02Coordinator] 藤蔓出口旅行异常', error);
      this.climbRetryNotBefore = performance.now() + 2500;
      this.scene._showScreenTip('离开荒原时发生异常，当前进度未推进。', { title: '暂时无法离开' });
    }).finally(() => {
      this.climbCompletionInFlight = false;
    });
  }

  async prepareSpecialFaint(params = {}) {
    return (await this._submit('story.s01.specialFaint.prepare', params)).ok === true;
  }

  async clearSpecialFaint() {
    return (await this._submit('story.s01.specialFaint.clear', {}, 'story:s01:special-faint-clear')).ok === true;
  }

  async completeS01AndTravel() {
    return this._submit('story.s01.complete', {}, `story:s01:complete:${this.sequenceBootNonce}:${++this.sequence}`);
  }

  async acceptS02Summons() {
    return (await this._submit('story.s02.summons.accept')).ok === true;
  }

  async travelToS09() {
    return this._submit('story.s02.travel');
  }

  resolveRespawnPosition() {
    // S02 围剿兵败（rescueType 'commander'）：张角在营地中心复活整军再战
    if (this.scene.currentSceneId === 'S02' && this._story().s02CampLaid === true) {
      const offset = this.scene._worldLoadResult?.worldIndex?.getOffset?.('S02') || { x: 0, y: 0 };
      return { x: 560 + (offset.x || 0), y: 400 + (offset.y || 0), label: '营地中军' };
    }
    if (this.scene.currentSceneId !== 'S01' || !this.scene._campfireService?.isLit?.()) return null;
    const campfire = this.scene._campfireService.getPosition();
    return { x: campfire.x + 48, y: campfire.y + 64, label: '已点燃的火堆旁' };
  }
}

export default S01S02Coordinator;