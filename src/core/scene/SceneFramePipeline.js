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

import { Logger } from '../Logger.js';
import { FramePhase } from './GameSceneRuntime.js';

const COLLISION_POSITION_EPSILON_SQUARED = 0.0001;

function capturePosition(entity) {
  const position = entity?.getComponent?.('transform')?.position;
  return position ? { x: position.x, y: position.y } : null;
}

function positionChanged(before, entity) {
  if (!before) return false;
  const position = entity?.getComponent?.('transform')?.position;
  if (!position) return false;
  const dx = position.x - before.x;
  const dy = position.y - before.y;
  return dx * dx + dy * dy > COLLISION_POSITION_EPSILON_SQUARED;
}

/**
 * SceneFramePipeline - 游戏场景帧更新编排（框架级）
 *
 * 完整保留 BaseGameScene.update 的既有执行顺序、输入消费时机及转场提前返回。
 * 同时在准确的旧调用位置调度 GameSceneRuntime 阶段；运行时未注册系统前
 * 不会改变原有系统链或输入清帧时机。
 */
export class SceneFramePipeline {
  /** @param {{scene:Object, context?:Object, hooks?:Object}|Object} config */
  constructor(config) {
    this.scene = config?.scene || config;
    this.context = config?.context || this.scene?.context || null;
    this.hooks = config?.hooks || {};
    this._onThrownWeaponHit = (enemy, isFinalTarget) => this._handleThrownWeaponHit(enemy, isFinalTarget);
  }

  /**
   * 执行一个场景更新帧。
   * @param {number} deltaTime
   */
  run(deltaTime) {
    const scene = this.scene;
    const context = this.context || scene.context || null;
    const services = context?.services || {};
    const systems = context?.systems || {};
    const presentation = context?.presentation || {};
    const entities = context?.entities?.all || [];
    // 玩家操控实体优先 scene.playerEntity（剧情附身如 S02 操控张角时 bindPlayer 已切换），
    // context.player.entity 保持为主角本体稳定引用（存档采集口径，见 captureSaveState）——
    // 帧管线的跳跃/近战/攀爬/碰撞修正全部作用于「当前操控实体」，不能读回主角。
    const player = scene.playerEntity || context?.player?.entity || null;
    const inputManager = context?.input?.manager || null;
    const camera = context?.camera?.instance || null;
    const abilitySystem = systems.ability;
    const combatSystem = systems.combat;
    const movementSystem = systems.movement;
    const equipmentSystem = systems.equipment;
    const aiSystem = systems.ai;
    const collisionSystem = systems.collision;
    const pickupSystem = systems.pickup;
    const gatheringSystem = systems.gathering;
    const gatheringPuppetSystem = systems.gatheringPuppet;
    const meditationSystem = systems.meditation;
    const zoneEffectSystem = systems.zoneEffect;
    const meleeAttackSystem = systems.meleeAttack;
    const flightSystem = systems.flight;
    const jumpSystem = systems.jump;
    const waterFlowSystem = systems.waterFlow;
    const dodgeSystem = systems.dodge;
    const locomotionSystem = systems.locomotion;
    const combatEffects = presentation.combatEffects;
    const skillEffects = presentation.skillEffects;
    const weaponRenderer = presentation.weaponRenderer;
    const enemyWeaponRenderer = presentation.enemyWeaponRenderer;
    const particleSystem = presentation.particleSystem;
    const floatingTextManager = presentation.floatingTextManager;
    const effectZoneRenderer = presentation.effectZoneRenderer;
    const taskMarkerBeacon = presentation.taskMarkerBeacon;
    const inputFlow = services.input;
    const hudUpdater = services.hud;
    const runtime = context?.runtime?.sceneRuntime || null;
    const playerInWater = waterFlowSystem?.isActiveFor?.(player) === true;
    if (!scene.isActive) return;
    if (scene.isPaused) {
      scene.discardPausedInput?.();
      return;
    }
    const frameProfile = scene.debugMode === true && scene._framePerformanceProfile?.current
      ? scene._framePerformanceProfile.current
      : null;
    let phaseStartedAt = frameProfile ? performance.now() : 0;
    const frameToken = runtime?.beginFrame?.() || null;

    // 帧管线只调用 Runtime 阶段入口；兼容 Scene 字段不再参与生命周期调度。
    runtime?.runFramePhase?.(FramePhase.BEFORE_INPUT, deltaTime, { scene, frameToken });

    // 顶层输入流程保证手柄帧首 poll、弹窗优先于战斗，并统一路由输入。
    // DataDriven 子场景若已在 super.update 前开始本帧，内部守卫会跳过重复编排。
    inputFlow?.beforeFrame(deltaTime);
    const worldInputBlocked = inputFlow?.isWorldInputBlocked?.() === true;
    const movementInputBlocked = inputFlow?.isMovementInputBlocked?.() ?? worldInputBlocked;
    // 任务追踪框展开/收缩、滚动条拖动与滚轮：先于相机缩放消费滚轮，避免滚任务列表时缩放镜头
    (context?.ui?.taskGraph || scene.taskGraphProjectionView)?.updateInput?.(inputManager, {
      blocked: worldInputBlocked || scene.uiChromeHidden === true
    });
    // 相机缩放（滚轮/捏合）：在帧首模态输入判定之后消费滚轮，确保不抢模态 UI 的滚轮
    scene.updateCameraZoomInput?.(deltaTime, worldInputBlocked);
    // isPlayerActionLocked 用于拒绝灵魂、死亡、采集等世界动作；战斗与灵魂状态都不能冻结移动。
    const inCombat = scene.combatSystem?.isInCombat?.() === true;
    const soulMovementAllowed = player?.isSoulState === true
      && scene.playerSoulRespawn?.pending != null;
    const playerActionLocked = scene.isPlayerActionLocked?.() === true && !inCombat;
    // 移动锁与动作锁分离：场景实现 isPlayerMovementLocked 时采集进行中不冻结移动
    // （玩家走开 → GatheringSystem 位移中断接管）；未实现的场景回退动作锁。
    const movementLockSource = scene.isPlayerMovementLocked ?? scene.isPlayerActionLocked;
    const playerMovementLocked = movementLockSource?.call?.(scene) === true && !soulMovementAllowed;

    // 技能轮盘只冻结世界模拟，不能使用 isPaused，否则下一帧无法读取 LB 松开沿。
    if (scene.isSkillWheelWorldPaused) {
      if (inputFlow) inputFlow.flush();
      else if (runtime) runtime.flushInput({ frameToken });
      else inputManager?.update?.();
      return;
    }

    // jump/攀爬由 SceneInputFlow → InputActionRouter 的 SKILL 优先级统一消费。

    // 运行时优先输入阶段保留旧扩展 hook 的准确位置。
    runtime?.runFramePhase?.(FramePhase.PRIORITY_INPUT, deltaTime, { scene, frameToken });
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameInput = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 性能 HUD 或显式 P6.2 采样激活时才读取高精度时钟。
    const monitorEnabled = scene.performanceMonitor?.enabled === true
      || scene.performanceMonitor?.measurement?.status === 'running';
    const updateStartTime = monitorEnabled ? performance.now() : 0;

    // 调试：输出update调用
    if (scene._debugNextUpdate) {
      Logger.log('【更新】update方法被调用, deltaTime=', deltaTime);
      scene._debugNextUpdate = false;
    }

    // 更新场景过渡
    if (scene.isTransitioning) {
      scene.updateTransition(deltaTime);
      // 过渡期间不更新其他逻辑
      if (scene.transitionPhase === 'show_text' || scene.transitionPhase === 'switch_scene') {
        inputFlow?.releaseFrame?.();
        return;
      }
    }

    // 更新性能优化器
    scene.performanceOptimizer.update();

    // 更新空间分区网格
    scene.performanceOptimizer.updateSpatialGrid(entities);

    // 小地图按住拖动定位：必须先于近战攻击系统消费左键按住状态，
    // 否则点/拖小地图会被攻击系统当作“按住左键攻击”（点击卡顿主因）。
    services.worldInteraction?.handleMinimapDrag?.();

    // 更新武器渲染器的鼠标角度（保留用于攻击范围计算）
    if (weaponRenderer && player && inputManager) {
      const mouseWorldPos = inputManager.getMouseWorldPosition(camera);
      const transform = player.getComponent('transform');
      if (transform) {
        const currentTime = performance.now() / 1000;
        const sprite = player.getComponent('sprite');
        const spriteHeight = sprite?.height || 64;
        const playerCenter = {
          x: transform.position.x,
          y: transform.position.y - spriteHeight / 2
        };
        weaponRenderer.updateMouseAngle(mouseWorldPos, playerCenter, currentTime);
        // 攻击扇形以碰撞中心为锚点（与 MeleeAttackSystem 指示器/命中判定一致）；
        // 武器摆动仍用精灵盒中心。
        const collision = player.getComponent('collision');
        const playerAttackCenter = {
          x: transform.position.x + (Number(collision?.offsetX) || 0),
          y: transform.position.y + (Number(collision?.offsetY) || 0)
        };

        // PC 轻功/投掷瞄准键已改由布局热键（pc-flight/pc-throw.hotkey）注册，见 SceneInputBindings。

        // PC 瞄准模式：领域硬锁或模态 UI 接管时取消，避免按住输入在弹窗后继续释放。
        if (playerActionLocked || worldInputBlocked) {
          scene.cancelPCAimMode?.();
        } else {
          if (services.skills) services.skills.updatePCAimMode();
          else scene.updatePCAimMode();

          // 拾取已由 SceneInputFlow/InputActionRouter 在攻击优先级之前统一分发。
          meleeAttackSystem?.setPlayerEntity?.(player);
          meleeAttackSystem?.setEntities?.(entities);
          meleeAttackSystem?.update?.(mouseWorldPos, playerAttackCenter, currentTime);
        }
      }
    }

    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFramePreparation = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 更新所有实体
    // 运行时系统阶段按 frame token 去重；旧 ECS 更新顺序保持在下方。
    runtime?.runFramePhase?.(FramePhase.SYSTEMS, deltaTime, {
      scene,
      frameToken,
      updateSystems: true
    });
    abilitySystem?.update?.(deltaTime, entities);
    gatheringSystem?.update?.(deltaTime);
    gatheringPuppetSystem?.update?.(deltaTime);
    // 采空到期资源点先收集、循环外统一下架：下架（tombstone）会销毁实体并改写
    // 实体集合，不能在 entities 迭代中途执行；尸体衰减由 corpseRuntime 全权负责。
    const depletedDueEntities = [];
    // 模块 21：开启跨日资源再生时，野外资源不再按现实秒刷新或墙钟 30 秒下架，改由跨日（过夜）按日期差/月配额恢复
    const dayRegrowEnabled = scene.foodLedgerSystem?.config?.resourceRegrow?.enabled === true || scene.narrativeSupply?.resourceRegrowth?.config?.enabled === true;
    for (const entity of entities) {
      entity.update(deltaTime);
      const resourceNode = entity.getComponent?.('resourceNode');
      if (!resourceNode) continue;
      if (dayRegrowEnabled && entity.isCorpse !== true) continue;
      if (resourceNode.updateRefresh?.(deltaTime) === true) {
        services.placements?.addPendingResourceNodeState?.(entity.id, resourceNode.serialize());
      } else if (resourceNode.isDisappearDue?.() === true && entity.isCorpse !== true) {
        depletedDueEntities.push(entity);
      }
    }
    for (const entity of depletedDueEntities) {
      services.placements?.retireDepletedResourceNode?.(entity);
    }
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameEntities = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // UI 点击处理
    if (services.worldInteraction) services.worldInteraction.handleUIClick();
    else scene.handleUIClick();

    // 右键移动的正式落点反馈（绿色光圈）
    if (inputManager.isMouseClicked() &&
        inputManager.getMouseButton() === 2 &&
        !inputManager.isMouseClickHandled()) {
      if (services.worldInteraction) services.worldInteraction.showRightClickFeedback();
      else scene._showRightClickFeedback();
      // 跳跃中右键（T5，2026-12-18 用户裁定）：朝点击点跳出——方向立即对齐点击点 +
      // 距离收束到点击处（上限=大跳距离）。不吞点击：落地后既有右键移动接力走剩余路程。
      if (!worldInputBlocked && jumpSystem?.isJumping?.(player) === true) {
        const clickWorld = inputManager.getMouseWorldPosition?.(camera) || null;
        if (clickWorld) scene.airAimController?.jumpTowardsPoint?.(clickWorld);
      }
    }

    // 旧的 Ctrl+左键瞬移已改为：按 Ctrl 进入轻功瞄准、左键确认（见 updatePCAimMode）
    // scene.handleTeleport();

    // HUD 冷却集中由 SceneHudUpdater 读取显式 UI/System 依赖。
    hudUpdater?.updateCooldowns();

    // 更新攀爬等统一位移执行器；受控攀爬读取与普通移动相同的设备无关移动轴。
    // 模态/面板接管时不再向攀爬器传递世界输入，避免 UI 操作推动角色。
    let locomotionAxis = worldInputBlocked ? null : inputManager?.getMoveAxis?.() || null;
    // 键盘/摇杆是否实际有输入：getMoveAxis() 无输入时返回零向量（truthy）而非 null，
    // 必须按 magnitude 判定，否则下方右键攀爬分支永远进不去。
    const keyboardAxisHeld = !!(locomotionAxis && Number(locomotionAxis.magnitude) > 0);
    // 受控攀爬的右键移动（与常规「右键移动」同键；攀爬中 MovementSystem 的点击
    // 移动已被 isMovementLocked 拦截且不标记 handled）：
    //   按住右键 → 目标点实时跟随指针，朝指针方向攀爬；
    //   点一下右键 → 以最后指针位置为目的地持续攀爬，抵达后自动停（与地面
    //   「点了就走」的操作习惯一致）；再次点击可改目标；WASD/摇杆随时抢占。
    // 8px 死区防止点在自己身上时抖动；UI 消费过的点击不更新目标。
    const climbPresentation = player && locomotionSystem
      ? locomotionSystem.getClimbPresentation?.(player) || null
      : null;
    if (!climbPresentation) {
      this._climbMoveTarget = null;
    } else if (!worldInputBlocked && player && inputManager && camera && !keyboardAxisHeld) {
      const rightHeld = inputManager.isMouseButtonDown?.(2) === true;
      const uiAteClick = inputManager.isMouseClicked?.() === true
        && inputManager.isMouseClickHandled?.() === true;
      if (rightHeld && !uiAteClick) {
        this._climbMoveTarget = inputManager.getMouseWorldPosition?.(camera) || this._climbMoveTarget;
      }
      const playerTransform = player.getComponent?.('transform');
      if (this._climbMoveTarget && playerTransform) {
        const dx = this._climbMoveTarget.x - playerTransform.position.x;
        const dy = this._climbMoveTarget.y - playerTransform.position.y;
        const targetDistance = Math.hypot(dx, dy);
        if (targetDistance > 8) {
          locomotionAxis = { x: dx / targetDistance, y: dy / targetDistance, magnitude: 1 };
        } else if (!rightHeld) {
          this._climbMoveTarget = null;
        }
      }
    }
    locomotionSystem?.update?.(deltaTime, { inputAxis: locomotionAxis });

    // 按下即跳（v2.2）：按下沿起跳 → 按住超 bigJumpHoldMs 升级大跳 → 0.5s 内再按二段跳。
    // 滞空中移动输入持续传入（空中轻推转向，衰减+惯性，dt 积分混合比）。
    const controlledClimbActive = locomotionSystem?.getClimbPresentation?.(player) != null;
    // 跳跃键可被 UI 编辑器布局（pc-jump.hotkey）改键：按住蓄力/大跳与热键读取同一按键
    const keyboardJumpHeld = scene.inputManager?.isKeyDown?.(scene._layoutJumpKey || 'space') === true;
    const gamepadJumpHeld = scene.inputManager?.isKeyDown?.('jump') === true;
    const touchJumpHeld = scene._jumpHeld === true;
    const jumpHeldRaw = !worldInputBlocked && !playerInWater
      && (keyboardJumpHeld || touchJumpHeld || gamepadJumpHeld);
    // 「跳离」：受控攀爬中检测跳跃按下沿，按位置分流——
    //   1) 在上部离开区（isAtExit）：脱离攀爬，玩家坐标不变（从出口离开）；
    //   2) 不在离开区 / 无离开区：跳下——跌落到入口区垂直下方，表现类似起跳，飘字「跳下」。
    //   跳离后本次按住不再进入蓄力（松开按键才恢复），避免落地瞬间二次起跳。
    if (controlledClimbActive && jumpHeldRaw && this._climbJumpHeldPrev !== true) {
      const climbPresentation = locomotionSystem.getClimbPresentation(player);
      this._climbDropSuppressCharge = true;
      if (climbPresentation?.isAtExit) {
        locomotionSystem.finishControlledClimb?.(player);
      } else {
        locomotionSystem.cancelClimb?.(player);
        const enterBounds = climbPresentation?.enterBounds || null;
        const position = player?.getComponent?.('transform')?.position;
        if (enterBounds && jumpSystem) {
          // 落点位置 = 跌落区域中底部：跳下时角色明确位移到跌落区域的落点，而非原地垂落
          const landX = (Number(enterBounds.minX) + Number(enterBounds.maxX)) / 2;
          const landY = Number(enterBounds.maxY);
          const startX = Number(position?.x) || landX;
          const startY = Number(position?.y) || landY;
          const dx = landX - startX;
          const dy = landY - startY;
          const dist = Math.hypot(dx, dy);
          if (dist > 4) {
            // 跌落表现：只播放跳跃的后半段（startProgress 0.5）——无上抛，从攀爬高度
            // 直接坠入落点；peakHeight 取攀爬抬升高度，保证下落过程高度连续。
            const climbElevation = Number(climbPresentation?.elevation);
            jumpSystem.startJump(player, { x: dx / dist, y: dy / dist }, {
              distance: dist * 4,
              peakHeight: Number.isFinite(climbElevation) && climbElevation > 0 ? climbElevation : 14,
              startProgress: 0.5,
              duration: Math.max(0.6, Math.min(1.4, dist / 150))
            });
            floatingTextManager?.addText?.(startX, startY - 40, '跳下', '#aef3c9');
          }
        }
      }
    }
    this._climbJumpHeldPrev = jumpHeldRaw;
    if (this._climbDropSuppressCharge && !jumpHeldRaw) this._climbDropSuppressCharge = false;
    const jumpHeld = !worldInputBlocked && !playerInWater && !controlledClimbActive && jumpHeldRaw
      && this._climbDropSuppressCharge !== true;
    scene.airAimController?.update?.({
      held: jumpHeld,
      actor: player,
      isJumping: jumpSystem?.isJumping?.(player) === true,
      moveDirection: worldInputBlocked ? null : (scene.inputManager?.getMoveAxis?.() || null),
      dt: deltaTime,
      blocked: worldInputBlocked
        || playerInWater
        || scene.playerEntity?.isDead === true
        || scene.dialogueSystem?.isDialogueActive?.() === true
        || scene.meditationSystem?.isActive?.() === true
    });

    // 更新跳跃系统（先于普通移动；MovementSystem 会跳过正在跳跃的实体）
    if (jumpSystem && player) {
      jumpSystem.update(deltaTime);
    }

    // 更新落水冲走/游泳系统：先于普通移动，位置由 WaterFlowSystem 全权驱动
    if (waterFlowSystem && player) {
      waterFlowSystem.update(deltaTime, { inputAxis: locomotionAxis });
    }

    // 更新轻功飞行系统
    if (flightSystem && player) {
      flightSystem.update(deltaTime, player);
    }

    // 更新闪避系统（地面快速位移；MovementSystem 经 locomotionSystem.isBusy 跳过闪避中的玩家）
    if (dodgeSystem && player) {
      dodgeSystem.update(deltaTime);
    }
    if (frameProfile) {
      const now = performance.now();
      // 覆盖攀爬执行器 + 跳跃蓄力 + 跳跃 + 轻功（updateFrameEntities 之后到移动前的位移准备段）
      frameProfile.updateFrameLocomotionPrep = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 更新移动系统：普通模态、打坐、采集和死亡倒计时锁定玩家；灵魂状态仅允许移动。
    // 受控攀爬期间玩家的位置由 ClimbSystem 全权驱动，MovementSystem 必须跳过玩家，
    // 否则两套系统同时写位置会互相钳制导致角色卡死。
    let movementResult;
    const playerControlledClimbing = locomotionSystem?.getClimbPresentation?.(player) != null;
    if ((movementInputBlocked || meditationSystem.isActive()
      || playerMovementLocked || playerControlledClimbing || playerInWater) && player) {
      // 锁定期间复用非玩家实体列表；实体数组或玩家变化时才重建，避免每帧 filter 分配。
      if (scene._meditationEntitySource !== entities ||
          scene._meditationEntityCount !== entities.length ||
          scene._meditationPlayer !== player) {
        scene._meditationEntitySource = entities;
        scene._meditationEntityCount = entities.length;
        scene._meditationPlayer = player;
        scene._meditationMovableEntities = entities.filter(entity => entity !== player);
      }
      movementResult = movementSystem.update(deltaTime, scene._meditationMovableEntities);

      // 移动中断检测由 meditationSystem.update 处理
    } else {
      // 正常更新所有实体
      movementResult = movementSystem.update(deltaTime, entities);
    }

    const contactWasLocked = movementSystem.isContactMovementLocked?.(player) === true;
    const beforeEntityCollision = capturePosition(player);
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameMovementOnly = now - phaseStartedAt;
      phaseStartedAt = now;
    }
    // 检查实体之间的碰撞；跳跃/跌落中的实体跳过（空中不受物体碰撞影响）；
    // 剧情倒地实体（plotDowned，如 S02 昏倒的主角）同样跳过——倒地者不应被周围人群的
    // 碰撞分离力推走，否则士兵一聚拢就会把主角挤出场景。
    // 搬运中的担架兵（carryState='carrying'，担架载具成员）也跳过：其位置由军团指挥
    // 每帧刚性贴位（±18px，小于碰撞半径和），参与分离会与贴位逻辑打架推挤组合体。
    const playerSquadArmyId = player?.getComponent?.('squadMember')?.armyId || scene.playerArmyId || '';
    const isFriendlyToCommander = other => {
      if (!other || other === player || other.faction === 'enemy' || other.type === 'prop' || other.type === 'resourceNode') return false;
      if (other.faction === 'ally' || other.faction === 'friendly' || other.faction === 'player') return true;
      const member = other.getComponent?.('squadMember');
      return Boolean(playerSquadArmyId && member?.armyId === playerSquadArmyId);
    };
    collisionSystem.update(entities, {
      skipEntity: entity => jumpSystem?.isJumping?.(entity) === true
        || waterFlowSystem?.isActiveFor?.(entity) === true
        || (entity === player && playerInWater)
        || entity?.plotDowned === true
        || entity?.getComponent?.('commandState')?.carryState === 'carrying',
      // 当前操控的主将拥有移动优先权：己方将领与小兵承担全部分离位移，不能把主将挤走；
      // 敌人仍沿用双向推挤，避免改变战斗碰撞手感。
      isImmovable: entity => entity === player,
      shouldYieldToImmovable: isFriendlyToCommander,
      // 主将 32px 近身禁区：己方将领与小兵不得贴身进入，侵入即由小兵/将领承担位移推到圈缘（主将不动）
      guardAnchor: player,
      guardRadius: 32,
      guardFilter: isFriendlyToCommander
    });
    const pushedByEntity = positionChanged(beforeEntityCollision, player);

    const beforeTerrainCollision = capturePosition(player);
    // 检查地形碰撞（编辑器场景有 terrain 时生效）
    scene.checkTerrainCollision();
    const pushedByTerrain = positionChanged(beforeTerrainCollision, player);

    // 已处于碰撞停顿且本帧再次被推出时固定玩家和镜头锚点；碰撞器仍可把其他实体推出。
    if (contactWasLocked && (pushedByEntity || pushedByTerrain)) {
      movementSystem.restoreContactLockAnchor?.(player);
    }
    const movementContact = movementResult?.playerBlocked === true || pushedByEntity || pushedByTerrain;
    if (movementContact && player) {
      // 只有地形/静态障碍/重规划失败才累计“被障碍持续阻挡”的自动停止时长；
      // 实体（怪物/敌人）顶撞属于动态碰撞，不算障碍，避免怪物一出现就把玩家“卡住”。
      // 同时战斗状态不累计，防止战前/战中的单帧时序滞后触发自动停止。
      const obstacleBlocked = movementResult?.playerBlocked === true || pushedByTerrain;
      if (obstacleBlocked && combatSystem?.isInCombat?.() !== true) {
        movementSystem._accumulateBlockedTime?.(player, deltaTime);
      }
    } else if (player && combatSystem?.isInCombat?.() !== true) {
      // 本帧未被静态障碍阻挡（或仅被怪物顶撞），清除残留的自动停止累计，
      // 避免障碍消失（怪物移开等）后玩家仍被“卡住”直到松开方向键。
      movementSystem._clearBlockedAccumulator?.(player);
    }
    // 非战斗碰撞只走既有的接触停顿和自动停止，不再执行自动 A* 重规划。
    // 战斗状态不启动碰撞停顿，移动保持即时响应，战斗结束后恢复。
    // 仅地形/静态障碍顶撞才触发碰撞停顿；实体（怪物/NPC）顶撞不算，避免怪物一出现就卡住玩家。
    const obstacleContact = movementResult?.playerBlocked === true || pushedByTerrain;
    movementSystem.setMovementContact?.(
      player,
      obstacleContact && combatSystem?.isInCombat?.() !== true
    );

    // 玩家与实体位置已完成本帧移动和碰撞修正后再更新相机，
    // 避免相机长期落后一帧并放大不均匀 deltaTime 造成的画面跳动。
    camera.update(deltaTime);

    // 相机后处理钩子（子类可覆盖，如限制相机在大地图边缘）
    scene.postCameraUpdate();
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameMovementCollision = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 处理敌人选中
    scene.handleEnemySelection();

    // 对话/旁白演出期间冻结战斗与 AI：怪物不索敌、不决策、不移动、不结算攻击
    // （含扑击冲刺/击飞滑行/伤害数字推进），战斗态维持对话前状态——既不会被附近
    // 敌人拉入战斗（对话一结束就"已在战斗中"），也不会推进脱战倒计时。
    // 对话框关闭后世界恢复运转（与玩家侧 SceneCombatActions 的对话守卫对称）。
    const dialogueActive = scene.dialogueSystem?.isDialogueActive?.() === true;

    // 更新AI系统（使用节流）
    if (!dialogueActive && scene.performanceOptimizer.shouldUpdate('ai')) {
      aiSystem.update(deltaTime, entities, combatSystem, frameProfile || null);
    }

    // 更新战斗系统
    if (!dialogueActive) {
      combatSystem.update(deltaTime, entities);

      // 更新战斗状态（通过 CombatSystem）
      combatSystem.updateCombatState(deltaTime, entities);
    }

    // 更新打坐状态（通过冥想系统）
    meditationSystem.update(deltaTime, player);

    // 更新区域效果（Buff 多边形）
    if (zoneEffectSystem) {
      // 延迟收集 buffZone（terrain 异步加载完成后）
      if (!scene._buffZonesCollected) {
        scene._collectBuffZones();
      }
      zoneEffectSystem.update(deltaTime, entities);
    }

    // 延迟收集场景剧情路径（顶层 paths，army.march routeId 等消费 _scenePathMap）
    if (!scene._scenePathsCollected) {
      scene._collectScenePaths?.();
    }

    // 更新装备系统
    equipmentSystem.update(deltaTime, entities);
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameAiCombat = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 更新序章系统
    scene.tutorialSystem.update(deltaTime, scene.getGameState());
    scene.dialogueSystem.update(deltaTime);
    // 任务状态只能由 Authority command 驱动；过期检查同样通过 quest.expire command 提交。
    // 数据驱动触发器（timer 类）——仅当场景调用过 initGameLoader 才存在
    if (scene.gameLoader) scene.gameLoader.update(deltaTime);
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameGameplay = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 更新特效（使用节流）
    if (scene.performanceOptimizer.shouldUpdate('effects')) {
      combatEffects.update(deltaTime);
      skillEffects.update(deltaTime);
    }
    floatingTextManager.update(deltaTime);
    if (scene.notificationSystem) scene.notificationSystem.update(deltaTime * 1000);
    const particleProfile = scene.debugMode === true && scene._framePerformanceProfile?.current
      ? scene._framePerformanceProfile.current
      : null;
    const particleUpdateStartedAt = particleProfile ? performance.now() : 0;
    particleSystem.update(deltaTime);
    if (particleProfile) {
      particleProfile.particleUpdate = performance.now() - particleUpdateStartedAt;
      particleProfile.activeParticles = particleSystem.getActiveCount?.() || 0;
    }
    // 特效区域粒子生成
    if (effectZoneRenderer) {
      const effectZoneStartedAt = particleProfile ? performance.now() : 0;
      effectZoneRenderer.update(deltaTime);
      if (particleProfile) {
        particleProfile.effectZoneEmit = performance.now() - effectZoneStartedAt;
        particleProfile.effectZones = effectZoneRenderer.getZoneCount?.() || 0;
      }
    }

    // 任务点引导闪光：世界粒子信标（标记点由 SceneHudUpdater 每帧喂送）
    if (taskMarkerBeacon) taskMarkerBeacon.update(deltaTime);

    // 更新武器渲染器
    if (weaponRenderer) {
      const currentTime = performance.now() / 1000; // 转换为秒
      weaponRenderer.update(deltaTime, currentTime);
    }

    // 更新敌人武器渲染器
    if (enemyWeaponRenderer) {
      enemyWeaponRenderer.update(deltaTime);

      // 检查武器飞行路径上的碰撞
      if (weaponRenderer?.thrownWeapon.flying) {
        weaponRenderer.checkThrowPathCollision(entities, this._onThrownWeaponHit);
      }

      // 检查武器拾取
      if (weaponRenderer?.isWeaponThrown() && !weaponRenderer.thrownWeapon.flying) {
        pickupSystem.checkWeaponPickup(player);
      }
    }
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateFrameEffects = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 对话输入在系统更新后消费，保持打字机和选项节点原有顺序。
    if (inputFlow) inputFlow.afterSystems();
    else if (services.dialogue) services.dialogue.checkContinue();
    else scene.checkDialogueContinue();

    // HUD 面板和对话框状态集中更新；小地图仍在实体清理后刷新。
    hudUpdater?.updatePanels(deltaTime);
    hudUpdater?.updateDialogue(deltaTime);

    // 普通拾取已由 SceneInputFlow 的 PICKUP 处理者完成；这里不再轮询 E，
    // 避免同一输入在路由和旧系统路径中重复结算。

    // 移除死亡实体
    scene.removeDeadEntities();
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateUiCleanupDeadRemoval = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 更新小地图数据（玩家、敌人、相机和多 terrain 缓存）。
    hudUpdater?.updateMinimap(deltaTime);
    if (frameProfile) {
      const now = performance.now();
      frameProfile.updateUiCleanupMinimap = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 输入清帧必须保持在原有的正常帧末尾；转场提前返回路径只 releaseFrame。
    // 采样时传帧画像：Runtime 会逐钩子计时写入 frameProfile.afterSceneHooks（长帧归因用）。
    runtime?.runFramePhase?.(FramePhase.AFTER_SCENE, deltaTime, { scene, frameToken, profile: frameProfile });
    if (inputFlow) inputFlow.flush();
    else if (runtime) runtime.flushInput({ frameToken });
    else inputManager.update();
    if (frameProfile) {
      const now = performance.now();
      // AFTER_SCENE 相位：军团指挥姿态机、S01S02 剧情协调器、教程事件源等后置更新
      frameProfile.updateUiCleanupAfterScenePhase = now - phaseStartedAt;
      phaseStartedAt = now;
    }

    // 性能监控关闭时不做计时、可见实体裁剪、纹理遍历和对象池快照。
    if (monitorEnabled) {
      const updateTime = performance.now() - updateStartTime;
      scene.performanceMonitor.update(deltaTime, {
        entityCount: entities.length,
        visibleEntityCount: scene.isometricRenderer ? scene.isometricRenderer.cullEntities(entities).length : 0,
        particleCount: particleSystem.getActiveCount(),
        poolStats: scene.performanceOptimizer.getPoolStats(),
        updateTime,
        drawCallsPerFrame: scene._drawCallCount || 0,
        textureMemory: scene._estimateTextureMemory()
      });
    }
    if (frameProfile) {
      frameProfile.updateFrameUiCleanup = performance.now() - phaseStartedAt;
    }
  }

  /** 稳定的投掷命中回调，避免飞行期间每帧创建闭包。 @private */
  _handleThrownWeaponHit(enemy, isFinalTarget) {
    const scene = this.scene;
    const context = this.context || scene.context || null;
    const player = scene.playerEntity || context?.player?.entity || null;
    const combatSystem = context?.systems?.combat || null;
    const floatingTextManager = context?.presentation?.floatingTextManager || null;
    const stats = player?.getComponent('stats');
    const playerTransform = player?.getComponent('transform');
    const enemyTransform = enemy?.getComponent('transform');
    if (!stats || !playerTransform || !enemyTransform) return;

    const multiplier = isFinalTarget ? 3 : 0.3;
    const finalDamage = Math.floor((stats.attack || 15) * multiplier);
    const dx = enemyTransform.position.x - playerTransform.position.x;
    const dy = enemyTransform.position.y - playerTransform.position.y;
    const distance = Math.hypot(dx, dy);
    // CombatSystem 可能保留该对象用于本次结算，不能跨命中复用可变对象。
    const knockbackDirection = distance > 0
      ? { x: dx / distance, y: dy / distance }
      : { x: 1, y: 0 };

    combatSystem.applyDamage(enemy, finalDamage, knockbackDirection, '投掷武器', {
      sourceEntity: player,
      attackKind: 'throw'
    });
    floatingTextManager.addText(
      enemyTransform.position.x,
      enemyTransform.position.y - 60,
      isFinalTarget ? '投掷伤害 300%' : '投掷伤害 30%',
      isFinalTarget ? '#ff0000' : '#ffaa00'
    );
  }
}

export default SceneFramePipeline;
