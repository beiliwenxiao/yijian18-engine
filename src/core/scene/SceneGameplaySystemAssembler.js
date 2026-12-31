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
import { SceneBanditLairFlow } from './SceneBanditLairFlow.js';
import { SceneMilitaryMeritFlow } from './SceneMilitaryMeritFlow.js';
import { SceneConvoyFlow } from './SceneConvoyFlow.js';
import { SceneCampLogisticsFlow } from './SceneCampLogisticsFlow.js';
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
  createCityWarAdapters,
  evaluateStarvedOrderGate
} from './WarLogisticsAdapters.js';
import {
  createWarLogisticsSnapshot,
  applyWarLogisticsSnapshot,
  readWarLogistics,
  writeWarLogistics
} from './WarLogisticsSnapshot.js';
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
import { configureCoreProgression } from './assembly/coreProgressionAssembly.js';
import { configureSupplyAndConvoy } from './assembly/supplyConvoyAssembly.js';
import { configureCompanionAndHeroControl } from './assembly/companionControlAssembly.js';
import { configureWarLogistics } from './assembly/warLogisticsAssembly.js';
import { configureCityAndSettlement } from './assembly/citySettlementAssembly.js';
import { configureNarrativeSupplyAndTime } from './assembly/narrativeSupplyAssembly.js';
import { configurePrisonerModule } from './assembly/prisonerAssembly.js';
import { configureBattleEntryAndMerit } from './assembly/battleEntryMeritAssembly.js';
import { configureCityInteractionCallbacks } from './assembly/cityInteractionAssembly.js';
import { configureDownedDropAndVehicles } from './assembly/downedDropVehicleAssembly.js';
import { buildAssemblyResult } from './assembly/projectionSnapshotAssembly.js';
import { createProductionSnapshotProvider } from './assembly/productionSnapshotProvider.js';

/**
 * 生产系统场景快照 provider（`gameplay.production`）。
 *
 * - `required:false`：旧档没有这一段时 SnapshotManager 直接放行，不拒档。
 * - 读档语义：`deserialize` 只重建 pending/operations（工单进度、预扣材料凭证、工位占用），
 *   **不重放扣料事务**；成品入库仍由场景在 `productionReady` 后经 `craft.production.*`
 *   提交，`commitOutput` 会删掉 pending，因此同一工单不会被重复结算。
 * - 段存在但内容不可用时告警并跳过，避免一条脏数据把整档拒掉。
 */
export { createProductionSnapshotProvider } from './assembly/productionSnapshotProvider.js';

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
    // 盗匪老巢/劫掠/野外盗匪小队业务流（B3-10 从本装配器拆出）
    this._banditLairFlow = new SceneBanditLairFlow(scene, {
      resolveInventory: id => this._resolveInventory(id)
    });
    // 押运队业务流（B3-10 从本装配器拆出）：命令/闭环/到达检测/载具生成回调
    this._convoyFlow = new SceneConvoyFlow(scene, {
      resolveInventory: id => this._resolveInventory(id),
      register: (type, handler) => this._registerSceneCommand(type, {
        execute: command => handler(command?.payload || {})
      })
    });
    // 军营容器与 camp.* 命令业务流（B3-10 拆出；粮账就绪后于 logistics 段创建）
    this._campLogisticsFlow = null;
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
    // 战斗掉落贴图懒加载预热（运行时不经 PlacementSpawner 预载，武器/装备 imageId 首次掉落需主动拉取）
    const dropImageRequested = new Set();
    const warmCombatDropImage = (sc, definitionId, itemData) => {
      const stableId = itemData?.imageId || itemData?.assetId || null;
      const manager = sc?.assetManager || null;
      if (!stableId || !manager) return;
      const resolved = manager.resolveManifestAsset?.(stableId, '2d') || null;
      const key = resolved?.key || stableId;
      if (dropImageRequested.has(key)) return;
      const present = typeof manager.hasImage === 'function' ? manager.hasImage(key) : manager.getAsset?.(key, '2d');
      if (present) { dropImageRequested.add(key); return; }
      if (!resolved?.url || typeof manager.loadImage !== 'function') return;
      dropImageRequested.add(key);
      Promise.resolve(manager.loadImage(key, resolved.url)).catch(() => dropImageRequested.delete(key));
    };
    scene.combatSystem.setLootDropCallback((position, lootItems) => {
      const drops = lootItems || [];
      const count = drops.length;
      for (let index = 0; index < count; index += 1) {
        const item = drops[index];
        const definitionId = item.itemId || item.definitionId || item.id || item.type;
        // 旧剥皮刀首狼唯一掉落：同群多狼/旧档补偿不重复掉第二把
        if (definitionId === 'tool.skinning_knife') {
          if (scene._skinningKnifeDropSpawned === true) continue;
          scene._skinningKnifeDropSpawned = true;
        }
        try {
          // 多件掉落沿斜 45° 方向散开（不叠在同一点），视觉与地面斜放角度一致
          const spreadIndex = count > 1 ? index - (count - 1) / 2 : 0;
          const along = spreadIndex * 18;
          const dropX = position.x + along * 0.7071;
          const dropY = position.y + along * 0.7071;
          const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
          const entity = scene.itemRuntimeFactory?.createGroundDropProjection?.({
            entityId: `combat-drop-${definitionId}-${++this._lootSequence}`,
            runtimeState: { definitionId, quantity },
            transform: { x: dropX, y: dropY },
            presentation: {
              // 名称由 ItemRuntimeFactory 取定义中文名（definition.name）；此前传 item.name（lootTable 缺省回退成英文 itemId）
              // 会把「北军环首刀」覆盖成 weapon.s03.han_ring_blade。只有钱袋这类外观别名才传自定义名。
              ...(item.dropVisual === 'moneyBag' ? { name: '钱袋' } : {}),
              ...(item.dropVisual ? { dropVisual: item.dropVisual } : {})
            }
          });
          if (!entity) continue;
          entity.picked = false;
          scene.entityStore.add(entity);
          scene.entityStore.addEquipmentItem(entity);
          warmCombatDropImage(scene, definitionId, entity.itemData);
          void scene.publishApplicationEvent?.('item.dropped', {
            entityId: entity.id,
            groundId: entity.id,
            definitionId,
            name: item.name || definitionId,
            quantity,
            position: { x: dropX, y: dropY },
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
          || scene.dialogueSystem?.isDialogueActive?.() === true
          || scene._s01s02Coordinator?.isOvernightSleepActive?.() === true
          // 模态/军队模式（M15-2）接管期间玩家不随摇杆/键盘移动；声明 allowMovement 的面板除外
          || (scene.context?.services?.input?.isMovementInputBlocked?.()
            ?? scene.context?.services?.input?.isWorldInputBlocked?.()) === true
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

  const ctx = { scene, config, effectResolver, assembler: this };

  configureCoreProgression(ctx);

  configureSupplyAndConvoy(ctx);

  configureCompanionAndHeroControl(ctx);

  ctx.armyOrderConfig = config.armyOrder || null;
  ctx.armyOrderSystem = null;
  ctx.armyOrderFlow = null;
  ctx.encounterResolver = null;
  ctx.banditLairSystem = null;
  if (ctx.armyOrderConfig) {
        // 4A：独立世界逻辑路径层（唯一通行判定 + 派生投影 + Dijkstra）
        const worldLogic = ctx.armyOrderConfig.worldLogic
          || config.worldLogic
          || scene.gameLoader?.project?.worldLogic
          || null;
        const worldRouteLayer = worldLogic
          ? new WorldRouteLayer({
            logic: worldLogic,
            getDay: ctx.armyOrderConfig.getDay,
            getOwnership: ctx.armyOrderConfig.getOwnership
              || (nodeId => ctx.assembler._worldNodeFaction(scene, nodeId)),
            getLocationState: locationId => findLocationState(
              scene.gameLoader?.blackboard?.get?.('locationStates'),
              locationId
            ),
            moverFactionId: ctx.armyOrderConfig.factionId || null
          })
          : null;
        const worldMarchExecutor = worldRouteLayer
          ? new WorldMarchExecutor({
            layer: worldRouteLayer,
            marchSpeed: ctx.armyOrderConfig.worldMarchSpeed
          })
          : null;
        const routePlanner = worldRouteLayer
          ? ({ state, target, point }) => ctx.assembler._planWorldRoute(worldRouteLayer, { state, target, point })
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
            const unit = ctx.armyOrderSystem?.getUnit?.(memberArmyId);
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
        ctx.encounterResolver = worldRouteLayer
          ? new EncounterResolver({
            combat: worldLogic?.combat || null,
            siege: worldLogic?.siege || null,
            raid: worldLogic?.raid || null,
            rng: ctx.armyOrderConfig.rng,
            resolveUnitType: unitTypeId => unitTypeRegistry?.get?.(unitTypeId) || null,
            resolveHero: heroId => heroRegistry?.get?.(heroId) || null,
            resolveFormation: formationId => formationRegistry?.get?.(formationId) || null,
            resolveCommanderState: resolveStrategicCommander,
            getCityState: cityId => (scene.gameLoader?.blackboard?.get?.('locationStates') || [])
              .find(city => city && String(city.id) === String(cityId)) || null,
            now: ctx.armyOrderConfig.now
          })
          : null;
        const passTariffSystem = new PassTariffSystem({
          tariff: worldLogic?.tariff || null,
          listPasses: () => ctx.armyOrderSystem.listUnits().filter(unit => unit.kind === 'pass'),
          getPass: passId => ctx.armyOrderSystem.getUnit(passId),
          updatePassToll: (passId, total) => {
            const pass = ctx.armyOrderSystem.getUnit(passId);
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
          onEvent: (event, payload) => ctx.armyOrderSystem._emit?.(event, payload)
        });
        ctx.armyOrderSystem = new ArmyOrderSystem({
          armyOrders: ctx.armyOrderConfig.armyOrders || ctx.armyOrderConfig.config || {},
          now: ctx.armyOrderConfig.now,
          getDay: ctx.armyOrderConfig.getDay,
          battleAgent: ctx.armyOrderConfig.battleAgent,
          formationExists: ctx.armyOrderConfig.formationExists,
          resolveTargetPoint: ctx.armyOrderConfig.resolveTargetPoint,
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
            const moverFactionId = ctx.armyOrderConfig.factionId || null;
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
            const moverFactionId = ctx.armyOrderConfig.factionId || null;
            if (ownerFactionId != null && moverFactionId != null
              && String(ownerFactionId) === String(moverFactionId)) {
              return { ok: false, code: 'raidTargetFriendly' };
            }
            return { ok: true, nodeId, kind: 'village', ownerFactionId };
          },
          // 断粮战略指令闸门（20 文档 §3.1）：锁进攻与非回援行军，放行撤退与回己方补给点。
          // 懒读 scene.foodLedgerSystem（粮账装配在 armyOrderSystem 之后完成），未启用粮账时不拦截。
          canIssueOrder: ({ state, type, target, isRetreat }) => evaluateStarvedOrderGate({
            ledger: scene.foodLedgerSystem || ctx.foodLedgerSystem || null,
            unit: state,
            type,
            target,
            isRetreat,
            routeLayer: worldRouteLayer || null
          }),
          executors: ctx.armyOrderConfig.executors,
          encounterDetector: ctx.armyOrderConfig.encounterDetector,
          onEvent: (event, payload) => {
            ctx.armyOrderConfig.onEvent?.(event, payload);
            scene.armyOrderFlow?.enqueueDomainEvent?.(event, payload);
          },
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
        ctx.banditLairSystem = new BanditLairSystem({
          definitions: lairDefinitions,
          config: banditLairConfig,
          getDay: ctx.armyOrderConfig.getDay,
          now: ctx.armyOrderConfig.now,
          onEvent: (event, payload) => {
            ctx.armyOrderSystem?._emit?.(event, payload);
            scene.publishApplicationEvent?.(event, payload);
          }
        });
        scene.banditLairSystem = ctx.banditLairSystem;
        scene.settleBanditLairs = () => ctx.assembler._banditLairFlow.settleIfNeeded();
        ctx.assembler._banditLairFlow.spawnGarrisons(ctx.banditLairSystem, ctx.armyOrderSystem, worldRouteLayer);
        ctx.armyOrderFlow = new SceneArmyOrderFlow(scene, {
          system: ctx.armyOrderSystem,
          marchExecutor: worldMarchExecutor,
          encounterResolver: ctx.encounterResolver,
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
          onBanditLairCleared: payload => ctx.assembler._banditLairFlow.onLairCleared(payload),
          onBanditRaidResolved: payload => ctx.assembler._banditLairFlow.onRaidResolved(payload),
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
            const loserState = ctx.armyOrderSystem?.getUnit?.(loserArmyId) || null;
            const heroId = requestedHeroId || loserState?.commanderHeroId || null;
            if (!heroId) return { ok: true, skipped: true, code: 'loserCommanderMissing' };
            const captorHeroId = ctx.armyOrderSystem?.getUnit?.(winnerArmyId)?.commanderHeroId || null;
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
          now: ctx.armyOrderConfig.now
        });
        ctx.armyOrderFlow.attach();
        // WorldMarchExecutor 进入节点回调 → 关隘计税（经过即计，日结入城）；
        // 走完一条边 → 行军边结算（路面类型×路程 → FoodLedger 粮耗/伤亡，§5-④）
        if (worldMarchExecutor) {
          worldMarchExecutor.onEnterNode = payload => ctx.armyOrderFlow.handleEnterNode?.(payload);
          worldMarchExecutor.onEdgeTraversed = payload => ctx.armyOrderFlow.handleEdgeTraversed?.(payload);
        }
        scene.armyOrderSystem = ctx.armyOrderSystem;
        scene.armyOrderFlow = ctx.armyOrderFlow;
        // 玩家右键短按语义化指令前接管旧战略令（取消旧 unit.order 并停掉非剧情行军）
        scene.armyCommandFlow?.system?.setPlayerOrderTakeoverHook?.(() => {
          scene.armyOrderFlow?.takeoverByPlayerCommand?.(scene.playerArmyId || null, 'shortRightClick');
        });
        // 4C：遭遇解析器唯一实例，挂到场景与 context.services（含无 worldLogic 时的 null），
        // 供任务/面板/外部系统读取，不另造第二个实例。
        scene.encounterResolver = ctx.encounterResolver;
        if (scene.context?.services) scene.context.services.encounterResolver = ctx.encounterResolver;
        if (worldRouteLayer) {
          scene.worldRouteLayer = worldRouteLayer;
          scene.worldMarchExecutor = worldMarchExecutor;
          ctx.assembler._registerWorldRouteCommands(worldRouteLayer);
        }
      }

  configureWarLogistics(ctx);

  configureCityAndSettlement(ctx);
  configureNarrativeSupplyAndTime(ctx);

  configurePrisonerModule(ctx);

  configureBattleEntryAndMerit(ctx);

  configureCityInteractionCallbacks(ctx);

  configureDownedDropAndVehicles(ctx);

  ctx.sharedSystems = Object.freeze({
        classSystem: ctx.classSystem,
        proficiencySystem: ctx.proficiencySystem,
        constructionSystem: ctx.constructionSystem,
        productionSystem: ctx.productionSystem,
        supplySystem: ctx.supplySystem,
        convoySystem: ctx.convoySystem,
        companionSquadSystem: ctx.companionSystem,
        armyOrderSystem: ctx.armyOrderSystem,
        vehicleSystem: ctx.vehicleSystem,
        vehicleLogisticsSystem: ctx.vehicleLogisticsSystem,
        mannedStructureAdapter: ctx.mannedStructureAdapter
      });
  ctx.facade = Object.freeze({ getSystems: () => ctx.sharedSystems });
  if (ctx.supplySystem) ctx.assembler._registerSupplyCommands(ctx.supplySystem);
  if (ctx.convoySystem) ctx.assembler._convoyFlow.registerCommands(ctx.convoySystem);
  if (ctx.companionSystem) ctx.assembler._registerCompanionCommands(ctx.companionSystem);
  if (ctx.armyOrderSystem) ctx.assembler._registerArmyOrderCommands(ctx.armyOrderSystem);
  ctx.abilityPlan = ctx.assembler.configureAbilities({
        skillRegistry: config.skillRegistry,
        effectResolver
      });
  ctx.registrations = [
        { name: 'gameplay.classes', instance: ctx.classSystem, options: { order: 500, updateHook: false, disposeHook: false, ownership: 'OWNED' } },
        { name: 'gameplay.proficiency', instance: ctx.proficiencySystem, options: { order: 501, updateHook: false, disposeHook: false, ownership: 'OWNED' } },
        { name: 'gameplay.construction', instance: ctx.constructionSystem, options: { order: 502, updateHook: false, disposeHook: false, ownership: 'OWNED' } },
        {
          name: 'gameplay.production',
          instance: ctx.productionSystem,
          options: {
            order: 506,
            updateHook: deltaTime => ctx.productionSystem.update(deltaTime),
            disposeHook: () => {
              ctx.productionSystem.pending?.clear?.();
              ctx.productionSystem.onEvent = () => {};
            },
            ownership: 'OWNED'
          }
        },
        {
          name: 'gameplay.mannedStructure',
          instance: ctx.mannedStructureAdapter,
          options: {
            order: 503,
            phase: 'postScene',
            updateHook: () => ctx.mannedStructureAdapter.syncAll(),
            disposeHook: () => ctx.mannedStructureAdapter.structures?.clear?.(),
            ownership: 'OWNED'
          }
        },
        {
          name: 'gameplay.vehicle',
          instance: ctx.vehicleSystem,
          options: {
            order: 504,
            phase: 'postScene',
            updateHook: deltaTime => ctx.vehicleSystem.update(deltaTime),
            disposeHook: () => {
              ctx.vehicleSystem.vehicles?.clear?.();
              ctx.vehicleSystem.resolveEntity = () => null;
              ctx.vehicleSystem.onEvent = () => {};
            },
            ownership: 'OWNED'
          }
        },
        {
          name: 'gameplay.vehicleLogistics',
          instance: ctx.vehicleLogisticsSystem,
          options: {
            order: 505,
            updateHook: false,
            disposeHook: () => {
              ctx.vehicleLogisticsSystem.onEvent = () => {};
              ctx.vehicleLogisticsSystem.getInventoryOwnerId = null;
              ctx.vehicleLogisticsSystem.createCheckpoint = async () => false;
            },
            ownership: 'OWNED'
          }
        },
        ...(ctx.supplySystem
          ? [{
            name: 'gameplay.supply',
            instance: ctx.supplySystem,
            options: {
              order: 507,
              updateHook: false,
              disposeHook: () => {
                ctx.supplySystem.onEvent = () => {};
                ctx.supplySystem.orders?.clear?.();
                ctx.supplySystem.operations?.clear?.();
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.convoySystem
          ? [{
            name: 'gameplay.convoy',
            instance: ctx.convoySystem,
            options: {
              order: 508,
              updateHook: false,
              disposeHook: () => {
                ctx.convoySystem.onEvent = () => {};
                ctx.convoySystem.convoys?.clear?.();
                ctx.convoySystem.operations?.clear?.();
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.companionSystem
          ? [{
            name: 'gameplay.companion',
            instance: ctx.companionSystem,
            options: {
              order: 509,
              updateHook: false,
              disposeHook: () => {
                ctx.companionSystem.onEvent = () => {};
                ctx.companionSystem.spawnMember = null;
                ctx.companionSystem.reinforcements = [];
                if (ctx.companionFlow) {
                  if (ctx.companionFlow.hud) ctx.companionFlow.hud.visible = false;
                  ctx.companionFlow.system = null;
                }
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.armyOrderSystem
          ? [{
            name: 'gameplay.armyOrder',
            instance: ctx.armyOrderSystem,
            options: {
              order: 510,
              updateHook: false,
              disposeHook: () => {
                ctx.armyOrderSystem.onEvent = () => {};
                ctx.armyOrderSystem.states?.clear?.();
                ctx.armyOrderSystem.deployLocks?.clear?.();
                if (ctx.armyOrderFlow) {
                  ctx.armyOrderFlow.system = null;
                  ctx.armyOrderFlow.marchExecutor = null;
                }
                // 4C：场景释放时同步摘掉遭遇解析器，避免任务/面板持有悬空实例
                if (scene.encounterResolver === ctx.encounterResolver) scene.encounterResolver = null;
                if (scene.context?.services?.encounterResolver === ctx.encounterResolver) {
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
        ...(ctx.downedDropService
          ? [{
            name: 'gameplay.downedDrop',
            instance: ctx.downedDropService,
            options: {
              order: 511,
              updateHook: deltaTime => ctx.assembler._updateDownedDrop(deltaTime),
              disposeHook: () => {
                ctx.downedDropService.createGroundDrop = null;
                ctx.downedDropService.removeGroundDrop = null;
                ctx.downedDropService.publishEvent = null;
                scene.combatSystem?.setDownedDropCallback?.(null);
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.lootPickupBehavior
          ? [{
            name: 'gameplay.lootPickup',
            instance: ctx.lootPickupBehavior,
            options: {
              order: 512,
              updateHook: false,
              disposeHook: () => {
                ctx.lootPickupBehavior.publishEvent = null;
                ctx.lootPickupBehavior.isHostile = () => false;
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.foodLedgerSystem
          ? [{
            name: 'gameplay.logistics',
            instance: ctx.foodLedgerSystem,
            options: {
              order: 513,
              updateHook: false,
              disposeHook: () => {
                ctx.foodLedgerSystem.onEvent = () => {};
                ctx.foodLedgerSystem.autoResupply = null;
                ctx.foodLedgerSystem.armies?.clear?.();
                ctx.foodLedgerSystem.camps?.clear?.();
                ctx.foodLedgerSystem.scatteredPool = [];
                ctx.foodLedgerSystem.appliedOperations?.clear?.();
                scene.syncFoodLedgerArmies = null;
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.militaryMeritSystem
          ? [{
            name: 'gameplay.militaryMerit',
            instance: ctx.militaryMeritSystem,
            options: {
              order: 518,
              updateHook: false,
              disposeHook: () => {
                ctx.militaryMeritSystem.onEvent = () => {};
                ctx.militaryMeritSystem.settlements?.clear?.();
                ctx.militaryMeritSystem.appliedOperations?.clear?.();
                ctx.militaryMeritSystem.settledBattleIds = [];
                ctx.militaryMeritSystem.ledgerEntries = [];
                if (scene.battleReportSystem?.onFinalized) scene.battleReportSystem.onFinalized = null;
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.cityAdministrationService
          ? [{
            name: 'gameplay.cityAdmin',
            instance: ctx.cityAdministrationService,
            options: {
              order: 514,
              updateHook: false,
              disposeHook: () => {
                ctx.cityAdministrationService.onEvent = () => {};
                ctx.cityAdministrationService.cities?.clear?.();
                ctx.cityAdministrationService.camps?.clear?.();
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.battleSettlementService
          ? [{
            name: 'gameplay.battleSettlement',
            instance: ctx.battleSettlementService,
            options: {
              order: 515,
              updateHook: false,
              disposeHook: () => {
                ctx.battleSettlementService.onEvent = () => {};
                ctx.battleSettlementService.readArmy = null;
                ctx.battleSettlementService.writeArmy = null;
                ctx.battleSettlementService.readLedger = null;
                ctx.battleSettlementService.writeLedger = null;
                ctx.battleSettlementService.addScattered = null;
                ctx.battleSettlementService.addSupplyCache = null;
                ctx.battleSettlementService.adjustReputation = null;
                ctx.battleSettlementService.ledgers?.clear?.();
                ctx.battleSettlementService.supplyCaches?.clear?.();
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.reputationSystem
          ? [{
            name: 'gameplay.reputation',
            instance: ctx.reputationSystem,
            options: {
              order: 516,
              updateHook: false,
              disposeHook: () => {
                ctx.reputationSystem.onEvent = () => {};
                ctx.reputationSystem.byFaction?.clear?.();
                ctx.reputationSystem.byCity?.clear?.();
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.battleEntryService
          ? [{
            name: 'gameplay.battleEntry',
            instance: ctx.battleEntryService,
            options: {
              order: 517,
              updateHook: false,
              disposeHook: () => {
                ctx.battleEntryService.onEvent = () => {};
                ctx.battleEntryService.sessions?.clear?.();
              },
              ownership: 'OWNED'
            }
          }]
          : []),
        ...(ctx.abilityPlan?.registrations || [])
      ];

  return buildAssemblyResult(ctx);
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
      if (result?.ok && target) {
        // 模块 21：烧毁从粮仓数值实扣并同步只读镜像（城/营一致），不直接改镜像数字池
        const burnedFood = Math.max(0, Number(result.razed?.food) || 0);
        const hostId = target.campId || target.id;
        if (hostId != null && burnedFood > 0) foodLedgerSystem.drawHostGranaryFood(String(hostId), burnedFood);
        if (hostId != null) foodLedgerSystem._syncHostFoodMirror(String(hostId));
        if (cityState) {
          const mirrorFood = foodLedgerSystem.getHostGranaryStats(String(cityState.id)).food;
          cityState.resources = { ...(cityState.resources || {}), food: mirrorFood };
          cityAdministrationService?.setCityFoodMirror?.(String(cityState.id), mirrorFood);
          scene.gameLoader?.blackboard?.set?.('locationStates', locationStates);
        }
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

    // 押运闭环命令（粮道三期 D；B3-10：抽到 SceneConvoyFlow）
    this._convoyFlow.registerEscortCommand({ register, convoySystem, foodLedgerSystem, guard, sync });
    register('army.forage', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      if (!ensureArmy(payload.armyId)) return { ok: false, code: 'unknownArmy', armyId: payload.armyId };
      const result = foodLedgerSystem.forage({
        armyId: payload.armyId,
        operationId: payload.operationId ?? null,
        day: payload.day ?? null
      });
      // 民心代价已在 resolveForageSource 内随来源扣粮同一事务落地；这里只按实际所得扣声望并同步投影。
      if (result?.ok && Number(result.gained) > 0) {
        const cost = Number(result.renownCost ?? 0);
        if (cost > 0) reputationSystem?.adjust?.({ delta: -cost, reason: 'forage' });
        sync();
      }
      return result;
    });
    // 专用粮仓命令（粮仓纯数值无格子：支持粮与独立半量草；存取与背包/通用仓实物互换，不凭空增减）
    register('granary.list', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const hostId = payload?.hostId ?? payload?.campId ?? null;
      return {
        ok: true,
        stats: hostId != null ? foodLedgerSystem.getHostGranaryStats(hostId) : null,
        granaries: foodLedgerSystem.listGranaries({ hostId })
      };
    });
    register('granary.summary', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      return { ok: true, stats: foodLedgerSystem.getHostGranaryStats(payload?.hostId ?? payload?.campId ?? '') };
    });
    register('granary.upgrade', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const result = foodLedgerSystem.upgradeGranary({
        granaryId: payload?.granaryId ?? null,
        operationId: payload?.operationId ?? null,
        day: payload?.day ?? null
      });
      if (result?.ok && !result.idempotent) { foodLedgerSystem.supplyChain?.invalidate?.(); sync(); }
      return result;
    });
    register('granary.buildOfficial', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const result = foodLedgerSystem.buildOfficialGranary({
        cityId: payload?.cityId ?? payload?.hostId ?? null,
        operationId: payload?.operationId ?? null,
        day: payload?.day ?? null
      });
      if (result?.ok) sync();
      return result;
    });
    register('granary.deposit', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const api = scene.narrativeSupply;
      const result = api
        ? api.depositToGranary({ granaryId: payload?.granaryId ?? null, food: payload?.food ?? 0, forage: payload?.forage ?? 0, from: payload?.from ?? 'pack' })
        : foodLedgerSystem.depositGranary({ granaryId: payload?.granaryId ?? null, food: payload?.food ?? 0, operationId: payload?.operationId ?? null });
      if (result?.ok) sync();
      return result;
    });
    register('granary.withdraw', payload => {
      const missing = guard(foodLedgerSystem, 'logisticsUnavailable');
      if (missing) return missing;
      const api = scene.narrativeSupply;
      const result = api
        ? api.withdrawFromGranary({ granaryId: payload?.granaryId ?? null, food: payload?.food ?? 0, forage: payload?.forage ?? 0, to: payload?.to ?? 'pack' })
        : foodLedgerSystem.withdrawGranary({ granaryId: payload?.granaryId ?? null, food: payload?.food ?? 0, operationId: payload?.operationId ?? null });
      if (result?.ok) sync();
      return result;
    });
    // 模块 21：叙事时钟与总量汇总命令
    register('time.calendar', () => {
      const nc = scene.narrativeClock;
      if (!nc) return { ok: false, code: 'narrativeClockUnavailable' };
      return { ok: true, calendar: nc.getCalendarInfo(), period: scene.timeSystem?.getCurrentPeriod?.() || null };
    });
    register('time.passToDusk', payload => {
      const ns = scene.narrativeSupply;
      if (!ns) return { ok: false, code: 'narrativeClockUnavailable' };
      const result = ns.passToDusk();
      sync();
      return { ...result, operationId: payload?.operationId ?? null };
    });
    const handleTimeAdvance = async payload => {
      const ns = scene.narrativeSupply;
      if (!ns) return { ok: false, code: 'narrativeClockUnavailable' };
      const result = payload?.toHarvest
        ? await ns.advanceToHarvest({ kind: payload.toHarvest === 'spring' ? 'spring' : 'autumn', operationId: payload.operationId ?? null })
        : await ns.advanceDays({
          days: payload?.days ?? 1, reason: payload?.reason || 'command',
          operationId: payload?.operationId ?? null, targetPeriod: payload?.targetPeriod || 'morning'
        });
      if (result?.ok) sync();
      return result;
    };
    register('time.advanceDays', payload => handleTimeAdvance(payload));
    const handleRest = async payload => {
      const ns = scene.narrativeSupply;
      if (!ns) return { ok: false, code: 'narrativeClockUnavailable' };
      const result = await ns.restAndCamp({
        armyId: payload?.armyId ?? null,
        operationId: payload?.operationId ?? null,
        ignorePeriod: payload?.ignorePeriod === true
      });
      if (result?.ok) sync();
      return result;
    };
    register('camp.rest', payload => handleRest(payload));
    register('time.rest', payload => handleRest(payload));
    register('supply.summary', payload => {
      const chain = scene.supplyChain || foodLedgerSystem?.supplyChain;
      if (!chain) return { ok: false, code: 'supplyChainUnavailable' };
      return chain.summarizeScope({
        armyIds: payload?.armyIds || (payload?.armyId ? [payload.armyId] : []),
        hostIds: payload?.hostIds || (payload?.hostId ? [payload.hostId] : (payload?.cityId ? [payload.cityId] : (payload?.campId ? [payload.campId] : []))),
        includePlayerPack: payload?.includePlayerPack === true,
        label: payload?.label || ''
      });
    });
    // 模块 21 野果/打猎补充军粮（4 块烤肉=1 斗、20 个酸果=1 斗，直接产出 resource.food 进背包）
    const handleCraftRation = payload => {
      const inv = scene.playerEntity?.getComponent?.('inventory');
      if (!inv) return { ok: false, code: 'inventoryUnavailable' };
      const meatIds = ['food.roasted_wolf_meat', 'food.roasted_rabbit_meat'];
      const countMeat = () => meatIds.reduce((s, id) => s + (inv.getItemCount?.(id) || 0), 0);
      const countBerry = () => inv.getItemCount?.('resource.wild_berry') || 0;
      const maxTimes = Math.max(1, Math.min(50, Math.floor(Number(payload?.times) || 1)));
      let made = 0;
      for (let i = 0; i < maxTimes; i += 1) {
        const prefer = payload?.type || 'auto';
        const useMeat = prefer === 'meat' ? true : (prefer === 'berry' ? false : countMeat() >= 4);
        if (useMeat) {
          if (countMeat() < 4) break;
          let left = 4;
          for (const id of meatIds) {
            const take = Math.min(inv.getItemCount?.(id) || 0, left);
            if (take > 0) { inv.removeItem(id, take); left -= take; }
          }
        } else {
          if (countBerry() < 20) break;
          inv.removeItem('resource.wild_berry', 20);
        }
        const foodDef = inv.definitionResolver?.('resource.food') || { id: 'resource.food', name: '粮食', maxStack: 20 };
        inv.addItem(foodDef, 1);
        made += 1;
      }
      if (made <= 0) return { ok: false, code: 'insufficientRationMaterials', required: payload?.type === 'berry' ? '荒野酸果×20' : (payload?.type === 'meat' ? '烤肉×4' : '烤肉×4 或 荒野酸果×20') };
      scene.supplyChain?.invalidate?.();
      sync();
      return { ok: true, made, foodTotal: inv.getItemCount?.('resource.food') || 0 };
    };
    register('supply.craftRation', handleCraftRation);
    register('camp.craftRation', handleCraftRation);
    // 跟随主将随行编制档位（全军/1伍/1什/1队/1屯/1曲/1部）：供轮盘外的面板/触发器同口径调用
    register('army.followScale', payload => {
      const api = scene.followScale;
      if (!api) return { ok: false, code: 'followScaleUnavailable' };
      const result = api.apply(payload?.scale ?? payload?.key ?? 'all');
      // 同步执行跟随主将姿态
      scene.companionSquadSystem?.setStance?.('escort');
      if (result?.ok) sync();
      return result;
    });
    register('army.followScaleStatus', () => {
      const api = scene.followScale;
      return api ? api.getStatus() : { ok: false, code: 'followScaleUnavailable' };
    });
    // B1/P30 统一价格报价入口（含紧缺城粮食系数；商店/交易 UI 后续接此命令或 reputationSystem.quote）
    register('pricing.quote', payload => {
      if (!reputationSystem) return { ok: false, code: 'reputationUnavailable' };
      return reputationSystem.quote({
        kind: payload.kind ?? 'buy',
        basePrice: payload.basePrice ?? 0,
        factionId: payload.factionId ?? null,
        cityId: payload.cityId ?? null,
        itemId: payload.itemId ?? null,
        item: payload.item ?? null
      });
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
      const result = cityAdministrationService.orderTransport({
        cityId: payload.cityId,
        target: payload.target ?? null,
        items: payload.items ?? null
      });
      if (result?.ok) {
        cityAdministrationService.commitCities?.();
        sync();
      }
      return result;
    });
    // M4：城池物资采购（纯城侧领域入口，扣城库存、货款入城金库）与辖区产业抢修
    register('city.purchaseResources', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      const result = cityAdministrationService.purchaseResources(payload || {});
      if (result?.ok && result.idempotent !== true) {
        cityAdministrationService.commitCities?.();
        sync();
      }
      return result;
    });
    register('city.siteRepair', payload => {
      const missing = guard(cityAdministrationService, 'cityAdminUnavailable');
      if (missing) return missing;
      const result = cityAdministrationService.repairSite(payload || {});
      if (result?.ok) sync();
      return result;
    });
    // 勘探经济 M2：远勘开始 / 取消场景命令总线入口（经 gateway.execute({ intentType }) 可达）
    register('resource.survey.start', payload => {
      const flow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
      return flow?.executeCommand?.('resource.survey.start', payload || {}) || { ok: false, code: 'surveyUnavailable' };
    });
    register('resource.survey.cancel', payload => {
      const flow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
      return flow?.executeCommand?.('resource.survey.cancel', payload || {}) || { ok: false, code: 'surveyUnavailable' };
    });
    register('resource.revealVeins', payload => {
      const ledger = scene.veinLedgerService || scene._getVeinLedgerService?.() || null;
      return ledger?.executeCommand?.('resource.revealVeins', payload || {}) || { ok: false, code: 'veinLedgerUnavailable' };
    });
    // 勘探经济 M3：民夫外勤采矿配置命令总线入口
    register('camp.veinPorter.adjust', payload => {
      const foundation = scene.campFoundation || scene.s02ArmyRescueCoordinator?.campFoundation || null;
      return foundation?.adjustCampVeinPorter?.(payload || {}) || { ok: false, code: 'veinPorterUnavailable' };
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

    // 7：军营粮草容器命令（B3-10：抽到 SceneCampLogisticsFlow）
    if (!this._campLogisticsFlow) {
      this._campLogisticsFlow = new SceneCampLogisticsFlow(scene, { foodLedgerSystem });
    }
    this._campLogisticsFlow.registerCommands({ register, guard, sync });

    // ─── 模块 18：军功商店 / 兑换 / 战旗上交（B3-10：抽到 SceneMilitaryMeritFlow） ───
    this._militaryMeritFlow = new SceneMilitaryMeritFlow(scene, {
      system: militaryMeritSystem,
      foodLedgerSystem,
      defaultGetDay,
      sync,
      register
    });
    this._militaryMeritFlow.registerCommands();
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
      armyId: scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || 'army.default',
      formationIndex: 90,
      unitClass: entity.unitClass || ''
    }));
    entity.addComponent?.(new CommandStateComponent({ stance: 'hold' }));
    if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(entity);
    else scene.entityStore?.add?.(entity);
    scene.armyCommandFlow?.system?.registerUnit?.(entity, {
      armyId: scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || 'army.default',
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