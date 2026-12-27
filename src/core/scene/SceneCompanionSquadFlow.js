/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-10
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * SceneCompanionSquadFlow - 军团名册场景装配流（原随行小队；一张名册合并后即玩家军团）
 *
 * 职责：
 * - 挂接军团指挥条面板（CompanionListPanel：指挥条 + 状态行 + 将领层，由 ScenePanelLayout
 *   创建后经 attachHud 注入；uiClickHandler 点击已由其自行注册）
 * - 扫描 SquadMemberComponent（armyId = 军团 id，companionRule.armyId）同步名册与
 *   ArmyCommandSystem 注册
 * - 五档：PC 数字键 1-5 / 面板点选 → CompanionSquadSystem.setStance
 *   → ArmyCommandSystem.applyStanceToArmy(军团 id, stance)（姿态机执行跟随/接敌）
 * - 冲锋 4s 自动转进攻（CompanionSquadSystem.tick）
 * - 玩家倒地自动防守、起立恢复原档
 * - 阵亡补位：spawnMember → 从入场点复活/置位（无实体则放弃，兵源枯竭由领域层记账）
 * - 入档：storyState.companionSquad（变更即写，单一事实源）
 */
import { FramePhase } from './GameSceneRuntime.js';

/** 名册全场景扫描节流间隔（毫秒），与 SceneArmyOrderFlow 的 ARMY_SYNC_INTERVAL_MS 同口径。 */
const ROSTER_SYNC_INTERVAL_MS = 200;

export class SceneCompanionSquadFlow {
  /**
   * @param {Object} scene - 游戏场景
   * @param {Object} options
   * @param {Object} options.system - CompanionSquadSystem
   */
  constructor(scene, { system = null } = {}) {
    this.scene = scene;
    this.system = system;
    /** 亲卫队面板（CompanionListPanel）：ScenePanelLayout.composeHud 创建后经 attachHud 注入 */
    this.hud = null;
    this._attached = false;
    this._prevDowned = false;
    this._appliedStance = system?.getStance?.() || 'hold';
    /** 已应用阵型（指挥条切档 → 姿态机整队站位；运行时态不入档） */
    this._appliedFormation = system?.getFormation?.() || 'square';
    this._dirty = true;
    this._restored = false;
    /** 亲卫队按钮手动打开标记：面板可见性只由手动开关决定（不自动弹出） */
    this._hudUserShown = false;
    /** 上一帧面板可见性：可见→不可见翻转时取消亲卫选中（选框随面板关闭清除） */
    this._prevHudVisible = false;
    /** @type {Map<string, Object>} 成员蓝图（补位实体被清理后按此重建） */
    this._blueprints = new Map();
    /** 名册同步节流累加器（初值=间隔：首帧 update 立即同步） */
    this._rosterSyncAccumMs = ROSTER_SYNC_INTERVAL_MS;
  }

  /** 系统就绪后调用一次：注册帧更新与补位回调，并恢复入档名册（面板稍后 attachHud 注入）。 */
  attach() {
    if (this._attached) return this;
    this._attached = true;
    const scene = this.scene;
    if (this.hud) scene.uiClickHandler?.registerElement?.(this.hud);
    scene.sceneRuntime?.onFramePhase?.(FramePhase.AFTER_SCENE, deltaTime => this.update(deltaTime), 'companionSquad');
    this.onResize(scene.logicalWidth || 1280, scene.logicalHeight || 720);
    if (this.system) {
      this.system.spawnMember = (unitId, entry) => this._spawnReinforcement(unitId, entry);
      // 名册位蓝图提供者：补位在途入档时随带，读档后据此重建
      this.system.getBlueprint = unitId => this._blueprints.get(unitId) || null;
    }
    this._restoreFromStoryState();
    this._dirty = true;
    return this;
  }

  /** 注入亲卫队面板（ScenePanelLayout.composeHud 创建 CompanionListPanel 后调用）。 */
  attachHud(panel) {
    if (!panel || this.hud === panel) return this;
    this.hud = panel;
    // 面板构造（composeHud）早于系统装配时 scene.companionSquadSystem 尚不存在，
    // 面板 system 落成 null → 命令条不渲染；此处用装配流的系统补齐（命令条数据源）
    if (!panel.system && this.system) panel.system = this.system;
    // 面板点击已由 ScenePanelLayout 统一注册（避免重复注册告警）
    this.onResize(this.scene.logicalWidth || 1280, this.scene.logicalHeight || 720);
    return this;
  }

  /**
   * 布局同步（ScenePanelLayout.onResize / applyUILayout 调用）：
   * 合并面板定位由 _layoutCompanionListPanel 统一驱动（UI 编辑器矩形优先，否则跟随背包）。
   */
  onResize(width, height) {
    this._lastLayoutSize = { width, height };
    this._layoutPanel();
  }

  /** 亲卫队按钮/热键开关：面板可见性只由手动开关决定（不自动弹出）。 */
  toggleHud() {
    if (!this.hud) return false;
    this.hud.visible = this.hud.visible !== true;
    this._hudUserShown = this.hud.visible === true;
    if (this.hud.visible) this._layoutPanel();
    return this.hud.visible;
  }

  /** 面板内关闭按钮（✕）回调：与亲卫队按钮手动收起同语义。 */
  notifyPanelClosed() {
    this._hudUserShown = false;
    if (this.hud) this.hud.visible = false;
  }

  /** 每帧定位同步（便宜：编辑器矩形或跟随背包）。 */
  _layoutPanel() {
    if (this.hud) this.scene._ensurePanelLayout()?._layoutCompanionListPanel?.();
  }

  /** 滚轮滚动成员网格：指针悬停在面板上时消费滚轮累计增量（InputManager）。 */
  _handleHudScroll() {
    if (this.hud?.visible !== true) return;
    const input = this.scene.inputManager;
    const pointer = input?.getMousePosition?.();
    if (!pointer) return;
    if (!this.hud.containsPoint?.(pointer.x, pointer.y)) return;
    const delta = input.consumeWheelDelta?.();
    if (delta?.y) this.hud.handleWheel?.(delta.y);
  }

  /** @param {number} deltaTime - 毫秒 */
  update(deltaTime = 0) {
    if (!this.system) return;
    // 全场景名册扫描按 200ms 节流（热路径不逐帧扫 131+ 实体）；补位计时/档位转发仍每帧推进
    this._rosterSyncAccumMs += Math.max(0, Number(deltaTime) || 0);
    if (this._rosterSyncAccumMs >= ROSTER_SYNC_INTERVAL_MS) {
      this._rosterSyncAccumMs = 0;
      this.syncRoster();
    }
    this._handlePlayerDowned();
    this._handleOutsideClickClear();
    const tick = this.system.tick(deltaTime);
    this._chargeAutoConverted = tick.chargeConverted === true;
    if (tick.chargeConverted || tick.reinforced.length > 0) this._dirty = true;
    this._forwardStance();
    this._forwardFormation();
    this._handleHudScroll();
    // 面板可见性只由用户手动开关决定（2026-12-05 用户裁定：亲卫栏不要自动打开）——
    // 亲卫队按钮（F）/面板 ✕ 手动开合，不再随有亲卫自动弹出；档位切换只剩
    // 指挥条/军团面板点选（数字热键 1-5 已随「E 键只一个意思」语境移除——
    // 误触静默切档曾把全军拉向武将）。
    // debug 模式不强制开启本面板（debug 只负责隐藏按钮全显）。
    if (this.hud) {
      this.hud.visible = this._hudUserShown === true;
      // 面板可见→不可见翻转（✕/亲卫队按钮收起）→ 取消亲卫选中（选框随关闭清除）
      if (this.hud.visible !== true && this._prevHudVisible === true) {
        this.hud.clearSelection?.();
      }
      this._prevHudVisible = this.hud.visible === true;
      if (this.hud.visible === true) this._layoutPanel();
    }
    if (this._dirty) this._persist();
  }

  /**
   * 点击面板外取消亲卫选中（2026-11-29 用户裁定）：面板可见时点到面板外
   * （其它 UI 或世界层），选框回写 null；不消费本次点击（世界层照常响应）。
   */
  _handleOutsideClickClear() {
    if (!this.hud?.visible) return;
    const input = this.scene.inputManager;
    if (!input?.isMouseClicked?.()) return;
    const point = input.getMousePosition?.();
    if (!point) return;
    if (this.hud.containsPoint(point.x, point.y)) return;
    this.hud.clearSelection?.();
  }

  /**
   * 扫描实体仓库同步军团名册：新增成员登记进 ArmyCommandSystem 并入册，消失成员移出；
   * 倒地/阵亡状态回写领域层（阵亡由后备补位，见 removal 段）。
   */
  syncRoster() {
    const entities = this.scene.entityStore?.all || [];
    const present = new Set();
    const overflow = [];
    const army = this._armySystem();
    const legionId = this._legionId();
    const rosterIds = new Set(this.system.unitIds);
    const commandCap = this.system.getCommandCap?.() ?? Infinity;
    const currentTroops = this.system.getTroops?.() ?? this.system.unitIds.length;
    for (const entity of entities) {
      const member = entity?.getComponent?.('squadMember');
      if (!legionId || !member || member.armyId !== legionId) continue;
      present.add(entity.id);
      if (!this._blueprints.has(entity.id)) {
        this._blueprints.set(entity.id, {
          definitionId: entity.definitionId || entity.contentId || null,
          faction: entity.faction || null,
          name: entity.name || null,
          squadMember: {
            armyId: member.armyId,
            formationIndex: member.formationIndex ?? 0,
            unitClass: member.unitClass || ''
          }
        });
      }
      if (!rosterIds.has(entity.id)) {
        // legionFull 实体留在场上但不入册：用本轮一次快照预检跳过，避免逐个重复调 getCommandCap（统御/官职/加点链）
        if (currentTroops + 1 > commandCap) continue;
        const assigned = this.system.assign([entity.id]);
        if (!assigned.ok) {
          // 同屏已满：绕过入列许可直接出现的士兵编入后备、实体撤下（场上不留散兵）；
          // 可统兵已满（legionFull）只不登记，实体留给其生成方处置
          if (assigned.code === 'capacityExceeded') overflow.push(entity);
          continue;
        }
        rosterIds.add(entity.id);
        this._dirty = true;
      }
      army?.registerUnit?.(entity, member);
      // 新成员档位即入即对齐小队当前档（生成默认 assault 的新亲卫在「防守」档下不再跑位；
      // 防守=原地驻守：钉在入列位置，不随主将移动）
      const command = entity.getComponent?.('commandState');
      const rosterStance = this.system.getStance?.();
      // 骑兵冲锋只作用于骑兵：非骑兵成员不跟随名册的 charge 档位（保持自身档位/默认驻守）
      const isCavalry = String(member.unitClass || entity.unitClass || '').trim().toLowerCase() === 'cavalry';
      const currentStance = rosterStance === 'charge' && !isCavalry ? null : rosterStance;
      // 当前操控者的军令状态只保留给切回 AI 时使用，不能被名册档位同步覆盖。
      const playerControlled = entity === this.scene.playerEntity;
      if (command && currentStance && !playerControlled && command.stance !== currentStance) {
        command.stance = currentStance;
        if (currentStance === 'hold') {
          const transform = entity.getComponent?.('transform');
          command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
          command.goal = null;
        }
      }
      const rosterMemberState = this.system.members?.get?.(entity.id)?.state;
      // 伤亡只落结果：状态迁移时标记 _dirty，下一帧 _persist 写回 storyState.companionSquad
      if (entity.isDead === true) {
        if (rosterMemberState !== 'dead') {
          this.system.reportMemberKilled(entity.id);
          this._dirty = true;
        }
      } else if (entity.isDying === true || entity.isDowned === true) {
        if (rosterMemberState !== 'downed' && rosterMemberState !== 'dead') {
          this.system.reportMemberDowned(entity.id, { battleId: this._currentBattleId() });
          this._dirty = true;
        }
      }
    }
    let removed = false;
    for (const id of [...this.system.unitIds]) {
      if (present.has(id)) continue;
      // 补位在途（倒地/阵亡时已扣后备，含读档恢复）：保留名册占位，到期按蓝图重建上场
      if (this.system.hasPendingRefill?.(id)) continue;
      // 倒地/阵亡且蓝图已知：有后备则从后备补位（阵亡 = 损失 1 兵，补位者顶替该名册位）；
      // 无后备、或无蓝图（读档后的幽灵占位）才真正移出名册
      const state = this.system.members?.get?.(id)?.state;
      if ((state === 'downed' || state === 'dead') && this._blueprints.has(id)
        && this.system.refillFromReserve?.(id)) {
        this._dirty = true;
        continue;
      }
      this.system.dismiss([id]);
      this._blueprints.delete(id);
      removed = true;
    }
    // 同屏溢出的士兵：编入后备并撤下实体
    for (const entity of overflow) {
      this.system.addReserve?.(1);
      this.scene.entityStore?.remove?.(entity);
    }
    if (removed || overflow.length > 0) this._dirty = true;
  }

  _armySystem() {
    return this.scene.armyCommandFlow?.system || null;
  }

  /** 军团 id（名册系统自带，companionRule.armyId 给出）。 */
  _legionId() {
    return this.system?.getArmyId?.() || '';
  }

  _currentBattleId() {
    return this.scene.battleSystem?.definition?.battleId || 'field';
  }

  /** 数字键 1-5 热键已移除（2026-12-05 用户裁定：亲卫指挥条不与数字键关联）——
   *  档位切换只剩指挥条/军团面板点选。 */

  _handlePlayerDowned() {
    const downed = this.scene.isPlayerDowned?.() === true;
    if (downed === this._prevDowned) return;
    this._prevDowned = downed;
    this.system.setPlayerDowned(downed);
    this._dirty = true;
  }

  /** 档位变化 → 姿态机整军应用（跟随将领/全军进攻/原地防守/骑兵冲锋/全军撤退）。 */
  _forwardStance() {
    const stance = this.system.getStance();
    // 一次性消费「冲锋到时自动收敛」标记（同帧未变化也要清，避免残留误判）
    const autoConverted = this._chargeAutoConverted === true;
    this._chargeAutoConverted = false;
    if (stance === this._appliedStance) return;
    const previous = this._appliedStance;
    this._appliedStance = stance;
    // 冲锋 4s 到时自动收敛为进攻：只收敛仍处于 charge 的单位（骑兵），
    // 不能对全军广播 assault——非骑兵没被冲锋打断，保持原档位（2026-12-21 拍板）。
    if (autoConverted && previous === 'charge' && stance === 'assault') {
      this._armySystem()?.convergeChargeToAssault?.(this._legionId());
    } else {
      this._applyStance(stance);
    }
    this._dirty = true;
  }

  _applyStance(stance) {
    const legionId = this._legionId();
    if (legionId) this._armySystem()?.applyStanceToArmy?.(legionId, stance);
  }

  /** 阵型变化 → 姿态机整队站位（方阵/锋矢/鹤翼/雁行；2026-12-06 指挥条阵型按钮）。 */
  _forwardFormation() {
    const formation = this.system.getFormation?.();
    if (!formation || formation === this._appliedFormation) return;
    this._appliedFormation = formation;
    this._armySystem()?.setFormation?.(formation);
  }

  /**
   * 补位（后备上场）：优先复活同名实体；实体已被清理时按蓝图经场景适配器重建（3B 接线）——
   * 蓝图取首次登记缓存，读档恢复的补位在途取入档时随带的蓝图。仍无定义/工厂则返回 false
   * （领域层保留待补位记账，不静默丢弃）。
   */
  _spawnReinforcement(unitId, entry = null) {
    const scene = this.scene;
    const entities = scene.entityStore?.all || [];
    const entity = entities.find(item => item?.id === unitId) || null;
    if (!entity) {
      const blueprint = this._blueprints.get(unitId) || entry?.blueprint || null;
      const spawn = scene.spawnCompanionMember;
      if (!blueprint || typeof spawn !== 'function') return false;
      const created = spawn({ unitId, blueprint, position: this._entryPoint() });
      if (!created) return false;
      this._armySystem()?.registerUnit?.(created, {
        armyId: this._legionId(),
        formationIndex: blueprint.squadMember?.formationIndex ?? 0,
        unitClass: blueprint.squadMember?.unitClass || ''
      });
      this._dirty = true;
      return true;
    }
    if (typeof entity.revive === 'function') entity.revive();
    entity.isDead = false;
    entity.isDying = false;
    entity.isDowned = false;
    entity.isDyingState = false;
    const transform = entity.getComponent?.('transform');
    const entryPoint = this._entryPoint();
    if (transform?.position && entryPoint) {
      transform.position.x = entryPoint.x;
      transform.position.y = entryPoint.y;
    }
    return true;
  }

  _entryPoint() {
    const scene = this.scene;
    const configured = scene.companionEntryPoint;
    if (configured && Number.isFinite(Number(configured.x)) && Number.isFinite(Number(configured.y))) {
      return { x: Number(configured.x), y: Number(configured.y) };
    }
    const playerTransform = scene.playerEntity?.getComponent?.('transform');
    if (!playerTransform?.position) return null;
    return { x: playerTransform.position.x, y: playerTransform.position.y + 56 };
  }

  _storyBlackboard() {
    return this.scene.gameLoader?.blackboard || null;
  }

  _restoreFromStoryState() {
    if (this._restored) return;
    this._restored = true;
    const board = this._storyBlackboard();
    const story = board?.get?.('storyState');
    const snapshot = story?.companionSquad;
    if (!snapshot) return;
    this.system.restore(snapshot);
    this._appliedStance = this.system.getStance();
    this._applyStance(this._appliedStance);
  }

  /** 标记待入档（命令层改动后调用；下一帧写 storyState.companionSquad）。 */
  requestPersist() {
    this._dirty = true;
  }

  _persist() {
    this._dirty = false;
    const board = this._storyBlackboard();
    if (!board?.get || !board?.set) return;
    const story = board.get('storyState') || {};
    board.set('storyState', { ...story, companionSquad: this.system.serialize() });
  }
}

export default SceneCompanionSquadFlow;
