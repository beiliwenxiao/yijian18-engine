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

/**
 * SceneGameplaySystemAssembler - 通用游戏场景系统装配器。
 *
 * 只负责创建、接线和释放框架系统；场景内容通过宿主回调注入。
 * Context 是帧/渲染管线的正式读取边界；scene 同名字段只保留迁移期兼容投影。
 */
import { CombatSystem } from '../../systems/CombatSystem.js';
import { resolveCaptiveConversion } from '../../systems/resolvers/AttributeMath.js';
import { MovementSystem } from '../../systems/MovementSystem.js';
import { PathfindingSystem } from '../../systems/PathfindingSystem.js';
import { EquipmentSystem } from '../../systems/EquipmentSystem.js';
import { AmmoService } from '../../systems/AmmoService.js';
import { AISystem } from '../../systems/AISystem.js';
import { CollisionSystem } from '../../systems/CollisionSystem.js';
import { PickupSystem } from '../../systems/PickupSystem.js';
import { InventoryTransactionService } from '../../systems/InventoryTransactionService.js';
import { SceneArmyCommandFlow } from './SceneArmyCommandFlow.js';
import { SceneArmyCommandInputFlow } from './SceneArmyCommandInputFlow.js';
import { NpcSquadSystem } from '../../systems/NpcSquadSystem.js';
import { FormationCombatSystem } from '../../systems/FormationCombatSystem.js';
import { FormationHud } from '../../ui/FormationHud.js';
import { BattleReportSystem } from '../../systems/BattleReportSystem.js';
import { BattleReportStore } from '../../platform/save/BattleReportStore.js';
import { MainBannerSystem } from '../../systems/MainBannerSystem.js';
import { GatheringSystem } from '../../systems/GatheringSystem.js';
import { GatheringPuppetSystem } from '../../systems/GatheringPuppetSystem.js';
import { AbilitySystem } from '../../systems/ability/AbilitySystem.js';
import { PlayerDefeatService } from '../../systems/PlayerDefeatService.js';
import { PlayerDeathCountdown } from './PlayerDeathCountdown.js';
import { PlayerSoulRespawn } from './PlayerSoulRespawn.js';
import { FramePhase } from './GameSceneRuntime.js';
import { SceneCorpseRuntime } from './SceneCorpseRuntime.js';
import { ItemLifecycleService, ITEM_LIFECYCLE_COMMANDS } from '../../systems/ItemLifecycleService.js';
import { ToolRepairService } from '../../systems/ToolRepairService.js';
import { EquipmentRepairService } from '../../systems/EquipmentRepairService.js';
import { MeditationSystem } from '../../systems/MeditationSystem.js';
import { MeleeAttackSystem } from '../../systems/MeleeAttackSystem.js';
import { ZoneEffectSystem } from '../../systems/ZoneEffectSystem.js';
import { FlightSystem } from '../../systems/FlightSystem.js';
import { JumpSystem } from '../../systems/JumpSystem.js';
import { WaterFlowSystem } from '../../systems/WaterFlowSystem.js';
import { DodgeSystem } from '../../systems/DodgeSystem.js';
import { AirAimController } from './AirAimController.js';
import { LocomotionSystem } from '../../systems/LocomotionSystem.js';
import { ClassSystem } from '../../systems/ClassSystem.js';
import { ConstructionSystem } from '../../systems/ConstructionSystem.js';
import { ProductionSystem } from '../../systems/ProductionSystem.js';
import { SupplySystem } from '../../systems/SupplySystem.js';
import { ConvoySystem } from '../../systems/ConvoySystem.js';
import { CompanionSquadSystem } from '../../systems/CompanionSquadSystem.js';
import { SceneCompanionSquadFlow } from './SceneCompanionSquadFlow.js';
import { ArmyOrderSystem } from '../../systems/ArmyOrderSystem.js';
import { SceneArmyOrderFlow } from './SceneArmyOrderFlow.js';
import { WorldRouteLayer } from '../world/WorldRouteLayer.js';
import { WorldMarchExecutor } from '../world/WorldMarchExecutor.js';
import { CITY_LOCATION_KIND, findLocationState } from '../world/WorldLocations.js';
import { EncounterResolver } from '../../systems/world/EncounterResolver.js';
import { PassTariffSystem } from '../../systems/world/PassTariffSystem.js';
import { DownedDropService } from '../../systems/DownedDropService.js';
import { LootPickupBehavior } from '../../systems/ai/LootPickupBehavior.js';
import { FoodLedgerSystem } from '../../systems/FoodLedgerSystem.js';
import { MilitaryMeritSystem, formatMeritSettlementText } from '../../systems/MilitaryMeritSystem.js';
import { evaluateSupplyLane } from '../../systems/ArmyProject.js';
import { CityAdministrationService } from '../../systems/CityAdministrationService.js';
import { BattleSettlementService } from '../../systems/BattleSettlementService.js';
import { PrisonerSystem } from '../../systems/PrisonerSystem.js';
import { BanditLairSystem } from '../../systems/BanditLairSystem.js';
import { HeroControlService } from '../../systems/HeroControlService.js';
import { resolveArmyCommanderState } from '../../systems/HeroAuraResolver.js';
import {
  mergeHeroCharacterDefinition,
  restoreHeroEquipment,
  resolveHeroUnitClass,
  applyHeroCharacterComponents
} from '../../systems/HeroCharacterFactory.js';
import { BattleEntryService } from '../../systems/BattleEntryService.js';
import { ReputationSystem } from '../../systems/ReputationSystem.js';
import {
  createArmyLogisticsAdapter,
  createAutoResupplyAdapter,
  createCityWarAdapters
} from './WarLogisticsAdapters.js';
import {
  createWarLogisticsSnapshot,
  applyWarLogisticsSnapshot,
  readWarLogistics,
  writeWarLogistics
} from './WarLogisticsSnapshot.js';
import { CampStockContainerAdapter } from './CampStockContainerAdapter.js';
import { isHostileTarget } from '../FactionRules.js';
import { SquadMemberComponent } from '../../ecs/components/SquadMemberComponent.js';
import { CommandStateComponent } from '../../ecs/components/CommandStateComponent.js';
import { EquipmentComponent } from '../../ecs/components/EquipmentComponent.js';
import { VehicleSystem } from '../../systems/VehicleSystem.js';
import { VehicleLogisticsSystem } from '../../systems/VehicleLogisticsSystem.js';
import { MannedStructureAdapter } from '../../systems/MannedStructureAdapter.js';
import { ProficiencySystem } from '../../systems/progression/ProficiencySystem.js';
import { CombatEffects } from '../../rendering/CombatEffects.js';
import { SkillEffects } from '../../rendering/SkillEffects.js';
import { WeaponRenderer } from '../../rendering/WeaponRenderer.js';
import { EnemyWeaponRenderer } from '../../rendering/EnemyWeaponRenderer.js';
import { GatheringProgressPresenter } from '../../ui/GatheringProgressPresenter.js';
import { WorldActionPresentation } from './WorldActionPresentation.js';

/**
 * 生产系统场景快照 provider（`gameplay.production`）。
 *
 * - `required:false`：旧档没有这一段时 SnapshotManager 直接放行，不拒档。
 * - 读档语义：`deserialize` 只重建 pending/operations（工单进度、预扣材料凭证、工位占用），
 *   **不重放扣料事务**；成品入库仍由场景在 `productionReady` 后经 `craft.production.*`
 *   提交，`commitOutput` 会删掉 pending，因此同一工单不会被重复结算。
 * - 段存在但内容不可用时告警并跳过，避免一条脏数据把整档拒掉。
 */
export function createProductionSnapshotProvider(productionSystem, { resolveInventory = null } = {}) {
  if (!productionSystem?.serialize || !productionSystem?.deserialize) return null;
  return {
    required: false,
    snapshot: () => productionSystem.serialize(),
    validate: data => {
      if (data == null || typeof data !== 'object') return { ok: true };
      const check = productionSystem.validateSerialized(data, { resolveInventory });
      // 段不可用按「降级跳过」处理：宁可丢掉一条工单，也不让整档读不进来。
      return check?.ok === true ? check : { ok: true, degraded: true };
    },
    restore: data => {
      if (data == null) return { ok: true, skipped: true };
      const result = productionSystem.deserialize(data, { resolveInventory });
      if (result?.ok === true) return result;
      console.warn('[SceneGameplaySystemAssembler] 生产快照恢复失败，已跳过该段', result?.errors);
      return { ok: true, skipped: true, errors: result?.errors || [] };
    }
  };
}

/**
 * 玩家起身过渡中（坐/躺 → 站立）：短暂抑制移动输入，
 * 保证状态映射器把 stand_from_sit / stand_from_lie 系列剪辑完整播完。
 * @param {Object} entity
 * @returns {boolean}
 */
function isPlayerStandingUp(entity) {
  const from = entity?._postureStandFrom;
  if (from !== 'sit' && from !== 'lie') return false;
  const startedAt = Number(entity._postureStandStartedAt) || 0;
  const durationMs = Number(entity._postureStandDurationMs) || 0;
  return durationMs > 0 && performance.now() - startedAt < durationMs;
}

export class SceneGameplaySystemAssembler {
  constructor(scene, config = {}) {
    this.scene = scene;
    // 灵魂状态的表现层钩子（body class 切换等）由表现层注入，装配器自身不触 DOM。
    this.onSoulStateVisual = typeof config.onSoulStateVisual === 'function' ? config.onSoulStateVisual : null;
    this._lootSequence = 0;
    this._downedTick = 0;
    this._downedDropDay = null;
    // scene 维度命令登记表：重复装配时先撤旧句柄再注册，避免命令指向重建前的旧系统。
    this._sceneCommandOffs = new Map();
    // 已生成的招降武将 ID（按场景实体 ID 去重，避免每帧扫 heroStates 全表）。
    this._spawnedRecruitedHeroes = new Set();
  }

  initialize({ zoneCallbacks = {} } = {}) {
    const scene = this.scene;
    const now = () => scene.simulationClock?.now?.() ?? performance.now();

    scene.combatEffects = new CombatEffects(scene.particleSystem);
    scene.skillEffects = new SkillEffects(scene.particleSystem);
    scene.weaponRenderer = new WeaponRenderer({ now });
    scene.enemyWeaponRenderer = new EnemyWeaponRenderer();
    scene.flightSystem = new FlightSystem({
      particleSystem: scene.particleSystem,
      floatingTextManager: scene.floatingTextManager,
      camera: scene.camera,
      now
    });
    scene.jumpSystem = new JumpSystem({ particleSystem: scene.particleSystem });
    // 落水：过河跳跃落入河道时顺流冲走一段，再由玩家按方向键挣扎游回岸边（只消耗时间/位置）
    const resolveTerrains = () => (
      scene._terrains?.length ? scene._terrains : (scene.terrain ? [scene.terrain] : [])
    );
    scene.waterFlowSystem = new WaterFlowSystem({
      resolveWaterShape: (x, y) => scene._terrainCollision?.queryWaterSurfaceAt?.(
        resolveTerrains(), x, y
      ) || null,
      isStandableAt: (x, y) => scene._terrainCollision?.isStandableLocation?.(
        resolveTerrains(), x, y
      ) === true,
      rememberPosition: entity => scene._terrainBinding?.rememberEntityResolvedPosition?.(entity),
      onSweepStart: () => {
        scene._showScreenTip?.('你掉进了急流，被水冲走了！按方向键挣扎游向岸边。', { title: '落水' });
      }
    });
    // 闪避：向输入方向快速滑出 3 个身位（身位由碰撞体推导；冷却与格挡一致，头顶「闪避」飘字）
    scene.dodgeSystem = new DodgeSystem({
      particleSystem: scene.particleSystem,
      floatingTextManager: scene.floatingTextManager,
      now
    });
    scene.locomotionSystem = new LocomotionSystem({
      jumpSystem: scene.jumpSystem,
      flightSystem: scene.flightSystem,
      dodgeSystem: scene.dodgeSystem,
      resolveClimbTarget: request => scene.resolveClimbTarget?.(request) || null,
      // 攀爬开始 → 教程信号（攀藤等教程的完成依据，与 jumpPerformed 同模式）
      onClimbStarted: (entity, info) => {
        const tutorialFlow = scene.context?.services?.tutorialFlow;
        if (tutorialFlow) tutorialFlow.notify('climbPerformed', info || {});
        else scene.onPlayerTutorialAction?.('climb');
      }
    });
    // 按下即跳（v2：大跳/二段跳/空中改落点，悬停子弹时间已废弃）。
    // 参数可由 scene.airAimConfig 覆盖（设计见 .trae/rules-archive/air-aim-jump-design.md）。
    scene.jumpSystem.setLandCallback?.((entity, info) => {
      scene.gameLoader?.triggerSystem?.fire?.('jump.landed', { entity, ...info });
      if (info?.relocate === true) {
        scene.gameLoader?.triggerSystem?.fire?.('jump.relocate.landed', {
          entity, from: info.from, to: info.to
        });
      }
    });
    scene.airAimController = new AirAimController({ now, ...(scene.airAimConfig || {}) });
    scene.airAimController.setPressJumpCallback(({ actor, moveDirection, distance, duration }) => {
      const started = scene.jumpByDirection?.(
        moveDirection?.x || 0,
        moveDirection?.y || 0,
        distance,
        Number(duration) > 0 ? { duration } : null
      ) === true;
      return { started };
    });
    // 空中跳出（v3.1 T2）：原地小跳后滞空中首次输入方向 → launchJump 向该方向拉出剩余距离
    scene.airAimController.setLaunchCallback(({ actor, direction, distance }) => ({
      launched: scene.jumpSystem?.launchJump?.(actor, direction, distance) === true
    }));
    scene.airAimController.setBigJumpCallback(({ actor, distance, duration, peakHeight }) => {
      const options = {};
      if (Number(duration) > 0) options.duration = Number(duration);
      if (Number(peakHeight) > 0) options.peakHeight = Number(peakHeight);
      const upgraded = scene.jumpSystem?.extendJumpTo?.(actor, distance, options) === true;
      if (upgraded) {
        scene.gameLoader?.triggerSystem?.fire?.('jump.big', { entity: actor, distance });
      }
      return { upgraded };
    });
    // 空中换向跳（v3 T3）：滞空中方向明显改变 → 从空中位置向新方向再跳一段（小跳参数）
    scene.airAimController.setAirRedirectCallback(({ actor, moveDirection, distance, duration }) => {
      const started = scene.jumpSystem?.relocateJump?.(
        actor,
        { x: moveDirection?.x || 0, y: moveDirection?.y || 0 },
        Number(duration) > 0 ? { distance, duration } : { distance }
      ) === true;
      if (started) {
        scene.gameLoader?.triggerSystem?.fire?.('jump.double', { entity: actor });
      }
      return { started };
    });
    // 空中轻推（v2.2 T4/T5）：矢量混合渐进转向——键盘/摇杆按 strength×dt 连续推，
    // 右键/触点按 pointerBlend 单次推；剩余距离守恒，起跳方向保留惯性。
    scene.airAimController.setSteerCallback(({ actor, direction, blend }) => ({
      steered: scene.jumpSystem?.steerJump?.(actor, { direction, blend }) === true
    }));
    // 右键跳向点击点（T5，2026-12-18 用户裁定）：滞空中右键 → 朝点击点跳出——
    // 方向立即对齐 + 总距离收束到「已走+点击距离」（上限=大跳距离）。
    scene.airAimController.setPointerJumpCallback(({ actor, direction, distance, maxTotal }) => ({
      jumped: scene.jumpSystem?.jumpTowardsPoint?.(actor, direction, distance, maxTotal) === true
    }));

    scene.combatSystem = new CombatSystem({
      inputManager: scene.inputManager,
      camera: scene.camera,
      skillEffects: scene.skillEffects,
      weaponRenderer: scene.weaponRenderer,
      enemyWeaponRenderer: scene.enemyWeaponRenderer,
      floatingTextManager: scene.floatingTextManager,
      // 受击反馈判定「闪避中不打断」
      dodgeSystem: scene.dodgeSystem,
      // M3 军团回写：兵势（AOE 半径派生）与战果收编（击破敌军 × 政治转化率 → 后备兵力）
      getTroopPressure: () => Number(scene.companionSquadSystem?.getTroopPressure?.()) || 0,
      convertCaptives: enemyLosses => {
        const politics = Number(scene.playerEntity?.getComponent?.('stats')?.politics) || 0;
        const { captives } = resolveCaptiveConversion({ enemyLosses, politics });
        if (captives > 0) {
          const armyId = scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.();
          if (!armyId || !scene.prisonerSystem?.admit) {
            throw new Error('prisonerSystemUnavailable');
          }
          // 野外脱战没有冻结战果 id：本次脱战击杀数 + 时间戳构成来源，
          // CombatSystem 每次脱战只回调一次，不存在重复入账。
          const battleId = `field.${scene.currentSceneId || 'world'}.${Date.now()}`;
          const admitted = scene.prisonerSystem.admit({
            armyId, battleId, resultId: 'exitCombat', count: captives,
            meta: { enemyLosses, politics, source: 'fieldCombat' }
          });
          if (admitted?.ok !== true) throw new Error(admitted.code || 'prisonerAdmitRejected');
          scene.syncWarLogisticsState?.();
        }
        return captives;
      },
      now
    });
    scene.combatSystem.onMeditationSkill = skill => scene.onSkillClicked(skill);
    scene.combatSystem.onSkillAimRequest = index => scene.enterPCAimMode('skill', index);
    scene.combatSystem.setOnEnterCombat(() => {
      if (scene.meditationSystem?.isActive()) scene.meditationSystem.stop();
    });
    scene.combatSystem.onPotionUse = (potionType, modifiers) => scene.usePotionFromHotbar(potionType, modifiers);
    scene.combatSystem.setLootDropCallback((position, lootItems) => {
      for (const item of lootItems || []) {
        const definitionId = item.itemId || item.definitionId || item.id || item.type;
        try {
          const entity = scene.itemRuntimeFactory?.createGroundDropProjection?.({
            entityId: `combat-drop-${definitionId}-${++this._lootSequence}`,
            runtimeState: { definitionId, quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)) },
            transform: { x: position.x, y: position.y }
          });
          if (!entity) continue;
          scene.entityStore.add(entity);
          scene.entityStore.addEquipmentItem(entity);
          void scene.publishApplicationEvent?.('item.dropped', {
            entityId: entity.id,
            groundId: entity.id,
            definitionId,
            name: item.name || definitionId,
            quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)),
            position: { x: position.x, y: position.y },
            reason: 'enemyLoot'
          }, { operationId: `combat-drop-revealed:${entity.id}` });
        } catch (error) {
          console.warn('SceneGameplaySystemAssembler: loot projection failed', error);
        }
      }
    });

    scene.pathfindingSystem = new PathfindingSystem({
      cellSize: 32,
      maxVisited: 2048,
      goalSearchRadius: 4
    });
    scene.movementSystem = new MovementSystem({
      inputManager: scene.inputManager,
      camera: scene.camera,
      jumpSystem: scene.jumpSystem,
      pathfindingSystem: scene.pathfindingSystem,
      pathfindingCellSize: 32,
      isMovementLocked: entity => scene.locomotionSystem?.isBusy?.(entity) === true
        || scene.waterFlowSystem?.isActiveFor?.(entity) === true,
      // 剧情倒地状态（S02 军团救援，scene.isPlayerDowned）下移动输入被抑制；
      // plotDowned（剧情观战/重伤躺卧：附身期主角躺稻草铺、围剿重伤张角躺担架）
      // 同样抑制——躺姿实体仍挂着玩家绑定时不锁输入就是「躺着移动」（2026-12-01 用户裁定修复）；
      // 坐/躺起身过渡期间同样抑制（stand_from_* 过渡完整播放后才恢复行动）；
      // 跳跃中不抑制（移动输入=空中操舵，见 AirAimController T4）。
      isMoveInputSuppressed: entity => entity === scene.playerEntity
        && (scene.isPlayerDowned?.() === true || entity.plotDowned === true || isPlayerStandingUp(entity)
          // 模态/军队模式（M15-2）接管期间玩家不随摇杆/键盘移动
          || scene.context?.services?.input?.isWorldInputBlocked?.() === true
          || scene.armyCommandInput?.armyMode === true),
      // 战斗状态不进行移动碰撞停顿/阻挡自动停止，保证战斗手感；战斗结束后恢复。
      combatLock: () => scene.combatSystem?.isInCombat?.() === true
    });
    // 军团指挥（M1）：编组选择 + 点地移动 + 命令达成倒计时；设计见 .trae/rules-archive/army-command-design.md
    // NPC 队伍编制（军职阶梯自适应方阵 / 百人大队）：AI、军团、碰撞/地形共用同一份
    scene.npcSquadSystem = new NpcSquadSystem();
    // 军阵状态 HUD 与减员动画（模块 16 阶段 3）
    scene.formationHud = new FormationHud(scene);
    // 统一战报系统（模块 17）：独立存储，主存档只保留战报引用/按玩家 ID 查询
    const battleGameId = String(scene.gameLoader?.project?.id || scene.gameLoader?.gameId || 'sanguo_zhangjiao');
    const battlePlayerId = String(
      scene.gameLoader?.playerId
      || scene.gameLoader?.blackboard?.get?.('playerId')
      || scene.playerId
      || 'player'
    );
    scene.battleReportSystem = new BattleReportSystem({
      store: new BattleReportStore(),
      gameId: battleGameId,
      playerId: battlePlayerId
    });
    // 军阵池化战斗（模块 16 阶段 2）：共享 HP 池平摊 + Boss/将领方平摊 → 减员事件驱动 HUD 动画
    scene.formationCombat = new FormationCombatSystem({
      combatSystem: scene.combatSystem,
      npcSquadSystem: scene.npcSquadSystem,
      hud: scene.formationHud,
      battleReportSystem: scene.battleReportSystem
    });
    scene.combatSystem?.setFormationCombatSystem?.(scene.formationCombat);
    scene.combatSystem.battleReportSystem = scene.battleReportSystem;
    scene.combatSystem.battleScene = scene;
    // 主将大旗系统（模块 17）：无攻击力慢速单位 + 指挥范围显示 + 旗手阵亡队伍行为
    scene.mainBannerSystem = new MainBannerSystem(scene);
    scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      deltaTime => scene.mainBannerSystem?.update?.(deltaTime),
      'mainBanner'
    );
    scene.armyCommandFlow = new SceneArmyCommandFlow(scene);
    scene.armyCommandFlow.attach();
    // 战场指挥输入流（模块 15 · M15-1）：右键 release-based + 长按轮盘 + 选点态；
    // 运行时读取 scene.companionSquadSystem / armyCommandFlow，故可先于名册装配创建
    scene.armyCommandInput = new SceneArmyCommandInputFlow(scene);
    scene.armyCommandInput.attach();
    // 兵种克制/阵型加成（UnitCombatModifiers）：编组单位画像（兵种声明 + 当前阵型）由
    // ArmyCommandSystem 提供；未编组实体回退 squadMember/entity 显式声明或攻击距离推断
    scene.combatSystem?.setUnitCombatProfileProvider?.(entity => {
      const profile = scene.armyCommandFlow?.system?.getCombatProfile?.(entity);
      if (profile) return profile;
      return {
        unitClass: entity?.getComponent?.('squadMember')?.unitClass || entity?.unitClass || ''
      };
    });
    scene.equipmentSystem = new EquipmentSystem();
    // P17：战斗结算需要按出手/受击扣减装备耐久
    if (scene.combatSystem) scene.combatSystem.equipmentSystem = scene.equipmentSystem;
    // P16：远程攻击前扣箭矢（武器声明 ammo 才生效；旧武器/旧怪零变化）
    scene.ammoService = new AmmoService({ inventoryTransactions: scene.inventoryTransactions });
    if (scene.combatSystem) scene.combatSystem.ammoService = scene.ammoService;
    scene.aiSystem = new AISystem({ npcSquadSystem: scene.npcSquadSystem });
    scene.aiSystem.setCollisionShapesProvider?.(() => scene._terrainBinding?.getCollisionShapes?.() || []);
    scene.armyCommandFlow?.system?.setNpcSquadSystem?.(scene.npcSquadSystem);
    scene.collisionSystem = new CollisionSystem();
    scene.corpseRuntime = new SceneCorpseRuntime({
      entityStore: scene.entityStore,
      aiSystem: scene.aiSystem,
      retirePlacement: (entity, state) => scene.context?.services?.placements
        ?.tombstonePlacement?.(entity?.placementId, state) || { ok: false, code: 'placementsUnavailable' }
    });
    scene.combatSystem.setOnCorpseCreateCallback(entity => scene.corpseRuntime.retain(entity));
    scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      deltaTime => scene.corpseRuntime?.update?.(deltaTime),
      'corpseRuntime'
    );

    const inventoryTransactionsOwned = !scene.inventoryTransactions;
    scene.inventoryTransactions = scene.inventoryTransactions || new InventoryTransactionService();
    scene.pickupSystem = new PickupSystem({
      commandGateway: scene.sceneRuntime?.commandGateway,
      resolveActorId: entity => entity?.id || null,
      now,
      onResult: result => {
        if (result?.ok) {
          // 自动装备会在拾取事务内扣掉背包格；面板开着时立即重建展示，
          // 避免画面短暂停留在“背包与装备槽各一件”的旧视图。
          const autoEquipped = result.value?.picked?.some?.(entry => entry.autoEquipped === true);
          if (autoEquipped) scene.backpackPanel?.refreshAfterItemChange?.();
          return;
        }
        const capacityMessages = {
          inventoryFull: '背包已满，无法拾取',
          resourceCapacityFull: '资源容量已满，无法拾取',
          insufficientCapacity: '背包容量不足，无法拾取'
        };
        scene.notificationSystem?.addWarning?.(
          capacityMessages[result?.code] || `无法拾取（${result?.error?.message || result?.code || '未知原因'}）`
        );
      }
    });
    scene.pickupSystem.init({
      inputManager: scene.inputManager,
      weaponRenderer: scene.weaponRenderer,
      commandGateway: scene.sceneRuntime?.commandGateway
    });
    scene.gatheringProgressPresenter = new GatheringProgressPresenter();
    scene.worldActionPresenter = new WorldActionPresentation({ assetManager: scene.assetManager || null });
    scene.gatheringSystem = new GatheringSystem({
      inventoryTransactions: scene.inventoryTransactions,
      itemResolver: (itemId, resourceType) => scene.gameLoader?.registries?.items?.get?.(itemId) || {
        id: itemId, name: itemId, type: 'material', subType: resourceType, maxStack: 99
      },
      // 状态准入：requiredState: "climbing" 的资源节点（苹果丛）必须攀爬中才能采摘
      stateCheckers: {
        climbing: entity => scene.locomotionSystem?.climbSystem?.isClimbing?.(entity) === true
      },
      settlementPolicy: context => scene.prepareGatheringSettlement?.(context) || null,
      onEvent: (event, data) => scene.onGatheringEvent?.(event, data)
    });
    scene.gatheringPuppetSystem = new GatheringPuppetSystem({
      gatheringSystem: scene.gatheringSystem,
      createPuppet: ({ id, position }) => {
        const puppet = scene.entityFactory?.createNPC?.({
          id,
          name: '采集傀儡',
          faction: 'ally',
          imageId: 's09.summon.gatheringPuppet',
          sprite: { width: 58, height: 72, isStatic: true },
          renderStyle: 'gathering_puppet',
          position,
          stats: { maxHp: 30, hp: 30, attack: 0, defense: 0, speed: 0 },
          interaction: { radius: 0 }
        });
        if (puppet) {
          puppet.type = 'summon';
          puppet.faction = 'ally';
          puppet.tags = ['summon', 'gatheringPuppet'];
          puppet.lootTable = [];
        }
        return puppet;
      },
      addEntity: entity => scene.entityStore?.add?.(entity),
      removeEntity: entity => scene.entityStore?.remove?.(entity),
      damageOwner: damage => {
        if (scene.playerEntity) scene.combatSystem?.applyDamage?.(scene.playerEntity, damage, null, '傀儡反噬');
      },
      onEvent: (event, data) => scene.onGatheringPuppetEvent?.(event, data)
    });
    scene.abilitySystem = null;
    scene.combatSystem.setPlayerInputLock?.(() => scene.isPlayerActionLocked?.() === true);
    scene.combatSystem.setOnDamageCallback?.(({ target, appliedDamage, isDead }) => {
      if (appliedDamage <= 0) return;
      if (scene.gatheringPuppetSystem?.handleDamage?.(target, { isDead })) return;
      if (target === scene.playerEntity) {
        if (scene.gatheringSystem.isActiveFor(target)) scene.gatheringSystem.interruptByDamage();
        scene._s01s02Coordinator?.interruptRecipeAction?.('damaged');
      }
    });
    scene.playerDefeatService = new PlayerDefeatService({
      inventoryTransactions: scene.inventoryTransactions,
      entityFactory: scene.entityFactory,
      entityStore: scene.entityStore,
      revivePlayer: (player, reviveOptions) => scene.combatSystem.revivePlayer(player, reviveOptions),
      reviveOptions: { hpRatio: 0.15, mpRatio: 0.15 },
      respawnResolver: ({ player, resolution } = {}) => {
        if (resolution?.type !== 'specialFaint') {
          const position = player?.getComponent?.('transform')?.position;
          return Number.isFinite(position?.x) && Number.isFinite(position?.y)
            ? { x: position.x, y: position.y, label: '倒下的位置' }
            : null;
        }
        return scene.resolvePlayerRespawnPosition?.({ player, resolution }) || null;
      },
      getDeathDropPresentation: context => scene.getDeathDropPresentation?.(context) || {},
      onResolved: result => {
        // 延迟复活（灵魂状态）：结算消息由 PlayerSoulRespawn 呈现，这里只补充掉落信息。
        if (result?.deferredRespawn === true) {
          const lost = (result.stacks || []).reduce((sum, stack) => sum + stack.quantity, 0);
          if (lost > 0) scene._showScreenTip?.(`死亡后遗失 ${lost} 份资源，掉落在你倒下的位置`, { title: '死亡' });
          return;
        }
        const policy = scene.context?.services?.defeatPolicy;
        if (policy?.handleResolved?.(result) === true) return;
        scene.onPlayerDefeatResolved?.(result);
      }
    });

    const executePlayerDeath = ({ player, deathId, resolution, deferRespawn = false }) => scene.sceneRuntime?.commandGateway?.execute?.({
      intentType: ITEM_LIFECYCLE_COMMANDS.DEATH_DROP,
      actorRef: player.id,
      operationId: `death:${player.id}:${deathId}`,
      payload: { deathId, resolution, checkpointId: `checkpoint.${deathId}`, deferRespawn }
    }) || { ok: false, code: 'deathCommandUnavailable' };
    scene.playerDeathCountdown = new PlayerDeathCountdown({
      durationSeconds: 5,
      show: text => scene._showScreenTip?.(text, { title: '死亡', owner: 'playerDeath', persist: true }),
      hide: () => scene._hintPresenter?.hideScreen?.('playerDeath'),
      onAwaitConfirmation: () => {
        const view = scene.irreversibleChoiceView;
        if (!view) return false;
        view.open({
          title: '确认复活',
          description: '等待结束。确认后将在倒下的位置恢复生命与体力。',
          warning: '确认前角色保持死亡状态，世界操作已锁定',
          allowCancel: false,
          selectedId: 'revive',
          choices: [{
            id: 'revive',
            label: '原地复活',
            consequences: ['恢复全部生命与体力', '背包物品全部保留']
          }]
        });
        return true;
      },
      onComplete: executePlayerDeath
    });
    scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      deltaTime => scene.playerDeathCountdown?.update(deltaTime),
      'playerDeathCountdown'
    );
    scene.sceneRuntime?.addDisposer?.(
      () => {
        const reviveChoiceOpen = scene.irreversibleChoiceView?.snapshot?.choices
          ?.some?.(choice => choice?.id === 'revive') === true;
        scene.playerDeathCountdown?.dispose?.();
        if (reviveChoiceOpen) scene.irreversibleChoiceView?.close?.();
      },
      'player-death-countdown'
    );

    // 普通死亡在权威掉落结算成功后，传送到最近已点燃火堆并开始 10 秒复活倒计时。
    scene.playerSoulRespawn = new PlayerSoulRespawn({
      durationSeconds: 10,
      reviveOffsetY: 46,
      getCampfirePosition: () => {
        const campfire = scene.context?.services?.campfire;
        if (campfire?.isConfigured?.() !== true || campfire?.isLit?.() !== true) return null;
        const position = campfire.getPosition?.();
        return Number.isFinite(position?.x) && Number.isFinite(position?.y)
          ? { ...position, label: '已点燃的火堆旁' }
          : null;
      },
      getSpawnPosition: () => scene.resolvePlayerRespawnPosition?.({}) || null,
      showTip: (text, options) => scene._showScreenTip?.(text, options),
      hideTip: () => scene._hintPresenter?.hideScreen?.('playerSoul'),
      onCountdown: (seconds, presentation) => scene.context?.services?.campfire
        ?.setRespawnCountdown?.(seconds, presentation),
      onAwaitConfirmation: pending => {
        const view = scene.irreversibleChoiceView;
        if (!view) return false;
        const location = pending.respawnPosition?.label || '安全地点';
        view.open({
          title: '确认复活',
          description: `倒计时结束。是否在${location}复活？`,
          warning: '取消会保持死亡状态，并重新开始 10 秒倒计时。',
          presentation: { variant: 'compact', allowMovement: true },
          allowCancel: true,
          selectedId: 'revive',
          choices: [
            { id: 'cancel', label: '取消', immediate: true, consequences: ['保持死亡状态', '重新开始复活倒计时'] },
            { id: 'revive', label: '复活', immediate: true, consequences: ['在火堆旁复活', '恢复 15% 生命与体力'] }
          ]
        });
        return true;
      },
      onSoulStateChange: active => {
        scene.playerSoulActive = active === true;
        if (active === true && scene.combatSystem?.isInCombat?.() === true) {
          scene.combatSystem.exitCombat();
        }
        this.onSoulStateVisual?.(active === true);
      },
      onComplete: ({ player, deathId, position }) => scene.playerDefeatService?.completeDeferredRespawn?.(player, deathId, position)
        || { ok: false, code: 'defeatServiceMissing' }
    });
    scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      deltaTime => scene.playerSoulRespawn?.update(deltaTime),
      'playerSoulRespawn'
    );
    scene.sceneRuntime?.addDisposer?.(() => scene.playerSoulRespawn?.dispose?.(), 'player-soul-respawn');

    const resolveEntity = id => {
      if (!id) return null;
      // 当前操控者与稳定主角必须优先于 entityStore：流式区块可能保留同 ID 的
      // 旧实体/替换体，命令若解析到旧组件，会出现 UI 显示有装备但命令改另一实体。
      const active = [
        scene.playerEntity,
        scene.context?.player?.entity,
        scene.backpackPanel?.playerInfoContent?._playerSource,
        ...(scene.getLegionGenerals?.() || [])
      ].find(entity => entity?.id === id);
      if (active) return active;
      const direct = scene.entityStore?.getById?.(id);
      if (direct) return direct;
      return scene.entityStore?.all?.find?.(entity => entity?.id === id) || null;
    };
    const resolveInventory = id => {
      if (!id) return null;
      const containerInventory = scene.context?.services?.containerInventories?.resolve?.(id);
      if (containerInventory) return containerInventory;
      // scene.playerEntity 是当前操控者（附身/切将后会变），context.player.entity
      // 是稳定主角本体；两者都可能持有同一个队伍背包，按 ID 寻址时都必须可解析。
      for (const player of new Set([scene.playerEntity, scene.context?.player?.entity].filter(Boolean))) {
        if (id === `${player.id}:inventory` || id === player.id) {
          return player.getComponent?.('inventory') || null;
        }
      }
      const suffix = id.endsWith(':cargo') ? 'cargo' : (id.endsWith(':inventory') ? 'inventory' : null);
      const entityId = suffix ? id.slice(0, -(suffix.length + 1)) : id;
      const owner = resolveEntity(entityId);
      const owned = owner?.getComponent?.(suffix || 'inventory') || null;
      if (owned) return owned;
      // 全队共用一个背包：已知将领已不再持有 inventory 组件。旧 UI/存档仍可能
      // 传来 `${generalId}:inventory`，此时解析到 TeamBagFlow 的唯一队伍背包；
      // 未知实体 ID 不做兜底，避免拼错的容器 ID 误操作队伍背包。
      if (owner && (suffix || 'inventory') === 'inventory') return scene.teamBagFlow?.bag?.() || null;
      return null;
    };
    scene.itemLifecycleService = new ItemLifecycleService({
      inventoryTransactions: scene.inventoryTransactions,
      equipmentSystem: scene.equipmentSystem,
      resolveActor: id => resolveEntity(id),
      resolveInventory,
      resolveWorldItem: id => [...(scene.entityStore?.equipmentItems || []), ...(scene.entityStore?.pickups || [])]
        .find(item => item?.id === id || item?.entityId === id || item?.placementId === id) || null,
      resolveDefinition: id => scene.itemRuntimeFactory?.resolveDefinition?.(id)
        || scene.gameLoader?.definitionRepository?.get?.('items', id)
        || scene.gameLoader?.definitionRepository?.get?.('equipment', id)
        || scene.gameLoader?.registries?.items?.get?.(id)
        || null,
      createGroundDrop: draft => scene.itemRuntimeFactory?.createGroundDropProjection?.(draft),
      addWorldEntity: entity => {
        scene.entityStore?.add?.(entity);
        scene.entityStore?.addEquipmentItem?.(entity);
        return true;
      },
      removeWorldEntity: entity => scene.entityStore?.remove?.(entity),
      createCheckpoint: checkpoint => scene.requestAutoSave?.({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: scene.currentSceneId
      }),
      playerDefeatService: scene.playerDefeatService,
      canUseItem: actor => {
        if (actor !== scene.playerEntity) {
          return actor?.isDead !== true && actor?.isSoulState !== true;
        }
        const allowed = scene.canPerformPlayerAction?.('item.use', actor)
          ?? (actor?.isDead !== true && actor?.isSoulState !== true);
        if (allowed) return true;
        const soulState = actor?.isSoulState === true || Boolean(scene.playerSoulRespawn?.pending);
        return {
          ok: false,
          code: soulState ? 'soulState' : 'playerActionLocked',
          message: soulState ? '灵魂状态无法使用物品' : '当前状态无法使用物品'
        };
      },
      onEquipmentChanged: (messages, info) => scene.onEquipmentChanged?.(messages, info),
      onItemUsed: ({ item, heal, mana }) => scene.onItemUsed?.(item, heal, mana),
      onItemGained: (item, player) => scene.onItemGained?.(item, player)
    });
    const resolveItemDefinition = id => scene.itemRuntimeFactory?.resolveDefinition?.(id)
      || scene.gameLoader?.definitionRepository?.get?.('items', id)
      || scene.gameLoader?.definitionRepository?.get?.('equipment', id)
      || scene.gameLoader?.registries?.items?.get?.(id)
      || null;
    scene.toolRepairService = new ToolRepairService({
      inventoryTransactions: scene.inventoryTransactions,
      resolveActor: id => resolveEntity(id),
      resolveDefinition: resolveItemDefinition,
      createCheckpoint: checkpoint => scene.requestAutoSave?.({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: scene.currentSceneId
      })
    });
    scene.equipmentRepairService = new EquipmentRepairService({
      inventoryTransactions: scene.inventoryTransactions,
      resolveActor: id => resolveEntity(id),
      resolveDefinition: resolveItemDefinition,
      resolveStation: (stationId, options) => this._resolveConstructionStation(scene.constructionSystem, stationId),
      createCheckpoint: checkpoint => scene.requestAutoSave?.({
        reason: 'checkpoint', checkpointId: checkpoint.checkpointId, sceneId: scene.currentSceneId
      })
    });
    // P17：item.repair 外层按 payload.kind 分流——装备修复走新服务，工具修复链零改动。
    this._registerSceneCommand('item.repair', {
      execute: (command, context) => {
        const kind = command?.payload?.kind;
        return kind === 'equipment'
          ? scene.equipmentRepairService.execute(command, context)
          : scene.toolRepairService.execute(command, context);
      }
    });
    for (const commandType of Object.values(ITEM_LIFECYCLE_COMMANDS)) {
      this._registerSceneCommand(commandType, scene.itemLifecycleService);
    }
    const offItemProjection = scene.sceneRuntime?.projectionStore?.registerReducer?.(
      scene.itemLifecycleService.stateType,
      (_current, event) => event.payload?.projection || null
    );
    if (offItemProjection) scene.sceneRuntime.addDisposer(offItemProjection, 'projection:itemLifecycle');
    const offToolRepairProjection = scene.sceneRuntime?.projectionStore?.registerReducer?.(
      scene.toolRepairService.stateType,
      (_current, event) => event.payload?.projection || null
    );
    if (offToolRepairProjection) scene.sceneRuntime.addDisposer(offToolRepairProjection, 'projection:toolRepair');

    scene.combatSystem.setOnKillCallback?.(entity => scene.onEnemyKilled?.(entity));
    // 主角本体（context.player.entity 不随切控变化；没有时退回 isProtagonistBody 标记）
    const resolveProtagonistEntity = () => scene.heroControl?.getProtagonist?.()
      || scene.context?.player?.entity
      || (scene.playerEntity?.isProtagonistBody === true ? scene.playerEntity : null);
    /**
     * 玩家操纵的其他武将血量归零：重伤退出战斗（不判死、不掉落、不触发结束），
     * 由 HeroControlService 立刻把操控权交回主角并提示「重伤退出战斗」。
     */
    const handleControlledGeneralWounded = (entity, deathEvent = null) => {
      if (!entity) return false;
      entity.isDowned = true;
      entity.battleWounded = true;
      entity.isDead = false;
      // isDying 保留为 true：抑制 checkDeath 再次触发，同时让索敌/AI 将重伤者视为已退出战斗
      entity.isDying = true;
      const movement = entity.getComponent?.('movement');
      if (movement?.velocity) { movement.velocity.x = 0; movement.velocity.y = 0; }
      if (entity === scene.playerEntity) {
        const switched = scene.heroControl?.fallbackToProtagonistIfDowned?.();
        if (switched?.ok !== true) {
          scene._showScreenTip?.(`${entity.name || '武将'} 重伤退出战斗。`, { title: '将领' });
        }
      }
      void deathEvent;
      return true;
    };
    scene.combatSystem.setOnControlledGeneralDownedCallback?.(({ entity, deathEvent }) => {
      const protagonist = resolveProtagonistEntity();
      if (!entity || (protagonist && entity === protagonist)) return false;
      return handleControlledGeneralWounded(entity, deathEvent);
    });
    scene.combatSystem.setOnPlayerDeathCallback?.(({ player, deathEvent }) => {
      const policy = scene.context?.services?.defeatPolicy;
      const resolution = policy?.resolve?.({ player })
        || scene.resolvePlayerDefeatResolution?.({ player })
        || { type: 'normalDeath' };
      const deathId = `player-death-${scene.playerDefeatService.nextDeathSequence}`;
      if (resolution.type === 'specialFaint') {
        // 数据侧钩子：剧情昏迷（如 S01 狼群/商队、S02 乞讨被打晕）广播为触发器事件，
        // 让内容以 trigger(playerSpecialFaint) 承接后续编排（旁白/军队路过等），引擎不写死剧情。
        try {
          scene.gameLoader?.triggerSystem?.fire?.('playerSpecialFaint', {
            rescueType: resolution.rescueType || 'passerby',
            sceneId: scene.currentSceneId
          });
        } catch (error) { /* 事件广播失败不阻断昏迷结算 */ }
        void Promise.resolve(executePlayerDeath({ player, deathId, resolution })).catch(error => {
          console.warn('SceneGameplaySystemAssembler: 特殊昏迷结算失败', error);
        });
        return { ok: true, pending: true };
      }
      const protagonist = resolveProtagonistEntity();
      const isProtagonist = player?.isProtagonistBody === true
        || (protagonist && player === protagonist);
      if (!isProtagonist) {
        // 玩家操纵其他武将（或其它玩家形将领）阵亡归零 → 重伤退出战斗，不判死也不结束游戏
        handleControlledGeneralWounded(player, deathEvent);
        return { ok: true, pending: true, wounded: true };
      }
      // 主角自身死亡 → 立刻结束游戏：达成「死于乱世」结局（结局页显示读取最新存档提示与按钮）。
      // 保留既有复活体系（灵魂复活/检查点/剧情昏迷）代码，不在正常死亡时自动启动。
      if (scene.playerDeathEndingTriggered !== true) {
        let triggered = false;
        try {
          triggered = scene.triggerPlayerDeathEnding?.({ player, deathEvent }) === true;
        } catch (error) {
          console.warn('SceneGameplaySystemAssembler: 死于乱世结局触发失败', error);
        }
        if (triggered) {
          scene.playerDeathEndingTriggered = true;
          return { ok: true, pending: true, gameOver: true };
        }
      } else {
        return { ok: true, pending: true, gameOver: true, idempotent: true };
      }
      if (scene.playerSoulRespawn?.pending || scene.playerDeathCountdown?.pending) {
        return { ok: true, pending: true, idempotent: true };
      }

      // 掉落和资源损失必须在真实死亡位置先提交；成功后才允许移动到火堆开始复活。
      void Promise.resolve(executePlayerDeath({ player, deathId, resolution, deferRespawn: true }))
        .then(result => {
          if (result?.ok) {
            const started = scene.playerSoulRespawn?.start({ player, deathId, resolution, deathEvent }) === true;
            if (started) return result;
            scene._showScreenTip?.('死亡结算已完成，但复活流程无法启动。', {
              title: '死亡',
              owner: 'playerSoul',
              persist: true
            });
            return { ok: false, code: 'soulRespawnUnavailable' };
          }
          scene._showScreenTip?.('死亡结算失败，无法开始复活。', {
            title: '死亡',
            owner: 'playerSoul',
            persist: true
          });
          return result || { ok: false, code: 'deathSettlementFailed' };
        })
        .catch(error => {
          console.warn('SceneGameplaySystemAssembler: 延期死亡结算失败', error);
          scene._showScreenTip?.('死亡结算失败，无法开始复活。', {
            title: '死亡',
            owner: 'playerSoul',
            persist: true
          });
        });
      return { ok: true, pending: true };
    });

    scene.meditationSystem = new MeditationSystem({ now });

    scene.meditationSystem.init({
      inputManager: scene.inputManager,
      floatingTextManager: scene.floatingTextManager,
      skillEffects: scene.skillEffects,
      combatSystem: scene.combatSystem
    });

    scene.zoneEffectSystem = new ZoneEffectSystem();
    scene.zoneEffectSystem.setCallbacks(zoneCallbacks);

    scene.meleeAttackSystem = new MeleeAttackSystem({
      disableAutoAttack: scene.isMobileLayout,
      hideSectorWhenIdle: scene.isMobileLayout
    });
    scene.meleeAttackSystem.init({
      inputManager: scene.inputManager,
      combatSystem: scene.combatSystem,
      floatingTextManager: scene.floatingTextManager,
      canAttack: () => scene.canPerformBasicAttack?.() ?? scene.combatSystem?.isInCombat?.() === true,
      onAttackPerformed: () => {
        const tutorialFlow = scene.context?.services?.tutorialFlow;
        if (tutorialFlow) tutorialFlow.notify('attackPerformed');
        else scene.onPlayerTutorialAction?.('attack');
      }
    });

    return this._createCoreRegistrationPlan({ inventoryTransactionsOwned });
  }

  _createCoreRegistrationPlan({ inventoryTransactionsOwned }) {
    const scene = this.scene;
    const registrations = [
      ['gameplay.combatEffects', scene.combatEffects],
      ['gameplay.skillEffects', scene.skillEffects],
      ['gameplay.weaponRenderer', scene.weaponRenderer],
      ['gameplay.enemyWeaponRenderer', scene.enemyWeaponRenderer, 'cleanup'],
      ['gameplay.flight', scene.flightSystem, 'cleanup'],
      ['gameplay.jump', scene.jumpSystem, 'cleanup'],
      ['gameplay.waterFlow', scene.waterFlowSystem, 'cleanup'],
      ['gameplay.dodge', scene.dodgeSystem, 'cleanup'],
      ['gameplay.locomotion', scene.locomotionSystem, 'cleanup'],
      ['gameplay.combat', scene.combatSystem],
      ['gameplay.pathfinding', scene.pathfindingSystem],
      ['gameplay.movement', scene.movementSystem],
      ['gameplay.equipment', scene.equipmentSystem],
      ['gameplay.ai', scene.aiSystem],
      ['gameplay.collision', scene.collisionSystem],
      ['gameplay.corpses', scene.corpseRuntime, 'dispose'],
      ['gameplay.inventoryTransactions', scene.inventoryTransactions],
      ['gameplay.pickup', scene.pickupSystem],
      ['gameplay.gatheringProgress', scene.gatheringProgressPresenter, 'dispose'],
      ['presentation.worldAction', scene.worldActionPresenter, 'dispose', 'update'],
      ['gameplay.airAim', scene.airAimController, 'dispose'],
      ['gameplay.gathering', scene.gatheringSystem],
      ['gameplay.gatheringPuppet', scene.gatheringPuppetSystem, 'dispose'],
      ['gameplay.playerDefeat', scene.playerDefeatService],
      ['gameplay.itemLifecycle', scene.itemLifecycleService],
      ['gameplay.toolRepair', scene.toolRepairService],
      ['gameplay.meditation', scene.meditationSystem],
      ['gameplay.zoneEffect', scene.zoneEffectSystem],
      ['gameplay.meleeAttack', scene.meleeAttackSystem, 'cleanup']
    ].map(([name, instance, disposeHook, updateHook], order) => ({
      name,
      instance,
      options: {
        order: 100 + order,
        updateHook: updateHook || false,
        disposeHook: disposeHook || false,
        ownership: name === 'gameplay.inventoryTransactions' && !inventoryTransactionsOwned
          ? 'BORROWED'
          : 'OWNED'
      }
    }));
    const systemFields = {
      ability: 'abilitySystem', combat: 'combatSystem', pathfinding: 'pathfindingSystem',
      movement: 'movementSystem', equipment: 'equipmentSystem', ai: 'aiSystem', collision: 'collisionSystem',
      corpses: 'corpseRuntime',
      pickup: 'pickupSystem', gathering: 'gatheringSystem', gatheringPuppet: 'gatheringPuppetSystem',
      meditation: 'meditationSystem', zoneEffect: 'zoneEffectSystem', meleeAttack: 'meleeAttackSystem',
      flight: 'flightSystem', jump: 'jumpSystem', waterFlow: 'waterFlowSystem',
      dodge: 'dodgeSystem', locomotion: 'locomotionSystem',
      playerDefeat: 'playerDefeatService', itemLifecycle: 'itemLifecycleService',
      toolRepair: 'toolRepairService',
      inventoryTransactions: 'inventoryTransactions'
    };
    const presentationFields = {
      combatEffects: 'combatEffects', skillEffects: 'skillEffects', weaponRenderer: 'weaponRenderer',
      enemyWeaponRenderer: 'enemyWeaponRenderer', particleSystem: 'particleSystem',
      floatingTextManager: 'floatingTextManager', effectZoneRenderer: 'effectZoneRenderer',
      taskMarkerBeacon: 'taskMarkerBeacon',
      gatheringProgress: 'gatheringProgressPresenter', worldAction: 'worldActionPresenter'
    };
    const projections = [];
    for (const [key, field] of Object.entries(systemFields)) {
      projections.push({ target: scene.context?.systems, key, instance: scene[field] });
      projections.push({ target: scene, key: field, instance: scene[field] });
    }
    for (const [key, field] of Object.entries(presentationFields)) {
      projections.push({ target: scene.context?.presentation, key, instance: scene[field] });
      projections.push({ target: scene, key: field, instance: scene[field] });
    }
    projections.push({ target: scene.context?.services, key: 'corpses', instance: scene.corpseRuntime });
    return Object.freeze({
      id: 'gameplay-core',
      registrations: Object.freeze(registrations),
      projections: Object.freeze(projections.filter(item => item.target))
    });
  }

  /** GameLoader 就绪后创建技能系统并返回登记计划。 */
  configureAbilities({ skillRegistry = null, effectResolver = null } = {}) {
    const scene = this.scene;
    if (!skillRegistry) return null;
    const abilitySystem = new AbilitySystem({
      skillRegistry,
      effectResolver,
      now: () => scene.simulationClock?.now?.() ?? performance.now(),
      executor: context => {
        const locomotionHandled = scene.locomotionSystem?.execute?.(context);
        if (locomotionHandled !== undefined && locomotionHandled !== null) return locomotionHandled;
        const handled = scene.executeAbility?.(context);
        if (handled !== undefined && handled !== null) return handled;
        return scene.combatSystem?.executeSkill?.(context) === true;
      },
      onEvent: (event, data) => scene.onAbilityEvent?.(event, data)
    });
    scene.abilitySystem = abilitySystem;
    // 敌人攻击编排：注入技能定义注册表，EnemySkillDirector 复用 skills.json 结算
    scene.aiSystem?.skillDirector?.setSkillRegistry?.(skillRegistry);
    scene.gatheringPuppetSystem?.configure?.({ effectResolver, owner: scene.playerEntity });
    return {
      id: 'gameplay-ability',
      registrations: [{
        name: 'gameplay.ability',
        instance: abilitySystem,
        options: { order: 120, updateHook: false, disposeHook: false, ownership: 'OWNED' }
      }],
      projections: [
        { target: scene.context?.systems, key: 'ability', instance: abilitySystem },
        { target: scene, key: 'abilitySystem', instance: abilitySystem }
      ].filter(item => item.target)
    };
  }

  /**
   * GameLoader 就绪后统一创建职业、熟练度、营建与载具领域系统。
   * 历史条件、checkpoint 和事件命名全部由调用方以回调注入。
   */
  configureSharedSystems(config = {}) {
    const scene = this.scene;
    const effectResolver = config.effectResolver || null;
    if (!effectResolver) return null;

    const proficiencyConfig = config.proficiency || {};
    const proficiencySystem = new ProficiencySystem({
      ...(proficiencyConfig.config || {}),
      onEvent: proficiencyConfig.onEvent
    });
    const classSystem = new ClassSystem({ effectResolver });

    scene.gatheringSystem?.setEffectResolver?.(effectResolver);
    scene.gatheringSystem?.setSettlementPolicy?.(config.gathering?.settlementPolicy || null);
    scene.inventoryTransactions?.configureEffects?.({
      effectResolver,
      getEntityId: config.inventoryEffects?.getEntityId,
      baseResourceCapacity: config.inventoryEffects?.baseResourceCapacity
    });
    if (scene.itemLifecycleService) scene.itemLifecycleService.effectResolver = effectResolver;

    const constructionConfig = config.construction || {};
    const constructionSystem = new ConstructionSystem({
      inventoryTransactions: scene.inventoryTransactions,
      proficiencySystem,
      maxOperations: constructionConfig.maxOperations,
      itemResolver: constructionConfig.itemResolver,
      createCheckpoint: constructionConfig.createCheckpoint,
      createEventId: constructionConfig.createEventId,
      validateSite: constructionConfig.validateSite,
      onEvent: constructionConfig.onEvent
    });
    const registered = constructionSystem.registerDefinitions(constructionConfig.definitions || []);
    const requiredProficiency = constructionConfig.requiredProficiencyType || null;
    if (!registered.ok || (requiredProficiency && !proficiencySystem.getDefinition?.(requiredProficiency))) {
      throw new Error(`Shared gameplay construction config invalid: ${registered.code || `missingProficiency:${requiredProficiency}`}`);
    }

    const productionConfig = config.production || {};
    const productionSystem = new ProductionSystem({
      inventoryTransactions: scene.inventoryTransactions,
      proficiencySystem,
      itemResolver: productionConfig.itemResolver,
      resolveStation: typeof productionConfig.resolveStation === 'function'
        ? productionConfig.resolveStation
        : stationId => this._resolveConstructionStation(constructionSystem, stationId),
      createCheckpoint: productionConfig.createCheckpoint,
      createEventId: productionConfig.createEventId,
      onEvent: productionConfig.onEvent,
      rng: productionConfig.rng,
      maxOperations: productionConfig.maxOperations
    });
    if (Array.isArray(productionConfig.recipes) && productionConfig.recipes.length > 0) {
      const recipesRegistered = productionSystem.registerRecipes(productionConfig.recipes);
      if (!recipesRegistered.ok) {
        throw new Error(`Shared gameplay production config invalid: ${recipesRegistered.code}`);
      }
    }

    const supplyConfig = config.supply || null;
    const convoyConfig = config.convoy || null;
    let supplySystem = null;
    let convoySystem = null;
    if (supplyConfig) {
      supplySystem = new SupplySystem({
        readCities: supplyConfig.readCities,
        commitCities: supplyConfig.commitCities,
        inventoryTransactions: scene.inventoryTransactions,
        itemResolver: supplyConfig.itemResolver,
        getDay: supplyConfig.getDay,
        config: supplyConfig.config || {},
        createEventId: supplyConfig.createEventId,
        onEvent: supplyConfig.onEvent,
        maxOperations: supplyConfig.maxOperations,
        maxOrders: supplyConfig.maxOrders
      });
    }
    if (convoyConfig) {
      convoySystem = new ConvoySystem({
        inventoryTransactions: scene.inventoryTransactions,
        itemResolver: convoyConfig.itemResolver,
        resolveTemplate: convoyConfig.resolveTemplate,
        resolveOrder: typeof convoyConfig.resolveOrder === 'function'
          ? convoyConfig.resolveOrder
          : (orderId => supplySystem ? supplySystem.getOrder(orderId) : null),
        notifyOrder: typeof convoyConfig.notifyOrder === 'function'
          ? convoyConfig.notifyOrder
          : (supplySystem
            ? (orderId, status, details) => supplySystem.transitionOrder(orderId, status, details)
            : null),
        resolveStash: convoyConfig.resolveStash,
        resolveCargo: typeof convoyConfig.resolveCargo === 'function'
          ? convoyConfig.resolveCargo
          : id => this._resolveInventory(id),
        // 载具物理生成薄适配（M3 3A）：落点校验走场景可通行判定，生成走 EntityFactory
        resolveSpawnPosition: typeof convoyConfig.resolveSpawnPosition === 'function'
          ? convoyConfig.resolveSpawnPosition
          : (candidate, radius) => this._resolveVehicleSpawnPosition(candidate, radius),
        spawnVehicleEntity: typeof convoyConfig.spawnVehicleEntity === 'function'
          ? convoyConfig.spawnVehicleEntity
          : request => this._spawnConvoyVehicle(request),
        // 押运卸货入军营（粮道二期 A）：foodLedgerSystem 在后方装配段才创建，惰性闭包规避时序；
        // 物品 ID（resource.food 等）→ 资源键的归一在场景侧完成，ConvoySystem 不认识资源键。
        depositCamp: (campId, quantities, operationId) => {
          const ledger = foodLedgerSystem;
          if (!ledger) return { ok: false, code: 'logisticsUnavailable' };
          const entries = {};
          for (const entry of Array.isArray(quantities) ? quantities : []) {
            const matched = /^resource\.([a-z_]+)$/i.exec(String(entry?.itemId || ''));
            if (!matched) continue;
            const key = matched[1].toLowerCase();
            entries[key] = (entries[key] || 0) + Math.max(0, Math.floor(Number(entry?.quantity) || 0));
          }
          if (Object.keys(entries).length === 0) return { ok: false, code: 'noDepositableResources' };
          return ledger.addCampStock({ campId, entries, operationId });
        },
        onLootDrop: convoyConfig.onLootDrop,
        onEvent: convoyConfig.onEvent,
        createEventId: convoyConfig.createEventId,
        rng: convoyConfig.rng,
        getDay: convoyConfig.getDay || supplyConfig?.getDay,
        ambushConfig: convoyConfig.ambushConfig || {},
        maxOperations: convoyConfig.maxOperations,
        maxConvoys: convoyConfig.maxConvoys
      });
      // 押运到达检测（粮道三期 D）：MARCHING 押运队距目标仓 48px 内自动卸货入仓
      this._convoyMarchTargets = new Map();
      scene.sceneRuntime?.onFramePhase?.(FramePhase.AFTER_SCENE, deltaTime => this._updateConvoyMarch(deltaTime), 'convoyMarch');
    }

    // 随行小队（M3 3A）：容量/士气/五档/补位领域系统 + 场景装配流（HUD、1-5 键、姿态转发、入档）
    const companionConfig = config.companion || null;
    let companionSystem = null;
    let companionFlow = null;
    if (companionConfig) {
      companionSystem = new CompanionSquadSystem({
        rule: companionConfig.rule || {},
        now: companionConfig.now,
        getCommand: companionConfig.getCommand,
        getRankValue: companionConfig.getRankValue,
        getRankLabel: companionConfig.getRankLabel,
        onEvent: companionConfig.onEvent
      });
      companionFlow = new SceneCompanionSquadFlow(scene, { system: companionSystem });
      companionFlow.attach();
      scene.companionSquadSystem = companionSystem;
      scene.companionSquadFlow = companionFlow;
      // 军团 id（companionRule.armyId）：玩家士兵 armyId / 粮草账本 / 大地图军团的唯一键
      scene.playerArmyId = companionSystem.getArmyId();
      if (!scene.playerArmyId) {
        console.warn('[SceneGameplaySystemAssembler] companionRule.armyId 未配置：军团名册无法建立');
      }
      // 亲卫队面板补挂：UI 面板组装（composeHud）先于本装配流时，attachHud 的可选调用
      // 会静默跳过（此时 scene.companionSquadFlow 尚未赋值）——面板已存在则在此补上，
      // 恢复可见性驱动/滚轮/定位同步（正常时序下面板创建晚于此，仍由 composeHud 挂）。
      if (scene.companionListPanel) companionFlow.attachHud(scene.companionListPanel);
      // 3A 补位实体重生成：同名实体已被清理时按蓝图重建（EntityFactory 友军管线）
      scene.spawnCompanionMember = request => this._spawnCompanionMember(request);
      // P4：招降武将按需生成可操控将领实体（S02 将领层/读档补生共用）
      scene.spawnRecruitedHero = request => this._spawnRecruitedHero(request);
    }

    // 通用武将切控（不依赖具体剧情流程）：所有场景统一经 scene.switchControlledGeneral。
    const heroControl = new HeroControlService({
      scene,
      getArmyId: () => scene.playerArmyId || companionSystem?.getArmyId?.() || ''
    });
    scene.heroControl = heroControl;
    scene.switchControlledGeneral = entity => heroControl.switchTo(entity);
    // 通用将领层：任何场景中带 heroId 的存活友军/降将都可查看与切换。
    // 剧情场景（S02）随后用自己的完整名册覆盖本投影。
    scene.getLegionGenerals = () => {
      const selected = scene.backpackPanel?.selectedCompanionEntity ?? null;
      const generals = [];
      const seen = new Set();
      for (const entity of scene.entityStore?.all || []) {
        if (!entity || seen.has(entity)) continue;
        const heroId = entity.heroId || entity.recruitedHeroId || null;
        if (!heroId || entity.isDead === true || entity.isDying === true) continue;
        // 只列我方已入队/已招降的武将；战场上的敌方同名 heroId 不得进入将领层。
        if (entity.faction !== 'ally' && entity.recruitedHeroId !== heroId
          && !entity.getComponent?.('squadMember')) continue;
        seen.add(entity);
        const hero = scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) || null;
        generals.push({
          entity,
          name: hero?.name || entity.name || heroId,
          title: hero?.handbook?.role || '',
          selected: selected === entity
        });
      }
      const protagonist = scene.context?.player?.entity || null;
      if (protagonist?.isDead !== true && !seen.has(protagonist)) {
        generals.push({
          entity: protagonist,
          name: protagonist.name || '主角',
          title: '',
          selected: selected === protagonist
        });
      }
      return generals;
    };
    scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      () => {
        const states = scene.prisonerSystem?.heroStates;
        if (states && typeof scene.spawnRecruitedHero === 'function') {
          for (const [heroId, state] of states.entries()) {
            if (state?.status !== 'recruited' || this._spawnedRecruitedHeroes.has(heroId)) continue;
            if (state.armyId && state.armyId !== scene.playerArmyId) continue;
            const spawned = scene.spawnRecruitedHero({ heroId });
            if (spawned?.ok === true) this._spawnedRecruitedHeroes.add(heroId);
          }
        }
        heroControl.restoreControlled(scene.entityStore);
        heroControl.fallbackToProtagonistIfDowned();
      },
      'heroControlFallback'
    );

    // 武装单位战略指令（M3 3B + 模块 15）：armyStates + 军令（一级 4 项 / 出征二级 6 项）+ 500ms 战略刻 + 部署锁 + 将令
    const armyOrderConfig = config.armyOrder || null;
    let armyOrderSystem = null;
    let armyOrderFlow = null;
    let encounterResolver = null;
    let banditLairSystem = null;
    if (armyOrderConfig) {
      // 4A：独立世界逻辑路径层（唯一通行判定 + 派生投影 + Dijkstra）
      const worldLogic = armyOrderConfig.worldLogic
        || config.worldLogic
        || scene.gameLoader?.project?.worldLogic
        || null;
      const worldRouteLayer = worldLogic
        ? new WorldRouteLayer({
          logic: worldLogic,
          getDay: armyOrderConfig.getDay,
          getOwnership: armyOrderConfig.getOwnership
            || (nodeId => this._worldNodeFaction(scene, nodeId)),
          getLocationState: locationId => findLocationState(
            scene.gameLoader?.blackboard?.get?.('locationStates'),
            locationId
          ),
          moverFactionId: armyOrderConfig.factionId || null
        })
        : null;
      const worldMarchExecutor = worldRouteLayer
        ? new WorldMarchExecutor({
          layer: worldRouteLayer,
          marchSpeed: armyOrderConfig.worldMarchSpeed
        })
        : null;
      const routePlanner = worldRouteLayer
        ? ({ state, target, point }) => this._planWorldRoute(worldRouteLayer, { state, target, point })
        : null;
      // 4C：遭遇四选（探测/公式）+ 关隘关税（经过计税 / 日结入城）
      const unitTypeRegistry = scene.gameLoader?.registries?.unitTypes;
      const heroRegistry = scene.gameLoader?.registries?.heroes;
      const formationRegistry = scene.gameLoader?.registries?.formations;
      const resolveStrategicCommander = ({ unit, playerControlled: forcedPlayerControlled = null }) => {
        const commanderHeroId = unit?.commanderHeroId
          ?? unit?.deployment?.commanderHeroId
          ?? null;
        const controlledEntityId = scene.heroControl?.controlledGeneralId || null;
        const controlledEntity = controlledEntityId
          ? scene.entityStore?.getById?.(controlledEntityId)
            || (scene.entityStore?.all || []).find(entity => String(entity?.id) === String(controlledEntityId))
            || null
          : null;
        const protagonistControlled = scene.playerEntity?.isProtagonistBody === true
          || scene.playerEntity === scene.context?.player?.entity;
        const controlledHeroId = scene.playerEntity?.heroId
          || scene.playerEntity?.recruitedHeroId
          || scene.playerEntity?.getComponent?.('heroIdentity')?.heroId
          || controlledEntity?.heroId
          || controlledEntity?.recruitedHeroId
          || (protagonistControlled ? 'hero.player' : null);
        const squadArmyId = scene.playerEntity?.getComponent?.('squadMember')?.armyId
          || scene.playerArmyId
          || null;
        const playerControlled = typeof forcedPlayerControlled === 'boolean'
          ? forcedPlayerControlled && controlledHeroId != null
          : String(unit?.id) === String(squadArmyId) && controlledHeroId != null;
        const heroId = playerControlled
          ? controlledHeroId
          : (commanderHeroId || null);
        const registeredHero = heroId ? heroRegistry?.get?.(heroId) || null : null;
        const hero = registeredHero || (playerControlled && protagonistControlled && heroId === 'hero.player'
          ? { id: 'hero.player', name: scene.playerEntity?.name || '玩家' }
          : null);
        return {
          ...resolveArmyCommanderState({
            commanderHeroId,
            hero,
            playerControlled,
            morale: unit?.morale ?? null,
            penalty: config.armyOrder?.commanderPenalty || config.prisoners?.commanderPenalty || null
          }),
          hero
        };
      };
      scene.resolveArmyCommanderState = resolveStrategicCommander;
      scene.combatSystem?.setArmyCommanderModifierProvider?.(entity => {
        const memberArmyId = entity?.getComponent?.('squadMember')?.armyId
          || entity?.armyId
          || null;
        if (memberArmyId) {
          const unit = armyOrderSystem?.getUnit?.(memberArmyId);
          if (unit) {
            const commander = resolveStrategicCommander({ unit, side: 'realtime' });
            return {
              attack: commander.combatAttack ?? 1,
              defense: commander.combatDefense ?? 1
            };
          }
        }
        const battlefield = scene.sceneBattleRuntime?.battlefieldRuntime
          || scene.battleSession?.runtime?.battlefieldRuntime
          || null;
        if (!battlefield?.active
          || !Array.isArray(entity?.tags)
          || !entity.tags.includes('battleParticipant')) return null;
        const factionId = entity?.factionId || null;
        const commander = factionId ? battlefield?.commanders?.[factionId] : null;
        if (!commander) return null;
        const aura = factionId ? battlefield?.auras?.[factionId] || null : null;
        const penalty = commander.commanderPenalty || {};
        return {
          attack: Number(penalty.attack ?? 1) * Number(aura?.attack ?? 1),
          defense: Number(penalty.defense ?? 1) * Number(aura?.defense ?? 1)
        };
      });
      encounterResolver = worldRouteLayer
        ? new EncounterResolver({
          combat: worldLogic?.combat || null,
          siege: worldLogic?.siege || null,
          raid: worldLogic?.raid || null,
          rng: armyOrderConfig.rng,
          resolveUnitType: unitTypeId => unitTypeRegistry?.get?.(unitTypeId) || null,
          resolveHero: heroId => heroRegistry?.get?.(heroId) || null,
          resolveFormation: formationId => formationRegistry?.get?.(formationId) || null,
          resolveCommanderState: resolveStrategicCommander,
          getCityState: cityId => (scene.gameLoader?.blackboard?.get?.('locationStates') || [])
            .find(city => city && String(city.id) === String(cityId)) || null,
          now: armyOrderConfig.now
        })
        : null;
      const passTariffSystem = new PassTariffSystem({
        tariff: worldLogic?.tariff || null,
        listPasses: () => armyOrderSystem.listUnits().filter(unit => unit.kind === 'pass'),
        getPass: passId => armyOrderSystem.getUnit(passId),
        updatePassToll: (passId, total) => {
          const pass = armyOrderSystem.getUnit(passId);
          if (!pass) return;
          pass.supply = { ...(pass.supply || {}), toll: Math.max(0, Math.floor(Number(total) || 0)) };
        },
        // 归属方最近城池：同阵营逻辑城池节点绑定的 cityStates id
        resolveCityForPass: (passId, ownerFactionId) => {
          if (!worldRouteLayer || ownerFactionId == null) return null;
          const passNode = worldRouteLayer.getNode(passId);
          if (!passNode) return null;
          let best = null;
          for (const node of worldRouteLayer.nodes.values()) {
            if (!node || node.kind !== 'city') continue;
            if (String(worldRouteLayer.getOwner(node.id) ?? '') !== String(ownerFactionId)) continue;
            const distance = Math.hypot(
              Number(node.position?.x) - Number(passNode.position?.x),
              Number(node.position?.y) - Number(passNode.position?.y)
            );
            if (!best || distance < best.distance) best = { cityId: node.ref?.id || node.id, distance };
          }
          return best ? best.cityId : null;
        },
        onEvent: (event, payload) => armyOrderSystem._emit?.(event, payload)
      });
      armyOrderSystem = new ArmyOrderSystem({
        armyOrders: armyOrderConfig.armyOrders || armyOrderConfig.config || {},
        now: armyOrderConfig.now,
        getDay: armyOrderConfig.getDay,
        battleAgent: armyOrderConfig.battleAgent,
        formationExists: armyOrderConfig.formationExists,
        resolveTargetPoint: armyOrderConfig.resolveTargetPoint,
        resolveSiegeTarget: target => {
          const nodeId = worldRouteLayer?.resolveTarget?.(target, { maxSnapDistance: 320 }) || null;
          const node = nodeId ? worldRouteLayer.getNode(nodeId) : null;
          if (!node) return { ok: false, code: 'siegeTargetInvalid' };
          const kind = String(node.kind);
          if (!['city', 'pass', 'fortress'].includes(kind)) {
            return { ok: false, code: 'siegeTargetNotSettlement' };
          }
          // 本方据点（owner === 行军方阵营）攻城 = 反叛，由 ArmyOrderSystem 做二次确认。
          const ownerFactionId = worldRouteLayer.getOwner?.(nodeId) ?? null;
          const moverFactionId = armyOrderConfig.factionId || null;
          const friendly = ownerFactionId != null && moverFactionId != null
            && String(ownerFactionId) === String(moverFactionId);
          return { ok: true, nodeId, kind, ownerFactionId, friendly };
        },
        // 劫掠目标校验（模块 15 · M15-5）：只认村镇节点；己方村镇不可劫掠
        resolveRaidTarget: target => {
          const nodeId = worldRouteLayer?.resolveTarget?.(target, { maxSnapDistance: 320 }) || null;
          const node = nodeId ? worldRouteLayer.getNode(nodeId) : null;
          if (!node) return { ok: false, code: 'raidTargetInvalid' };
          if (String(node.kind) !== 'village') return { ok: false, code: 'raidTargetNotVillage' };
          const ownerFactionId = worldRouteLayer.getOwner?.(nodeId) ?? null;
          const moverFactionId = armyOrderConfig.factionId || null;
          if (ownerFactionId != null && moverFactionId != null
            && String(ownerFactionId) === String(moverFactionId)) {
            return { ok: false, code: 'raidTargetFriendly' };
          }
          return { ok: true, nodeId, kind: 'village', ownerFactionId };
        },
        executors: armyOrderConfig.executors,
        encounterDetector: armyOrderConfig.encounterDetector,
        onEvent: armyOrderConfig.onEvent,
        routePlanner
      });
      const banditLairConfig = config.banditLairs || scene.gameLoader?.project?.banditLairs || {};
      const lairDefinitions = Array.isArray(banditLairConfig.definitions)
        ? banditLairConfig.definitions
        : (worldLogic?.nodes || []).filter(node => node?.kind === 'banditLair').map(node => ({
          id: node.id,
          name: node.name || '盗匪老巢',
          position: node.position,
          ...(node.banditLair && typeof node.banditLair === 'object' ? node.banditLair : {})
        }));
      banditLairSystem = new BanditLairSystem({
        definitions: lairDefinitions,
        config: banditLairConfig,
        getDay: armyOrderConfig.getDay,
        now: armyOrderConfig.now,
        onEvent: (event, payload) => {
          armyOrderSystem?._emit?.(event, payload);
          scene.publishApplicationEvent?.(event, payload);
        }
      });
      scene.banditLairSystem = banditLairSystem;
      scene.settleBanditLairs = () => this._settleBanditLairsIfNeeded();
      this._spawnBanditLairGarrisons(banditLairSystem, armyOrderSystem, worldRouteLayer);
      armyOrderFlow = new SceneArmyOrderFlow(scene, {
        system: armyOrderSystem,
        marchExecutor: worldMarchExecutor,
        encounterResolver,
        passTariffSystem,
        // M3 战胜俘获：battleSettlementService 在后面的 logistics 段创建，回调执行时才读取。
        onBattleOutcome: payload => {
          const settlement = scene.battleSettlementService;
          if (!settlement) return { ok: false, code: 'battleSettlementUnavailable' };
          if (payload?.outcome === 'defeat' || payload?.event === 'defeat' || payload?.event === 'fled') {
            if (!settlement.settleBattle) return { ok: false, code: 'battleSettlementUnavailable' };
            return settlement.settleBattle({ ...payload, event: payload.event || payload.outcome });
          }
          if (!settlement.settleVictory) return { ok: false, code: 'battleSettlementUnavailable' };
          return settlement.settleVictory(payload);
        },
        // P1：战略遭遇/围城俘虏直接入胜方军团池，政治由 PrisonerSystem 按 armyId 读取。
        onCaptives: ({ winnerArmyId, battleId, resultId, enemyLosses, day, loserFactionId = null }) => {
          const prisoners = scene.prisonerSystem;
          if (!prisoners?.admit) return { ok: false, code: 'prisonerSystemUnavailable' };
          const attrs = prisoners.getAttributes?.({ armyId: winnerArmyId }) || {};
          const politics = Math.max(0, Number(attrs.politics) || 0);
          const { captives, rate } = resolveCaptiveConversion({ enemyLosses, politics });
          if (captives <= 0) return { ok: true, captives: 0 };
          const result = prisoners.admit({
            armyId: winnerArmyId, battleId, resultId, count: captives, day,
            originFactionId: loserFactionId,
            meta: { enemyLosses, politics, rate, source: 'strategicBattle', loserFactionId }
          });
          if (result?.ok === true) {
            if (winnerArmyId !== scene.playerArmyId) {
              prisoners.settleAiAfterBattle?.(winnerArmyId, { day });
            }
            scene.syncWarLogisticsState?.();
          }
          return result;
        },
        // P3：押送队被击败 → 按俘虏原属阵营决定救回胜方或四散为盗匪。
        onEscortDefeated: ({ escortId, winnerArmyId, winnerFactionId, day }) => {
          const prisoners = scene.prisonerSystem;
          if (!prisoners?.defeatEscort) return { ok: false, code: 'prisonerSystemUnavailable' };
          const result = prisoners.defeatEscort(escortId, { winnerArmyId, winnerFactionId, day });
          if (result?.ok === true) scene.syncWarLogisticsState?.();
          return result;
        },
        onBanditLairCleared: payload => this._onBanditLairCleared(payload),
        onBanditRaidResolved: payload => this._onBanditRaidResolved(payload),
        // D6：败方主将只 roll 一次“战死 → 逃脱 → 被俘”；守方胜 allowCapture=false。
        onHeroCapture: ({
          battleId, resultId, winnerArmyId, winnerFactionId,
          loserArmyId, loserFactionId, allowCapture = true,
          hpRatio = null, day, heroId: requestedHeroId = null
        }) => {
          const prisoners = scene.prisonerSystem;
          if (!prisoners?.resolveHeroBattleOutcome) {
            return { ok: false, code: 'prisonerSystemUnavailable' };
          }
          const loserState = armyOrderSystem?.getUnit?.(loserArmyId) || null;
          const heroId = requestedHeroId || loserState?.commanderHeroId || null;
          if (!heroId) return { ok: true, skipped: true, code: 'loserCommanderMissing' };
          const captorHeroId = armyOrderSystem?.getUnit?.(winnerArmyId)?.commanderHeroId || null;
          const captorHero = captorHeroId
            ? scene.gameLoader?.getRegistry?.('heroes')?.get?.(captorHeroId)
            : null;
          const result = prisoners.resolveHeroBattleOutcome({
            heroId,
            captorArmyId: winnerArmyId,
            captorFactionId: winnerFactionId,
            loserArmyId,
            originFactionId: loserFactionId,
            battleId, resultId, day,
            isCommander: true,
            allowCapture: allowCapture !== false,
            // 战略战没有逐实体 HP：士气/溃败由调用方折算，缺省按已经倒地处理。
            hpRatio: hpRatio ?? (Number(loserState?.morale ?? 0) / 100),
            captorLevel: Number(captorHero?.level ?? scene.playerEntity?.getComponent?.('stats')?.level ?? 1)
          });
          if (result?.ok === true && result.outcome === 'captured' && result.idempotent !== true
            && String(winnerArmyId) !== String(scene.playerArmyId)) {
            prisoners.settleAiAfterBattle?.(winnerArmyId, { day });
          }
          if (result?.ok === true) scene.syncWarLogisticsState?.();
          return result;
        },
        applyBattleResult: result => {
          const cityWar = scene.cityWarSystem
            || scene.battleSession?.runtime?.cityWarSystem
            || scene.sceneBattleRuntime?.cityWarSystem
            || null;
          if (cityWar?.applyBattleResult) {
            return cityWar.applyBattleResult({ result, operationId: result?.resultId });
          }
          return scene.publishApplicationEvent?.('city.battleResult', result) || null;
        },
        onCityCaptured: ({ cityId, factionId, byUnitId = null }) => {
          if (typeof scene.syncCityFaction !== 'function') {
            return { ok: false, code: 'cityFactionSyncUnavailable' };
          }
          return scene.syncCityFaction({ cityId, factionId, byUnitId });
        },
        now: armyOrderConfig.now
      });
      armyOrderFlow.attach();
      // WorldMarchExecutor 进入节点回调 → 关隘计税（经过即计，日结入城）；
      // 走完一条边 → 行军边结算（路面类型×路程 → FoodLedger 粮耗/伤亡，§5-④）
      if (worldMarchExecutor) {
        worldMarchExecutor.onEnterNode = payload => armyOrderFlow.handleEnterNode?.(payload);
        worldMarchExecutor.onEdgeTraversed = payload => armyOrderFlow.handleEdgeTraversed?.(payload);
      }
      scene.armyOrderSystem = armyOrderSystem;
      scene.armyOrderFlow = armyOrderFlow;
      // 4C：遭遇解析器唯一实例，挂到场景与 context.services（含无 worldLogic 时的 null），
      // 供任务/面板/外部系统读取，不另造第二个实例。
      scene.encounterResolver = encounterResolver;
      if (scene.context?.services) scene.context.services.encounterResolver = encounterResolver;
      if (worldRouteLayer) {
        scene.worldRouteLayer = worldRouteLayer;
        scene.worldMarchExecutor = worldMarchExecutor;
        this._registerWorldRouteCommands(worldRouteLayer);
      }
    }

    // ─── 军需体系接线（M6/M7/M9）───────────────────────────────────────────
    // 粮草账本 / 城镇内政 / 战果结算 / 声望 / 入场身份：领域服务保持纯领域，
    // 这里只负责生命周期、读档适配与命令注册（order 513~517）。
    const defaultGetDay = () => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1;
    const clockNow = () => scene.simulationClock?.now?.() ?? performance.now();
    const warAdapters = createCityWarAdapters({
      readCities: config.cityAdmin?.readCities,
      commitCities: config.cityAdmin?.commitCities,
      readArmy: config.battleSettlement?.readArmy,
      writeArmy: config.battleSettlement?.writeArmy,
      readWarState: config.warState?.read,
      writeWarState: config.warState?.write
    });
    const armyLogisticsAdapter = createArmyLogisticsAdapter({
      listUnits: () => (armyOrderSystem ? armyOrderSystem.listUnits() : []),
      getUnit: armyId => armyOrderSystem?.getUnit?.(armyId) || null,
      writeUnit: (armyId, patch) => {
        const unit = armyOrderSystem?.getUnit?.(armyId);
        if (unit) Object.assign(unit, patch);
      }
    });
    this._armyLogisticsAdapter = armyLogisticsAdapter;

    const logisticsConfig = config.logistics || null;
    let foodLedgerSystem = null;
    if (logisticsConfig) {
      let autoResupply = typeof logisticsConfig.autoResupply === 'function'
        ? logisticsConfig.autoResupply
        : null;
      if (!autoResupply && logisticsConfig.autoResupply !== false) {
        // 宿主可能把 project.logistics 整块包进 config 传入（SanguoGameLoaderCoordinator），
        // 因此开关类字段做顶层 + config 双读，避免只在 config 里时被当成缺省。
        const aiEfficiency = logisticsConfig.aiSupplyEfficiency ?? logisticsConfig.config?.aiSupplyEfficiency;
        const autoResupplyFromCamp = (logisticsConfig.autoResupplyFromCamp
          ?? logisticsConfig.config?.autoResupplyFromCamp) === true;
        autoResupply = createAutoResupplyAdapter({
          resolveArmy: armyId => foodLedgerSystem?.getArmy?.(armyId) || null,
          isAiArmy: logisticsConfig.isAiArmy,
          aiSupplyEfficiency: aiEfficiency,
          // 粮道三态系数（粮道二期 A）：数据不足（无路由层/军团未注册）时 evaluateSupplyLane
          // 返回 null → 不乘系数，行为与旧版一致；释放后 scene.worldRouteLayer 为 null 同样降级。
          resolveLane: armyId => {
            const unit = armyOrderSystem?.getUnit?.(armyId);
            if (!unit) return null;
            return evaluateSupplyLane({
              position: unit.position,
              factionId: unit.factionId,
              routeLayer: scene.worldRouteLayer || null,
              armyStates: armyOrderSystem?.listUnits?.() || []
            })?.status ?? null;
          },
          // 军营划扣（可选开关 autoResupplyFromCamp）：军营 → 随身粮；
          // 无名下军营返回 null → 适配器回退旧行为，防 AI 军团集体饿死。
          // 补给扣缴顺序（2026-12-10）：据点纯划扣（credit:false，日结统一入账一次）后的
          // 缺口，仅玩家军团继续按 运输车货舱 → 玩家背包 缴入（scene.supplyFromConvoyAndPack）。
          supplyFromCamp: autoResupplyFromCamp
            ? (armyId, want) => {
                const wantAmount = Math.max(0, Math.floor(Number(want) || 0));
                if (wantAmount <= 0) return 0;
                const result = foodLedgerSystem?.deliverFromCamp?.({ armyId, amount: wantAmount, credit: false });
                const fromCamp = result?.ok === true && result.noCamp !== true
                  ? Math.max(0, Math.floor(Number(result.delivered) || 0))
                  : null;
                const shortfall = fromCamp == null ? wantAmount : wantAmount - fromCamp;
                const fromScene = shortfall > 0 && typeof scene.supplyFromConvoyAndPack === 'function'
                  ? scene.supplyFromConvoyAndPack(armyId, shortfall)
                  : null;
                if (fromCamp == null) {
                  return fromScene == null ? null : Math.max(0, Math.floor(Number(fromScene) || 0));
                }
                return fromCamp + (fromScene == null ? 0 : Math.max(0, Math.floor(Number(fromScene) || 0)));
              }
            : null
        });
      }
      foodLedgerSystem = new FoodLedgerSystem({
        config: logisticsConfig.config || logisticsConfig,
        armies: armyLogisticsAdapter.listArmies(),
        now: logisticsConfig.now || clockNow,
        getDay: logisticsConfig.getDay || defaultGetDay,
        rng: logisticsConfig.rng,
        autoResupply,
        // 粮田归属实时判定（粮道二期 A3）：routeLayer.getOwner 对 field 节点走定义归属兜底；
        // 未接线或节点缺失时 settleFields 回退粮田定义值。
        getPrisonerFood: ({ armyId }) => {
          const prisoners = scene.prisonerSystem;
          if (!prisoners) return 0;
          // 普通士兵近战日耗 0.8，俘虏按 50% = 0.4/人/日；兵种差异不乘到俘虏。
          return prisoners.getDailyFoodConsumption(armyId, 0.4);
        },
        resolveFieldOwner: fieldId => scene.worldRouteLayer?.getOwner?.(String(fieldId)) ?? null,
        onEvent: logisticsConfig.onEvent
      });
      // 结算/存取后把 supply/morale/manpower 回写到行军单位（单一事实源仍是账本）。
      scene.syncFoodLedgerArmies = () => {
        for (const army of foodLedgerSystem.armies.values()) {
          armyLogisticsAdapter.writeArmy(army.id, army);
        }
      };
      // 战斗直接修改 armyStates 后，先把运行时兵力/士气/streak 提交回粮草账，
      // 再执行“账本 → armyStates”的投影，避免旧副本覆盖战斗结果。
      scene.commitArmyStateToFoodLedger = armyId => {
        const unit = armyId ? armyOrderSystem?.getUnit?.(armyId) : null;
        if (!unit || !foodLedgerSystem?.armies?.has?.(String(armyId))) return false;
        foodLedgerSystem.registerArmy({
          ...foodLedgerSystem.armies.get(String(armyId)),
          manpower: unit.manpower,
          initialManpower: unit.initialManpower,
          morale: unit.morale,
          supply: unit.supply,
          streak: unit.streak,
          fledRecord: unit.fledRecord,
          commanderHeroId: unit.commanderHeroId
        });
        return true;
      };
      // 军营粮草容器：配置声明的军营先入库，再同步进容器注册表（易失，不参与旧档校验）。
      // 军营种子既可写在装配段（logistics.camps），也可写在项目军需配置里（logistics.config.camps）。
      const campSeeds = Array.isArray(logisticsConfig.camps)
        ? logisticsConfig.camps
        : (Array.isArray(logisticsConfig.config?.camps) ? logisticsConfig.config.camps : []);
      for (const camp of campSeeds) {
        if (camp?.campId != null && !foodLedgerSystem.camps.has(String(camp.campId))) {
          foodLedgerSystem.registerCamp(camp);
        }
      }
      // 粮田种子（粮道二期 A3）：产出源非容器；同 camps 双落点（logistics.fields / logistics.config.fields）
      const fieldSeeds = Array.isArray(logisticsConfig.fields)
        ? logisticsConfig.fields
        : (Array.isArray(logisticsConfig.config?.fields) ? logisticsConfig.config.fields : []);
      for (const field of fieldSeeds) {
        if (field?.fieldId != null && !foodLedgerSystem.fields.has(String(field.fieldId))) {
          foodLedgerSystem.registerField(field);
        }
      }
      this._campContainers = new Map();
      this._campNonce = `camp${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
      scene.syncCampContainers = () => this._syncCampContainers(foodLedgerSystem);
      scene.resolveCampContainer = campId => (
        this._campContainers?.get(`camp:${String(campId ?? '')}`) || null
      );
      scene.syncCampContainers();
    }

    const cityAdminConfig = config.cityAdmin || null;
    let cityAdministrationService = null;
    if (cityAdminConfig) {
      const cityOptions = cityAdminConfig.config || cityAdminConfig;
      cityAdministrationService = new CityAdministrationService({
        config: cityOptions,
        cities: typeof cityOptions.readCities === 'function' ? cityOptions.readCities() : warAdapters.readCities(),
        constructionDefinitions: cityOptions.constructionDefinitions || constructionConfig.definitions || [],
        camps: cityOptions.camps || [],
        playerResources: cityOptions.playerResources || null,
        now: cityAdminConfig.now || clockNow,
        getDay: cityAdminConfig.getDay || defaultGetDay,
        // 全局产出比（通缩阀门②）：与军团粮同源——logistics 块 supplyYieldScale
        supplyYieldScale: logisticsConfig?.supplyYieldScale ?? logisticsConfig?.config?.supplyYieldScale ?? 1,
        onEvent: cityAdminConfig.onEvent
      });
    }

    const reputationConfig = config.reputation || null;
    const reputationSystem = reputationConfig
      ? new ReputationSystem({
        config: reputationConfig.config || reputationConfig,
        onEvent: reputationConfig.onEvent,
        state: reputationConfig.state || null
      })
      : null;

    const battleSettlementConfig = config.battleSettlement || null;
    let battleSettlementService = null;
    if (battleSettlementConfig) {
      battleSettlementService = new BattleSettlementService({
        config: battleSettlementConfig.config || battleSettlementConfig,
        now: battleSettlementConfig.now || clockNow,
        getDay: battleSettlementConfig.getDay || defaultGetDay,
        rng: battleSettlementConfig.rng,
        readArmy: battleSettlementConfig.readArmy
          || (armyId => foodLedgerSystem?.getArmy?.(armyId) || armyLogisticsAdapter.readArmy(armyId)),
        writeArmy: battleSettlementConfig.writeArmy || ((armyId, army) => {
          if (foodLedgerSystem) foodLedgerSystem.registerArmy(army);
          return armyLogisticsAdapter.writeArmy(armyId, army);
        }),
        readLedger: battleSettlementConfig.readLedger || warAdapters.readLedger,
        writeLedger: battleSettlementConfig.writeLedger || warAdapters.writeLedger,
        addScattered: battleSettlementConfig.addScattered || (entry => {
          if (!foodLedgerSystem) return false;
          const day = Number(entry?.day) || defaultGetDay();
          foodLedgerSystem.scatteredPool.push({
            armyId: String(entry?.armyId || ''),
            count: Math.max(0, Math.floor(Number(entry?.count) || 0)),
            day,
            expiresDay: day + Math.max(1, Number(foodLedgerSystem.config.regroupWindowDays) || 30)
          });
          return true;
        }),
        addSupplyCache: battleSettlementConfig.addSupplyCache || null,
        adjustReputation: battleSettlementConfig.adjustReputation
          || (payload => reputationSystem?.adjust?.(payload) || null),
        onEvent: battleSettlementConfig.onEvent
      });
    }

    // ─── 随军俘虏（P1 普通士兵）────────────────────────────────────────────
    // 独立于 BattleSettlementService 的胜利账：这里只负责俘虏池、来源幂等、
    // 容量/释放/杀俘/过夜招降；兵力增减统一走 armyOrderFlow.reinforceArmy。
    let prisonerSystem = null;
    if (battleSettlementConfig) {
      const commitCities = () => {
        if (typeof config.cityAdmin?.commitCities !== 'function') return false;
        return config.cityAdmin.commitCities(cityAdministrationService.listCities());
      };
      const prisonerConfig = config.prisoners || battleSettlementConfig.prisoners || {};
      const playerFactionId = String(prisonerConfig.playerFactionId || 'yellow_turban');
      prisonerSystem = new PrisonerSystem({
        config: prisonerConfig,
        now: battleSettlementConfig.now || clockNow,
        getDay: battleSettlementConfig.getDay || defaultGetDay,
        rng: config.prisoners?.rng,
        getCommandCap: ({ armyId }) => {
          if (String(armyId) === String(scene.playerArmyId)) return companionSystem?.getCommandCap?.() ?? 0;
          const heroId = armyOrderSystem?.getUnit?.(armyId)?.commanderHeroId || null;
          const hero = heroId ? scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) : null;
          const command = Number(hero?.stats?.command ?? hero?.stats?.leadership ?? 0) || 0;
          return Math.min(10000, command * 50);
        },
        getTroops: ({ armyId }) => {
          if (String(armyId) === String(scene.playerArmyId)) return companionSystem?.getTroops?.() ?? 0;
          const army = foodLedgerSystem?.getArmy?.(armyId);
          return Number(army?.manpower ?? armyOrderSystem?.getUnit?.(armyId)?.manpower ?? 0) || 0;
        },
        getAttributes: ({ armyId }) => {
          if (String(armyId) === String(scene.playerArmyId)) {
            const stats = scene.playerEntity?.getComponent?.('stats');
            return {
              command: Number(stats?.leadership ?? stats?.command) || 0,
              politics: Number(stats?.politics) || 0
            };
          }
          const heroId = armyOrderSystem?.getUnit?.(armyId)?.commanderHeroId || null;
          const hero = heroId ? scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) : null;
          return {
            command: Number(hero?.stats?.leadership ?? hero?.stats?.command) || 0,
            politics: Number(hero?.stats?.politics) || 0
          };
        },
        checkRecruitCost: ({ armyId, food, coin }) => {
          // AI 军团的招降消耗走其军团随军粮与所属势力城市铜钱，不扣玩家个人背包。
          if (String(armyId) !== String(scene.playerArmyId)) {
            const army = foodLedgerSystem?.getArmy?.(armyId);
            if (!army) return { ok: false, code: 'aiArmyLedgerMissing' };
            const availableFood = Math.max(0, Number(army.supply?.food) || 0);
            if (availableFood < food) return { ok: false, code: 'aiInsufficientFood', food, available: availableFood };
            if (coin > 0) {
              const factionId = armyOrderSystem?.getUnit?.(armyId)?.factionId || army.factionId || null;
              const treasury = factionId
                ? cityAdministrationService?.listCities?.({ factionId })
                  ?.find(entry => Math.max(0, Number(entry.resources?.coin) || 0) >= coin) || null
                : null;
              if (!treasury) return { ok: false, code: 'aiInsufficientCoin', coin };
            }
            return { ok: true };
          }
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          if (!inventory || typeof inventory.getLedgerCount !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          if (inventory.getLedgerCount('resource.food') < food
            || inventory.getLedgerCount('currency.copper') < coin) {
            return { ok: false, code: 'insufficientResources', food, coin };
          }
          return { ok: true };
        },
        consumeRecruitCost: ({ armyId, food, coin }) => {
          if (String(armyId) !== String(scene.playerArmyId)) {
            // AI 招降：扣军团随身粮 + 所属势力城市铜钱（军饷），任一项不足都不扣粮。
            const army = foodLedgerSystem?.getArmy?.(armyId);
            if (!army) return { ok: false, code: 'aiArmyLedgerMissing' };
            const available = Math.max(0, Number(army.supply?.food) || 0);
            if (available < food) return { ok: false, code: 'aiInsufficientFood', food, available };
            let treasury = null;
            if (coin > 0) {
              const factionId = armyOrderSystem?.getUnit?.(armyId)?.factionId || army.factionId || null;
              treasury = factionId
                ? cityAdministrationService?.listCities?.({ factionId })
                  ?.find(entry => Math.max(0, Number(entry.resources?.coin) || 0) >= coin) || null
                : null;
              if (!treasury) return { ok: false, code: 'aiInsufficientCoin', coin };
            }
            foodLedgerSystem.registerArmy({
              id: armyId,
              supply: { ...army.supply, food: available - food }
            });
            if (treasury) {
              cityAdministrationService.setCity?.({
                ...treasury,
                resources: {
                  ...(treasury.resources || {}),
                  coin: Math.max(0, Number(treasury.resources?.coin) || 0) - coin
                }
              });
              commitCities();
            }
            return { ok: true, food, coin, ai: true, cityId: treasury?.id || null };
          }
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          if (!inventory || typeof inventory.removeLedger !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          // 与 AI 路径同口径：先一次性校验两项余额再扣，避免「粮已扣、钱不足」的部分提交。
          const foodBalance = typeof inventory.getLedgerCount === 'function'
            ? Math.max(0, Number(inventory.getLedgerCount('resource.food')) || 0)
            : null;
          const coinBalance = typeof inventory.getLedgerCount === 'function'
            ? Math.max(0, Number(inventory.getLedgerCount('currency.copper')) || 0)
            : null;
          if (foodBalance != null && foodBalance < food) {
            return { ok: false, code: 'insufficientResources', food, available: foodBalance };
          }
          if (coinBalance != null && coinBalance < coin) {
            return { ok: false, code: 'insufficientResources', coin, available: coinBalance };
          }
          if (food > 0 && inventory.removeLedger('resource.food', food) !== true) {
            return { ok: false, code: 'foodDeductionFailed' };
          }
          if (coin > 0 && inventory.removeLedger('currency.copper', coin) !== true) {
            return { ok: false, code: 'coinDeductionFailed' };
          }
          return { ok: true, food, coin };
        },
        reinforceArmy: ({ armyId, count, reason }) => {
          if (!armyOrderFlow?.reinforceArmy) return { ok: false, code: 'armyReinforcementUnavailable' };
          return armyOrderFlow.reinforceArmy(armyId, count, { reason });
        },
        rollbackReinforce: ({ armyId, count, reason }) => {
          if (!armyOrderFlow?.withdrawSoldiers) return { ok: false, code: 'armyOrderUnavailable' };
          return armyOrderFlow.withdrawSoldiers(armyId, count, { reason });
        },
        // ─── P3 押送与营救端口 ───
        getArmyContext: ({ armyId }) => {
          const unit = armyOrderSystem?.getUnit?.(armyId);
          if (!unit) return { factionId: null, position: null };
          return { factionId: unit.factionId || null, position: unit.position || null };
        },
        deductGuards: ({ armyId, count }) => {
          if (!armyOrderFlow?.withdrawSoldiers) return { ok: false, code: 'armyOrderUnavailable' };
          const result = armyOrderFlow.withdrawSoldiers(armyId, count, { reason: 'escortGuards' });
          if (result?.ok !== true) return result || { ok: false, code: 'escortGuardsUnavailable' };
          return { ok: true, applied: result.applied, unapplied: result.unapplied };
        },
        registerEscortUnit: ({ escortId, ownerFactionId, position, guards, ownerArmyId }) => {
          if (!armyOrderSystem?.registerUnit) return { ok: false, code: 'armyOrderUnavailable' };
          const registered = armyOrderSystem.registerUnit({
            id: escortId,
            kind: 'army',
            factionId: ownerFactionId,
            position: position || { x: 0, y: 0 },
            roster: { count: Math.max(1, Math.floor(Number(guards) || 1)) },
            manpower: Math.max(1, Math.floor(Number(guards) || 1)),
            morale: 60,
            prisonerEscort: true,
            escortOwnerArmyId: ownerArmyId
          });
          if (registered?.ok === false) return registered;
          if (registered?.state) {
            registered.state.prisonerEscort = true;
            registered.state.escortOwnerArmyId = ownerArmyId || null;
          }
          return { ok: true };
        },
        unregisterEscortUnit: ({ escortId }) => {
          if (armyOrderSystem?.disbandUnit) armyOrderSystem.disbandUnit(escortId);
          return { ok: true };
        },
        rescuePrisoners: ({ armyId, count, heroIds = [], escortId = null }) => {
          const amount = Math.max(0, Math.floor(Number(count) || 0));
          const rescuedHeroIds = Array.isArray(heroIds) ? heroIds.map(String) : [];
          if (!armyId || (amount === 0 && rescuedHeroIds.length === 0)) {
            return { ok: false, code: 'rescueInvalid' };
          }
          let added = 0;
          if (amount > 0) {
            if (!armyOrderFlow?.reinforceArmy) return { ok: false, code: 'armyReinforcementUnavailable' };
            const reinforced = armyOrderFlow.reinforceArmy(armyId, amount, { reason: 'rescuedPrisoners' });
            if (reinforced?.ok !== true) return { ok: false, code: reinforced?.code || 'rescueRejected' };
            added = Math.max(0, Number(reinforced.added) || 0);
          }
          if (String(armyId) === String(scene.playerArmyId)) scene.companionSquadFlow?.requestPersist?.();
          scene.publishApplicationEvent?.('prisoner.rescued', {
            armyId, rescued: added, heroIds: rescuedHeroIds, escortId
          });
          return { ok: true, rescued: added, added, heroIds: rescuedHeroIds };
        },
        spawnBandits: ({ position, count, escortId = null }) => {
          const spawned = this._spawnBanditSquad({ anchor: position, count, prefix: `escort.${escortId || 'field'}` });
          return { ok: true, spawned: spawned.spawned, code: spawned.code || null };
        },
        // ─── P4 武将战俘端口 ───
        getHeroInfo: ({ heroId }) => {
          const hero = scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId);
          if (!hero) return null;
          const stats = hero.stats || {};
          const rank = hero.rankId ? scene.gameLoader?.getRegistry?.('ranks')?.get?.(hero.rankId) : null;
          return {
            heroId,
            name: hero.name || heroId,
            factionId: hero.factionId || null,
            level: Math.max(1, Number(hero.level) || 1),
            command: Number(stats.leadership ?? stats.command) || 0,
            politics: Number(stats.politics) || 0,
            protected: hero.capturePolicy?.protected === true,
            capturePolicy: hero.capturePolicy || null,
            rankValue: Math.max(0, Number(rank?.value) || 0)
          };
        },
        payRansom: ({ payerFactionId, amount }) => {
          const cost = Math.max(0, Math.floor(Number(amount) || 0));
          if (String(payerFactionId) === playerFactionId) {
            const inventory = scene.playerEntity?.getComponent?.('inventory');
            if (!inventory || typeof inventory.getLedgerCount !== 'function') {
              return { ok: false, code: 'inventoryUnavailable' };
            }
            if (inventory.getLedgerCount('currency.copper') < cost) {
              return { ok: false, code: 'insufficientCopper', amount: cost };
            }
            if (cost > 0 && inventory.removeLedger('currency.copper', cost) !== true) {
              return { ok: false, code: 'ransomPaymentFailed' };
            }
            return { ok: true, payerFactionId, amount: cost };
          }
          const cities = cityAdministrationService?.listCities?.({ factionId: payerFactionId }) || [];
          const city = cities.find(entry => Math.max(0, Number(entry.resources?.coin) || 0) >= cost) || null;
          if (!city) return { ok: false, code: 'ransomFundsUnavailable', amount: cost };
          const coin = Math.max(0, Number(city.resources?.coin) || 0) - cost;
          cityAdministrationService.setCity?.({
            ...city,
            resources: { ...(city.resources || {}), coin }
          });
          commitCities();
          return { ok: true, payerFactionId, amount: cost, cityId: city.id };
        },
        clearArmyCommander: ({ heroId, armyId, reason, day }) => {
          const cleared = armyOrderSystem?.clearCommander?.({ heroId, armyId, reason, day })
            || { ok: true, cleared: [] };
          if (foodLedgerSystem?.armies instanceof Map) {
            const ids = cleared.cleared?.length
              ? cleared.cleared.map(entry => entry.armyId)
              : (armyId != null ? [String(armyId)] : []);
            for (const id of ids) {
              const army = foodLedgerSystem.armies.get(id);
              if (!army || String(army.commanderHeroId || '') !== String(heroId)) continue;
              foodLedgerSystem.registerArmy({ ...army, commanderHeroId: null });
            }
          }
          armyOrderFlow?.requestPersist?.();
          scene.syncFoodLedgerArmies?.();
          scene.publishApplicationEvent?.('army.commanderCleared', {
            heroId, armyId: armyId || null, reason, cleared: cleared.cleared || []
          });
          return cleared;
        },
        returnEscapedHero: ({ heroId, factionId, originArmyId = null, day = null }) => {
          const units = armyOrderSystem?.listUnits?.() || [];
          const candidates = units.filter(unit => unit
            && unit.kind === 'army'
            && unit.prisonerEscort !== true
            && (factionId == null || String(unit.factionId) === String(factionId)));
          if (candidates.length === 0) return { ok: false, code: 'factionArmyUnavailable' };
          const origin = candidates.find(unit => String(unit.id) === String(originArmyId)) || null;
          const originPosition = origin?.position || null;
          const distanceToOrigin = unit => {
            if (!originPosition) return 0;
            const dx = (Number(unit.position?.x) || 0) - (Number(originPosition.x) || 0);
            const dy = (Number(unit.position?.y) || 0) - (Number(originPosition.y) || 0);
            return dx * dx + dy * dy;
          };
          const nearest = candidates
            .filter(unit => unit.commanderHeroId == null)
            .sort((a, b) => distanceToOrigin(a) - distanceToOrigin(b))[0]
            || candidates.slice().sort((a, b) => distanceToOrigin(a) - distanceToOrigin(b))[0]
            || null;
          // 原军团已有新主将时，escaped 状态仍记录其去向，但不夺取现任指挥权。
          if (nearest.commanderHeroId == null && nearest.commanderCleared === true) {
            armyOrderSystem.registerUnit({ id: nearest.id, commanderHeroId: heroId });
            const army = foodLedgerSystem?.armies?.get?.(nearest.id);
            if (army) foodLedgerSystem.registerArmy({ ...army, commanderHeroId: heroId });
          }
          const nodeIds = nearest.route?.nodeIds || [];
          return {
            ok: true,
            armyId: nearest.id,
            nodeId: nodeIds.length > 0 ? nodeIds[nodeIds.length - 1] : null,
            day
          };
        },
        receiveRansom: ({ payeeFactionId, amount }) => {
          if (String(payeeFactionId) !== playerFactionId) {
            const city = cityAdministrationService?.listCities?.({ factionId: payeeFactionId })?.[0] || null;
            if (!city) return { ok: false, code: 'ransomPayeeCityMissing' };
            cityAdministrationService.setCity?.({
              ...city,
              resources: {
                ...(city.resources || {}),
                coin: Math.max(0, Number(city.resources?.coin) || 0) + amount
              }
            });
            commitCities();
            return { ok: true, amount, cityId: city.id };
          }
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          if (!inventory || typeof inventory.addLedger !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          const added = inventory.addLedger('currency.copper', amount);
          if (added === false) return { ok: false, code: 'ransomReceiveFailed' };
          return { ok: true, amount };
        },
        refundRansom: ({ direction, payerFactionId = null, payeeFactionId = null, amount = 0, cityId = null }) => {
          const value = Math.max(0, Math.floor(Number(amount) || 0));
          const isPlayerFaction = factionId => String(factionId) === playerFactionId;
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          const adjustCityCoin = (factionId, delta) => {
            const cities = cityAdministrationService?.listCities?.({ factionId }) || [];
            const preferred = cityId
              ? cities.find(city => String(city.id) === String(cityId)) || null
              : null;
            const city = preferred || cities[0] || null;
            if (!city) return { ok: false, code: 'ransomRefundCityMissing' };
            const balance = Math.max(0, Number(city.resources?.coin) || 0);
            const next = balance + delta;
            if (next < 0) return { ok: false, code: 'ransomClawbackInsufficientCoin' };
            cityAdministrationService.setCity?.({
              ...city, resources: { ...(city.resources || {}), coin: next }
            });
            commitCities();
            return { ok: true, cityId: city.id, amount: value };
          };
          if (direction === 'clawbackPayee') {
            if (isPlayerFaction(payeeFactionId)) {
              if (!inventory || typeof inventory.removeLedger !== 'function') {
                return { ok: false, code: 'inventoryUnavailable' };
              }
              if (inventory.removeLedger('currency.copper', value) !== true) {
                return { ok: false, code: 'ransomClawbackFailed' };
              }
              return { ok: true, amount: value };
            }
            return adjustCityCoin(payeeFactionId, -value);
          }
          // refundPayer：把敌方付出的赎金原路退回。
          if (isPlayerFaction(payerFactionId)) {
            if (!inventory || typeof inventory.addLedger !== 'function') {
              return { ok: false, code: 'inventoryUnavailable' };
            }
            const added = inventory.addLedger('currency.copper', value);
            return added === false ? { ok: false, code: 'ransomRefundFailed' } : { ok: true, amount: value };
          }
          return adjustCityCoin(payerFactionId, value);
        },
        enlistHero: ({ heroId, factionId, armyId }) => {
          const state = armyId ? scene.armyOrderSystem?.getUnit?.(armyId) : null;
          if (state && scene.armyOrderSystem?.registerUnit) {
            const registered = scene.armyOrderSystem.registerUnit({ id: armyId, commanderHeroId: heroId });
            // 军事登记是招降的必要条件；失败时 PrisonerSystem 尚未移除俘虏，可安全重试。
            if (registered?.ok === false) return registered;
          }
          // 场景内登场：英雄定义直接生成可操控降将；无场景实体工厂时返回明确 code。
          let spawned = null;
          try {
            spawned = typeof scene.spawnRecruitedHero === 'function'
              ? scene.spawnRecruitedHero({ heroId })
              : null;
          } catch (error) {
            return {
              ok: false, code: 'heroEnlistSpawnThrew', heroId,
              message: String(error?.message || error)
            };
          }
          const spawnCode = spawned?.ok === false ? spawned.code : null;
          // 战略场景无实体工厂、或缺场景敌人蓝图：军事登记已成功，不阻断招降，
          // 但把 spawnCode 作为 warning 返回并由 PrisonerSystem 记账，不能静默。
          const visualOptionalCodes = new Set(['heroSpawnUnavailable', 'heroDefinitionMissing']);
          if (spawnCode && !visualOptionalCodes.has(spawnCode)) {
            return { ok: false, code: 'heroEnlistSpawnFailed', heroId, spawnCode };
          }
          scene.publishApplicationEvent?.('prisoner.heroEnlisted', {
            heroId, factionId, armyId: armyId || null, spawned: spawned?.spawned === true,
            spawnCode
          });
          scene.syncWarLogisticsState?.();
          return {
            ok: true, spawned: spawned?.spawned === true, spawnCode,
            warning: spawnCode ? 'sceneSpawnSkipped' : null
          };
        },
        executeHeroEffects: ({ heroId, factionId, armyId = null }) => {
          if (factionId && reputationSystem) {
            reputationSystem.adjust({ factionId, delta: -8, reason: 'heroExecuted' });
          }
          this._applyTerrorToNearbyArmies({
            armyId, targetFactionId: factionId, penalty: 10,
            radius: Number(prisonerConfig.terrorRadius) || 300
          });
          scene.publishApplicationEvent?.('prisoner.heroExecuted', { heroId, factionId });
          return { ok: true };
        },
        releaseHero: ({ heroId, factionId }) => {
          scene.publishApplicationEvent?.('prisoner.heroReleased', { heroId, factionId });
          return { ok: true };
        },
        onHeroStateChanged: state => {
          const status = state?.status || null;
          // 玩家武将失陷：提示既有两条出路（赎金赎回 / 攻回关押城市营救），不新增独立剧情线。
          if (status === 'captured' && state?.heroId
            && String(state.originFactionId || '') === playerFactionId) {
            const info = scene.prisonerSystem?.getHeroInfo?.({ heroId: state.heroId })
              || scene.gameLoader?.getRegistry?.('heroes')?.get?.(state.heroId)
              || {};
            scene._showScreenTip?.(
              `武将 ${info.name || state.heroId} 被俘。可支付赎金赎回，或攻回关押城市营救。`,
              { title: '武将失陷' }
            );
          }
          const shouldLeaveField = ['captured', 'killed', 'executed', 'recovering', 'released', 'ransomed', 'rescued']
            .includes(status);
          if (shouldLeaveField && state?.heroId) {
            const entities = scene.entityStore?.all || [];
            for (const entity of entities) {
              const heroId = entity.heroId || entity.leaderHeroId || entity.recruitedHeroId || null;
              if (heroId !== state.heroId || entity === scene.playerEntity) continue;
              entity.heroBattleOutcome = status;
              if (status === 'captured' || status === 'recovering'
                || status === 'released' || status === 'ransomed') {
                entity.heroRetiredFromField = true;
                scene.aiSystem?.deactivateAI?.(entity, entity.aiType || null);
                scene.armyCommandFlow?.system?.unregisterUnit?.(entity);
                // 走既有移除/尸体与放置状态链，避免只隐藏却仍被名册、索敌和胜负统计当作存活。
                if (typeof scene.entityStore?.remove === 'function') scene.entityStore.remove(entity);
                else scene.entityStore?.removeMany?.([entity]);
              }
            }
          }
          scene.publishApplicationEvent?.('prisoner.heroStateChanged', state);
          scene.syncWarLogisticsState?.();
        },
        releaseToCity: ({ cityId, count, moraleGain, reputationGain }) => {
          if (!cityAdministrationService?.getCity?.(cityId)) return { ok: false, code: 'unknownCity' };
          const city = cityAdministrationService.getCity(cityId);
          const population = city.population && typeof city.population === 'object' ? city.population : {};
          // 只增加总人口，不直接增加可招募名额；normalizePopulation 会在下次写入时重算 cap。
          cityAdministrationService.setCity?.({
            ...city,
            population: { ...population, total: Math.max(0, Number(population.total) || 0) + count }
          });
          cityAdministrationService.applyMoraleChange?.({ cityId, delta: moraleGain, reason: 'prisonersReleased' });
          const factionId = city.factionId || null;
          reputationSystem?.adjust?.({ factionId, cityId, delta: reputationGain, reason: 'prisonersReleased' });
          commitCities();
          return { ok: true };
        },
        releaseInField: ({ armyId, count }) => {
          // 野外释放：把部分俘虏变成一小队敌视所有阵营的盗匪。
          // 仅在当前场景有实体工厂时生成；大地图纯数据军团战只记事件，不刷实体。
          const anchor = scene.playerEntity?.getComponent?.('transform')?.position
            || armyOrderSystem?.getUnit?.(armyId)?.position
            || { x: 0, y: 0 };
          const spawned = this._spawnBanditSquad({ anchor, count, prefix: `field.${armyId}` });
          return { ok: true, spawned: spawned.spawned, code: spawned.code || null };
        },
        getCityFaction: ({ cityId }) => cityAdministrationService?.getCity?.(cityId)?.factionId || null,
        // AI 城市监狱招降接收军团：必须是当前城主势力的非押送军团。
        // 换旗后旧 recruitArmyId 已清空；preferred 也要重新校验势力，不能信旧值。
        resolvePrisonRecruitArmy: ({ factionId, preferredArmyId = null }) => {
          if (!factionId) return null;
          const units = armyOrderSystem?.listUnits?.() || [];
          const isEligible = unit => unit
            && unit.kind === 'army'
            && unit.prisonerEscort !== true
            && String(unit.factionId ?? '') === String(factionId);
          if (preferredArmyId) {
            const preferred = units.find(unit => String(unit.id) === String(preferredArmyId));
            if (isEligible(preferred)) return { armyId: String(preferred.id) };
          }
          const fallback = units.find(isEligible) || null;
          return fallback ? { armyId: String(fallback.id) } : null;
        },
        resolveReleaseCity: ({ armyId = null, position = null, battleId = null, resultId = null, maxHops = 5 } = {}) => {
          const layer = scene.worldRouteLayer || null;
          const anchor = position || armyOrderSystem?.getUnit?.(armyId)?.position || null;
          if (!layer?.nodes || !anchor) return { ok: false, code: 'releaseFieldFallback' };
          const from = layer.findNearestNode?.(anchor, { maxDistance: 320 })?.nodeId || null;
          // Q7：5 格按路网最短路边数；找不到起点节点时无法证明距离，直接野外释放，
          // 不能把全部城市当候选（否则等于直线/全图传送）。
          if (!from) return { ok: false, code: 'releaseFieldFallback' };
          const candidates = [];
          for (const node of layer.nodes.values()) {
            // 释放目标必须是城市服务中真实存在的城市：pass/fortress 等节点没有
            // cityAdministration 记录，选中后 releaseToCity 会 unknownCity 导致整次释放失败。
            if (String(node.kind) !== 'city') continue;
            const cityId = node.ref?.id || node.id;
            if (!cityAdministrationService?.getCity?.(cityId)) continue;
            const path = layer.shortestPath?.(from, node.id) || null;
            if (path?.ok !== true) continue;
            const hops = Array.isArray(path.edgeIds) ? path.edgeIds.length : maxHops + 1;
            if (hops > Math.max(0, Number(maxHops) || 5)) continue;
            candidates.push({ cityId, nodeId: node.id, distance: hops });
          }
          if (candidates.length === 0) return { ok: false, code: 'noReleaseCity' };
          // 以 battleId/resultId/armyId 与城市排序做确定性选择（Q7）；同来源重复调用结果一致。
          const seedText = `${battleId || 'release'}|${resultId || ''}|${armyId || ''}`;
          let hash = 2166136261;
          for (let i = 0; i < seedText.length; i += 1) {
            hash ^= seedText.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
          }
          const index = Math.min(
            candidates.length - 1,
            Math.floor(((hash >>> 0) / 4294967296) * candidates.length)
          );
          return { ok: true, ...candidates[index], candidates: candidates.length };
        },
        resolvePrisonCity: ({ armyId }) => {
          const army = armyOrderSystem?.getUnit?.(armyId) || null;
          if (!army) return null;
          const cities = cityAdministrationService?.listCities?.({ factionId: army.factionId }) || [];
          if (cities.length === 0) return null;
          const layer = scene.worldRouteLayer || null;
          const origin = army.position || { x: 0, y: 0 };
          const originX = Number(origin.x);
          const originY = Number(origin.y);
          const nearestFrom = layer?.findNearestNode?.(origin, { maxDistance: 320 })?.nodeId || null;
          let bestRouted = null;
          let bestStraight = null;
          let firstCity = null;
          for (const city of cities) {
            const cityId = city.id;
            const base = { cityId, factionId: city.factionId };
            if (!firstCity) firstCity = { ...base, distance: null };
            const nodeId = layer?.resolveTarget?.({ cityId })
              || (layer?.getNode?.(cityId) ? cityId : null)
              || (layer?.getNode?.(`city.${cityId}`) ? `city.${cityId}` : null);
            const node = nodeId ? layer.getNode(nodeId) : null;
            // 路网可达城市按最短路径代价比较（cost 是权重，不能和直线像素距离混比）；
            // 全部不可达时才退回有坐标城市的直线距离；均无坐标按 listCities 顺序取首城。
            const route = nearestFrom && nodeId
              ? layer.shortestPath?.(nearestFrom, nodeId) || null
              : null;
            if (route?.ok === true && Number.isFinite(Number(route.cost))) {
              const cost = Number(route.cost);
              if (!bestRouted || cost < bestRouted.distance) bestRouted = { ...base, distance: cost };
              continue;
            }
            const position = node?.position || city.position || null;
            const x = Number(position?.x);
            const y = Number(position?.y);
            if (Number.isFinite(x) && Number.isFinite(y)
              && Number.isFinite(originX) && Number.isFinite(originY)) {
              const distance = Math.hypot(x - originX, y - originY);
              if (!bestStraight || distance < bestStraight.distance) {
                bestStraight = { ...base, distance };
              }
            }
          }
          return bestRouted || bestStraight || firstCity;
        },
        sellPrisoners: ({ armyId, cityId, count, totalCoin, day }) => {
          // P2：AI 出售给大地主的收入进入城市所属势力账本（当前记城市铜钱产出/事件），
          // 不进玩家个人背包；玩家势力不会走该自动出售分支。
          const city = cityAdministrationService?.getCity?.(cityId);
          if (!city) return { ok: false, code: 'prisonCityMissing' };
          cityAdministrationService?.setCity?.({
            ...city,
            resources: {
              ...(city.resources || {}),
              coin: Math.max(0, Number(city.resources?.coin) || 0) + Math.max(0, Number(totalCoin) || 0)
            }
          });
          config.cityAdmin?.commitCities?.(cityAdministrationService.listCities());
          return { ok: true, armyId, cityId, count, totalCoin, day };
        },
        executeEffects: ({ armyId, reputationPenalty, moralePenalty, victimFactionId = null, cityId = null }) => {
          if (victimFactionId && reputationSystem) {
            reputationSystem.adjust({ factionId: victimFactionId, delta: -reputationPenalty, reason: 'prisonersExecuted' });
          }
          const targetCityId = cityId || armyOrderSystem?.getUnit?.(armyId)?.siege?.nodeId || null;
          if (moralePenalty > 0 && targetCityId) {
            const result = cityAdministrationService?.applyMoraleChange?.({
              cityId: targetCityId, delta: -moralePenalty, reason: 'prisonersExecuted'
            });
            if (result?.ok === false && result.code !== 'unknownCity') return result;
            commitCities();
          }
          // 恐惧：附近敌方军团士气同降（与城市民心惩罚同源）
          this._applyTerrorToNearbyArmies({
            armyId, targetFactionId: victimFactionId, penalty: moralePenalty,
            radius: Number(prisonerConfig.terrorRadius) || 300
          });
          return { ok: true };
        },
        onEvent: (event, data) => {
          battleSettlementConfig.onEvent?.(event, data);
          // D15：AI 监狱月度对玩家被俘武将的赎金询问 → 弹窗（类似随机商人）；
          // 无弹窗视图的场景降级为屏幕提示。
          if (event === 'prisoner.heroRansomOfferPending') this._openHeroRansomOfferPopup(data);
        }
      });
    }

    const battleEntryConfig = config.battleEntry || null;
    const battleEntryService = battleEntryConfig
      ? new BattleEntryService({
        config: battleEntryConfig.config || battleEntryConfig,
        now: battleEntryConfig.now || clockNow,
        onEvent: battleEntryConfig.onEvent
      })
      : null;

    // 模块 18：军功账本（单一账本，与军粮/军饷同级；随 warState.logistics 存档）。
    // 配置读取优先级：显式 militaryMerit 块 → logistics 内嵌 militaryMerit。
    const militaryMeritConfig = config.militaryMerit
      || config.logistics?.militaryMerit
      || config.logistics?.config?.militaryMerit
      || {};
    const militaryMeritSystem = new MilitaryMeritSystem({
      config: militaryMeritConfig.config || militaryMeritConfig,
      now: militaryMeritConfig.now || clockNow,
      getDay: militaryMeritConfig.getDay || defaultGetDay,
      getCampLevel: campId => Number(foodLedgerSystem?.getCamp?.(campId)?.level) || 1,
      onEvent: militaryMeritConfig.onEvent
    });
    if (militaryMeritSystem) scene.militaryMeritSystem = militaryMeritSystem;

    // 战报收尾统一结算军功：战报 finalize 前挂载明细（幂等按 battleId 去重）。
    if (scene.battleReportSystem?.setFinalizedListener) {
      scene.battleReportSystem.setFinalizedListener(report => {
        if (!report || !militaryMeritSystem) return;
        const playerArmyId = scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || null;
        const playerFactionIds = ['player', 'player_faction', 'yellow_turban', 'ally'];
        const result = militaryMeritSystem.settleBattleFromReport(report, {
          playerArmyId,
          playerFactionIds
        });
        if (result?.ok !== true || !result.settlement) return;
        const settlement = result.settlement;
        report.merit = settlement;
        const pushMeritEntry = (text, metrics) => {
          report.entries.push({
            order: report.entries.length,
            kind: 'merit',
            tSec: 0,
            text,
            metrics
          });
        };
        const breakdown = Array.isArray(settlement.breakdown) ? settlement.breakdown : [];
        if (breakdown.length === 0) {
          pushMeritEntry('本场无可结算战功', { meritTotal: 0 });
        } else {
          for (const item of breakdown) {
            pushMeritEntry(
              `${item.label} ×${item.count}（单次 ${item.unitMerit}）：军功 +${item.subtotal}`,
              { meritKey: item.key, count: item.count, unitMerit: item.unitMerit, subtotal: item.subtotal }
            );
          }
          const modifierParts = [];
          if (Math.abs(Number(settlement.scale) - 1) > 1e-6) modifierParts.push(`规模×${settlement.scale}`);
          if (Number(settlement.defeatScale) > 0 && Number(settlement.defeatScale) < 1) {
            modifierParts.push(`败退×${settlement.defeatScale}`);
          }
          const modifierText = modifierParts.length > 0 ? `（${modifierParts.join('，')}）` : '';
          pushMeritEntry(`军功结算合计 +${settlement.total}${modifierText}`, { meritTotal: settlement.total });
        }
        const sides = Array.isArray(report.sides) ? report.sides : [];
        const involvesPlayer = report.type === 'realtime.battle' || sides.some(side => side && (
          String(side.id) === 'ally'
          || (playerArmyId && (String(side.armyId || '') === String(playerArmyId)
            || String(side.id || '') === String(playerArmyId)))
          || (side.factionId != null && playerFactionIds.includes(String(side.factionId)))
        ));
        if (involvesPlayer && settlement.total > 0 && typeof scene._showScreenTip === 'function') {
          scene._showScreenTip(formatMeritSettlementText(settlement), { title: '军功结算' });
        }
        scene.syncWarLogisticsState?.();
      });
    }

    if (foodLedgerSystem) scene.foodLedgerSystem = foodLedgerSystem;
    if (cityAdministrationService) scene.cityAdministrationService = cityAdministrationService;
    if (reputationSystem) scene.reputationSystem = reputationSystem;
    if (battleSettlementService) scene.battleSettlementService = battleSettlementService;
    if (prisonerSystem) scene.prisonerSystem = prisonerSystem;

    /**
     * 城市换旗唯一同步口：行政账本 + 监狱归属/释放己方武将 + 后勤投影。
     * 战略围城（onCityCaptured）、city.capture 命令与场景剧情改旗（如 S09 广宗）共用。
     * 默认只改 factionId，不重复执行 captureCity 的民心/损毁/资源转移；
     * 显式 applyCaptureEffects=true 时保留 city.capture 命令原有的占领惩罚与资源转移。
     */
    scene.syncCityFaction = ({
      cityId, factionId, byUnitId = null,
      applyCaptureEffects = false, winnerCityId = null
    } = {}) => {
      if (cityId == null || factionId == null) {
        return { ok: false, code: 'cityOrFactionRequired' };
      }
      const nextFaction = String(factionId);
      const city = cityAdministrationService?.getCity?.(cityId) || null;
      if (!city) return { ok: false, code: 'unknownCity', cityId };
      const changed = String(city.factionId ?? '') !== nextFaction;
      let capture = null;
      // 占领惩罚/资源转移只在阵营实际变化时执行：若城市已换旗但监狱移交失败，
      // 调用方重试只补移交，不能再次扣民心/加损毁。
      if (applyCaptureEffects && changed) {
        capture = cityAdministrationService.captureCity({
          cityId, factionId: nextFaction, winnerCityId
        });
        if (capture?.ok === false) return capture;
      } else if (changed) {
        cityAdministrationService.setCity({ ...city, factionId: nextFaction });
      }
      if (changed) {
        config.cityAdmin?.commitCities?.(cityAdministrationService.listCities());
      }
      // 监狱移交必须与行政换旗同一入口，否则旧主 recruitArmyId/归属会残留。
      const transferred = prisonerSystem?.transferCityPrisons?.({
        cityId, toFactionId: nextFaction
      });
      if (transferred?.ok === false) return transferred;
      scene.syncWarLogisticsState?.();
      if (changed || (transferred?.changed?.length || 0) > 0) {
        scene.publishApplicationEvent?.('city.factionSynced', {
          cityId, factionId: nextFaction, byUnitId,
          liberatedHeroIds: transferred?.liberatedHeroIds || []
        });
      }
      return {
        ok: true, cityId, factionId: nextFaction, unchanged: !changed,
        transferred: transferred?.changed || [], liberatedHeroIds: transferred?.liberatedHeroIds || [],
        capture: capture || null
      };
    };

    // D11/D12：玩家必须本人抵达城市监狱，禁止远程查看/提取。坐标与世界节点同源；
    // cityStates.id 与 node.ref.id 两种键都归一到实际监狱使用的城市 id。
    scene.resolveVisitedPrisonCity = ({ cityId = null, maxDistance = 320, requireOwned = true } = {}) => {
      const layer = scene.worldRouteLayer || null;
      const playerFactionId = String(
        prisonerSystem?.config?.playerFactionId || prisonerConfig?.playerFactionId || 'yellow_turban'
      );
      const cityList = () => cityAdministrationService?.listCities?.() || [];
      const resolveCityState = refs => cityList().find(city => refs.includes(String(city.id))) || null;
      const buildVisited = (node, nodeId, { distance = 0, source = 'worldPosition' } = {}) => {
        const refs = [nodeId, node?.ref?.id, node?.ref?.cityId].filter(Boolean).map(String);
        const cityState = resolveCityState(refs);
        // Q5：监狱随城易主；只有己方城市允许提回/释放/处决，敌城不能当作自己的监狱使用。
        const ownerFactionId = cityState?.factionId ?? node?.ownerFactionId ?? null;
        if (requireOwned && ownerFactionId != null && String(ownerFactionId) !== playerFactionId) {
          return {
            ok: false, code: 'prisonCityNotOwned',
            cityId: cityState?.id || refs[1] || refs[0] || null,
            factionId: ownerFactionId
          };
        }
        return {
          ok: true,
          cityId: cityState?.id || refs[1] || refs[0],
          nodeId: refs[0],
          refs,
          distance,
          source
        };
      };
      // ① 场景绑定优先：城市场景内实体用局部坐标（如 S10 的 0~1135），
      // 与世界节点坐标（16000+）不是同一坐标系，不能用 findNearestNode 距离判定。
      // 绑定来源：worldLogic.nodes[].sceneId（或 ref.sceneId），
      // 以及 cityStates[].sceneId（无世界节点的城池，如 S11/S12）。
      const currentSceneId = String(scene.currentSceneId || '').replace(/-C\d{2}$/, '');
      if (currentSceneId) {
        for (const city of cityList()) {
          if (city?.sceneId == null || String(city.sceneId) !== currentSceneId) continue;
          if (cityId != null && String(city.id) !== String(cityId)) continue;
          return buildVisited(null, String(city.id), { source: 'cityStateSceneBinding' });
        }
        if (layer?.nodes) {
          for (const node of layer.nodes.values()) {
            if (!['city', 'pass', 'fortress'].includes(String(node.kind))) continue;
            const boundSceneId = node.sceneId ?? node.ref?.sceneId ?? null;
            if (boundSceneId == null || String(boundSceneId) !== currentSceneId) continue;
            const refs = [node.id, node.ref?.id, node.ref?.cityId].filter(Boolean).map(String);
            if (cityId != null && !refs.includes(String(cityId))) continue;
            return buildVisited(node, String(node.id), { source: 'sceneBinding' });
          }
        }
      }
      // ② 无场景绑定的野外/大地图：沿用世界坐标吸附（玩家与节点同坐标系时才成立）。
      const position = scene.playerEntity?.getComponent?.('transform')?.position
        || armyOrderSystem?.getUnit?.(scene.playerArmyId)?.position
        || null;
      if (!layer?.findNearestNode || !position) {
        return { ok: false, code: 'playerPositionUnavailable' };
      }
      const nearest = layer.findNearestNode(position, {
        maxDistance: Math.max(0, Number(maxDistance) || 320),
        kinds: ['city', 'pass', 'fortress']
      });
      if (!nearest) return { ok: false, code: 'mustVisitPrisonCity' };
      const node = nearest.node || {};
      const refs = [nearest.nodeId, node.ref?.id, node.ref?.cityId]
        .filter(Boolean).map(String);
      if (cityId != null && !refs.includes(String(cityId))) {
        return { ok: false, code: 'mustVisitPrisonCity', nearestCityId: refs[0] || null };
      }
      return buildVisited(node, nearest.nodeId, { distance: nearest.distance });
    };
    if (battleEntryService) scene.battleEntryService = battleEntryService;

    this._registerWarLogisticsCommands({
      foodLedgerSystem,
      militaryMeritSystem,
      cityAdministrationService,
      battleSettlementService,
      battleEntryService,
      reputationSystem,
      prisonerSystem,
      convoySystem
    });
    if ((foodLedgerSystem || militaryMeritSystem) && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      this._registerWarLogisticsSnapshot(foodLedgerSystem, {
        militaryMeritSystem,
        cityAdministrationService,
        battleSettlementService,
        reputationSystem,
        prisonerSystem
      });
    }

    // 倒地掉落 + 敌对 NPC 拾取（M3 3D）：CombatSystem 单点钩子触发，掉落/夺回/到期为纯领域服务。
    const downedDropConfig = config.downedDrop || null;
    let downedDropService = null;
    let lootPickupBehavior = null;
    if (downedDropConfig) {
      const pickupConfig = downedDropConfig.config || downedDropConfig;
      downedDropService = new DownedDropService({
        config: pickupConfig,
        rng: downedDropConfig.rng,
        getDay: downedDropConfig.getDay || (() => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1),
        resolveItem: downedDropConfig.itemResolver || downedDropConfig.resolveItem,
        createGroundDrop: request => this._createDownedGroundDrop(request),
        removeGroundDrop: entity => scene.entityStore?.remove?.(entity),
        publishEvent: (event, payload, options) => scene.publishApplicationEvent?.(event, payload, options)
      });
      lootPickupBehavior = new LootPickupBehavior({
        radius: Number(pickupConfig.npcPickupRadius) || undefined,
        maxCarried: Number(pickupConfig.npcMaxCarried) || undefined,
        isHostile: npc => isHostileTarget(scene.playerEntity, npc),
        publishEvent: (event, payload, operationId) => scene.publishApplicationEvent?.(event, payload, operationId ? { operationId } : undefined)
      });
      scene.downedDropService = downedDropService;
      scene.lootPickupBehavior = lootPickupBehavior;
      this._downedDropService = downedDropService;
      this._lootPickupBehavior = lootPickupBehavior;
      scene.combatSystem.setDownedDropCallback(({ player, deathEvent }) => {
        const cause = player?.plotCause === 'story'
          || deathEvent?.cause === 'story'
          || scene.isPlayerDowned?.() === true
          ? 'story'
          : 'combat';
        return downedDropService.dropAll({ player, cause });
      });
      this._registerDownedDropCommands(downedDropService);
    }

    const vehicleConfig = config.vehicles || {};
    const vehicleSystem = new VehicleSystem({
      resolveEntity: vehicleConfig.resolveEntity,
      findSafeDismountPosition: vehicleConfig.findSafeDismountPosition
        || (request => this._findSafeDismountPosition(request)),
      onEvent: vehicleConfig.onVehicleEvent
    });
    const moveIntentRouter = (rider, intent) => (
      vehicleSystem.routeIntent(rider, intent) || { target: 'self', role: null, intent }
    );
    scene.movementSystem?.setMoveIntentRouter?.(moveIntentRouter);

    const vehicleLogisticsSystem = new VehicleLogisticsSystem({
      inventoryTransactions: scene.inventoryTransactions,
      getInventoryOwnerId: vehicleConfig.getInventoryOwnerId,
      createCheckpoint: vehicleConfig.createCheckpoint,
      onEvent: vehicleConfig.onLogisticsEvent,
      maxOperations: vehicleConfig.maxOperations
    });
    const mannedStructureAdapter = new MannedStructureAdapter({
      vehicleSystem,
      onEvent: vehicleConfig.onMannedStructureEvent
    });

    scene.classSystem = classSystem;
    scene.proficiencySystem = proficiencySystem;
    scene.constructionSystem = constructionSystem;
    scene.productionSystem = productionSystem;
    scene.vehicleSystem = vehicleSystem;
    scene.vehicleLogisticsSystem = vehicleLogisticsSystem;
    scene.mannedStructureAdapter = mannedStructureAdapter;
    if (supplySystem) scene.supplySystem = supplySystem;
    if (convoySystem) scene.convoySystem = convoySystem;
    if (companionSystem) scene.companionSquadSystem = companionSystem;
    if (armyOrderSystem) scene.armyOrderSystem = armyOrderSystem;

    const sharedSystems = Object.freeze({
      classSystem,
      proficiencySystem,
      constructionSystem,
      productionSystem,
      supplySystem,
      convoySystem,
      companionSquadSystem: companionSystem,
      armyOrderSystem,
      vehicleSystem,
      vehicleLogisticsSystem,
      mannedStructureAdapter
    });
    const facade = Object.freeze({ getSystems: () => sharedSystems });
    if (supplySystem) this._registerSupplyCommands(supplySystem);
    if (convoySystem) this._registerConvoyCommands(convoySystem);
    if (companionSystem) this._registerCompanionCommands(companionSystem);
    if (armyOrderSystem) this._registerArmyOrderCommands(armyOrderSystem);
    const abilityPlan = this.configureAbilities({
      skillRegistry: config.skillRegistry,
      effectResolver
    });
    const registrations = [
      { name: 'gameplay.classes', instance: classSystem, options: { order: 500, updateHook: false, disposeHook: false, ownership: 'OWNED' } },
      { name: 'gameplay.proficiency', instance: proficiencySystem, options: { order: 501, updateHook: false, disposeHook: false, ownership: 'OWNED' } },
      { name: 'gameplay.construction', instance: constructionSystem, options: { order: 502, updateHook: false, disposeHook: false, ownership: 'OWNED' } },
      {
        name: 'gameplay.production',
        instance: productionSystem,
        options: {
          order: 506,
          updateHook: deltaTime => productionSystem.update(deltaTime),
          disposeHook: () => {
            productionSystem.pending?.clear?.();
            productionSystem.onEvent = () => {};
          },
          ownership: 'OWNED'
        }
      },
      {
        name: 'gameplay.mannedStructure',
        instance: mannedStructureAdapter,
        options: {
          order: 503,
          phase: 'postScene',
          updateHook: () => mannedStructureAdapter.syncAll(),
          disposeHook: () => mannedStructureAdapter.structures?.clear?.(),
          ownership: 'OWNED'
        }
      },
      {
        name: 'gameplay.vehicle',
        instance: vehicleSystem,
        options: {
          order: 504,
          phase: 'postScene',
          updateHook: deltaTime => vehicleSystem.update(deltaTime),
          disposeHook: () => {
            vehicleSystem.vehicles?.clear?.();
            vehicleSystem.resolveEntity = () => null;
            vehicleSystem.onEvent = () => {};
          },
          ownership: 'OWNED'
        }
      },
      {
        name: 'gameplay.vehicleLogistics',
        instance: vehicleLogisticsSystem,
        options: {
          order: 505,
          updateHook: false,
          disposeHook: () => {
            vehicleLogisticsSystem.onEvent = () => {};
            vehicleLogisticsSystem.getInventoryOwnerId = null;
            vehicleLogisticsSystem.createCheckpoint = async () => false;
          },
          ownership: 'OWNED'
        }
      },
      ...(supplySystem
        ? [{
          name: 'gameplay.supply',
          instance: supplySystem,
          options: {
            order: 507,
            updateHook: false,
            disposeHook: () => {
              supplySystem.onEvent = () => {};
              supplySystem.orders?.clear?.();
              supplySystem.operations?.clear?.();
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(convoySystem
        ? [{
          name: 'gameplay.convoy',
          instance: convoySystem,
          options: {
            order: 508,
            updateHook: false,
            disposeHook: () => {
              convoySystem.onEvent = () => {};
              convoySystem.convoys?.clear?.();
              convoySystem.operations?.clear?.();
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(companionSystem
        ? [{
          name: 'gameplay.companion',
          instance: companionSystem,
          options: {
            order: 509,
            updateHook: false,
            disposeHook: () => {
              companionSystem.onEvent = () => {};
              companionSystem.spawnMember = null;
              companionSystem.reinforcements = [];
              if (companionFlow) {
                if (companionFlow.hud) companionFlow.hud.visible = false;
                companionFlow.system = null;
              }
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(armyOrderSystem
        ? [{
          name: 'gameplay.armyOrder',
          instance: armyOrderSystem,
          options: {
            order: 510,
            updateHook: false,
            disposeHook: () => {
              armyOrderSystem.onEvent = () => {};
              armyOrderSystem.states?.clear?.();
              armyOrderSystem.deployLocks?.clear?.();
              if (armyOrderFlow) {
                armyOrderFlow.system = null;
                armyOrderFlow.marchExecutor = null;
              }
              // 4C：场景释放时同步摘掉遭遇解析器，避免任务/面板持有悬空实例
              if (scene.encounterResolver === encounterResolver) scene.encounterResolver = null;
              if (scene.context?.services?.encounterResolver === encounterResolver) {
                delete scene.context.services.encounterResolver;
              }
              // 4A：逻辑路径层与执行器随场景释放（快照/预览缓存一并失效）
              scene.worldRouteLayer = null;
              scene.worldMarchExecutor = null;
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(downedDropService
        ? [{
          name: 'gameplay.downedDrop',
          instance: downedDropService,
          options: {
            order: 511,
            updateHook: deltaTime => this._updateDownedDrop(deltaTime),
            disposeHook: () => {
              downedDropService.createGroundDrop = null;
              downedDropService.removeGroundDrop = null;
              downedDropService.publishEvent = null;
              scene.combatSystem?.setDownedDropCallback?.(null);
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(lootPickupBehavior
        ? [{
          name: 'gameplay.lootPickup',
          instance: lootPickupBehavior,
          options: {
            order: 512,
            updateHook: false,
            disposeHook: () => {
              lootPickupBehavior.publishEvent = null;
              lootPickupBehavior.isHostile = () => false;
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(foodLedgerSystem
        ? [{
          name: 'gameplay.logistics',
          instance: foodLedgerSystem,
          options: {
            order: 513,
            updateHook: false,
            disposeHook: () => {
              foodLedgerSystem.onEvent = () => {};
              foodLedgerSystem.autoResupply = null;
              foodLedgerSystem.armies?.clear?.();
              foodLedgerSystem.camps?.clear?.();
              foodLedgerSystem.scatteredPool = [];
              foodLedgerSystem.appliedOperations?.clear?.();
              scene.syncFoodLedgerArmies = null;
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(militaryMeritSystem
        ? [{
          name: 'gameplay.militaryMerit',
          instance: militaryMeritSystem,
          options: {
            order: 518,
            updateHook: false,
            disposeHook: () => {
              militaryMeritSystem.onEvent = () => {};
              militaryMeritSystem.settlements?.clear?.();
              militaryMeritSystem.appliedOperations?.clear?.();
              militaryMeritSystem.settledBattleIds = [];
              militaryMeritSystem.ledgerEntries = [];
              if (scene.battleReportSystem?.onFinalized) scene.battleReportSystem.onFinalized = null;
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(cityAdministrationService
        ? [{
          name: 'gameplay.cityAdmin',
          instance: cityAdministrationService,
          options: {
            order: 514,
            updateHook: false,
            disposeHook: () => {
              cityAdministrationService.onEvent = () => {};
              cityAdministrationService.cities?.clear?.();
              cityAdministrationService.camps?.clear?.();
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(battleSettlementService
        ? [{
          name: 'gameplay.battleSettlement',
          instance: battleSettlementService,
          options: {
            order: 515,
            updateHook: false,
            disposeHook: () => {
              battleSettlementService.onEvent = () => {};
              battleSettlementService.readArmy = null;
              battleSettlementService.writeArmy = null;
              battleSettlementService.readLedger = null;
              battleSettlementService.writeLedger = null;
              battleSettlementService.addScattered = null;
              battleSettlementService.addSupplyCache = null;
              battleSettlementService.adjustReputation = null;
              battleSettlementService.ledgers?.clear?.();
              battleSettlementService.supplyCaches?.clear?.();
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(reputationSystem
        ? [{
          name: 'gameplay.reputation',
          instance: reputationSystem,
          options: {
            order: 516,
            updateHook: false,
            disposeHook: () => {
              reputationSystem.onEvent = () => {};
              reputationSystem.byFaction?.clear?.();
              reputationSystem.byCity?.clear?.();
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(battleEntryService
        ? [{
          name: 'gameplay.battleEntry',
          instance: battleEntryService,
          options: {
            order: 517,
            updateHook: false,
            disposeHook: () => {
              battleEntryService.onEvent = () => {};
              battleEntryService.sessions?.clear?.();
            },
            ownership: 'OWNED'
          }
        }]
        : []),
      ...(abilityPlan?.registrations || [])
    ];
    const fields = {
      classes: 'classSystem', proficiency: 'proficiencySystem', construction: 'constructionSystem',
      production: 'productionSystem',
      supply: 'supplySystem', convoy: 'convoySystem', companionSquad: 'companionSquadSystem',
      armyOrder: 'armyOrderSystem',
      downedDrop: 'downedDropService', lootPickup: 'lootPickupBehavior',
      logistics: 'foodLedgerSystem', militaryMerit: 'militaryMeritSystem', cityAdmin: 'cityAdministrationService',
      battleSettlement: 'battleSettlementService', reputation: 'reputationSystem',
      battleEntry: 'battleEntryService',
      vehicle: 'vehicleSystem', vehicleLogistics: 'vehicleLogisticsSystem',
      mannedStructure: 'mannedStructureAdapter'
    };
    const projections = [];
    for (const [contextKey, sceneKey] of Object.entries(fields)) {
      const instance = scene[sceneKey];
      if (!instance) continue;
      projections.push({ target: scene.context?.systems, key: contextKey, instance });
      projections.push({ target: scene, key: sceneKey, instance });
    }
    projections.push(...(abilityPlan?.projections || []));
    projections.push({ target: scene.context?.services, key: 'sharedGameplay', instance: facade });

    // 3D 可选快照：旧档缺该 provider 时 required:false 放行；恢复只补偿黑板空态，避免双写。
    if (armyOrderSystem && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      scene.sceneRuntime.registerSnapshotProvider('gameplay.armyStrategic', {
        required: false,
        snapshot: () => ({
          schemaVersion: 1,
          armyStates: armyOrderSystem.serialize(),
          banditLairs: banditLairSystem?.serialize?.() || null
        }),
        validate: data => (data === undefined || data === null || typeof data === 'object'
          ? { ok: true }
          : { ok: false, code: 'invalidArmyStrategic' }),
        restore: data => {
          const board = scene.gameLoader?.blackboard;
          let armyResult = { ok: true, skipped: true };
          if (!board?.get?.('armyStates')) {
            const snapshot = data?.armyStates;
            if (snapshot) armyResult = armyOrderSystem.restore(snapshot);
          }
          if (data?.banditLairs && banditLairSystem?.restore) {
            const banditResult = banditLairSystem.restore(data.banditLairs);
            const settled = banditLairSystem.settleDay({ day: banditLairSystem.getDay() });
            for (const rebuilt of settled.rebuilt || []) {
              armyOrderSystem.disbandUnit?.(rebuilt.lairId);
            }
            this._spawnBanditLairGarrisons(banditLairSystem, armyOrderSystem, scene.worldRouteLayer);
            this._banditLairDay = banditLairSystem.getDay();
            scene.worldRouteLayer?.invalidate?.('banditLairRestored');
            if (banditResult?.ok === false) return banditResult;
          }
          return armyResult;
        }
      });
    }

    // 历史战报引用快照（模块 17）：主存档只存战报 id 引用，战报正文在独立 BattleReportStore
    if (scene.battleReportSystem && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      scene.sceneRuntime.registerSnapshotProvider('gameplay.battleReports', {
        required: false,
        snapshot: () => ({
          schemaVersion: 1,
          refs: scene.battleReportSystem.getReportRefs()
        }),
        validate: data => (data === undefined || data === null || typeof data === 'object'
          ? { ok: true }
          : { ok: false, code: 'invalidBattleReports' }),
        restore: data => {
          scene.battleReportSystem.restoreReportRefs(Array.isArray(data?.refs) ? data.refs : []);
          return { ok: true };
        }
      });
    }

    // 生产快照：可选 provider——旧档缺 `gameplay.production` 段不拒档；
    // 有该段时恢复工单/预扣凭证/工位占用，成品入库仍由场景事务完成（不重复扣料、不重复产出）。
    if (typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      const productionProvider = createProductionSnapshotProvider(productionSystem, {
        resolveInventory: id => this._resolveInventory(id)
      });
      if (productionProvider) {
        scene.sceneRuntime.registerSnapshotProvider('gameplay.production', productionProvider);
      }
    }

    return Object.freeze({
      id: 'gameplay-shared',
      systems: sharedSystems,
      registrations: Object.freeze(registrations),
      projections: Object.freeze(projections.filter(item => item.target)),
      disposers: Object.freeze([{
        label: 'injected-links',
        dispose: () => {
          if (scene.movementSystem?.moveIntentRouter === moveIntentRouter) {
            scene.movementSystem.setMoveIntentRouter(null);
          }
          scene.gatheringSystem?.setEffectResolver?.(null);
          scene.gatheringSystem?.setSettlementPolicy?.(null);
          scene.inventoryTransactions?.configureEffects?.({ effectResolver: null, getEntityId: null });
        }
      }])
    });
  }

  /**
   * 倒地掉落命令（M3 3D）：`inventory.dropAll`。剧情脚本人为触发时传 `cause:'story'` 走豁免。
   * @private
   */
  _registerDownedDropCommands(downedDropService) {
    const scene = this.scene;
    this._registerSceneCommand('inventory.dropAll', {
      execute: command => {
        const payload = command?.payload || {};
        return downedDropService.dropAll({
          player: scene.playerEntity || null,
          cause: payload.cause === 'story' ? 'story' : 'combat',
          position: payload.position || null
        });
      }
    });
  }

  /**
   * 3D 帧驱动（250ms 节流）：日界变化清理过期掉落 + 敌对 NPC 拾取玩家掉落。
   * 未接线时不产生任何副作用。
   * @private
   */
  _updateDownedDrop(deltaTime) {
    const service = this._downedDropService;
    const behavior = this._lootPickupBehavior;
    if (!service || !behavior) return;
    this._downedTick += Math.max(0, Number(deltaTime) || 0);
    if (this._downedTick < 0.25) return;
    this._downedTick = 0;
    const scene = this.scene;
    const groundItems = scene.entityStore?.equipmentItems || [];
    const day = Number(service.getDay()) || 0;
    if (day !== this._downedDropDay) {
      this._downedDropDay = day;
      service.expire({ day, drops: groundItems.filter(entity => entity?.downedDrop === true) });
    }
    behavior.update({
      npcs: scene.entityStore?.enemies || [],
      groundItems,
      removeGroundItem: entity => scene.entityStore?.remove?.(entity)
    });
  }

  /**
   * 倒地掉落地面投影：复用物品运行时投影链（与战斗战利品同管线），额外发布 item.dropped 供任务/表现消费。
   * @private
   */
  _createDownedGroundDrop({ entityId, runtimeState, transform }) {
    const scene = this.scene;
    let entity = null;
    try {
      entity = scene.itemRuntimeFactory?.createGroundDropProjection?.({ entityId, runtimeState, transform });
    } catch (error) {
      console.warn('SceneGameplaySystemAssembler: 倒地掉落投影失败', error);
      return null;
    }
    if (!entity) return null;
    scene.entityStore?.add?.(entity);
    scene.entityStore?.addEquipmentItem?.(entity);
    void scene.publishApplicationEvent?.('item.dropped', {
      entityId: entity.id,
      groundId: entity.id,
      definitionId: runtimeState?.definitionId || null,
      quantity: Math.max(1, Math.floor(Number(runtimeState?.quantity) || 1)),
      position: { x: transform?.x || 0, y: transform?.y || 0 },
      reason: 'downedDrop'
    }, { operationId: `downed-drop-revealed:${entity.id}` });
    return entity;
  }

  /** 默认在载具四周寻找首个可通行下车点；具体导航策略仍可由调用方覆盖。 @private */
  _findSafeDismountPosition({ rider, vehicle, fallback } = {}) {
    const transform = vehicle?.getComponent?.('transform');
    const movementSystem = this.scene.context?.systems?.movement || this.scene.movementSystem;
    if (!transform || typeof movementSystem?.canMoveTo !== 'function') return fallback;
    const candidates = [
      [40, 0], [-40, 0], [0, 40], [0, -40],
      [56, 56], [-56, 56], [56, -56], [-56, -56]
    ];
    for (const [dx, dy] of candidates) {
      const x = transform.position.x + dx;
      const y = transform.position.y + dy;
      if (movementSystem.canMoveTo(x, y, rider)) return { x, y };
    }
    return fallback;
  }

  /**
   * 默认工位解析：只在「已建成且耐久 > 0」的营建结构上找 station。
   * 未接线时生产系统按 stationUnavailable 返回（零回归）。
   * @private
   */
  _resolveConstructionStation(constructionSystem, stationId) {
    const stationKey = typeof stationId === 'string' ? stationId.trim() : '';
    if (!stationKey || !constructionSystem) return { ok: false, code: 'stationUnavailable' };
    for (const structure of constructionSystem.structures.values()) {
      if (!structure || structure.status !== 'completed' || Number(structure.durability) <= 0) continue;
      const definition = constructionSystem.definitions.get(structure.definitionId);
      const station = (definition?.stations || []).find(entry => entry.id === stationKey);
      if (station) {
        return {
          ok: true,
          station,
          definitionId: definition.id,
          entityId: structure.siteId,
          durability: structure.durability
        };
      }
    }
    return { ok: false, code: 'stationUnavailable' };
  }

  /**
   * 配给命令：UI 与触发器共用同一入口，handler 只做参数取用与背包解析。
   * @private
   */
  _registerSupplyCommands(supplySystem) {
    const scene = this.scene;
    const register = (type, handler) => this._registerSceneCommand(type, {
      execute: command => handler(command?.payload || {})
    });
    register('supply.open', payload => supplySystem.open({
      cityId: payload.cityId,
      characterId: payload.characterId || scene.playerEntity?.id,
      rank: payload.rank
    }));
    register('supply.requisition', payload => {
      const characterId = payload.characterId || scene.playerEntity?.id;
      return supplySystem.requisition({
        cityId: payload.cityId,
        characterId,
        rank: payload.rank,
        items: payload.items,
        destination: payload.destination || 'personal',
        inventory: this._resolveInventory(payload.inventoryId || `${characterId}:inventory`),
        operationId: payload.operationId
      });
    });
    register('supply.cancel', payload => supplySystem.cancel({
      orderId: payload.orderId,
      operationId: payload.operationId
    }));
  }

  /**
   * 押运命令：装配/装车/出发/指令/卸货/伏击结算/追回。
   * @private
   */
  _registerConvoyCommands(convoySystem) {
    const scene = this.scene;
    const register = (type, handler) => this._registerSceneCommand(type, {
      execute: command => handler(command?.payload || {})
    });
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
   * 随行小队命令（模块 3 3A）：编入/遣返/五档/休整/驻扎/阵亡上报。
   * 士气与档位的最终裁决在 CompanionSquadSystem；本层只做命令转译与入档触发。
   * @private
   */
  _registerCompanionCommands(companionSystem) {
    const scene = this.scene;
    const register = (type, handler) => this._registerSceneCommand(type, {
      execute: command => handler(command?.payload || {})
    });
    const persist = () => scene.companionSquadFlow?.requestPersist?.();
    register('companion.assign', payload => {
      const result = companionSystem.assign(payload.unitIds || [], { morale: payload.morale });
      if (result.ok) persist();
      return result;
    });
    register('companion.dismiss', payload => {
      const result = companionSystem.dismiss(payload.unitIds || []);
      if (result.ok) persist();
      return result;
    });
    register('companion.stance', payload => {
      const result = companionSystem.setStance(payload.stance);
      if (result.ok) persist();
      return result;
    });
    register('companion.rest', payload => {
      const result = companionSystem.rest(payload.day);
      if (result.ok) persist();
      return result;
    });
    register('companion.camp', payload => {
      const result = companionSystem.camp(payload.day);
      if (result.ok) persist();
      return result;
    });
    register('companion.reportDowned', payload => {
      const result = companionSystem.reportMemberDowned(payload.unitId, {
        battleId: payload.battleId,
        hpRatio: payload.hpRatio
      });
      if (result.ok) persist();
      return result;
    });
    register('companion.battleResult', payload => companionSystem.reportBattleResult({
      battleId: payload.battleId,
      victory: payload.victory
    }));
  }

  /**
   * 世界逻辑路径规划（4A）：起点=军团当前位置最近节点，终点=指令目标吸附节点。
   * 只读 `WorldRouteLayer` 快照，任何不可达以 `{ok:false, code}` 拒绝下令（不扣士气）。
   * @private
   */
  _planWorldRoute(layer, { state, target, point }) {
    const resolveDestinationPoint = () => {
      if (point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y))) {
        return { x: Number(point.x), y: Number(point.y) };
      }
      if (target && typeof target === 'object') {
        const raw = target.position || target;
        if (Number.isFinite(Number(raw?.x)) && Number.isFinite(Number(raw?.y))) {
          return { x: Number(raw.x), y: Number(raw.y) };
        }
        const nodeId = layer.resolveTarget(target, { maxSnapDistance: 320 });
        const node = nodeId ? layer.getNode(nodeId) : null;
        if (node?.position && Number.isFinite(Number(node.position.x)) && Number.isFinite(Number(node.position.y))) {
          return { x: Number(node.position.x), y: Number(node.position.y) };
        }
      }
      return null;
    };
    // 有路优先、无路直达：路径不存在/目标不在路网/被阻断时降级为直线行军，不拒绝军令。
    const directFallback = reason => {
      const dest = resolveDestinationPoint();
      const originPos = state?.position;
      const hasOrigin = originPos
        && Number.isFinite(Number(originPos.x))
        && Number.isFinite(Number(originPos.y));
      if (!dest || !hasOrigin) return { ok: false, code: reason || 'unknownNode' };
      const distance = Math.hypot(dest.x - Number(originPos.x), dest.y - Number(originPos.y));
      return {
        ok: true,
        direct: true,
        fallbackReason: reason || 'noPath',
        nodeIds: [],
        edgeIds: [],
        points: [{ x: Number(originPos.x), y: Number(originPos.y) }, dest],
        totalDistance: distance,
        revision: layer.revision
      };
    };
    const origin = layer.findNearestNode(state?.position, { maxDistance: 320 });
    if (!origin) return directFallback('unknownNode');
    const destinationId = layer.resolveTarget(target ?? point ?? null, { maxSnapDistance: 320 });
    if (!destinationId) return directFallback('unknownNode');
    const path = layer.shortestPath(origin.nodeId, destinationId);
    if (!path?.ok) return directFallback(path?.code || 'noPath');
    const points = path.nodeIds
      .map(nodeId => layer.getNode(nodeId)?.position)
      .filter(Boolean)
      .map(position => ({ x: Number(position.x), y: Number(position.y) }));
    let totalDistance = 0;
    for (let index = 1; index < points.length; index++) {
      totalDistance += Math.hypot(
        points[index].x - points[index - 1].x,
        points[index].y - points[index - 1].y
      );
    }
    return {
      ok: true,
      nodeIds: path.nodeIds,
      edgeIds: path.edgeIds,
      points,
      totalDistance,
      revision: layer.revision
    };
  }

  /** 节点控制方：cityStates（ref.id 绑定）→ armyStates kind='pass' → 定义归属。 */
  _worldNodeFaction(scene, nodeId) {
    const logic = scene.worldRouteLayer?.logic;
    const nodes = Array.isArray(logic?.nodes) ? logic.nodes : [];
    const node = nodes.find(entry => String(entry?.id) === String(nodeId)) || null;
    if (!node) return null;
    const refId = node.ref?.id != null
      ? String(node.ref.id)
      : (node.kind === 'city' ? String(nodeId) : null);
    const locationStates = scene.gameLoader?.blackboard?.get?.('locationStates');
    const locationId = refId || String(nodeId);
    const location = Array.isArray(locationStates)
      ? locationStates.find(entry => String(entry?.id) === locationId)
      : null;
    if (node.kind === CITY_LOCATION_KIND && location?.factionId != null) return String(location.factionId);
    if (location?.factionId != null && node.kind !== 'pass') return String(location.factionId);
    if (node.kind === 'pass') {
      const passState = scene.armyOrderSystem?.getUnit?.(String(nodeId));
      if (passState?.factionId != null) return String(passState.factionId);
      if (location?.factionId != null) return String(location.factionId);
    }
    if (node.kind === 'banditLair' && scene.banditLairSystem?.isActive) {
      const day = scene.banditLairSystem.getDay?.() ?? undefined;
      if (!scene.banditLairSystem.isActive(String(nodeId), day)) return null;
    }
    return node.ownerFactionId != null ? String(node.ownerFactionId) : null;
  }

  /**
   * scene 维度幂等命令注册（先撤后注册，不跳过）。
   * 重复装配时撤销本装配器上次登记的句柄，保证命令指向本次重建的系统实例；
   * 其他 owner 占名时仍由 registerCommandHandler 抛 duplicate，不静默抢占。
   * @private
   */
  _registerSceneCommand(commandType, handler) {
    const runtime = this.scene?.sceneRuntime;
    if (typeof runtime?.registerCommandHandler !== 'function') return null;
    const previous = this._sceneCommandOffs.get(commandType);
    if (previous) {
      try {
        previous();
      } catch (error) {
        console.warn(`[SceneGameplaySystemAssembler] 撤销旧命令句柄失败: ${commandType}`, error);
      }
      this._sceneCommandOffs.delete(commandType);
    }
    const off = runtime.registerCommandHandler(commandType, handler);
    this._sceneCommandOffs.set(commandType, off);
    return off;
  }

  /**
   * 世界逻辑层命令桥（4A）：world.route.preview / world.route.invalidate / world.unit.teleport。
   * 预览与失效都只落到 `WorldRouteLayer`，UI 端不持有第二份通行判定。
   * @private
   */
  _registerWorldRouteCommands(layer) {
    const scene = this.scene;
    const register = (type, handler) => this._registerSceneCommand(type, {
      execute: command => handler(command?.payload || {})
    });
    register('world.route.preview', payload => ({
      ok: true,
      preview: layer.buildPreview(payload.region || {}),
      revision: layer.revision
    }));
    register('world.route.invalidate', payload => {
      const revision = layer.invalidate(payload.reason || 'command');
      scene.armyOrderFlow?.requestPersist?.();
      return { ok: true, revision };
    });
    register('world.unit.teleport', payload => {
      const nodeId = layer.resolveTarget(payload.nodeId ?? payload.target ?? null, {
        maxSnapDistance: payload.maxSnapDistance
      });
      if (!nodeId) return { ok: false, code: 'unknownNode' };
      const position = layer.getNode(nodeId)?.position || null;
      const state = payload.unitId ? scene.armyOrderSystem?.getUnit?.(payload.unitId) : null;
      if (state && position) {
        state.position = { x: Number(position.x), y: Number(position.y) };
        scene.armyOrderFlow?.requestPersist?.();
      }
      return { ok: true, nodeId, position };
    });
    // 4C：四选确认（撞见后由玩家/UI 明确选择才结算）
    register('world.encounter.decide', payload => scene.armyOrderFlow?.decideEncounter?.({
      unitId: payload.unitId,
      encounterId: payload.encounterId ?? null,
      choice: payload.choice,
      reason: payload.reason || 'command'
    }) || { ok: false, code: 'encounterUnavailable' });
  }

  /**
   * 武装单位战略指令命令桥（M3 3B）：unit.order / unit.order.cancel / unit.setFormation /
   * army.deploy.commit / army.deploy.temp / battle.deploy.lock / unit.battleOrder /
   * army.form / army.disband。全部透传 operationId（幂等由领域层记账）。
   * @private
   */
  _registerArmyOrderCommands(armyOrderSystem) {
    const scene = this.scene;
    const register = (type, handler) => this._registerSceneCommand(type, {
      execute: command => handler(command?.payload || {})
    });
    const persist = result => {
      if (result?.ok) scene.armyOrderFlow?.requestPersist?.();
      return result;
    };
    register('unit.order', payload => persist(armyOrderSystem.issueOrder({
      unitId: payload.unitId || payload.armyId,
      order: payload.order,
      target: payload.target ?? null,
      issuedDay: payload.issuedDay ?? null,
      operationId: payload.operationId ?? null
    })));
    register('unit.order.cancel', payload => persist(armyOrderSystem.cancelOrder({
      unitId: payload.unitId || payload.armyId,
      operationId: payload.operationId ?? null
    })));
    register('unit.setFormation', payload => persist(armyOrderSystem.setFormation({
      unitId: payload.unitId || payload.armyId,
      formationId: payload.formationId,
      battleId: payload.battleId ?? null,
      operationId: payload.operationId ?? null
    })));
    register('army.deploy.commit', payload => persist(armyOrderSystem.commitDeployment({
      unitId: payload.unitId || payload.armyId,
      roster: payload.roster ?? null,
      formationId: payload.formationId,
      commanderSlot: payload.commanderSlot,
      deputySlots: payload.deputySlots,
      battleId: payload.battleId ?? null,
      operationId: payload.operationId ?? null
    })));
    register('army.deploy.temp', payload => persist(armyOrderSystem.applyTempDeployment({
      battleId: payload.battleId ?? null,
      unitId: payload.unitId || payload.armyId,
      roster: payload.roster ?? null,
      formationId: payload.formationId,
      commanderSlot: payload.commanderSlot,
      deputySlots: payload.deputySlots,
      setAsDefault: payload.setAsDefault === true,
      operationId: payload.operationId ?? null
    })));
    register('battle.deploy.lock', payload => persist(armyOrderSystem.lockDeployment({
      battleId: payload.battleId ?? null,
      unitIds: payload.unitIds ?? null,
      operationId: payload.operationId ?? null
    })));
    register('unit.battleOrder', payload => persist(armyOrderSystem.issueBattleOrder({
      unitId: payload.unitId || payload.armyId,
      battleId: payload.battleId ?? null,
      kind: payload.kind || 'stance',
      stance: payload.stance ?? null,
      targetId: payload.targetId ?? null,
      operationId: payload.operationId ?? null
    })));
    register('army.form', payload => persist(armyOrderSystem.registerUnit(payload)));
    register('army.disband', payload => persist(armyOrderSystem.disbandUnit(
      payload.unitId || payload.armyId
    )));
  }

  /**
   * 军需体系命令注册（M6/M7/M9）。
   * 领域服务自身保持纯领域；这里只做「命令 → 服务调用 → 黑板镜像 → 展示回写」。
   * @private
   */
  _registerWarLogisticsCommands({
    foodLedgerSystem = null,
    militaryMeritSystem = null,
    cityAdministrationService = null,
    battleSettlementService = null,
    battleEntryService = null,
    reputationSystem = null,
    prisonerSystem = null,
    convoySystem = null
  } = {}) {
    const scene = this.scene;
    const services = {
      foodLedger: foodLedgerSystem,
      militaryMerit: militaryMeritSystem,
      cityAdmin: cityAdministrationService,
      battleSettlement: battleSettlementService,
      reputation: reputationSystem,
      prisoners: prisonerSystem
    };
    const register = (type, handler) => this._registerSceneCommand(type, {
      execute: command => handler(command?.payload || {})
    });
    const sync = () => {
      if (foodLedgerSystem) scene.syncFoodLedgerArmies?.();
      return this._syncWarLogisticsState(services);
    };
    const defaultGetDay = () => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1;
    const ensureArmy = armyId => {
      if (!foodLedgerSystem || !armyId) return false;
      if (foodLedgerSystem.getArmy(armyId)) return true;
      const army = this._armyLogisticsAdapter?.readArmy?.(armyId);
      if (!army) return false;
      foodLedgerSystem.registerArmy(army);
      return true;
    };
    const guard = (service, code) => (service ? null : { ok: false, code });
    const prisonerActions = new Map();
    const registerPrisonerAction = (type, handler) => {
      prisonerActions.set(type, handler);
      register(type, handler);
    };
    /**
     * 玩家命令中的 armyId 必须是玩家势力的真实军团：禁止把俘虏提进/招降到 AI 军，
     * 也禁止用未知 id 绕过名册。战略场景若军团尚未注册，仅允许玩家当前主军 id。
     */
    const resolvePlayerArmyForCommand = requestedArmyId => {
      const armyId = requestedArmyId || scene.playerArmyId
        || scene.companionSquadSystem?.getArmyId?.() || null;
      if (!armyId) return { ok: false, code: 'armyIdRequired' };
      const unit = scene.armyOrderSystem?.getUnit?.(armyId) || null;
      if (unit) {
        const playerFaction = String(prisonerSystem?.config?.playerFactionId || 'yellow_turban');
        if (unit.factionId != null && String(unit.factionId) !== playerFaction) {
          return { ok: false, code: 'armyNotOwned', armyId, factionId: unit.factionId };
        }
        if (unit.prisonerEscort === true) {
          return { ok: false, code: 'armyIsEscort', armyId };
        }
      } else if (requestedArmyId) {
        // 显式指定的军团必须已注册；未注册 id 不允许进入俘虏事务。
        return { ok: false, code: 'unknownArmy', armyId };
      }
      return { ok: true, armyId: String(armyId) };
    };
    if (prisonerSystem) {
      // UI 直连与命令注册共用同一处理函数；不访问运行时私有处理器表。
      scene.executePrisonerAction = async (type, payload = {}) => {
        const handler = prisonerActions.get(type);
        if (!handler) return { ok: false, code: 'prisonerCommandUnavailable', type };
        try {
          return await handler(payload || {});
        } catch (error) {
          return { ok: false, code: 'prisonerCommandFailed', message: String(error?.message || error) };
        }
      };
    }

    // 9B：军营存取（幂等 operationId 由调用方透传）
    register('army.supply.deposit', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      ensureArmy(payload.armyId);
      const result = foodLedgerSystem.deposit({
        armyId: payload.armyId,
        campId: payload.campId,
        entries: payload.entries ?? null,
        operationId: payload.operationId ?? null
      });
      if (result?.ok) sync();
      return result;
    });
    register('army.supply.withdraw', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      ensureArmy(payload.armyId);
      const result = foodLedgerSystem.withdraw({
        armyId: payload.armyId,
        campId: payload.campId,
        entries: payload.entries ?? null,
        operationId: payload.operationId ?? null
      });
      if (result?.ok) sync();
      return result;
    });
    // 9C：烧掠与抢掠
    register('army.raze', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      let target = payload.target
        || (payload.targetId != null ? foodLedgerSystem.camps.get(String(payload.targetId)) : null);
      // 城池粮仓（粮道二期 A2）：targetId 未命中军营/粮仓时查地点状态——locationStates 是城库正式事实源
      // （SupplySystem commitCities 同一写通道），快照进 raze 后按剩余量整表写回黑板。
      let locationStates = null;
      let cityState = null;
      if (!target && payload.targetId != null) {
        locationStates = scene.gameLoader?.blackboard?.get?.('locationStates');
        cityState = Array.isArray(locationStates)
          ? locationStates.find(entry => entry && String(entry?.id) === String(payload.targetId))
          : null;
        if (cityState) {
          target = { kind: 'city', id: cityState.id, stock: { food: Math.max(0, Number(cityState.resources?.food) || 0) } };
        }
      }
      const result = foodLedgerSystem.raze({
        target,
        night: payload.night === true,
        defended: payload.defended === true,
        defenderWins: payload.defenderWins === true,
        hasFireSource: payload.hasFireSource === true,
        operationId: payload.operationId ?? null
      });
      if (result?.ok && cityState) {
        // 快照剩余量写回（raze 直接改传入对象； recovered 抢回部分由触发器按返回值自行编排）
        cityState.resources = { ...(cityState.resources || {}), food: Math.max(0, Number(target.stock.food) || 0) };
        scene.gameLoader?.blackboard?.set?.('locationStates', locationStates);
      }
      if (result?.ok) sync();
      return result;
    });
    // 毁田（粮道二期 A3）：烧田封锁产出 field.razeDays 天，粮田日结自动跳过
    register('army.razeField', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const result = foodLedgerSystem.razeField({
        fieldId: payload.fieldId,
        day: payload.day ?? null,
        durationDays: payload.durationDays ?? null,
        operationId: payload.operationId ?? null
      });
      if (result?.ok) sync();
      return result;
    });

    // 押运闭环（粮道三期 D）：从源仓押运粮草到目标仓——
    // 仓扣粮 → 载具真实生成 → 装货舱 → 出发 → MovementSystem 推进 → 到达自动入仓。
    // 出现位置双模式：源仓与目标仓同场景 → 队从源仓出发；跨场景 → 源仓账面扣粮，
    // 队从目标仓进入点（entryPosition）出现，模拟「从其他场景押粮进来」；
    // 改配置里的 entryPosition 即可构造任意来向的押运。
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
      this._convoyMarchTargets?.set(convoyId, {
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
    register('army.forage', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const result = foodLedgerSystem.forage({
        armyId: payload.armyId,
        operationId: payload.operationId ?? null
      });
      if (result?.ok) {
        const cost = Number(result.renownCost ?? 0);
        if (cost > 0) reputationSystem?.adjust?.({ delta: -cost, reason: 'forage' });
        sync();
      }
      return result;
    });
    register('army.regroup', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const result = foodLedgerSystem.regroup({
        armyId: payload.armyId,
        day: payload.day ?? null
      });
      if (result?.ok) sync();
      return result;
    });

    // 7：城镇内政
    register('city.recruit', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      return cityAdministrationService.recruit({
        cityId: payload.cityId,
        fromCampId: payload.fromCampId ?? null,
        unitType: payload.unitType ?? null,
        count: payload.count ?? 0,
        partySpace: payload.partySpace ?? null
      });
    });
    register('city.attack', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      return cityAdministrationService.orderAttack({
        cityId: payload.cityId,
        target: payload.target ?? null,
        hasArmy: payload.hasArmy !== false
      });
    });
    register('city.transport', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      return cityAdministrationService.orderTransport({
        cityId: payload.cityId,
        target: payload.target ?? null,
        items: payload.items ?? null
      });
    });
    register('city.siege.begin', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      return cityAdministrationService.beginSiege({
        cityId: payload.cityId,
        byFactionId: payload.byFactionId ?? null,
        day: payload.day ?? null
      });
    });
    register('city.capture', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      if (typeof scene.syncCityFaction !== 'function') {
        return { ok: false, code: 'cityFactionSyncUnavailable' };
      }
      // 与战略围城/剧情改旗共用监狱移交口；占领惩罚与资源转移仍按本命令显式执行。
      const result = scene.syncCityFaction({
        cityId: payload.cityId,
        factionId: payload.factionId ?? null,
        winnerCityId: payload.winnerCityId ?? null,
        byUnitId: payload.byUnitId ?? null,
        applyCaptureEffects: true
      });
      if (result?.ok) sync();
      if (result?.ok !== true) return result;
      return {
        ...result,
        ...(result.capture || {}),
        // 旧命令的 transferred 是资源转移表；监狱移交列表另用 prisonTransferred 暴露。
        transferred: result.capture?.transferred || {},
        prisonTransferred: result.transferred || [],
        capture: result.capture || null
      };
    });

    // 6：入场身份 / 战果（结算入口由场景战果卡调用）
    register('battle.entry.join', payload => {
      const missing = guard(battleEntryService, 'battleEntryUnavailable');
      if (missing) return missing;
      return battleEntryService.joinBattle({
        battleId: payload.battleId,
        armyId: payload.armyId ?? null,
        identity: payload.identity ?? null,
        mode: payload.mode ?? null,
        entry: payload.entry ?? 'ui',
        playerOnsite: payload.playerOnsite === true,
        arrived: payload.arrived === true,
        commanderHeroId: payload.commanderHeroId ?? null
      });
    });
    register('battle.entry.leave', payload => {
      const missing = guard(battleEntryService, 'battleEntryUnavailable');
      if (missing) return missing;
      const left = battleEntryService.leaveBattle({
        battleId: payload.battleId ?? null,
        reason: payload.reason ?? 'battleEnded',
        confirmed: payload.confirmed === true,
        playerOnsite: payload.playerOnsite === true
      });
      if (left?.ok !== true || left.effects?.settlementEvent !== 'fled') return left;
      // 观战身份与战果口径一致：旁观者离开/逃亡不写玩家军团的 fled 流水。
      const identity = left.identity || left.session?.identity || null;
      if (identity === 'observe') {
        return { ...left, settlement: { ok: true, skipped: true, code: 'observerNoSettlement' } };
      }
      if (!battleSettlementService?.settleBattle) {
        return { ...left, settlement: { ok: false, code: 'battleSettlementUnavailable' } };
      }
      const session = left.session || {};
      // leaveBattle 的顶层返回没有 battleId，只有 session.battleId；漏取会导致
      // settleBattle 恒返回 battleIdRequired，战败/逃亡账落不了地。
      const battleId = left.battleId || session.battleId || null;
      const definition = scene.sceneBattleRuntime?.getDefinition?.(battleId)
        || scene.battleSession?.runtime?.getDefinition?.(battleId)
        || null;
      const playerFactionId = definition?.playerInterventionFactionId
        || scene.prisonerSystem?.config?.playerFactionId
        || 'yellow_turban';
      const createParams = definition?.createParams || {};
      const playerArmyDefinition = [createParams.attackerArmy, createParams.defenderArmy]
        .find(entry => entry && String(entry.factionId) === String(playerFactionId)) || null;
      // D21：支援（support）身份战果账只结算参战支援部队本身（session.armyId），
      // 不回落到战役定义军或玩家主军；会话未记录支援军团时跳过结算。
      let armyId = session.armyId || null;
      if (!armyId && identity === 'support') {
        return { ...left, settlement: { ok: true, skipped: true, code: 'supportArmyUnknown' } };
      }
      if (!armyId) {
        armyId = playerArmyDefinition?.id || scene.playerArmyId || null;
      }
      const army = armyId ? scene.armyOrderSystem?.getUnit?.(armyId) : null;
      const settlement = battleSettlementService.settleBattle({
        battleId,
        event: 'fled',
        army: army || undefined,
        armyId,
        initialManpower: army?.initialManpower ?? null,
        day: defaultGetDay()
      });
      if (settlement?.ok === true) {
        scene.commitArmyStateToFoodLedger?.(armyId);
        scene.syncFoodLedgerArmies?.();
        sync();
      }
      return { ...left, settlement };
    });
    register('battle.settle', payload => {
      const missing = guard(battleSettlementService, 'battleSettlementUnavailable');
      if (missing) return missing;
      const result = battleSettlementService.settleBattle(payload || {});
      if (result?.ok) sync();
      return result;
    });
    register('battle.supply.recover', payload => {
      const missing = guard(battleSettlementService, 'battleSettlementUnavailable');
      if (missing) return missing;
      const result = battleSettlementService.recoverSupply({
        cacheId: payload.cacheId ?? null,
        army: payload.army ?? null,
        armyId: payload.armyId ?? null
      });
      if (result?.ok) sync();
      return result;
    });
    register('battle.redeem', payload => {
      const missing = guard(battleSettlementService, 'battleSettlementUnavailable');
      if (missing) return missing;
      const result = battleSettlementService.redeem({
        army: payload.army ?? null,
        armyId: payload.armyId ?? null,
        heroId: payload.heroId ?? null,
        day: payload.day ?? null,
        force: payload.force === true
      });
      if (result?.ok) sync();
      return result;
    });

    // 俘虏：入账由战斗结算链内部调用；这些命令供军团面板/战果卡处理释放、杀俘与过夜招降。
    registerPrisonerAction('prisoner.release', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const result = prisonerSystem.release(payload || {});
      if (result?.ok) sync();
      return result;
    });
    registerPrisonerAction('prisoner.execute', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const result = prisonerSystem.execute(payload || {});
      if (result?.ok) sync();
      return result;
    });
    register('prisoner.overflow.resolve', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const result = prisonerSystem.resolveOverflow(payload || {});
      if (result?.ok) sync();
      return result;
    });
    register('prisoner.recruitOvernight', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const result = prisonerSystem.recruitOvernight(payload || {});
      if (result?.ok) {
        scene.companionSquadFlow?.requestPersist?.();
        sync();
      }
      return result;
    });
    registerPrisonerAction('prisoner.sendToPrison', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const armyResolution = resolvePlayerArmyForCommand(payload?.armyId);
      if (armyResolution.ok !== true) return armyResolution;
      const armyId = armyResolution.armyId;
      const pool = prisonerSystem.getPool?.(armyId) || null;
      const available = Math.max(0, Math.floor(Number(pool?.count) || 0));
      const poolHeroes = Array.isArray(pool?.heroes) ? pool.heroes.map(String) : [];
      const requestedCount = payload?.count != null
        ? Math.max(0, Math.floor(Number(payload.count) || 0))
        : available;
      const count = Math.min(available, requestedCount);
      // 整批押送时随军武将随队入狱；分批押送只移送普通俘虏。
      const heroIds = count >= available ? poolHeroes : [];
      if (count <= 0 && heroIds.length === 0) return { ok: false, code: 'noPrisoners' };
      const day = payload?.day != null
        ? Math.floor(Number(payload.day))
        : (Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1);
      let destinationCityId = payload?.cityId != null ? String(payload.cityId) : null;
      if (!destinationCityId) {
        destinationCityId = prisonerSystem.resolvePrisonCity?.({ armyId, day })?.cityId || null;
      }
      if (!destinationCityId) return { ok: false, code: 'prisonCityUnavailable' };
      // 归一节点 id / cityStates.id 两种键：城市服务存在时以其 id 为监狱池唯一键，
      // 避免同一座城产生两份 cityPrisons；显式指定目标必须属于押送方势力（禁止资敌）。
      const resolvedNodeId = scene.worldRouteLayer?.resolveTarget?.({ cityId: destinationCityId }) || null;
      const destinationNode = resolvedNodeId
        ? scene.worldRouteLayer?.getNode?.(resolvedNodeId) || null
        : (scene.worldRouteLayer?.getNode?.(destinationCityId) || null);
      const resolvedCityId = destinationNode?.ref?.id != null ? String(destinationNode.ref.id) : null;
      const cityState = cityAdministrationService?.getCity?.(destinationCityId)
        || (resolvedCityId ? cityAdministrationService?.getCity?.(resolvedCityId) : null);
      const ownerFactionId = scene.armyOrderSystem?.getUnit?.(armyId)?.factionId
        || prisonerSystem.getArmyContext?.({ armyId })?.factionId
        || null;
      if (cityState) {
        if (ownerFactionId != null && cityState.factionId != null
          && String(cityState.factionId) !== String(ownerFactionId)) {
          return {
            ok: false, code: 'prisonCityNotOwned', cityId: cityState.id,
            factionId: cityState.factionId, ownerFactionId
          };
        }
        destinationCityId = String(cityState.id);
      } else if (resolvedCityId) {
        destinationCityId = resolvedCityId;
      }
      // D18：押送目标城市必须能解析出路网节点才允许出发，否则禁止创建押送队
      // （不允许直线穿地形/跨日兜底到达）。
      const destinationNodeId = scene.armyOrderFlow?._resolveEscortDestinationNodeId?.(
        scene.worldRouteLayer,
        destinationCityId
      ) || null;
      if (!destinationNodeId) {
        return { ok: false, code: 'routeNodeRequired', cityId: destinationCityId };
      }
      const result = prisonerSystem.createEscort({
        ownerArmyId: armyId,
        originFactionId: pool?.originFactionId || null,
        count,
        heroIds,
        destinationCityId,
        day
      });
      if (result?.ok === true) sync();
      return result;
    });
    register('prisoner.cityInspect', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload?.cityId ?? null });
      if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      const cityId = payload?.cityId || visited.cityId;
      const prison = prisonerSystem.getCityPrison?.(cityId)
        || prisonerSystem.listCityPrisons?.().find(entry => visited.refs.includes(String(entry.cityId)))
        || null;
      const heroIds = prison?.heroes || [];
      return {
        ok: true,
        cityId: prison?.cityId || cityId,
        prison,
        heroes: heroIds.map(heroId => {
          const info = prisonerSystem.getHeroInfo?.({ heroId }) || {};
          const quote = prisonerSystem.getHeroRansom?.(heroId);
          return {
            heroId, name: info.name || heroId,
            ransom: quote?.amount ?? null,
            protected: info.protected === true,
            state: prisonerSystem.getHeroState?.(heroId) || null
          };
        }),
        targetArmies: (scene.armyOrderSystem?.listUnits?.() || [])
          .filter(unit => unit.kind === 'army' && unit.prisonerEscort !== true
            && String(unit.factionId) === String(prisonerSystem.config?.playerFactionId || 'yellow_turban'))
          .map(unit => ({ armyId: unit.id, morale: unit.morale, manpower: unit.manpower }))
      };
    });
    registerPrisonerAction('prisoner.cityRelease', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload?.cityId ?? null });
      if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      const result = prisonerSystem.releaseFromCity?.({ ...payload, cityId: payload.cityId || visited.cityId });
      if (result?.ok === true) sync();
      return result;
    });
    registerPrisonerAction('prisoner.cityExecute', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload?.cityId ?? null });
      if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      const result = prisonerSystem.executeFromCity?.({ ...payload, cityId: payload.cityId || visited.cityId });
      if (result?.ok === true) sync();
      return result;
    });
    registerPrisonerAction('prisoner.extractFromCity', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload?.cityId ?? null });
      if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      const armyResolution = resolvePlayerArmyForCommand(payload?.armyId);
      if (armyResolution.ok !== true) return armyResolution;
      const armyId = armyResolution.armyId;
      const cityId = payload?.cityId || visited.cityId;
      const result = prisonerSystem.extractFromCity({ ...payload, cityId, armyId });
      if (result?.ok === true) {
        scene.companionSquadFlow?.requestPersist?.();
        sync();
      }
      return result;
    });
    register('prisoner.settleAllPrisons', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      return prisonerSystem.settleAllPrisons({
        ...(payload || {}),
        playerFactionId: prisonerSystem.config?.playerFactionId || 'yellow_turban',
        resolvePlayerArmy: () => scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || null
      });
    });
    register('prisoner.heroRansomQuote', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      return prisonerSystem.getHeroRansom(payload?.heroId ?? null);
    });
    register('prisoner.heroRansomOffer', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      return prisonerSystem.offerHeroRansom(payload || {});
    });
    registerPrisonerAction('prisoner.heroRansomAccept', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      if (payload?.cityId != null) {
        const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload.cityId });
        if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      }
      const result = prisonerSystem.acceptHeroRansom(payload || {});
      if (result?.ok === true) sync();
      return result;
    });
    registerPrisonerAction('prisoner.heroRansom', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      if (payload?.cityId != null) {
        const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload.cityId });
        if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      }
      const result = prisonerSystem.ransomHero(payload || {});
      if (result?.ok) sync();
      return result;
    });
    registerPrisonerAction('prisoner.heroRecruit', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      if (payload?.cityId != null) {
        const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload.cityId });
        if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      }
      const armyResolution = resolvePlayerArmyForCommand(payload?.armyId);
      if (armyResolution.ok !== true) return armyResolution;
      const armyId = armyResolution.armyId;
      const result = prisonerSystem.recruitHero({ ...(payload || {}), armyId });
      if (result?.ok) sync();
      return result;
    });
    registerPrisonerAction('prisoner.heroExecute', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      if (payload?.cityId != null) {
        const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload.cityId });
        if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      }
      const result = prisonerSystem.executeHero(payload || {});
      if (result?.ok) sync();
      return result;
    });
    registerPrisonerAction('prisoner.heroRelease', payload => {
      const missing = guard(prisonerSystem, 'prisonerSystemUnavailable');
      if (missing) return missing;
      if (payload?.cityId != null) {
        const visited = scene.resolveVisitedPrisonCity?.({ cityId: payload.cityId });
        if (visited?.ok !== true) return visited || { ok: false, code: 'mustVisitPrisonCity' };
      }
      const result = prisonerSystem.releaseHero(payload || {});
      if (result?.ok) sync();
      return result;
    });

    // 7：军营粮草容器（容器注册表只在运行时可见，不写旧档 containerInventories 段）
    register('camp.register', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      if (payload?.campId == null) return { ok: false, code: 'campIdRequired' };
      const result = foodLedgerSystem.registerCamp({
        campId: payload.campId,
        level: payload.level ?? 1,
        stock: payload.stock ?? null
      });
      if (result?.ok !== false) {
        this.scene.syncCampContainers?.();
        sync();
      }
      return result;
    });
    register('camp.transfer', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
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
      if (result?.ok) sync();
      return result;
    });

    // ─── 模块 18：军功商店 / 兑换 / 战旗上交 ──────────────
    let meritCommandSeq = 0;
    const meritHandlers = new Map();
    const registerMeritCommand = (type, handler) => {
      meritHandlers.set(type, handler);
      register(type, handler);
    };
    scene.executeMilitaryMeritCommand = (type, payload = {}) => {
      const handler = meritHandlers.get(String(type || ''));
      if (!handler) return Promise.resolve({ ok: false, code: 'meritCommandUnavailable', type });
      try {
        return Promise.resolve(handler(payload || {}));
      } catch (error) {
        return Promise.resolve({ ok: false, code: 'meritCommandFailed', message: String(error?.message || error) });
      }
    };
    const nextMeritOperationId = (prefix, provided) => {
      if (provided != null && String(provided).trim() !== '') return String(provided);
      meritCommandSeq += 1;
      const nonce = String(scene.sceneRuntime?.bootNonce || scene.bootNonce || Date.now().toString(36));
      return `${prefix}:${nonce}:${meritCommandSeq}`;
    };
    const resolveMeritInventory = () => (
      scene.playerEntity?.getComponent?.('inventory')
      || scene.context?.player?.entity?.getComponent?.('inventory')
      || null
    );
    const resolveTrophySlot = (inventory, requestedIndex = null) => {
      const slots = Array.isArray(inventory?.slots) ? inventory.slots : [];
      const isTrophyItem = item => Boolean(item) && (
        String(item.definitionId || item.id || '') === 'item.main_banner_trophy'
        || item.militaryMerit === true
        || (Array.isArray(item.tags) && item.tags.includes('militaryMerit'))
      );
      let slotIndex = Number.isInteger(requestedIndex) ? Number(requestedIndex) : -1;
      if (slotIndex < 0 || !slots[slotIndex] || !isTrophyItem(slots[slotIndex].item)) {
        slotIndex = slots.findIndex(stack => isTrophyItem(stack?.item));
      }
      if (slotIndex < 0) return null;
      return { slotIndex, item: slots[slotIndex].item || {} };
    };
    registerMeritCommand('merit.shopView', payload => {
      const missing = guard(militaryMeritSystem, 'meritUnavailable');
      if (missing) return missing;
      return {
        ok: true,
        view: militaryMeritSystem.getShopView({
          campId: payload.campId ?? null,
          campLevel: payload.campLevel ?? null
        })
      };
    });
    registerMeritCommand('merit.purchase', payload => {
      const missing = guard(militaryMeritSystem, 'meritUnavailable');
      if (missing) return missing;
      const inventory = resolveMeritInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const purchaseOperationId = nextMeritOperationId('merit-buy', payload.operationId);
      const result = militaryMeritSystem.purchase({
        entryId: payload.entryId ?? null,
        source: payload.source ?? null,
        quantity: payload.quantity ?? 1,
        buyMax: payload.buyMax === true,
        campId: payload.campId ?? null,
        campLevel: payload.campLevel ?? null,
        operationId: purchaseOperationId,
        applyGrants: ({ entry, quantity, source, campId, operationId }) => this._applyMeritGrants({
          entry,
          quantity,
          source,
          campId,
          operationId: operationId || purchaseOperationId,
          inventory,
          foodLedgerSystem,
          scene
        })
      });
      if (result?.ok) sync();
      return result;
    });
    registerMeritCommand('merit.exchange', payload => {
      const missing = guard(militaryMeritSystem, 'meritUnavailable');
      if (missing) return missing;
      const inventory = resolveMeritInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const result = militaryMeritSystem.exchangeMerit({
        target: payload.target || 'copper',
        merit: payload.merit ?? payload.amount ?? 0,
        operationId: nextMeritOperationId('merit-exchange', payload.operationId),
        applyGrant: ({ target, amount }) => {
          const option = militaryMeritSystem.getExchangeOptions().find(entry => entry.key === target);
          const itemId = option?.itemId || 'currency.copper';
          if (typeof inventory.addLedger !== 'function') return { ok: false, code: 'inventoryUnavailable' };
          inventory.addLedger(itemId, Math.max(0, Math.floor(Number(amount) || 0)));
          return { ok: true, itemId };
        }
      });
      if (result?.ok) sync();
      return result;
    });
    registerMeritCommand('merit.turnInTrophy', payload => {
      const missing = guard(militaryMeritSystem, 'meritUnavailable');
      if (missing) return missing;
      const inventory = resolveMeritInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const resolved = resolveTrophySlot(inventory, payload.slotIndex);
      if (!resolved) return { ok: false, code: 'trophyNotFound' };
      const { slotIndex, item } = resolved;
      const instanceId = item.instanceId || `slot:${slotIndex}`;
      const result = militaryMeritSystem.turnInTrophy({
        itemInstanceId: instanceId,
        tier: payload.tier ?? item.bannerTier ?? null,
        customName: item.customName || item.name || null,
        operationId: nextMeritOperationId('merit-trophy', payload.operationId || `merit-turnin:${instanceId}`),
        day: payload.day ?? defaultGetDay(),
        applyRemove: () => {
          if (typeof inventory.removeFromSlot !== 'function') return false;
          return Boolean(inventory.removeFromSlot(slotIndex, 1));
        }
      });
      if (result?.ok && result.idempotent !== true) sync();
      return result;
    });
    registerMeritCommand('merit.sellTrophy', payload => {
      const missing = guard(militaryMeritSystem, 'meritUnavailable');
      if (missing) return missing;
      const inventory = resolveMeritInventory();
      if (!inventory) return { ok: false, code: 'inventoryUnavailable' };
      const resolved = resolveTrophySlot(inventory, payload.slotIndex);
      if (!resolved) return { ok: false, code: 'trophyNotFound' };
      const { slotIndex, item } = resolved;
      const instanceId = item.instanceId || `slot:${slotIndex}`;
      const result = militaryMeritSystem.sellTrophy({
        itemInstanceId: instanceId,
        tier: payload.tier ?? item.bannerTier ?? null,
        customName: item.customName || item.name || null,
        operationId: nextMeritOperationId('merit-sell-trophy', payload.operationId || `merit-sell-trophy:${instanceId}`),
        day: payload.day ?? defaultGetDay(),
        applySell: ({ value }) => {
          if (typeof inventory.removeFromSlot !== 'function' || typeof inventory.addLedger !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          const removed = inventory.removeFromSlot(slotIndex, 1);
          if (!removed) return { ok: false, code: 'trophyRemoveFailed' };
          inventory.addLedger('currency.copper', Math.max(0, Math.floor(Number(value) || 0)));
          return { ok: true };
        }
      });
      if (result?.ok && result.idempotent !== true) sync();
      return result;
    });
  }

  /**
   * 军功商品发放（模块 18）：在军功扣减前执行；任一失败回滚已发资源并返回错误。
   * 支持 grants: item（入背包/账本）、resource（入背包账本或营地仓）、soldier / horse（宿主生成钩子）。
   * 事务口径：先做全量静态预校验（类型/参数/定义/召唤类必须末位），再依次发放；
   * 营地库存 operationId 由外层操作幂等派生（不再使用 Date.now/随机值）。
   * @private
   */
  _applyMeritGrants({ entry = null, quantity = 1, campId = null, operationId = null, inventory = null, foodLedgerSystem = null, scene = null } = {}) {
    const grants = Array.isArray(entry?.grants) ? entry.grants : [];
    const rollbacks = [];
    const runRollbacks = () => {
      for (let index = rollbacks.length - 1; index >= 0; index -= 1) {
        try { rollbacks[index](); } catch (_error) { /* 回滚尽力而为 */ }
      }
    };
    // ── 静态预校验：任何副作用之前拦下非法 / 不支持 / 缺定义 / 顺序非法的 grant ──
    for (let index = 0; index < grants.length; index += 1) {
      const grant = grants[index];
      if (!grant || typeof grant !== 'object') return { ok: false, code: 'grantInvalid' };
      const type = String(grant.type || 'item');
      if (type !== 'resource' && type !== 'ledger' && type !== 'item' && type !== 'soldier' && type !== 'horse') {
        return { ok: false, code: 'grantUnsupported', grantType: type };
      }
      if ((type === 'soldier' || type === 'horse') && index !== grants.length - 1) {
        // 召唤类副作用不可逆（无通用回收接口）：只允许末位，避免后续 grant 失败留下已生成的兵/马
        return { ok: false, code: 'grantOrderInvalid', grantType: type };
      }
      if (type === 'resource' || type === 'ledger') {
        if (!String(grant.resource || grant.itemId || '')) return { ok: false, code: 'grantInvalid' };
        if (String(grant.deliverTo || '') === 'camp') {
          const targetCampId = grant.campId || campId || entry?.campId || scene?.campFoundation?.campId || null;
          if (!targetCampId || !foodLedgerSystem?.addCampStock) return { ok: false, code: 'campRequired' };
        }
        continue;
      }
      if (type === 'item') {
        const definitionId = String(grant.itemId || grant.definitionId || '');
        if (!definitionId) return { ok: false, code: 'grantInvalid' };
        const definition = scene?.gameLoader?.definitionRepository?.get?.('items', definitionId)
          || scene?.itemRuntimeFactory?.resolveDefinition?.(definitionId)
          || null;
        if (!definition) return { ok: false, code: 'grantDefinitionMissing', itemId: definitionId };
        continue;
      }
      if (type === 'soldier' && typeof scene?.militaryMeritGrantSoldier !== 'function') {
        return { ok: false, code: 'soldierGrantUnavailable' };
      }
      if (type === 'horse' && typeof scene?.militaryMeritGrantHorse !== 'function') {
        return { ok: false, code: 'horseGrantUnavailable' };
      }
    }
    const entryKey = String(entry?.entryId ?? entry?.id ?? 'entry');
    const opBase = operationId ? String(operationId) : `merit-grant:${entryKey}`;
    for (const grant of grants) {
      if (!grant || typeof grant !== 'object') return { ok: false, code: 'grantInvalid' };
      const type = String(grant.type || 'item');
      const perUnit = Math.max(1, Math.floor(Number(grant.quantity ?? grant.count ?? 1) || 1));
      const amount = perUnit * Math.max(1, Math.floor(Number(quantity) || 1));
      if (type === 'resource' || type === 'ledger') {
        const resource = String(grant.resource || grant.itemId || '');
        if (!resource) return { ok: false, code: 'grantInvalid' };
        const deliverTo = String(grant.deliverTo || '');
        if (deliverTo === 'camp') {
          const targetCampId = grant.campId || campId || entry?.campId || scene?.campFoundation?.campId || null;
          if (!targetCampId || !foodLedgerSystem?.addCampStock) {
            runRollbacks();
            return { ok: false, code: 'campRequired' };
          }
          const key = resource.replace(/^resource\./, '');
          const added = foodLedgerSystem.addCampStock({
            campId: targetCampId,
            entries: { [key]: amount },
            operationId: `${opBase}:camp:${key}:add`
          });
          if (added?.ok !== true) {
            runRollbacks();
            return { ok: false, code: added?.code || 'campGrantFailed' };
          }
          rollbacks.push(() => foodLedgerSystem.takeFromCamp?.({
            campId: targetCampId,
            entries: { [key]: amount },
            operationId: `${opBase}:camp:${key}:rollback`
          }));
          continue;
        }
        const itemId = resource.startsWith('resource.') || resource.startsWith('currency.')
          ? resource
          : `resource.${resource}`;
        if (typeof inventory.addLedger !== 'function') {
          runRollbacks();
          return { ok: false, code: 'inventoryUnavailable' };
        }
        inventory.addLedger(itemId, amount);
        rollbacks.push(() => inventory.removeLedger?.(itemId, amount));
        continue;
      }
      if (type === 'item') {
        const definitionId = String(grant.itemId || grant.definitionId || '');
        if (!definitionId) {
          runRollbacks();
          return { ok: false, code: 'grantInvalid' };
        }
        const definition = scene?.gameLoader?.definitionRepository?.get?.('items', definitionId)
          || scene?.itemRuntimeFactory?.resolveDefinition?.(definitionId)
          || null;
        if (!definition) {
          runRollbacks();
          return { ok: false, code: 'grantDefinitionMissing', itemId: definitionId };
        }
        if (String(definitionId).startsWith('resource.') || String(definitionId).startsWith('currency.') || definition.type === 'currency') {
          if (typeof inventory.addLedger !== 'function') {
            runRollbacks();
            return { ok: false, code: 'inventoryUnavailable' };
          }
          inventory.addLedger(definitionId, amount);
          rollbacks.push(() => inventory.removeLedger?.(definitionId, amount));
          continue;
        }
        if (typeof inventory.addItem !== 'function') {
          runRollbacks();
          return { ok: false, code: 'inventoryUnavailable' };
        }
        const added = inventory.addItem({ ...definition }, amount, { limitByCapacity: true });
        if (added < amount) {
          if (added > 0) inventory.removeItem?.(definition.id || definitionId, added);
          runRollbacks();
          return { ok: false, code: 'inventoryFull' };
        }
        const itemKey = definition.id || definitionId;
        rollbacks.push(() => inventory.removeItem?.(itemKey, amount));
        continue;
      }
      if (type === 'soldier') {
        const grantSoldier = scene?.militaryMeritGrantSoldier;
        if (typeof grantSoldier !== 'function') {
          runRollbacks();
          return { ok: false, code: 'soldierGrantUnavailable' };
        }
        for (let index = 0; index < amount; index += 1) {
          const spawned = grantSoldier({ entry, index });
          if (spawned?.ok !== true) {
            runRollbacks();
            return { ok: false, code: spawned?.code || 'soldierGrantFailed' };
          }
        }
        continue;
      }
      if (type === 'horse') {
        const grantHorse = scene?.militaryMeritGrantHorse;
        if (typeof grantHorse !== 'function') {
          runRollbacks();
          return { ok: false, code: 'horseGrantUnavailable' };
        }
        for (let index = 0; index < amount; index += 1) {
          const spawned = grantHorse({ entry, index, campId });
          if (spawned?.ok !== true) {
            runRollbacks();
            return { ok: false, code: spawned?.code || 'horseGrantFailed' };
          }
        }
        continue;
      }
      runRollbacks();
      return { ok: false, code: 'grantUnsupported', grantType: type };
    }
    return { ok: true };
  }

  /**
   * 押运到达检测（粮道三期 D，AFTER_SCENE 每帧）：MARCHING 押运队载具距目标仓
   * 48px 内 → 自动 unload target:'camp' 入仓；押运终结/载具丢失时清除登记。
   * @private
   */
  _updateConvoyMarch() {
    const scene = this.scene;
    const convoySystem = scene.convoySystem;
    const targets = this._convoyMarchTargets;
    if (!convoySystem || !targets || targets.size === 0) return;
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

  /**
   * 军营粮草容器同步：账本里的每个军营一个易失容器适配器。
   * 幂等复用已建适配器；容器注册表可能晚于装配创建，因此每次同步都尝试登记。
   * @private
   */
  _syncCampContainers(foodLedgerSystem) {
    if (!foodLedgerSystem || !this._campContainers) return this._campContainers || new Map();
    const registry = this.scene.context?.services?.containerInventories;
    for (const camp of foodLedgerSystem.camps.values()) {
      const id = `camp:${camp.campId}`;
      let adapter = this._campContainers.get(id);
      if (!adapter) {
        adapter = new CampStockContainerAdapter({
          foodLedger: foodLedgerSystem,
          campId: camp.campId,
          nonce: this._campNonce,
          // M6：木料/铁料走玩家背包存取——需要背包事务服务
          inventoryTransactions: this.scene.inventoryTransactions || null
        });
        this._campContainers.set(id, adapter);
      }
      registry?.registerVolatile?.(id, adapter);
    }
    return this._campContainers;
  }

  /** 军需四本账 → 黑板 warState.logistics（checkpoint.warState 的正式落点）。 */
  _syncWarLogisticsState(services = {}) {
    const blackboard = this.scene.gameLoader?.blackboard;
    if (!blackboard) return false;
    const prisoners = services.prisoners || this.scene.prisonerSystem || null;
    const written = writeWarLogistics(blackboard, createWarLogisticsSnapshot({
      foodLedger: services.foodLedger || null,
      militaryMerit: services.militaryMerit || this.scene.militaryMeritSystem || null,
      cityAdmin: services.cityAdmin || null,
      battleSettlement: services.battleSettlement || null,
      reputation: services.reputation || null,
      prisoners
    }));
    if (prisoners?.heroStates) {
      const heroStates = Object.fromEntries(prisoners.heroStates.entries());
      blackboard.set?.('heroStates', heroStates);
      this.scene.publishApplicationEvent?.('hero.statesChanged', { heroStates });
    }
    return written;
  }

  /**
   * 军需快照 provider：快照时镜像到 `warState.logistics`（随 checkpoint.warState 落盘），
   * 恢复时优先读黑板；旧档缺该段 → 空态放行，不拒档。
   * @private
   */
  _registerWarLogisticsSnapshot(foodLedgerSystem, services = {}) {
    const scene = this.scene;
    const all = {
      foodLedger: foodLedgerSystem,
      militaryMerit: services.militaryMeritSystem || this.scene.militaryMeritSystem || null,
      cityAdmin: services.cityAdministrationService || null,
      battleSettlement: services.battleSettlementService || null,
      reputation: services.reputationSystem || null,
      prisoners: services.prisonerSystem || null
    };
    // 装配完成即回灌：覆盖「读档后场景重建、服务是新建实例」的路径。
    const existing = readWarLogistics(scene.gameLoader?.blackboard);
    if (existing) applyWarLogisticsSnapshot(existing, all);
    scene.syncCampContainers?.();
    // P0 兵力统一：账本恢复后立即把 manpower 回写 armyStates，无需等第一次日结。
    scene.syncFoodLedgerArmies?.();

    scene.syncWarLogisticsState = () => this._syncWarLogisticsState(all);
    scene.sceneRuntime.registerSnapshotProvider('gameplay.warLogistics', {
      required: false,
      snapshot: () => {
        // 保存当前场景已生成降将的装备/技能；切场景时旧实体销毁前也由场景收集一次。
        const prisonerSystem = all.prisoners;
        if (prisonerSystem?.saveHeroLoadout) {
          for (const entity of scene.entityStore?.all || []) {
            const heroId = entity?.recruitedHeroId || null;
            if (!heroId) continue;
            const equipment = entity.getComponent?.('equipment');
            const combat = entity.getComponent?.('combat');
            if (!equipment) continue;
            prisonerSystem.saveHeroLoadout(heroId, {
              equipment: typeof equipment.exportEquipment === 'function'
                ? equipment.exportEquipment()
                : (typeof equipment.exportRuntimeState === 'function'
                  ? equipment.exportRuntimeState()
                  : { ...(equipment.slots || {}) }),
              skillLoadout: Array.isArray(combat?.skillLoadout) ? [...combat.skillLoadout] : undefined
            });
          }
        }
        const snapshot = createWarLogisticsSnapshot(all);
        // 与 game 快照同点采集：先镜像，保证 checkpoint.warState 始终是最新值。
        writeWarLogistics(scene.gameLoader?.blackboard, snapshot);
        return snapshot;
      },
      validate: data => ({ ok: true, data }),
      restore: data => {
        const fromWarState = readWarLogistics(scene.gameLoader?.blackboard);
        const payload = fromWarState || (data && typeof data === 'object' ? data : null);
        const result = applyWarLogisticsSnapshot(payload, all);
        if (payload) writeWarLogistics(scene.gameLoader?.blackboard, payload);
        scene.syncCampContainers?.();
        scene.syncFoodLedgerArmies?.();
        return { ok: true, ...result };
      }
    });
  }

  /**
   * 3A 补位实体重生成适配器：随行成员实体被清理后，按首次登记时缓存的蓝图
   * （enemies 定义 id + 阵营 + 编组）经 EntityFactory 重建友军实体。
   * 定义/工厂缺失时返回 null（领域层保留待补位并记账，不抛错）。
   * @private
   */
  /** 注册/恢复老巢守军；重建时若已被战损清零则补满，剿灭期不注册。 */
  _spawnBanditLairGarrisons(system, armyOrderSystem, layer) {
    if (!system || !armyOrderSystem) return;
    const day = system.getDay();
    for (const definition of system.listDefinitions()) {
      const lairId = String(definition.id);
      if (!system.isActive(lairId, day)) continue;
      const existing = armyOrderSystem.getUnit?.(lairId);
      const manpower = Math.max(1, Math.floor(Number(definition.garrisonManpower) || 80));
      if (existing) {
        existing.factionId = definition.factionId || system.config.factionId;
        existing.banditLairId = lairId;
        existing.kind = 'banditLair';
        continue;
      }
      const node = layer?.getNode?.(lairId) || null;
      armyOrderSystem.registerUnit({
        id: lairId,
        kind: 'banditLair',
        factionId: definition.factionId || system.config.factionId,
        position: definition.position || node?.position || { x: 0, y: 0 },
        roster: { count: manpower },
        manpower,
        initialManpower: manpower,
        morale: Math.max(20, Math.floor(Number(definition.morale) || 70)),
        commanderHeroId: definition.leaderHeroId || null,
        banditLairId: lairId
      });
    }
  }

  /** 日切：老巢重建补守军，并按间隔向最近的玩家/运输军团派出劫掠队。 */
  _settleBanditLairsIfNeeded() {
    const system = this.scene.banditLairSystem;
    const armyOrderSystem = this.scene.armyOrderSystem;
    if (!system || !armyOrderSystem) return;
    const day = system.getDay();
    if (this._banditLairDay == null) {
      this._banditLairDay = day;
      return;
    }
    if (day <= this._banditLairDay) return;
    this._banditLairDay = day;
    const settled = system.settleDay({ day });
    if (settled.rebuilt.length > 0) {
      for (const rebuilt of settled.rebuilt) armyOrderSystem.disbandUnit?.(rebuilt.lairId);
      this._spawnBanditLairGarrisons(system, armyOrderSystem, this.scene.worldRouteLayer);
      this.scene.worldRouteLayer?.invalidate?.('banditLairRebuilt');
    }
    for (const definition of system.listDefinitions()) {
      const lairId = definition.id;
      if (!system.isActive(lairId, day)) continue;
      const activeRaids = armyOrderSystem.listUnits().filter(unit =>
        unit?.banditRaid === true && unit?.banditLairId === lairId
        && unit.order?.state === 'executing' && !this._isArmyDefeated(unit)).length;
      if (system.canSpawnRaid(lairId, { day, activeRaids }).ok !== true) continue;
      const target = this._selectBanditRaidTarget(definition);
      if (!target?.nodeId) continue;
      const created = system.createRaid({
        lairId,
        targetNodeId: target.nodeId,
        targetPosition: target.position,
        day
      });
      if (created?.ok !== true) continue;
      const raid = created.raid;
      const registered = armyOrderSystem.registerUnit({
        id: raid.raidId,
        kind: 'army',
        factionId: definition.factionId || system.config.factionId,
        position: definition.position || target.position || { x: 0, y: 0 },
        roster: { count: raid.manpower },
        manpower: raid.manpower,
        initialManpower: raid.manpower,
        morale: 70,
        banditLairId: lairId,
        banditRaid: true,
        raidTargetNodeId: target.nodeId || null
      });
      if (registered?.ok === false) continue;
      const orderTarget = target.nodeId ? { nodeId: target.nodeId } : { position: target.position };
      const issued = armyOrderSystem.issueOrder({
        unitId: raid.raidId,
        order: 'attack',
        target: orderTarget,
        issuedDay: day
      });
      if (issued?.ok !== true) {
        // 无路径/无目标时不保留一股永远不动的“劫掠队”，并允许次日重新选择。
        armyOrderSystem.disbandUnit?.(raid.raidId);
        system.resolveRaidDefeated?.({ armyId: raid.raidId, day, escaped: true });
      }
    }
    this.scene.syncWarLogisticsState?.();
  }

  _isArmyDefeated(unit) {
    return unit?.manpower != null && Number(unit.manpower) <= 0;
  }

  /** 选择最近的非盗匪军团；优先运输中/玩家直属，避免老巢互相攻击。 */
  _selectBanditRaidTarget(definition) {
    const system = this.scene.armyOrderSystem;
    const origin = definition.position || this.scene.worldRouteLayer?.getNode?.(definition.id)?.position;
    if (!system || !origin) return null;
    const playerArmyId = this.scene.playerArmyId || null;
    const candidates = system.listUnits().filter(unit => {
      if (!unit || this._isArmyDefeated(unit)) return false;
      if (['bandit', 'banditLair'].includes(String(unit.factionId))) return false;
      if (unit.kind === 'city' || unit.kind === 'pass' || unit.kind === 'banditLair') return false;
      return unit.position && Number.isFinite(Number(unit.position.x));
    }).map(unit => ({
      unit,
      distance: Math.hypot(Number(unit.position.x) - Number(origin.x), Number(unit.position.y) - Number(origin.y))
        * (String(unit.id) === String(playerArmyId) || unit.order?.type === 'transport' ? 0.8 : 1)
    })).sort((a, b) => a.distance - b.distance);
    const nearest = candidates[0]?.unit || null;
    if (!nearest) return null;
    const node = this.scene.worldRouteLayer?.findNearestNode?.(nearest.position, { maxDistance: 320 })?.nodeId || null;
    if (!node) return null;
    // 路径层只接受逻辑节点目标；第一期不支持对移动中军团做无节点追击。
    const path = this.scene.worldRouteLayer?.shortestPath?.(definition.id, node) || null;
    if (path?.ok === false) return null;
    return { unitId: nearest.id, nodeId: node, position: { ...nearest.position } };
  }

  /** 劫掠成功：从败方军团粮账扣粮，实际抢到的数量计入老巢宝藏。 */
  _onBanditRaidResolved({ raidId, lairId, winnerArmyId, loserArmyId, outcome, day } = {}) {
    const system = this.scene.banditLairSystem;
    const armyOrderSystem = this.scene.armyOrderSystem;
    if (!system || !raidId) return { ok: false, code: 'raidUnavailable' };
    if (outcome === 'defeated') {
      const result = system.resolveRaidDefeated({ armyId: raidId, day });
      const prisoners = this.scene.prisonerSystem;
      const rescued = prisoners?.rescuePool?.({
        armyId: raidId, winnerArmyId, day
      });
      if (lairId && (rescued?.ok !== true || Number(rescued.remaining) > 0)) {
        prisoners?.mergePrisonPools?.({ fromArmyId: raidId, toArmyId: lairId });
      }
      armyOrderSystem?.disbandUnit?.(raidId);
      this.scene.syncWarLogisticsState?.();
      return { ...result, rescued };
    }
    const ledger = this.scene.foodLedgerSystem;
    const target = loserArmyId ? ledger?.getArmy?.(loserArmyId) : null;
    const availableFood = Math.max(0, Number(target?.supply?.food) || 0);
    const settled = system.resolveRaidSuccess({ armyId: raidId, availableFood, day });
    if (settled?.ok === true && settled.stolenFood > 0 && target) {
      const consumed = ledger.consume({
        armyId: loserArmyId,
        entries: { 'resource.food': settled.stolenFood },
        operationId: `banditRaid:${raidId}:${day}`
      });
      if (consumed?.ok === false) {
        console.warn('[BanditLair] 劫掠军粮扣除失败', { raidId, loserArmyId, consumed });
      }
      this.scene.commitArmyStateToFoodLedger?.(loserArmyId);
      this.scene.syncFoodLedgerArmies?.();
    }
    // 劫掠成功：被俘人员随队回老巢，不能因劫掠队解散而变成无主池。
    this.scene.prisonerSystem?.mergePrisonPools?.({ fromArmyId: raidId, toArmyId: lairId });
    armyOrderSystem?.disbandUnit?.(raidId);
    this.scene.syncWarLogisticsState?.();
    return settled;
  }

  /** 剿灭：清掉守军/在外劫掠队，发一次性宝藏，7 日后由日切重建。 */
  _onBanditLairCleared({ lairId, armyId, day } = {}) {
    const system = this.scene.banditLairSystem;
    if (!system || !lairId) return { ok: false, code: 'lairUnavailable' };
    if (!system.definitions?.has?.(String(lairId))) {
      return { ok: true, skipped: true, code: 'notBanditLair', lairId };
    }
    const result = system.clearLair({ lairId, armyId, day });
    if (result?.ok !== true || result.idempotent === true) return result;
    const armyOrderSystem = this.scene.armyOrderSystem;
    const rescued = this.scene.prisonerSystem?.rescuePool?.({
      armyId: lairId, winnerArmyId: armyId, day
    });
    if (rescued?.ok === false) {
      console.warn('[BanditLair] 老巢俘虏营救未完成，保留俘虏池', { lairId, rescued });
    }
    for (const unit of armyOrderSystem?.listUnits?.() || []) {
      if (unit?.banditLairId === lairId) armyOrderSystem.disbandUnit?.(unit.id);
    }
    const reward = result.reward || {};
    const isPlayerWinner = String(armyId) === String(this.scene.playerArmyId);
    const inventory = isPlayerWinner
      ? this.scene.teamBagFlow?.bag?.()
        || this.scene.playerEntity?.getComponent?.('inventory')
        || this._resolveInventory(armyId)
      : null;
    const unresolvedItems = [];
    const overflowItems = [];
    const grantedFood = Math.max(0, Number(reward.food) || 0)
      + Math.max(0, Number(reward.recoveredStolenFood) || 0);
    if (inventory) {
      if (reward.copper > 0) inventory.addLedger('currency.copper', reward.copper);
      if (grantedFood > 0) inventory.addLedger('resource.food', grantedFood);
      for (const entry of reward.items || []) {
        const quantity = Math.max(1, Number(entry.quantity) || 1);
        const definition = this.scene.gameLoader?.definitionRepository?.get?.('items', entry.itemId)
          || this.scene.itemRuntimeFactory?.resolveDefinition?.(entry.itemId)
          || null;
        if (!definition) {
          unresolvedItems.push({ itemId: entry.itemId, quantity, code: 'definitionMissing' });
          continue;
        }
        // 资源/货币走无格账本；装备与可堆叠实物走背包。
        if (String(entry.itemId).startsWith('resource.') || String(entry.itemId).startsWith('currency.')) {
          inventory.addLedger(entry.itemId, quantity);
          continue;
        }
        const added = typeof inventory.addItem === 'function'
          ? inventory.addItem({ ...definition }, quantity)
          : 0;
        if (added < quantity) overflowItems.push({ itemId: entry.itemId, quantity: quantity - added });
      }
    } else {
      // AI 军方剿灭：宝藏折入该军团粮账/城市资源由既有后勤后续处理；禁止凭空发玩家背包。
      const ledgerArmy = this.scene.foodLedgerSystem?.getArmy?.(armyId);
      if (ledgerArmy && grantedFood > 0) {
        this.scene.foodLedgerSystem.registerArmy({
          ...ledgerArmy,
          supply: { ...(ledgerArmy.supply || {}), food: Number(ledgerArmy.supply?.food || 0) + grantedFood }
        });
      }
    }
    this.scene.worldRouteLayer?.invalidate?.('banditLairCleared');
    this.scene.publishApplicationEvent?.('banditLair.reward', {
      lairId, armyId, day, reward: { ...reward, grantedFood }, deliveredToPlayer: Boolean(inventory),
      unresolvedItems, overflowItems
    });
    if (unresolvedItems.length > 0 || overflowItems.length > 0) {
      console.warn('[BanditLair] 部分剿灭奖励未入包，请处理背包/物品定义', {
        lairId, unresolvedItems, overflowItems
      });
    }
    this.scene.syncWarLogisticsState?.();
    return result;
  }

  /**
   * 生成一小队敌视所有阵营的盗匪（野外释放俘虏 / 押送队被击溃四散共用）。
   * 无实体工厂（大地图纯数据/无场景）时返回 spawned:0 与明确 code。
   * @private
   */
  _spawnBanditSquad({ anchor = null, count = 1, prefix = 'bandit' } = {}) {
    const scene = this.scene;
    const factory = scene.entityFactory;
    const definition = scene.gameLoader?.getRegistry?.('enemies')?.get?.('enemy.s01_bandit');
    if (!factory || typeof factory.createEnemy !== 'function' || !definition) {
      return { ok: true, spawned: 0, code: 'fieldSpawnUnavailable' };
    }
    const origin = anchor || scene.playerEntity?.getComponent?.('transform')?.position || { x: 0, y: 0 };
    const spawnCount = Math.max(1, Math.min(12, Math.ceil(Math.max(1, Number(count) || 1) / 10)));
    let spawned = 0;
    for (let index = 0; index < spawnCount; index += 1) {
      const unitId = `prisoner.${prefix}.${Date.now()}.${index}`;
      const entity = factory.createEnemy({
        ...JSON.parse(JSON.stringify(definition)),
        id: unitId,
        contentId: definition.id,
        templateId: definition.templateId || definition.id,
        position: { x: origin.x + 40 + index * 18, y: origin.y + 30 + (index % 3) * 16 },
        faction: 'bandit'
      });
      if (!entity) continue;
      entity.faction = 'bandit';
      entity.factionId = 'bandit';
      if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(entity);
      else scene.entityStore?.add?.(entity);
      scene.aiSystem?.activateAI?.(entity, definition.aiType || 'aggressive');
      spawned += 1;
    }
    return { ok: true, spawned };
  }

  /** 为招降武将寻找关卡敌人定义；只认显式 heroId/leaderHeroId，禁止按名字猜测。 */
  _resolveHeroEnemyDefinition(heroId) {
    const scene = this.scene;
    const hero = scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) || null;
    const enemies = scene.gameLoader?.getRegistry?.('enemies')?.all?.() || [];
    const definition = enemies.find(entry => entry
      && (entry.heroId === heroId || entry.leaderHeroId === heroId)) || null;
    return { hero, definition };
  }

  /**
   * 招降武将场景登场：hero.* 自身就是完整角色蓝图（六维/技能/立绘/装备），
   * enemies 仅提供可选的关卡 AI/攻击动作/掉落覆盖。无敌人蓝图也可生成。
   */
  _spawnRecruitedHero({ heroId = null, placementId = null, position = null } = {}) {
    const scene = this.scene;
    const id = heroId != null ? String(heroId) : '';
    if (!id) return { ok: false, code: 'heroIdRequired' };
    const pid = placementId || `S02-hero-recruit-${id}`;
    const existing = (scene.entityStore?.all || []).find(entity => entity?.placementId === pid) || null;
    if (existing) return { ok: true, spawned: false, idempotent: true, entityId: existing.id };
    const factory = scene.entityFactory;
    if (!factory || typeof factory.createEnemy !== 'function') {
      return { ok: false, code: 'heroSpawnUnavailable' };
    }
    const { hero, definition } = this._resolveHeroEnemyDefinition(id);
    if (!hero) return { ok: false, code: 'heroDefinitionMissing', heroId: id };
    const base = definition
      ? JSON.parse(JSON.stringify(definition))
      : {
        id,
        name: hero.name,
        level: hero.level,
        aiType: 'defensive',
        sprite: { width: 72, height: 72, isStatic: true },
        stats: { maxHp: 120, attack: 10, defense: 4, speed: 90 }
      };
    const data = mergeHeroCharacterDefinition(base, hero);
    const unitClass = resolveHeroUnitClass(hero, scene.gameLoader?.getRegistry?.('unitTypes'));
    if (unitClass) data.unitClass = unitClass;
    const anchor = position
      || scene.playerEntity?.getComponent?.('transform')?.position
      || { x: 0, y: 0 };
    const entity = factory.createEnemy({
      ...data,
      id: `recruited.${id}`,
      contentId: definition?.id || id,
      templateId: definition?.templateId || definition?.id || id,
      position: { x: anchor.x + 30, y: anchor.y + 20 },
      faction: 'ally'
    });
    if (!entity) return { ok: false, code: 'heroSpawnFailed', heroId: id };
    applyHeroCharacterComponents(entity, hero, {
      resolveItemDefinition: itemId => scene.itemRuntimeFactory?.resolveDefinition?.(itemId)
        || scene.gameLoader?.definitionRepository?.get?.('items', itemId)
        || scene.gameLoader?.definitionRepository?.get?.('equipment', itemId)
        || null,
      skillRegistry: scene.gameLoader?.skillRegistry || scene.gameLoader?.getRegistry?.('skills') || null
    });
    const savedLoadout = scene.prisonerSystem?.getHeroLoadout?.(id) || null;
    entity.faction = 'ally';
    entity.factionId = null;
    entity.heroId = id;
    entity.placementId = pid;
    entity.recruitedHeroId = id;
    entity.name = hero.name || entity.name || '降将';
    if (!entity.getComponent?.('equipment')) {
      entity.addComponent?.(new EquipmentComponent({ equipment: {} }));
    }
    if (savedLoadout?.equipment) {
      const restored = restoreHeroEquipment(entity, savedLoadout.equipment, {
        equipmentSystem: scene.equipmentSystem || null,
        resolveItemDefinition: itemId => scene.itemRuntimeFactory?.resolveDefinition?.(itemId)
          || scene.gameLoader?.definitionRepository?.get?.('items', itemId)
          || scene.gameLoader?.definitionRepository?.get?.('equipment', itemId)
          || null
      });
      if (restored?.ok !== true) {
        console.warn(`[Prisoner] 降将装备恢复失败 ${id}: ${restored?.code || 'unknown'}`);
      }
    }
    const combat = entity.getComponent?.('combat') || null;
    if (Array.isArray(savedLoadout?.skillLoadout) && combat) {
      combat.skillLoadout = [...savedLoadout.skillLoadout];
    }
    entity.addComponent?.(new SquadMemberComponent({
      armyId: scene.playerArmyId || companionSystem?.getArmyId?.() || 'army.default',
      formationIndex: 90,
      unitClass: entity.unitClass || ''
    }));
    entity.addComponent?.(new CommandStateComponent({ stance: 'hold' }));
    if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(entity);
    else scene.entityStore?.add?.(entity);
    scene.armyCommandFlow?.system?.registerUnit?.(entity, {
      armyId: scene.playerArmyId || companionSystem?.getArmyId?.() || 'army.default',
      formationIndex: 90,
      unitClass: entity.unitClass || ''
    });
    scene.s02ArmyRescueFlow?._ensureGeneralLoadout?.(entity);
    return { ok: true, spawned: true, entityId: entity.id, heroId: id };
  }

  /**
   * 杀俘/处斩「恐惧」：降低施刑军团附近敌方军团的士气（限半径内、非押送队、非本方）。
   * 与城市民心惩罚共用入口；缺省半径 300，可通过 prisonerConfig.terrorRadius 配置。
   * @private
   */
  /**
   * D15：AI 监狱月度对玩家被俘武将的赎金询问弹窗（类似随机商人）。
   * 复用 irreversibleChoiceView；弹窗快照带 heroRansomOffer 标记，命令由
   * SanguoSceneCommandFlow.handleIrreversibleChoice 分支处理（支付赎金/暂不处理）。
   * 无弹窗视图的场景降级为屏幕提示，不阻塞月度循环。
   */
  _openHeroRansomOfferPopup(offer = {}) {
    const scene = this.scene;
    const view = scene.irreversibleChoiceView;
    const hero = scene.gameLoader?.getRegistry?.('heroes')?.get?.(offer.heroId) || null;
    const name = hero?.name || offer.heroId || '';
    if (!view || view.visible) {
      scene._showScreenTip?.(
        `${name} 被囚于敌方城市监狱，本月可支付赎金 ${offer.amount} 铜钱赎回（军团面板-俘虏页）。`,
        { title: '武将赎金' }
      );
      return false;
    }
    view.open({
      title: '武将赎金',
      description: `${name} 被囚于敌方城市监狱。敌方势力开价 ${offer.amount} 铜钱，本月内可赎回。`,
      warning: '暂不处理则武将继续被关押，下月会再次询问。',
      allowCancel: true,
      selectedId: 'ransom',
      heroRansomOffer: {
        heroId: offer.heroId || null,
        amount: offer.amount || 0,
        cityId: offer.cityId || null
      },
      choices: [
        {
          id: 'ransom',
          label: `支付赎金（${offer.amount} 铜钱）`,
          consequences: ['支付赎金后武将立即归队']
        },
        { id: 'later', label: '暂不处理', consequences: ['武将继续被关押', '下月再次询问'] }
      ]
    });
    return true;
  }

  _applyTerrorToNearbyArmies({ armyId = null, targetFactionId = null, penalty = 0, radius = 300 } = {}) {
    const armyOrderSystem = this.scene.armyOrderSystem;
    const caster = armyOrderSystem?.getUnit?.(armyId) || null;
    const amount = Math.max(0, Number(penalty) || 0);
    if (!caster || amount <= 0) return { ok: true, affected: [] };
    const origin = caster.position || null;
    if (!origin) return { ok: true, affected: [] };
    const affected = [];
    for (const unit of armyOrderSystem.listUnits?.() || []) {
      if (!unit || unit.id === armyId || unit.kind !== 'army' || unit.prisonerEscort === true) continue;
      if (String(unit.factionId || '') === String(caster.factionId || '')) continue;
      if (targetFactionId && String(unit.factionId || '') !== String(targetFactionId)) continue;
      const pos = unit.position || null;
      if (!pos) continue;
      const distance = Math.hypot(Number(pos.x) - Number(origin.x), Number(pos.y) - Number(origin.y));
      if (!Number.isFinite(distance) || distance > radius) continue;
      const before = Math.max(0, Number(unit.morale) || 0);
      const next = Math.max(0, before - amount);
      armyOrderSystem.registerUnit({ id: unit.id, morale: next });
      unit.morale = next;
      affected.push({ armyId: unit.id, before, after: next });
    }
    return { ok: true, affected };
  }

  _spawnCompanionMember({ unitId, blueprint, position } = {}) {
    const scene = this.scene;
    if (!unitId) return null;
    const definition = blueprint?.definitionId
      ? scene.gameLoader?.getRegistry?.('enemies')?.get?.(blueprint.definitionId)
      : null;
    const factory = scene.entityFactory;
    if (!definition || typeof factory?.createEnemy !== 'function') return null;
    const entity = factory.createEnemy({
      ...JSON.parse(JSON.stringify(definition)),
      id: unitId,
      contentId: definition.id,
      templateId: definition.templateId || definition.id,
      position: position ? { x: position.x, y: position.y } : { x: 0, y: 0 },
      faction: blueprint.faction || 'ally'
    });
    if (!entity) return null;
    entity.faction = blueprint.faction || 'ally';
    entity.addComponent?.(new SquadMemberComponent({
      armyId: blueprint.squadMember?.armyId || scene.playerArmyId || 'army.default',
      formationIndex: blueprint.squadMember?.formationIndex ?? 0,
      unitClass: blueprint.squadMember?.unitClass || ''
    }));
    entity.addComponent?.(new CommandStateComponent({ stance: 'assault' }));
    if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(entity);
    else scene.entityStore?.add?.(entity);
    return entity;
  }

  /**
   * 载具落点校验适配器（模块 3 §6.1）：复用移动系统的地形可通行判定
   * （map bounds / 楼层碰撞 / walkable shape，与跳跃落点修复同源）。
   * 无移动系统（纯测试/无地形场景）时原样放行。
   * @private
   */
  _resolveVehicleSpawnPosition(candidate, radius) {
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
   * @private
   */
  _spawnConvoyVehicle({ definitionId, position, convoyId } = {}) {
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

  /**
   * 背包容器解析（供配给/押运命令使用，与 initialize 内的同款解析保持一致）。
   * @private
   */
  _resolveInventory(id) {
    const scene = this.scene;
    if (!id) return null;
    const containerInventory = scene.context?.services?.containerInventories?.resolve?.(id);
    if (containerInventory) return containerInventory;
    for (const player of new Set([scene.playerEntity, scene.context?.player?.entity].filter(Boolean))) {
      if (id === `${player.id}:inventory` || id === player.id) {
        return player.getComponent?.('inventory') || null;
      }
    }
    const suffix = id.endsWith(':cargo') ? 'cargo' : (id.endsWith(':inventory') ? 'inventory' : null);
    const entityId = suffix ? id.slice(0, -(suffix.length + 1)) : id;
    const entity = scene.entityStore?.all?.find?.(item => item?.id === entityId)
      || [scene.playerEntity, scene.context?.player?.entity]
        .find(candidate => candidate?.id === entityId) || null;
    return entity?.getComponent?.(suffix || 'inventory') || null;
  }
}

export default SceneGameplaySystemAssembler;