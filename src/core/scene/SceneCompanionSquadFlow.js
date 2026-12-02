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
import { COMPANION_STANCES } from '../../systems/CompanionSquadSystem.js';

/** PC 五档快捷键（1-5 → COMPANION_STANCES 顺序）。 */
const STANCE_HOTKEYS = ['1', '2', '3', '4', '5'];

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
    this._prevHotkeys = STANCE_HOTKEYS.map(() => false);
    this._dirty = true;
    this._restored = false;
    /** 亲卫队按钮手动收起标记：true 时自动显示不再抢回，直到再次打开 */
    this._hudUserHidden = false;
    /** 亲卫队按钮手动打开标记：无队员时也保持面板打开（空态名册），直到再次关闭 */
    this._hudUserShown = false;
    /** 上一帧面板可见性：可见→不可见翻转时取消亲卫选中（选框随面板关闭清除） */
    this._prevHudVisible = false;
    /** @type {Map<string, Object>} 成员蓝图（补位实体被清理后按此重建） */
    this._blueprints = new Map();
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

  /** 亲卫队按钮/热键开关：手动收起后自动显示不再抢回；手动打开后无队员也保持打开。 */
  toggleHud() {
    if (!this.hud) return false;
    this.hud.visible = this.hud.visible !== true;
    this._hudUserShown = this.hud.visible === true;
    this._hudUserHidden = this.hud.visible === false;
    return this.hud.visible;
  }

  /** 面板内关闭按钮（✕）回调：与亲卫队按钮手动收起同语义（自动显示不抢回）。 */
  notifyPanelClosed() {
    this._hudUserShown = false;
    this._hudUserHidden = true;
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
    this.syncRoster();
    this._handleHotkeys();
    this._handlePlayerDowned();
    this._handleOutsideClickClear();
    const tick = this.system.tick(deltaTime);
    if (tick.chargeConverted || tick.reinforced.length > 0) this._dirty = true;
    this._forwardStance();
    this._handleHudScroll();
    // 合并面板可见性（与背包解绑）：有亲卫时自动显示；亲卫队按钮手动打开（无队员可看空态）
    // 与手动收起（亲卫队按钮/面板 ✕）优先。背包开关不再联动本面板。
    // 对话播放中不自动弹出（开场信众入列即弹会挡对话，2026-11-29 用户裁定；
    // 用户手动打开仍尊重）。debug 模式不强制开启本面板（debug 只负责隐藏按钮全显）。
    if (this.hud) {
      // 有军团（总兵力 > 0：含场上与后备）即算存在
      const squadExists = (this.system.getTroops?.() ?? this.system.getMemberCount()) > 0;
      const dialogueActive = this.scene.dialogueSystem?.isDialogueActive?.() === true;
      this.hud.visible = this._hudUserShown === true
        || (this._hudUserHidden !== true && squadExists && dialogueActive !== true);
      // 面板可见→不可见翻转（✕/亲卫队按钮收起/对话强制隐藏）→ 取消亲卫选中（选框随关闭清除）
      if (this.hud.visible !== true && this._prevHudVisible === true) {
        this.hud.clearSelection?.();
      }
      this._prevHudVisible = this.hud.visible === true;
      this._layoutPanel();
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
      if (!this.system.unitIds.includes(entity.id)) {
        const assigned = this.system.assign([entity.id]);
        if (!assigned.ok) {
          // 同屏已满：绕过入列许可直接出现的士兵编入后备、实体撤下（场上不留散兵）；
          // 可统兵已满（legionFull）只不登记，实体留给其生成方处置
          if (assigned.code === 'capacityExceeded') overflow.push(entity);
          continue;
        }
        this._dirty = true;
      }
      army?.registerUnit?.(entity, member);
      // 新成员档位即入即对齐小队当前档（生成默认 assault 的新亲卫在「防守」档下不再跑位；
      // 防守=原地驻守：钉在入列位置，不随主将移动）
      const command = entity.getComponent?.('commandState');
      const currentStance = this.system.getStance?.();
      if (command && currentStance && command.stance !== currentStance) {
        command.stance = currentStance;
        if (currentStance === 'hold') {
          const transform = entity.getComponent?.('transform');
          command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
          command.goal = null;
        }
      }
      if (entity.isDead === true) this.system.reportMemberKilled(entity.id);
      else if (entity.isDying === true || entity.isDowned === true) {
        this.system.reportMemberDowned(entity.id, { battleId: this._currentBattleId() });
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

  /** 数字键 1-5 → 五档（按下沿，避免按住连续切档）。 */
  _handleHotkeys() {
    const input = this.scene.inputManager;
    if (!input?.isKeyPressed) return;
    for (let index = 0; index < STANCE_HOTKEYS.length; index += 1) {
      const pressed = input.isKeyPressed(STANCE_HOTKEYS[index]) === true;
      if (pressed && !this._prevHotkeys[index]) {
        const stanceKey = COMPANION_STANCES[index]?.key;
        const result = stanceKey ? this.system.setStance(stanceKey) : { ok: false };
        if (result.ok) this._dirty = true;
      }
      this._prevHotkeys[index] = pressed;
    }
  }

  _handlePlayerDowned() {
    const downed = this.scene.isPlayerDowned?.() === true;
    if (downed === this._prevDowned) return;
    this._prevDowned = downed;
    this.system.setPlayerDowned(downed);
    this._dirty = true;
  }

  /** 档位变化 → 姿态机整军应用（跟随/进攻/防守/冲锋/撤退）。 */
  _forwardStance() {
    const stance = this.system.getStance();
    if (stance === this._appliedStance) return;
    this._appliedStance = stance;
    this._applyStance(stance);
    this._dirty = true;
  }

  _applyStance(stance) {
    const legionId = this._legionId();
    if (legionId) this._armySystem()?.applyStanceToArmy?.(legionId, stance);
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
