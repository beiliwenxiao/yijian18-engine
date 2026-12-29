/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-06
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { InputEventType, PointerButton } from '../input/InputEvent.js';
import { PadButton } from '../input/Xbox360Profile.js';
import { ShadowRenderer } from '../../rendering/ShadowRenderer.js';

/**
 * SceneEntitySelection - 实体点选状态机（认识世界的工具）。
 *
 * 选中入口（设计见 .trae/specs/entity-selection-inspect/spec.md）：
 *   ① PC 左键 / 触屏手指点中物体 → 选中（观察者语义：不消费点击，对话/拾取/攻击照常）；
 *   ② **PC 右键点中物品（2026-12-26 用户裁定）**：选中物品并消费本次右键（不弹军队控制轮盘、
 *      不落移动指令/拾取）；不立刻显示属性，只在物品上方显示物品名称；**战斗状态下不能选中物品**；
 *   ③ **在已选中的任意目标上再次右键**：消费本次右键（取消右键移动圆圈动画与移动功能；
 *      已选中的营门除外——右键保留开门/关门菜单），并在目标上方展开/收起具体信息卡；
 *   ④ 手柄右摇杆光标悬停实体 → 白色预选椭圆；按 A 键 → 选中并消费（拦截同帧 'e' 到交互链）；
 *   ⑤ 点空地 / ESC / RS / 换选 / 选中实体死亡或消失 → 取消选中。
 *
 * 表现：选中实体脚下椭圆框（世界空间）；目标上方紧凑浮层（屏幕空间）：
 *   - 名称（所有目标）；
 *   - 战斗单位（带 stats.hp/maxHp）额外在名称下方显示血条；
 *   - 再次右键后在目标上方弹出/收起具体信息卡（名称/类型/属性/描述，缺项不渲染）。
 * 选中不再立即调用 onSelect（不立刻弹 EntityInspectPanel）；手柄光标十字准星（屏幕空间）。
 */
import { isHostileFaction } from '../FactionRules.js';

/** 选中框：70% 透明黑色（alpha=0.3），只做轻量选中提示，不遮挡战斗。 */
const SELECTION_COLOR = '0, 0, 0';
const SELECTION_ALPHA = 0.3;
/** 手柄悬停预选白色 */
const HOVER_COLOR = '255, 255, 255';
/** 物品选中浮层（名称条 / 具体信息卡）：与 EntityInspectPanel 同系配色 */
const ITEM_LABEL_FONT = 'bold 13px "Microsoft YaHei", system-ui, sans-serif';
const ITEM_NAME_FONT = 'bold 14px "Microsoft YaHei", system-ui, sans-serif';
const ITEM_BADGE_FONT = 'bold 11px "Microsoft YaHei", system-ui, sans-serif';
const ITEM_BODY_FONT = '12px "Microsoft YaHei", system-ui, sans-serif';
const ITEM_CARD_WIDTH = 200;
const ITEM_CARD_PAD = 10;
const ITEM_CARD_ROW_H = 18;
const ITEM_CARD_DESC_LINE_H = 16;
const ITEM_CARD_MAX_DESC_LINES = 4;
const ITEM_CARD_BG = 'rgba(12, 15, 19, 0.86)';
const ITEM_CARD_BORDER = 'rgba(60, 196, 106, 0.85)';
const ITEM_CARD_TEXT = '#e8ecf1';
const ITEM_CARD_MUTED = '#8a94a3';
const ITEM_CARD_DESC = '#b9c2cc';
const ITEM_CARD_ACCENT = '#6fd79b';
/** 物品/目标浮层距视口边缘的最小留白 */
const ITEM_OVERLAY_MARGIN = 6;
/** 战斗单位名称+血条浮层尺寸与配色 */
const HEALTH_CHIP_HEIGHT = 38;
const HEALTH_BAR_HEIGHT = 7;
const HEALTH_BAR_BG = 'rgba(255, 255, 255, 0.16)';
const HEALTH_BAR_FRIENDLY = '#4cc76b';
const HEALTH_BAR_HOSTILE = '#e05252';
const HEALTH_BORDER_HOSTILE = 'rgba(224, 82, 82, 0.85)';
/** 掉落物命中半径：与 SceneWorldInteraction.shouldYieldToNearPickup 同口径 */
const ITEM_PICK_RADIUS = 40;
/** 包围盒侧向容差（与 SceneNpcInteractionFlow._isClickedNpc 同口径） */
const BBOX_SIDE_TOLERANCE = 10;
/** 包围盒顶部容差 */
const BBOX_TOP_TOLERANCE = 10;
/** 包围盒脚下容差 */
const BBOX_FOOT_TOLERANCE = 20;
/** 选中椭圆最小半径（px） */
const MIN_ELLIPSE_RADIUS = 18;
/** 椭圆纵向压扁比例（俯视透视） */
const ELLIPSE_SQUASH = 0.42;

export class SceneEntitySelection {
  constructor({
    scene = null,
    inputManager = null,
    camera = null,
    gamepadCombat = null,
    inspectAdapter = null,
    onSelect = null,
    onDeselect = null
  } = {}) {
    this.scene = scene;
    this.inputManager = inputManager;
    this.camera = camera;
    this.gamepadCombat = gamepadCombat;
    this.inspectAdapter = inspectAdapter;
    this.onSelect = typeof onSelect === 'function' ? onSelect : null;
    this.onDeselect = typeof onDeselect === 'function' ? onDeselect : null;
    /** @type {Object|null} 当前选中实体 */
    this.selectedEntity = null;
    /** 选中目标信息阶段：false=紧凑浮层（名称 + 战斗单位血条），true=具体信息卡（已选中目标再次右键） */
    this._detailVisible = false;
    /** @type {Object|null} 手柄光标悬停预选实体 */
    this.hoverEntity = null;
    /** @type {{x:number,y:number}|null} 手柄光标屏幕坐标（准星绘制用） */
    this.hoverScreen = null;
    /** 阴影几何解析器：无碰撞心实体选中框对准实际绘制阴影（与渲染管线 ShadowRenderer 同源） */
    this._shadowRenderer = new ShadowRenderer();
  }

  /**
   * 输入观察者入口（SceneInputFlow PICKUP 通道，注册在交互链之前）。
   * 左键：观察者语义不消费；右键：命中物品时选中/展开信息并消费（不弹军队控制轮盘）。
   * @returns {boolean} 手柄 A 悬停选中 / 右键选中物品返回 true（消费事件），其余返回 false
   */
  handleInput(event = {}) {
    const scene = this.scene;
    if (!scene?.playerEntity) return false;
    // 对话激活时不点选：点击语义归对话推进/选项，选中面板保持不变
    if (scene.dialogueSystem?.isDialogueActive?.()) return false;
    if (event.type === InputEventType.POINTER_DOWN) {
      if (event.button === PointerButton.RIGHT) return this._handleRightClickTarget(event);
      if (event.button !== PointerButton.LEFT) return false;
      const world = this._resolveWorld(event);
      const hit = this.pickEntityAt(world);
      if (hit) this.select(hit, { source: event.device });
      else this.deselect();
      return false;
    }
    if (event.type === InputEventType.KEY_PRESS && event.key === 'e') {
      return this._handlePadConfirm();
    }
    return false;
  }

  /** 每帧驱动：手柄悬停刷新 + 选中实体存活校验（死亡/移除/被拾取即取消；进战斗取消物品选中）。 */
  update() {
    this._updateHover();
    const selected = this.selectedEntity;
    if (!selected) return;
    // 战斗状态下不能选中物品：已选中的物品进入战斗即取消
    if (this._isItemEntity(selected) && this._isInCombat()) {
      this.deselect();
      return;
    }
    if (!this._isEntityPresent(selected)) this.deselect();
  }

  /** 选中实体（换选先发旧实体的 deselected）。 */
  select(entity, { source = null } = {}) {
    if (!entity || entity.type === 'player') return;
    const isItem = this._isItemEntity(entity);
    // 战斗状态下不能选中物品（右键/左键/手柄 A 同口径）
    if (isItem && this._isInCombat()) return;
    const previous = this.selectedEntity;
    if (previous === entity) return;
    this.selectedEntity = entity;
    this._detailVisible = false;
    if (previous) {
      this._fire('entity.deselected', { entity: previous });
      this.onDeselect?.(previous);
    }
    const info = this.inspect(entity);
    const health = this._resolveHealth(entity);
    this._fire('entity.selected', {
      entity,
      name: info?.name || this._entityName(entity) || null,
      typeLabel: info?.typeLabel || null,
      source,
      item: isItem || undefined,
      combatUnit: health != null || undefined
    });
    // 选中不立刻弹属性面板（不调用 onSelect）：只在目标上方显示紧凑浮层（名称；战斗单位另显血条），
    // 在已选中目标上再次右键才展开/收起具体信息卡（2026-12-26 用户裁定）。
  }

  /** 取消选中。 */
  deselect() {
    const previous = this.selectedEntity;
    if (!previous) return;
    this.selectedEntity = null;
    this._detailVisible = false;
    this._fire('entity.deselected', { entity: previous });
    this.onDeselect?.(previous);
  }

  /**
   * 右键点目标（2026-12-26 用户裁定）：
   * - 点中未选中的物品：选中物品并消费本次右键（不弹军队控制圆盘/不落移动指令/不拾取），
   *   不立刻显示属性，只在物品上方显示名称；战斗状态下不能选中物品（返回 false 不消费）；
   * - 在已选中的目标（物品/NPC/小兵/Boss/栅栏等）上再次右键：消费本次右键——
   *   取消右键移动圆圈动画与移动功能（已选中的营门除外，保留右键开门/关门菜单），
   *   并在目标上方展开/收起具体信息卡。
   * @returns {boolean} 是否消费本次右键
   */
  _handleRightClickTarget(event) {
    const scene = this.scene;
    const armyInput = scene?.armyCommandInput || null;
    // 轮盘/选点/军队模式/攻击瞄准进行中不抢右键（右键用于取消选点、操作轮盘或取消瞄准）
    if (armyInput?.active === true || armyInput?.armyMode === true) return false;
    if (scene?._aimController?.isAiming === true || this.gamepadCombat?.isAiming === true) return false;
    if (scene?.context?.services?.input?.isWorldInputBlocked?.() === true) return false;
    const world = this._resolveWorld(event);
    const hit = this.pickEntityAt(world);
    if (!hit) return false;
    const isItem = this._isItemEntity(hit);
    if (isItem) {
      // 战斗状态下不能选中物品（返回 false 不消费，右键按常规流程处理）
      if (this._isInCombat()) return false;
      if (this.selectedEntity === hit) {
        this._toggleDetail(hit);
        return true;
      }
      this.select(hit, { source: event.device || 'pointer' });
      return true;
    }
    // 非物品：只有右键落在“当前已选中的目标”上才消费（取消移动圆圈动画与移动并展开详细信息）
    if (this.selectedEntity !== hit) return false;
    // 已选中的营门/主将大旗保留各自右键轮盘菜单（SceneArmyCommandInputFlow 需要收到未消费的右键）
    if (hit.campGate === true || hit.isMainBanner === true) return false;
    this._toggleDetail(hit);
    return true;
  }

  /** 切换已选中目标的具体信息卡（再次右键展开/收起）。 */
  _toggleDetail(entity) {
    this._detailVisible = !this._detailVisible;
    this._fire('entity.inspectToggle', { entity, expanded: this._detailVisible });
    return this._detailVisible;
  }

  /** 是否处于战斗状态（战斗状态下不能选中物品）。 */
  _isInCombat() {
    return this.scene?.combatSystem?.isInCombat?.() === true;
  }

  /** 是否物品（地面掉落物/装备物：pickup/equipment 列表成员或 loot/item 类实体）。 */
  _isItemEntity(entity) {
    if (!entity) return false;
    const scene = this.scene;
    const lists = [
      scene?.pickupItems, scene?.entityStore?.pickups,
      scene?.equipmentItems, scene?.entityStore?.equipmentItems
    ];
    for (const list of lists) {
      if (Array.isArray(list) && list.includes(entity)) return true;
    }
    const type = String(entity.type || '');
    if (type === 'loot' || type === 'item') return true;
    if (entity.itemData) return true;
    return Array.isArray(entity.tags)
      && (entity.tags.includes('groundDrop') || entity.tags.includes('loot'));
  }

  /** 选中实体是否仍在场景中（物品查拾取/装备列表与 picked 标记；其余查 entityStore 存活）。 */
  _isEntityPresent(entity) {
    if (!entity || entity.picked === true || entity.isDead === true || entity.isDying === true) return false;
    const scene = this.scene;
    if (this._isItemEntity(entity)) {
      const lists = [
        scene?.pickupItems, scene?.entityStore?.pickups,
        scene?.equipmentItems, scene?.entityStore?.equipmentItems,
        scene?.entityStore?.all
      ].filter(Array.isArray);
      if (lists.length === 0) return true;
      return lists.some(list => list.includes(entity));
    }
    return scene?.entityStore?.getById?.(entity.id) === entity;
  }

  /**
   * ESC / 手柄 RS 关闭入口（热键链最先调用）。
   * @returns {boolean} 有选中且已关闭时返回 true（调用方跳过系统菜单）
   */
  handleCancelKey() {
    if (!this.selectedEntity) return false;
    this.deselect();
    return true;
  }

  /** 实体信息聚合（透传适配器；未接线时返回 null）。 */
  inspect(entity) {
    return this.inspectAdapter?.inspect?.(entity) || null;
  }

  /**
   * 命中检测：点选世界坐标下的最高优先级实体。
   * 层级：0 掉落物/装备物（40px 圆）→ 1 NPC → 2 敌人/怪物/Boss → 3 资源节点 → 4 静物/放置物/建筑/载具。
   * 同层取距点击点最近者；玩家自身与死亡实体不可选中。
   * @param {{x:number,y:number}|null} world
   * @returns {Object|null}
   */
  pickEntityAt(world) {
    const x = Number(world?.x);
    const y = Number(world?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const scene = this.scene;
    const store = scene?.entityStore;
    let best = null;
    const consider = (entity, tier, distance) => {
      if (!best || tier < best.tier || (tier === best.tier && distance < best.distance)) {
        best = { entity, tier, distance };
      }
    };

    // Tier 0：掉落物 / 装备物（圆半径命中，与拾取让位判定同口径）
    const itemLists = [scene?.pickupItems || [], scene?.equipmentItems || []];
    for (const list of itemLists) {
      for (const item of list) {
        if (!item || item.picked) continue;
        const position = item.getComponent?.('transform')?.position || item;
        const dx = Number(position?.x) - x;
        const dy = Number(position?.y) - y;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
        const distance = dx * dx + dy * dy;
        if (distance <= ITEM_PICK_RADIUS * ITEM_PICK_RADIUS) consider(item, 0, distance);
      }
    }

    // Tier 1~4：场景实体清扫
    for (const entity of store?.all || []) {
      if (!entity || entity === scene.playerEntity || entity.type === 'player') continue;
      if (entity.isDead === true || entity.isDying === true) continue;
      const tier = this._tierOf(entity);
      if (tier == null) continue;
      const hit = this._bboxHit(entity, x, y);
      if (hit) consider(entity, tier, hit.distance);
    }
    return best?.entity || null;
  }

  /** 战争迷雾显式门控：选中目标或悬停目标在不可见区域时不画地面框/头顶名称血条浮层。 */
  _isTargetFogVisible(entity) {
    if (!entity) return true;
    const scene = this.scene || null;
    const fog = scene?.context?.systems?.fogOfWar || scene?.fogOfWarSystem || null;
    if (!fog || fog.config?.enabled === false) return true;
    if (typeof fog.isLocalActive === 'function') {
      if (!fog.isLocalActive()) return true;
    } else if (fog.mode === 'off') {
      return true;
    }
    const player = scene?.context?.player?.entity || scene?.playerEntity || null;
    if (entity === player || entity?.type === 'player' || entity?.faction === 'ally' || entity?.faction === 'friendly') return true;
    if (typeof fog.isEnemyEntityRenderable === 'function' && !fog.isEnemyEntityRenderable(entity)) return false;
    const pos = this._entityWorldPosition(entity);
    return pos && typeof fog.isVisible === 'function' ? fog.isVisible(pos.x, pos.y) : true;
  }

  /** 世界空间渲染（相机变换段内调用）：选中淡黑框 + 悬停白框。 */
  renderGround(ctx) {
    if (this.selectedEntity && this._isTargetFogVisible(this.selectedEntity)) {
      this._renderFootEllipse(ctx, this.selectedEntity, SELECTION_COLOR, SELECTION_ALPHA, 1);
    }
    if (this.hoverEntity && this.hoverEntity !== this.selectedEntity && this._isTargetFogVisible(this.hoverEntity)) {
      this._renderFootEllipse(ctx, this.hoverEntity, HOVER_COLOR, 0.5, 1);
    }
  }

  /** 屏幕空间渲染：选中目标浮层（名称/血条/具体信息卡）+ 手柄右摇杆光标十字准星（非攻击瞄准期间）。 */
  renderScreen(ctx) {
    if (!ctx) return;
    if (this._isTargetFogVisible(this.selectedEntity)) this._renderSelectedTargetOverlay(ctx);
    if (!this.hoverScreen) return;
    const { x, y } = this.hoverScreen;
    const hovered = this.hoverEntity != null;
    const color = hovered ? `rgba(${SELECTION_COLOR}, 0.95)` : 'rgba(255, 255, 255, 0.75)';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fill();
    for (const [dx, dy] of [[10, 0], [-10, 0], [0, 10], [0, -10]]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * 0.6, y + dy * 0.6);
      ctx.lineTo(x + dx, y + dy);
      ctx.stroke();
    }
    ctx.restore();
  }

  _tierOf(entity) {
    const type = String(entity?.type || '');
    if (type === 'npc') return 1;
    if (type === 'enemy' || tagHas(entity, 'enemy')) return 2;
    if (entity?.getComponent?.('resourceNode')) return 3;
    if (entity?.getComponent?.('transform')
      && (entity?.getComponent?.('sprite') || entity?.renderStyle)) return 4;
    return null;
  }

  /** sprite 包围盒命中（脚下偏置口径与 _isClickedNpc 一致）；返回 {distance} 或 null。 */
  _bboxHit(entity, x, y) {
    const transform = entity?.getComponent?.('transform')?.position || entity;
    const px = Number(transform?.x);
    const py = Number(transform?.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    const sprite = entity?.getComponent?.('sprite');
    const scale = Number(sprite?.scale) || 1;
    const width = (Number(sprite?.width) || 32) * scale;
    const height = (Number(sprite?.height) || 48) * scale;
    const dx = Math.abs(x - px);
    if (dx > width / 2 + BBOX_SIDE_TOLERANCE) return null;
    if (py - y > height + BBOX_TOP_TOLERANCE) return null;
    if (y - py > BBOX_FOOT_TOLERANCE) return null;
    return { distance: dx * dx + (y - py) * (y - py) };
  }

  /** 手柄 A 键悬停选中：光标悬停实体 + A 按下沿 + 非攻击瞄准 → 选中并消费。 */
  _handlePadConfirm() {
    const input = this.inputManager;
    const pad = input?.gamepad;
    if (!pad?.isConnected?.()) return false;
    if (this.gamepadCombat?.isAiming === true) return false;
    if (pad.isButtonPressed?.(PadButton.A) !== true) return false;
    this._updateHover();
    if (!this.hoverEntity) return false;
    this.select(this.hoverEntity, { source: 'gamepad' });
    return true;
  }

  /** 手柄右摇杆光标悬停刷新：仅光标激活（右摇杆推动中）且非攻击瞄准时计算；战斗中不预选物品。 */
  _updateHover() {
    const input = this.inputManager;
    const active = input?.isGamepadCursorActive?.() === true;
    const aiming = this.gamepadCombat?.isAiming === true;
    this.hoverScreen = active && !aiming ? (input.getMousePosition?.() || null) : null;
    if (this.hoverScreen && this.camera) {
      const world = this.camera.screenToWorld(this.hoverScreen.x, this.hoverScreen.y);
      this.hoverEntity = this.pickEntityAt(world);
      // 战斗状态下不能选中物品：悬停预选也不落在物品上
      if (this.hoverEntity && this._isItemEntity(this.hoverEntity) && this._isInCombat()) {
        this.hoverEntity = null;
      }
    } else {
      this.hoverEntity = null;
    }
  }

  _resolveWorld(event) {
    if (Number.isFinite(Number(event?.world?.x))) return event.world;
    const screen = this.inputManager?.getMousePosition?.();
    if (screen && this.camera) return this.camera.screenToWorld(screen.x, screen.y);
    return this.inputManager?.getMouseWorldPosition?.() || null;
  }

  /**
   * 选中目标浮层（屏幕空间，锚定目标贴图上方）：
   * - 默认紧凑态：名称条；战斗单位（带 stats.hp/maxHp）改为「名称 + 血条」；
   * - 已选中目标再次右键（_detailVisible=true）：展开/收起具体信息卡（缺项不渲染）。
   */
  _renderSelectedTargetOverlay(ctx) {
    const entity = this.selectedEntity;
    if (!entity) return;
    const camera = this.camera || this.scene?.camera || null;
    if (!camera?.worldToScreen) return;
    const worldPos = this._entityWorldPosition(entity);
    if (!worldPos) return;
    const screen = camera.worldToScreen(worldPos.x, worldPos.y);
    if (!screen || !Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return;
    const info = this.inspect(entity) || {};
    const name = info.name || this._entityName(entity);
    const health = this._resolveHealth(entity);
    if (!name && !health) return;
    const anchorY = screen.y - this._itemTopOffset(entity) - 10;
    if (this._detailVisible === true) {
      this._renderInfoDetailCard(ctx, screen.x, anchorY, { ...info, name: name || '' });
    } else if (health) {
      this._renderNameHealthChip(ctx, screen.x, anchorY, name || '', health, entity);
    } else {
      this._renderItemNameChip(ctx, screen.x, anchorY, name || '');
    }
  }

  /** 目标名称回退链（组件名 → entity.name → itemData.name）。 */
  _entityName(entity) {
    return entity?.getComponent?.('name')?.name || entity?.name || entity?.itemData?.name || '';
  }

  /** 战斗单位生命值（stats 优先，建筑退 BuildingComponent 的 hp/maxHp；maxHp>0 且 hp 有效）；否则 null。 */
  _resolveHealth(entity) {
    const stats = entity?.getComponent?.('stats');
    const building = entity?.getComponent?.('building');
    const maxHp = Number(stats?.maxHp ?? building?.maxHp);
    const hp = Number(stats?.hp ?? building?.hp);
    if (!(Number.isFinite(maxHp) && maxHp > 0) || !Number.isFinite(hp)) return null;
    return { hp: Math.max(0, hp), maxHp };
  }

  /** 目标是否敌对（血条/边框配色；与头顶血条同源 FactionRules.isHostileFaction）。 */
  _isHostileTarget(entity) {
    if (!entity) return false;
    const player = this.scene?.playerEntity || null;
    if (player) {
      try {
        return isHostileFaction(player, entity) === true;
      } catch {
        // 回退字段判定
      }
    }
    const faction = entity.faction || entity.getComponent?.('npc')?.faction || '';
    return faction === 'enemy' || faction === 'hostile';
  }

  /** 目标世界位置（transform 优先，旧拾取物退化为自身 x/y）。 */
  _entityWorldPosition(entity) {
    const position = entity?.getComponent?.('transform')?.position || entity;
    const x = Number(position?.x);
    const y = Number(position?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  }

  /** 目标贴图高度：名称条/血条/信息卡悬浮在贴图顶边上方（无贴图高度按 24）。 */
  _itemTopOffset(entity) {
    const sprite = entity?.getComponent?.('sprite');
    const scale = Number(sprite?.scale ?? entity?.sprite?.scale) || 1;
    const height = Number(sprite?.height ?? entity?.sprite?.height ?? entity?.height);
    return Math.max(18, (Number.isFinite(height) && height > 0 ? height : 24) * scale);
  }

  _roundRect(ctx, x, y, width, height, radius) {
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, width, height, radius);
      return;
    }
    ctx.rect(x, y, width, height);
  }

  /** 目标名称条：深底圆角小条 + 指向目标的小三角（非战斗单位/物品的紧凑浮层）。 */
  _renderItemNameChip(ctx, centerX, bottomY, name) {
    ctx.save();
    ctx.font = ITEM_LABEL_FONT;
    const textWidth = typeof ctx.measureText === 'function'
      ? ctx.measureText(name).width
      : name.length * 13;
    const width = Math.max(48, Math.ceil(textWidth) + 20);
    const height = 24;
    const viewWidth = Number(this.scene?.logicalWidth) || 0;
    const viewHeight = Number(this.scene?.logicalHeight) || 0;
    let x = centerX - width / 2;
    let y = bottomY - height;
    if (viewWidth > 0) {
      x = Math.min(Math.max(x, ITEM_OVERLAY_MARGIN), Math.max(ITEM_OVERLAY_MARGIN, viewWidth - width - ITEM_OVERLAY_MARGIN));
    }
    if (viewHeight > 0) {
      y = Math.min(Math.max(y, ITEM_OVERLAY_MARGIN), Math.max(ITEM_OVERLAY_MARGIN, viewHeight - height - ITEM_OVERLAY_MARGIN));
    }
    const tipX = Math.min(Math.max(centerX, x + 10), x + width - 10);
    ctx.fillStyle = ITEM_CARD_BG;
    ctx.strokeStyle = ITEM_CARD_BORDER;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    this._roundRect(ctx, x, y, width, height, 6);
    ctx.fill();
    ctx.stroke();
    // 指向物品的小三角
    ctx.beginPath();
    ctx.moveTo(tipX - 5, y + height - 0.5);
    ctx.lineTo(tipX, y + height + 5);
    ctx.lineTo(tipX + 5, y + height - 0.5);
    ctx.closePath();
    ctx.fillStyle = ITEM_CARD_BG;
    ctx.fill();
    ctx.fillStyle = ITEM_CARD_TEXT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, x + width / 2, y + height / 2 + 0.5);
    ctx.restore();
  }

  /**
   * 战斗单位紧凑浮层：名称 + 血条（2026-12-26 用户裁定：选中战斗单位时头上显示血条）。
   * 敌对单位血条/描边红色，友方/己方绿色；血条按 stats.hp / stats.maxHp 实时绘制。
   */
  _renderNameHealthChip(ctx, centerX, bottomY, name, health, entity) {
    ctx.save();
    ctx.font = ITEM_LABEL_FONT;
    const textWidth = name && typeof ctx.measureText === 'function'
      ? ctx.measureText(name).width
      : name.length * 13;
    const width = Math.max(96, Math.ceil(textWidth) + 24);
    const barHeight = HEALTH_BAR_HEIGHT * 1.5;
    const height = HEALTH_CHIP_HEIGHT + (barHeight - HEALTH_BAR_HEIGHT);
    const viewWidth = Number(this.scene?.logicalWidth) || 0;
    const viewHeight = Number(this.scene?.logicalHeight) || 0;
    let x = centerX - width / 2;
    let y = bottomY - height;
    if (viewWidth > 0) {
      x = Math.min(Math.max(x, ITEM_OVERLAY_MARGIN), Math.max(ITEM_OVERLAY_MARGIN, viewWidth - width - ITEM_OVERLAY_MARGIN));
    }
    if (viewHeight > 0) {
      y = Math.min(Math.max(y, ITEM_OVERLAY_MARGIN), Math.max(ITEM_OVERLAY_MARGIN, viewHeight - height - ITEM_OVERLAY_MARGIN));
    }
    const hostile = this._isHostileTarget(entity);
    const tipX = Math.min(Math.max(centerX, x + 10), x + width - 10);
    // 底板 + 边框
    ctx.fillStyle = ITEM_CARD_BG;
    ctx.strokeStyle = hostile ? HEALTH_BORDER_HOSTILE : ITEM_CARD_BORDER;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    this._roundRect(ctx, x, y, width, height, 6);
    ctx.fill();
    ctx.stroke();
    // 指向目标的小三角
    ctx.beginPath();
    ctx.moveTo(tipX - 5, y + height - 0.5);
    ctx.lineTo(tipX, y + height + 5);
    ctx.lineTo(tipX + 5, y + height - 0.5);
    ctx.closePath();
    ctx.fillStyle = ITEM_CARD_BG;
    ctx.fill();
    // 名称行
    if (name) {
      ctx.font = ITEM_LABEL_FONT;
      ctx.fillStyle = ITEM_CARD_TEXT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(name, x + width / 2, y + 12);
    }
    // 血条（高度 1.5 倍、长度不变）
    const barX = x + 8;
    const barY = y + height - barHeight - 7;
    const barWidth = width - 16;
    ctx.fillStyle = HEALTH_BAR_BG;
    ctx.beginPath();
    this._roundRect(ctx, barX, barY, barWidth, barHeight, barHeight / 2);
    ctx.fill();
    const ratio = Math.max(0, Math.min(1, health.maxHp > 0 ? health.hp / health.maxHp : 0));
    if (ratio > 0) {
      const fillWidth = Math.max(2, barWidth * ratio);
      ctx.fillStyle = hostile ? HEALTH_BAR_HOSTILE : HEALTH_BAR_FRIENDLY;
      ctx.beginPath();
      this._roundRect(ctx, barX, barY, fillWidth, barHeight, barHeight / 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** 具体信息卡（已选中目标再次右键时在目标上方弹出；样式同 EntityInspectPanel，缺项不渲染）。 */
  _renderInfoDetailCard(ctx, centerX, bottomY, info) {
    const attrs = Array.isArray(info?.attrs)
      ? info.attrs.filter(attr => attr?.label && attr?.value != null)
      : [];
    const width = ITEM_CARD_WIDTH;
    const innerWidth = width - ITEM_CARD_PAD * 2;
    ctx.save();
    const descLines = this._wrapText(ctx, info?.description, innerWidth, ITEM_CARD_MAX_DESC_LINES);
    const rowCount = 1 + (info?.typeLabel ? 1 : 0) + attrs.length;
    const height = ITEM_CARD_PAD * 2 + rowCount * ITEM_CARD_ROW_H
      + (descLines.length > 0 ? 4 + descLines.length * ITEM_CARD_DESC_LINE_H : 0);
    const viewWidth = Number(this.scene?.logicalWidth) || 0;
    const viewHeight = Number(this.scene?.logicalHeight) || 0;
    let x = centerX - width / 2;
    if (viewWidth > 0) {
      x = Math.min(Math.max(x, ITEM_OVERLAY_MARGIN), Math.max(ITEM_OVERLAY_MARGIN, viewWidth - width - ITEM_OVERLAY_MARGIN));
    }
    let y = bottomY - height - 6;
    if (viewHeight > 0) {
      y = Math.min(Math.max(y, ITEM_OVERLAY_MARGIN), Math.max(ITEM_OVERLAY_MARGIN, viewHeight - height - ITEM_OVERLAY_MARGIN));
    }
    // 底板 + 边框
    ctx.fillStyle = ITEM_CARD_BG;
    ctx.strokeStyle = ITEM_CARD_BORDER;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    this._roundRect(ctx, x, y, width, height, 8);
    ctx.fill();
    ctx.stroke();
    // 指向物品的小三角
    const tipX = Math.min(Math.max(centerX, x + 12), x + width - 12);
    ctx.beginPath();
    ctx.moveTo(tipX - 6, y + height - 0.5);
    ctx.lineTo(tipX, y + height + 6);
    ctx.lineTo(tipX + 6, y + height - 0.5);
    ctx.closePath();
    ctx.fillStyle = ITEM_CARD_BG;
    ctx.fill();
    let cursorY = y + ITEM_CARD_PAD;
    // 名称行
    ctx.font = ITEM_NAME_FONT;
    ctx.fillStyle = ITEM_CARD_TEXT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(info?.name || '', x + ITEM_CARD_PAD, cursorY, innerWidth);
    cursorY += ITEM_CARD_ROW_H;
    // 类型徽章
    if (info?.typeLabel) {
      ctx.font = ITEM_BADGE_FONT;
      const badgeWidth = (typeof ctx.measureText === 'function'
        ? ctx.measureText(info.typeLabel).width
        : info.typeLabel.length * 11) + 12;
      ctx.fillStyle = 'rgba(60, 196, 106, 0.18)';
      ctx.beginPath();
      this._roundRect(ctx, x + ITEM_CARD_PAD, cursorY, badgeWidth, 15, 4);
      ctx.fill();
      ctx.strokeStyle = ITEM_CARD_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = ITEM_CARD_ACCENT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.typeLabel, x + ITEM_CARD_PAD + badgeWidth / 2, cursorY + 7.5);
      cursorY += ITEM_CARD_ROW_H;
    }
    // 属性行（缺条目不显示）
    if (attrs.length > 0) {
      ctx.font = ITEM_BODY_FONT;
      ctx.textBaseline = 'top';
      for (const attr of attrs) {
        ctx.fillStyle = ITEM_CARD_MUTED;
        ctx.textAlign = 'left';
        ctx.fillText(attr.label, x + ITEM_CARD_PAD, cursorY, innerWidth * 0.45);
        ctx.fillStyle = ITEM_CARD_TEXT;
        ctx.textAlign = 'right';
        ctx.fillText(String(attr.value), x + ITEM_CARD_PAD + innerWidth, cursorY);
        cursorY += ITEM_CARD_ROW_H;
      }
    }
    // 描述（缺条目不显示）
    if (descLines.length > 0) {
      cursorY += 2;
      ctx.font = ITEM_BODY_FONT;
      ctx.fillStyle = ITEM_CARD_DESC;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (const line of descLines) {
        ctx.fillText(line, x + ITEM_CARD_PAD, cursorY, innerWidth);
        cursorY += ITEM_CARD_DESC_LINE_H;
      }
    }
    ctx.restore();
  }

  /** 描述文本按卡片宽度折行（无描述返回空数组）。 */
  _wrapText(ctx, raw, maxWidth, maxLines) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return [];
    ctx.save();
    ctx.font = ITEM_BODY_FONT;
    const lines = [];
    let current = '';
    for (const char of text) {
      const candidate = current + char;
      const width = typeof ctx.measureText === 'function'
        ? ctx.measureText(candidate).width
        : candidate.length * 12;
      if (width > maxWidth) {
        lines.push(current);
        current = char;
        if (lines.length >= maxLines) {
          lines[maxLines - 1] += '…';
          current = '';
          break;
        }
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    ctx.restore();
    return lines;
  }

  _renderFootEllipse(ctx, entity, rgb, alpha, scale) {
    const transform = entity?.getComponent?.('transform')?.position || entity;
    const px = Number(transform?.x);
    const py = Number(transform?.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const sprite = entity?.getComponent?.('sprite');
    const spriteScale = Number(sprite?.scale) || 1;
    const radius = Math.max(
      MIN_ELLIPSE_RADIUS,
      ((Number(sprite?.width) || 32) * spriteScale) / 2 + 8
    ) * scale;
    // 选中框中心对齐规则（2026-12-26 用户裁定）：
    // ① 有碰撞心（collision 组件）→ 对准碰撞心（脚点 + collision offset）；
    // ② 无碰撞心 → 对准该实体实际绘制的贴地阴影中心（ShadowRenderer 同源几何，
    //    含光照方向/点光源/姿态/shadowProfile 的 liftPx/shiftPx/radius/scale）；
    // ③ 无阴影兜底 → 脚点。
    let centerX = px;
    let centerY = py;
    const collision = entity?.getComponent?.('collision');
    if (collision) {
      centerX = px + (Number(collision.offsetX) || 0);
      centerY = py + (Number(collision.offsetY) || 0);
    } else {
      const shadow = this._shadowRenderer?.resolveEntityShadowGround?.(entity, {
        lighting: this.scene?._shadowLightingRuntime || this.scene?.lighting || null
      });
      if (shadow) {
        centerX = shadow.x;
        centerY = shadow.y;
      }
    }
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(centerX, centerY, radius, radius * ELLIPSE_SQUASH, 0, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  _fire(event, payload) {
    try {
      this.scene?.gameLoader?.triggerSystem?.fire?.(event, payload);
    } catch (_) { /* 事件广播失败不阻断选中 */ }
  }
}

function tagHas(entity, tag) {
  return Array.isArray(entity?.tags) && entity.tags.includes(tag);
}

export default SceneEntitySelection;
