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
 * SceneArmyCommandFlow - 武装单位行为内核装配流（军团体系：一张名册）
 *
 * 职责：
 * - 装配 ArmyCommandSystem 行为内核（阵型偏移/姿态机/搬运/建造/命令倒计时）
 * - 扫描 entityStore 中带 SquadMemberComponent 的实体并注册（玩家军）；玩家军模板
 *   （armies 定义 owner 缺省或 'player'）士兵的 armyId 统一改写为军团 id
 * - 士兵入列许可（admitSoldier）：放置生成阶段按总兵力把关（可统兵），同屏满员编入后备
 * - 玩家指挥入口 = 军团指挥条五档（CompanionListPanel，SceneCompanionSquadFlow）；
 *   旧编组选择槽循环（Tab/手柄 LB/框选/点选/编组 HUD）已退役
 * - 建造作业由任务/触发器经 ArmyCommandSystem.startConstruction() 驱动，
 *   完成后经 onConstructionComplete 生成工程物实体（渲染层自绘外观）
 */
import { FramePhase } from './GameSceneRuntime.js';
import { ArmyCommandSystem } from '../../systems/ArmyCommandSystem.js';
import { ITEM_LIFECYCLE_COMMANDS } from '../../systems/ItemLifecycleService.js';

export class SceneArmyCommandFlow {
  /**
   * @param {Object} scene - 游戏场景（需 entityStore/inputManager/camera/sceneRuntime/movementSystem）
   */
  constructor(scene) {
    this.scene = scene;
    this.system = new ArmyCommandSystem({ camera: scene.camera || null });
    /** 已套用内容库 defaultStance 的分队（避免每帧覆盖）。 */
    this._defaultStanceApplied = new Set();
    this._prevInCombat = false;
    this._attached = false;
    /** 本帧已入列未同步的士兵数（生成阶段 admitSoldier 计数，syncUnits 归零） */
    this._pendingAdmits = 0;
    /** 满员提示去重（每批生成提示一次，syncUnits 归零） */
    this._legionFullTipPending = false;
    /** 编入后备提示去重（同上） */
    this._reserveTipPending = false;
    this._admitBound = null;
  }

  /** 系统就绪后调用一次：帧更新钩子，并接管 MovementSystem 右键。 */
  attach() {
    if (this._attached) return this;
    this._attached = true;
    const scene = this.scene;
    this.system.setInputManager?.(scene.inputManager || null);
    this.system.setCombatSystem?.(scene.combatSystem || null);
    this.system.setCommanderProvider?.(() => scene.playerEntity || null);
    // 箭塔射击特效：木箭抛射物进 SkillEffects 管线（伤害已在 updateTowers 即时结算，
    // 投射物纯表现，onHit 不重复扣血）。塔顶(塔身高 ~44px)射向目标当前位置。
    this.system.onTowerShoot = ({ from, to }) => {
      const effects = scene.context?.presentation?.skillEffects || null;
      if (!effects || typeof to?.x !== 'number') return;
      const startX = Number(from?.x) || 0;
      const startY = (Number(from?.y) || 0) - 44;
      const dx = to.x - startX;
      const dy = to.y - startY;
      const dist = Math.hypot(dx, dy) || 1;
      const speed = 480;
      effects.projectiles?.push?.({
        position: { x: startX, y: startY },
        velocity: { x: dx / dist * speed, y: dy / dist * speed },
        elapsed: 0,
        maxLife: Math.max(0.1, dist / speed),
        arcHeight: 18,
        target: { x: to.x, y: to.y },
        onHit: null,
        color: '#d8c090',
        shape: 'rect',
        size: 5,
        completed: false
      });
    };
    // 随行小队档位提供器：剧情行军抵达后 companion 单位按小队当前档位恢复（默认防守）
    this.system.setCompanionStanceProvider?.(() => scene.companionSquadSystem?.getStance?.() || 'hold');
    // 战场寻路阻挡源：场景碰撞多边形（地形/栅栏/建筑）+ 工程物；方阵区块 + 射线边缘绕行 + 缓存
    this.system.setCollisionShapesProvider?.(() => scene._terrainBinding?.getCollisionShapes?.() || []);
    // 营地栅栏引导：单位与目标被栅栏环隔开时按开放营门绕行（回营/出营不顶栅栏卡死）
    this.system.setFenceNavigationProvider?.(({ from, to, state }) => (
      scene.campFoundation?.resolveFenceNavigationRoute?.(from, to, state) || null
    ));
    // 主将大旗指挥笼罩：站立大旗指挥范围内的士兵才享受阵型加成 / 执行脱队追击
    this.system.setCommandBannerProvider?.(entity => scene.mainBannerSystem?.getCommandAuraForEntity?.(entity) || null);
    // 全军撤退退回大营：优先场景营地营心（S02 campFoundation），未扎营回退玩家当前营地/出生营锚
    this.system.setRetreatGoalProvider?.(() => (
      scene.campFoundation?.getRetreatCampPosition?.()
      || scene.getRetreatCampPosition?.()
      || null
    ));
    this._syncLegionId();
    this._wireAdmission();
    this._enableBuildingCollision(scene);
    this.system.onConstructionComplete = (commandKey, pos, def) => this._spawnConstructionEntity(commandKey, pos, def);
    scene.sceneRuntime?.onFramePhase?.(FramePhase.AFTER_SCENE, deltaTime => this.update(deltaTime), 'armyCommand');
    return this;
  }

  /** 工程物阻挡：把 building 层加入实体碰撞（既有建筑实体获得正确的"建筑挡人"语义）。 */
  _enableBuildingCollision(scene) {
    const collision = scene.collisionSystem;
    if (!collision?.collidableLayers || collision.collidableLayers.includes('building')) return;
    collision.collidableLayers.push('building');
    collision._collidableLayers?.add?.('building');
  }

  /** 建造完成：生成工程物建筑实体（BuildingComponent 碰撞 + flow 自绘外观）。 */
  _spawnConstructionEntity(commandKey, pos, def) {
    const scene = this.scene;
    // 开垦屯田 / 开挖水渠走专门农事水利流（生成季收田/灌溉渠，不生成碰撞建筑块）
    if ((commandKey === 'farmReclaim' || commandKey === 'canalDig') && scene.farmIrrigationFlow) {
      scene.farmIrrigationFlow.handleConstructionComplete(commandKey, pos);
      return;
    }
    const factory = scene.entityFactory;
    try {
      const entity = factory?.createBuilding?.({
        id: `construction-${commandKey}-${Date.now()}`,
        buildingType: 'generic',
        name: def.label,
        position: { x: pos.x, y: pos.y },
        footprint: def.footprint,
        colliderRadius: def.footprint / 2,
        team: 'friendly',
        width: def.footprint + 14,
        height: def.footprint + 14
      });
      if (entity) {
        entity.constructionKind = commandKey;
        scene.entityStore?.add?.(entity);
      }
    } catch (error) {
      console.warn('[SceneArmyCommandFlow] 工程物实体生成失败', error?.message || error);
    }
  }

  update(deltaTime = 0) {
    const profile = this.scene?.debugMode === true && this.scene._framePerformanceProfile?.current
      ? this.scene._framePerformanceProfile.current
      : null;
    let phaseAt = profile ? performance.now() : 0;
    this.system.setEnemies(this.scene.enemyEntities || []);
    this._handleCombatEdge();
    if (profile) { profile.armyCommandFlowPre = performance.now() - phaseAt; phaseAt = performance.now(); }
    this.system.update(deltaTime, undefined, profile);
    this._updateBattlefieldCleanup(deltaTime);
    if (profile) { profile.armyCommandSystemUpdate = performance.now() - phaseAt; phaseAt = performance.now(); }
    this._syncLegionId();
    this._wireAdmission();
    this.syncUnits();
    if (profile) profile.armyCommandFlowSync = performance.now() - phaseAt;
  }

  /**
   * 战斗态沿检测（战前预设）：开战瞬间应用内容库 per 军预设姿态，
   * 战斗结束全员回归跟随武将。无预设（全跟随）时应用为幂等无感。
   */
  _handleCombatEdge() {
    const inCombat = this.system.combatSystem?.isInCombat?.() === true;
    if (inCombat === this._prevInCombat) return;
    this._prevInCombat = inCombat;
    if (inCombat) this.system.applySquadPresets();
    else this.system.resetSquadsToEscort();
  }

  /** 渲染入口（SceneRenderPipeline overlay 回调）：工程物自绘（HUD 已由随行小队团队框接管）。 */
  render(ctx) {
    this.scene.farmIrrigationFlow?.render?.(ctx);
    this._drawConstructions(ctx);
  }

  /** 工程物自绘：施工中=脚手架+进度，完成=按命令类型的色块造型（建筑实体负责碰撞）。 */
  _drawConstructions(ctx) {
    const camera = this.scene.camera;
    if (!camera?.worldToScreen) return;
    const constructions = this.system.constructions || [];
    if (!constructions.length && !this.system.constructionJob) return;
    ctx.save();
    for (const construction of constructions) {
      const screen = camera.worldToScreen(construction.pos.x, construction.pos.y);
      if (!screen) continue;
      const size = construction.footprint;
      ctx.fillStyle = construction.commandKey === 'pit' ? 'rgba(40, 30, 20, 0.8)'
        : construction.commandKey === 'camp' ? 'rgba(120, 90, 50, 0.85)'
        : 'rgba(110, 85, 55, 0.92)';
      ctx.strokeStyle = 'rgba(201, 162, 39, 0.8)';
      ctx.lineWidth = 1.5;
      if (construction.commandKey === 'caltrops') {
        // 鹿角：交叉木桩
        ctx.beginPath();
        ctx.moveTo(screen.x - size / 2, screen.y + size / 4);
        ctx.lineTo(screen.x + size / 2, screen.y - size / 4);
        ctx.moveTo(screen.x - size / 2, screen.y - size / 4);
        ctx.lineTo(screen.x + size / 2, screen.y + size / 4);
        ctx.moveTo(screen.x, screen.y - size / 2);
        ctx.lineTo(screen.x, screen.y + size / 2);
        ctx.stroke();
      } else if (construction.commandKey === 'tower') {
        // 箭塔：木塔身（梯形）+ 顶部平台 + 射击口点 + 黄旗
        const bodyW = size * 0.72;
        const bodyH = size * 1.15;
        const top = screen.y - bodyH;
        ctx.fillStyle = 'rgba(96, 70, 44, 0.95)';
        ctx.beginPath();
        ctx.moveTo(screen.x - bodyW * 0.38, screen.y);
        ctx.lineTo(screen.x - bodyW * 0.22, top);
        ctx.lineTo(screen.x + bodyW * 0.22, top);
        ctx.lineTo(screen.x + bodyW * 0.38, screen.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(201, 162, 39, 0.8)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(screen.x - bodyW * 0.5, top - 6, bodyW, 6);
        ctx.fillStyle = 'rgba(30, 22, 14, 0.9)';
        ctx.fillRect(screen.x - 3, top + 4, 6, 6);
        ctx.fillStyle = 'rgba(201, 162, 39, 0.9)';
        ctx.fillRect(screen.x + bodyW * 0.5, top - 20, 2, 14);
        ctx.fillRect(screen.x + bodyW * 0.5 + 2, top - 20, 10, 7);
      } else {
        ctx.beginPath();
        ctx.ellipse(screen.x, screen.y, size / 2, size / 2 * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    // 施工中：脚手架 + 进度环
    const job = this.system.constructionJob;
    if (job && !job.done) {
      const screen = camera.worldToScreen(job.pos.x, job.pos.y);
      if (screen) {
        const ratio = job.total > 0 ? 1 - job.countdown / job.total : 0;
        ctx.strokeStyle = 'rgba(201, 162, 39, 0.9)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 18, -Math.PI / 2, -Math.PI / 2 + ratio * Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.lineWidth = 1;
        ctx.strokeRect(screen.x - job.def.footprint / 2, screen.y - job.def.footprint / 2, job.def.footprint, job.def.footprint);
      }
    }
    ctx.restore();
  }

  /**
   * 扫描实体仓库，把带 SquadMemberComponent 的未注册实体登记进军团（幂等，可外部提前调用）。
   * 一张名册：玩家军模板（armies 定义 owner 缺省或 'player'）生成的士兵 armyId 统一改写为
   * 军团 id——名册、五档指挥、大地图军团都以军团 id 为唯一键，不存在独立的随行小队编制。
   */
  syncUnits() {
    const entities = this.scene.entityStore?.all || [];
    const armies = this.scene.gameLoader?.registries?.armies;
    const legionId = this._legionId();
    this._pendingAdmits = 0;
    this._legionFullTipPending = false;
    this._reserveTipPending = false;
    for (const entity of entities) {
      const member = entity?.getComponent?.('squadMember');
      if (!member) continue;
      if (entity.isDead === true || entity.isDying === true || entity.isCorpse === true) {
        this.system.unregisterUnit(entity);
        continue;
      }
      if (legionId && member.armyId !== legionId && this._isPlayerArmy(armies, member.armyId)) {
        member.armyId = legionId;
      }
      // 归属过滤：owner 缺省＝玩家军；显式声明非 player 的编制（如张角亲军）不进入玩家指挥
      const owner = armies?.get?.(member.armyId)?.owner;
      if (typeof owner === 'string' && owner !== 'player') continue;
      this.system.registerUnit(entity, member);
      // 登记早于 armyId 改写的单位跟随改写（如剧情定向补注册先于本扫描）
      const registered = this.system.units.get(entity.id);
      if (registered && registered.armyId !== member.armyId) registered.armyId = member.armyId;
    }
    this._applyArmyDefaultStances();
  }

  /** 打扫战场开关（再次点击取消）：小兵自动捡地面物品（走 item.pickup 事务归当前主将所得）并清理普通战斗尸体。 */
  startBattlefieldCleanup() {
    if (this._cleanupState) {
      this._stopBattlefieldCleanup();
      this.scene._showScreenTip?.('已取消打扫战场。', { title: '打扫战场' });
      return { ok: true, cancelled: true };
    }
    this._cleanupState = {
      savedStance: new Map(), claims: new Map(), assignments: new Map(),
      scanAcc: 1, idleTime: 0, seq: 0, boot: Math.random().toString(36).slice(2, 8), remainingTargets: 0
    };
    this.scene._showScreenTip?.('打扫战场：小兵自动拾取战利品归入主将行囊，并收殓普通士兵尸体。再次点「打扫战场」可取消。', { title: '打扫战场' });
    return { ok: true, active: true };
  }

  _stopBattlefieldCleanup() {
    const state = this._cleanupState;
    if (!state) return;
    for (const unitId of state.assignments.keys()) {
      const entity = this.scene.entityStore?.getById?.(unitId);
      const command = entity?.getComponent?.('commandState');
      if (command) {
        command._battlefieldCleanup = false;
        command.goal = null;
      }
    }
    for (const [unitId, stance] of state.savedStance.entries()) {
      const entity = this.scene.entityStore?.getById?.(unitId);
      const command = entity?.getComponent?.('commandState');
      if (command) {
        command._battlefieldCleanup = false;
        command.stance = stance || 'hold';
        command.goal = null;
        const pos = entity?.getComponent?.('transform')?.position;
        command.post = (command.stance === 'hold' && pos) ? { x: pos.x, y: pos.y } : null;
      }
    }
    this._cleanupState = null;
  }

  _releaseCleanupAssignment(unitId, state) {
    const assignment = state.assignments.get(unitId);
    if (assignment?.targetId != null && state.claims.get(assignment.targetId) === unitId) {
      state.claims.delete(assignment.targetId);
    }
    state.assignments.delete(unitId);
    const entity = this.scene.entityStore?.getById?.(unitId);
    const command = entity?.getComponent?.('commandState');
    if (command) {
      command._battlefieldCleanup = false;
      command.goal = null;
      // 单兵任务完成/释放即恢复入列前档位（归队跟随或驻守），不残留 hold/goal
      if (state.savedStance.has(unitId)) {
        const stance = state.savedStance.get(unitId) || 'hold';
        state.savedStance.delete(unitId);
        command.stance = stance;
        const pos = entity?.getComponent?.('transform')?.position;
        command.post = (stance === 'hold' && pos) ? { x: pos.x, y: pos.y } : null;
      }
    }
  }

  _updateBattlefieldCleanup(deltaTime) {
    const state = this._cleanupState;
    if (!state) return;
    const scene = this.scene;
    const commander = scene.playerEntity;
    if (!commander || commander.isDead === true) { this._stopBattlefieldCleanup(); return; }
    const dt = Math.max(0, Number(deltaTime) || 0);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // 1) 逐帧校验已派发单位：目标失效则释放；贴近目标即结算拾取/收尸
    for (const [unitId, assignment] of [...state.assignments.entries()]) {
      const unitEntity = scene.entityStore?.getById?.(unitId);
      const target = assignment.target;
      const targetPos = target?.getComponent?.('transform')?.position || (target && Number.isFinite(target.x) ? target : null);
      const unitPos = unitEntity?.getComponent?.('transform')?.position;
      const targetGone = !target || (assignment.kind === 'item' && target.picked === true)
        || (assignment.kind === 'corpse' && target.isCorpse !== true);
      if (!unitEntity || unitEntity.isDead === true || unitEntity.isDying === true || !unitPos || !targetPos || targetGone) {
        this._releaseCleanupAssignment(unitId, state);
        continue;
      }
      // 清理途中贴向目标时若已进入警戒战斗，由姿态机先接敌；脱战后再继续走向 goal
      const dist = Math.hypot(targetPos.x - unitPos.x, targetPos.y - unitPos.y);
      if (dist > 38) {
        const command = unitEntity.getComponent?.('commandState');
        if (command && (!command.goal || Math.hypot(command.goal.x - targetPos.x, command.goal.y - targetPos.y) > 8)) {
          command.goal = { x: targetPos.x, y: targetPos.y };
        }
        continue;
      }
      this._releaseCleanupAssignment(unitId, state);
      if (assignment.kind === 'item') {
        const gateway = scene.sceneRuntime?.commandGateway;
        if (gateway) {
          target._cleanupInFlight = true;
          const quantity = Math.max(1, Math.floor(Number(target.quantity || target.getComponent?.('itemProjection')?.quantity) || 1));
          Promise.resolve(gateway.execute({
            intentType: ITEM_LIFECYCLE_COMMANDS.PICKUP,
            actorRef: commander.id,
            operationId: `cleanup:${state.boot}:${++state.seq}`,
            payload: { groundId: target.id, quantity }
          })).then(result => {
            target._cleanupInFlight = false;
            const ok = result?.ok === true || result?.committed === true || result?.status === 'committed';
            if (!ok) target._cleanupRetryAt = now + 3000;
          }).catch(() => { target._cleanupInFlight = false; target._cleanupRetryAt = now + 3000; });
        }
      } else {
        const placements = scene.context?.services?.placements || null;
        let removedByPlacement = false;
        try {
          if (target.placementId && placements?.tombstonePlacement) {
            const res = placements.tombstonePlacement(target.placementId, { reason: 'battlefieldCleanup' });
            removedByPlacement = res?.ok === true;
          }
        } catch { /* 无 canonical 放置时直接移除 */ }
        if (!removedByPlacement) scene.entityStore?.remove?.(target);
      }
    }

    // 2) 0.25 秒扫描补派新目标（最多并发 16 名搬运小兵，避免全军拥挤）
    state.scanAcc += dt;
    if (state.scanAcc < 0.25) return;
    const stepDt = state.scanAcc;
    state.scanAcc = 0;
    const legionId = this._legionId();
    const anchor = commander.getComponent?.('transform')?.position || { x: 0, y: 0 };
    const maxRangeSq = 1000 * 1000;
    const inRange = p => p && ((p.x - anchor.x) ** 2 + (p.y - anchor.y) ** 2) <= maxRangeSq;
    const targets = [];
    const seenItemIds = new Set();
    for (const list of [scene.entityStore?.equipmentItems || [], scene.entityStore?.pickups || []]) {
      for (const item of list) {
        if (!item || item.picked === true || item._cleanupInFlight === true) continue;
        if (item._cleanupRetryAt && item._cleanupRetryAt > now) continue;
        const dedupeKey = item.id ?? item;
        if (seenItemIds.has(dedupeKey)) continue;
        seenItemIds.add(dedupeKey);
        const pos = item.getComponent?.('transform')?.position || (Number.isFinite(item.x) ? item : null);
        if (!pos || !inRange(pos)) continue;
        if (!state.claims.has(item.id)) targets.push({ kind: 'item', target: item, pos });
      }
    }
    for (const entity of scene.entityStore?.all || []) {
      if (entity?.isCorpse !== true || entity._cleanupInFlight === true) continue;
      const node = entity.getComponent?.('resourceNode');
      // 有未采完资源节点的可采集尸体（如狼皮任务狼尸）留给玩家剥皮，小兵不碰
      if (node && node.depleted !== true && Number(node.remaining) > 0) continue;
      const pos = entity.getComponent?.('transform')?.position;
      if (!inRange(pos)) continue;
      if (!state.claims.has(entity.id)) targets.push({ kind: 'corpse', target: entity, pos });
    }
    state.remainingTargets = targets.length;
    const freeUnits = [];
    for (const unit of this.system.units.values()) {
      if (!unit || (legionId ? unit.armyId !== legionId : this.system._isPlayerLegion?.(unit) !== true)) continue;
      const entity = unit.entity;
      if (!entity || entity.isDead === true || entity.isDying === true || entity.isMainBanner === true || entity.isGeneral === true) continue;
      if (entity === commander || state.assignments.has(entity.id)) continue;
      const command = entity.getComponent?.('commandState');
      if (!command || command.carryState) continue;
      freeUnits.push(entity);
    }
    const pairs = Math.min(16, targets.length, freeUnits.length);
    for (let index = 0; index < pairs; index += 1) {
      // 贪心最近配对：给当前空闲小兵找最近的未认领目标
      const worker = freeUnits[index];
      const workerPos = worker.getComponent?.('transform')?.position || anchor;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let t = index; t < targets.length; t += 1) {
        if (state.claims.has(targets[t].target.id)) continue;
        const tp = targets[t].pos;
        const d = (tp.x - workerPos.x) ** 2 + (tp.y - workerPos.y) ** 2;
        if (d < bestDist) { bestDist = d; bestIdx = t; }
      }
      const chosen = targets[bestIdx];
      if (!chosen || state.claims.has(chosen.target.id)) continue;
      targets[bestIdx] = targets[index];
      targets[index] = chosen;
      const command = worker.getComponent('commandState');
      if (!state.savedStance.has(worker.id)) state.savedStance.set(worker.id, command.stance || 'hold');
      command._battlefieldCleanup = true;
      command.stance = 'hold';
      command.post = null;
      command.goal = { x: chosen.pos.x, y: chosen.pos.y };
      state.claims.set(chosen.target.id, worker.id);
      state.assignments.set(worker.id, { kind: chosen.kind, target: chosen.target, targetId: chosen.target.id });
    }

    if (state.assignments.size === 0 && state.remainingTargets === 0) {
      state.idleTime += stepDt;
      if (state.idleTime >= 1.5) {
        this._stopBattlefieldCleanup();
        scene._showScreenTip?.('战场打扫完毕，捡到的战利品已归入您的行囊。', { title: '打扫战场' });
      }
    } else {
      state.idleTime = 0;
    }
  }

  /** 军团 id（companionRule.armyId；场景 playerArmyId 优先，其次名册系统自带）。 */
  _legionId() {
    return this.scene.playerArmyId || this.scene.companionSquadSystem?.getArmyId?.() || '';
  }

  /** 把军团 id 注入行为内核（名册档位恢复/守卫按它判定；装配时序不定故逐帧对账）。 */
  _syncLegionId() {
    const legionId = this._legionId();
    if (legionId && legionId !== this.system.getPlayerArmyId?.()) this.system.setPlayerArmyId?.(legionId);
  }

  /** 是否玩家军模板：军团 id 本身，或 armies 定义 owner 缺省 / 'player'。 */
  _isPlayerArmy(armies, armyId) {
    if (!armyId) return false;
    if (armyId === this._legionId()) return true;
    const owner = armies?.get?.(armyId)?.owner;
    return owner == null || owner === 'player';
  }

  /** 把入列许可钩子接到放置生成器（生成阶段按统兵上限把关；运行时晚于本流装配时逐帧补接）。 */
  _wireAdmission() {
    const spawner = this.scene.context?.services?.placements?.spawner;
    if (!spawner || spawner.admitSoldier === this._admitBound) return;
    this._admitBound = request => this.admitSoldier(request);
    spawner.admitSoldier = this._admitBound;
  }

  /**
   * 军团入列余量（纯读，只认总兵力）：已用 = max(名册人数, 军团存活实体数) + 后备
   * + 本批已许可数，对照可统兵（(统率+官职)×50）。名册含倒地待补位成员（仍占位），
   * 实体数覆盖「本帧刚入列、名册尚未同步」的窗口。
   * deploy = 同屏是否还有位置（对照同屏上限，技术约束）；false 时新兵编入后备不生成实体。
   * 名册系统缺席或可统兵为 0（如统率来源未就绪）时不设门槛。
   */
  getLegionAdmission() {
    const legionId = this._legionId();
    const squad = this.scene.companionSquadSystem;
    const capacity = Math.max(0, Number(squad?.getCommandCap?.()) || 0);
    if (!legionId || capacity <= 0) return { ok: true, gated: false, capacity, troops: 0, deploy: true };
    const pending = this._pendingAdmits || 0;
    const onScreen = Math.max(Number(squad?.getMemberCount?.()) || 0, this.countAliveLegion());
    const troops = onScreen + (Number(squad?.getReserve?.()) || 0);
    const screenCap = Math.max(0, Number(squad?.getCapacity?.()) || 0);
    return {
      ok: troops + pending < capacity,
      gated: true,
      capacity,
      troops,
      screenCap,
      onScreen,
      deploy: onScreen + pending < screenCap
    };
  }

  /** 军团存活成员数（阵亡不计；armyId = 军团 id）。 */
  countAliveLegion() {
    const legionId = this._legionId();
    if (!legionId) return 0;
    let count = 0;
    for (const entity of this.scene.entityStore?.all || []) {
      if (entity?.isDead === true) continue;
      if (entity?.getComponent?.('squadMember')?.armyId === legionId) count += 1;
    }
    return count;
  }

  /**
   * 士兵入列许可（PlacementSpawner 生成阶段逐兵调用 / 施粥入编调用）：
   * - 总兵力已满（可统兵）：不生成（不存在超上限），每批提示一次；
   * - 同屏已满：不生成实体，编入军团后备——阵亡后自动补位上场；出兵位登记为已消耗，
   *   重入 spawn / 读档不重复入列；
   * - 通过者 armyId 改写为军团 id。非玩家军原样放行。
   * @param {{armyId?:string, placementId?:string}} request
   * @returns {{ok:boolean, code?:string, armyId?:string, reserved?:boolean}}
   */
  admitSoldier({ armyId = '', placementId = '' } = {}) {
    const armies = this.scene.gameLoader?.registries?.armies;
    if (!this._isPlayerArmy(armies, armyId)) return { ok: true, armyId };
    const squad = this.scene.companionSquadSystem || null;
    const legionId = this._legionId();
    if (placementId && squad?.isConsumedPlacement?.(placementId)) {
      // 该出兵位的士兵已在后备：重入 spawn / 读档时跳过，不重复入列
      return { ok: true, reserved: true, alreadyCounted: true, armyId: legionId };
    }
    const admission = this.getLegionAdmission();
    if (admission.ok !== true) {
      if (!this._legionFullTipPending) {
        this._legionFullTipPending = true;
        this.scene._showScreenTip?.(
          `军团已满员（可统兵 ${admission.capacity}，现有 ${admission.troops}），超出的士兵未入列。`,
          { title: '军团' }
        );
      }
      return { ok: false, code: 'legionFull' };
    }
    if (admission.deploy !== true) {
      squad?.addReserve?.(1);
      if (placementId) squad?.consumePlacement?.(placementId);
      this.scene.companionSquadFlow?.requestPersist?.();
      if (!this._reserveTipPending) {
        this._reserveTipPending = true;
        this.scene._showScreenTip?.('同屏已满，新兵编入后备；有人阵亡时自动补位上场。', { title: '军团' });
      }
      return { ok: true, reserved: true, armyId: legionId };
    }
    this._pendingAdmits = (this._pendingAdmits || 0) + 1;
    return { ok: true, armyId: legionId };
  }

  /**
   * 内容库 armies 定义的 defaultStance → 该军的战前预设姿态
   * （预设机制的默认值来源，开战沿检测时由 applySquadPresets 应用；摊平后按 armyId 键控）。
   * 规则：只在该军预设仍是初始「跟随」时套用。
   */
  _applyArmyDefaultStances() {
    const armies = this.scene.gameLoader?.registries?.armies;
    if (!armies?.get) return;
    for (const unit of this.system.units.values()) {
      const armyId = unit.armyId;
      if (!armyId || this._defaultStanceApplied.has(armyId)) continue;
      this._defaultStanceApplied.add(armyId);
      // 显式声明始终套用（引擎缺省已改为 hold——未声明 defaultStance 的剧情军到场驻守，
      // 不再缺省跟随玩家；声明 escort 才跟随）。已手动 setArmyPreset 的军不覆盖。
      if (this.system.hasArmyPreset(armyId)) continue;
      const stance = armies.get(armyId)?.defaultStance;
      if (typeof stance !== 'string' || stance.length === 0) continue;
      const result = this.system.setArmyPreset(armyId, stance);
      if (result?.ok !== true) {
        console.warn('[SceneArmyCommandFlow] armies.defaultStance 非法，未套用', armyId, stance, result?.code || '');
      }
    }
  }
}

export default SceneArmyCommandFlow;
