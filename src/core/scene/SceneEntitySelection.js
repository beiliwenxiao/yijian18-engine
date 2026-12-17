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

/**
 * SceneEntitySelection - 实体点选状态机（认识世界的工具）。
 *
 * 三种选中入口（设计见 .trae/specs/entity-selection-inspect/spec.md）：
 *   ① PC 左键 / 触屏手指点中物体 → 选中（观察者语义：不消费点击，对话/拾取/攻击照常）；
 *   ② 手柄右摇杆光标悬停实体 → 白色预选椭圆；按 A 键 → 选中并消费（拦截同帧 'e' 到交互链）；
 *   ③ 点空地 / ESC / RS / 换选 / 选中实体死亡 → 取消选中。
 *
 * 表现：选中实体脚下绿色椭圆框 + 呼吸动画（世界空间）；手柄光标十字准星（屏幕空间）。
 * 信息弹窗由 onSelect/onDeselect 回调接线到 EntityInspectPanel，本类不持有 UI。
 */

/** 选中框：70% 透明黑色（alpha=0.3），只做轻量选中提示，不遮挡战斗。 */
const SELECTION_COLOR = '0, 0, 0';
const SELECTION_ALPHA = 0.3;
/** 手柄悬停预选白色 */
const HOVER_COLOR = '255, 255, 255';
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
/** 选中框相对实体脚点向上偏移量（占实体渲染高度的比例） */
const SELECTION_UP_RATIO = 0.3;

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
    /** @type {Object|null} 手柄光标悬停预选实体 */
    this.hoverEntity = null;
    /** @type {{x:number,y:number}|null} 手柄光标屏幕坐标（准星绘制用） */
    this.hoverScreen = null;
  }

  /**
   * 输入观察者入口（SceneInputFlow PICKUP 通道，注册在交互链之前）。
   * @returns {boolean} 仅手柄 A 悬停选中返回 true（消费事件），其余一律 false 不消费
   */
  handleInput(event = {}) {
    const scene = this.scene;
    if (!scene?.playerEntity) return false;
    // 对话激活时不点选：点击语义归对话推进/选项，选中面板保持不变
    if (scene.dialogueSystem?.isDialogueActive?.()) return false;
    if (event.type === InputEventType.POINTER_DOWN) {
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

  /** 每帧驱动：手柄悬停刷新 + 选中实体存活校验（死亡/移除即关闭弹窗）。 */
  update() {
    this._updateHover();
    const selected = this.selectedEntity;
    if (!selected) return;
    const alive = this.scene?.entityStore?.getById?.(selected.id) === selected
      && selected.isDead !== true && selected.isDying !== true;
    if (!alive) this.deselect();
  }

  /** 选中实体（换选先发旧实体的 deselected）。 */
  select(entity, { source = null } = {}) {
    if (!entity || entity.type === 'player') return;
    const previous = this.selectedEntity;
    if (previous === entity) return;
    this.selectedEntity = entity;
    if (previous) {
      this._fire('entity.deselected', { entity: previous });
      this.onDeselect?.(previous);
    }
    const info = this.inspect(entity);
    this._fire('entity.selected', {
      entity,
      name: info?.name || null,
      typeLabel: info?.typeLabel || null,
      source
    });
    this.onSelect?.(entity, { source, info, previous });
  }

  /** 取消选中。 */
  deselect() {
    const previous = this.selectedEntity;
    if (!previous) return;
    this.selectedEntity = null;
    this._fire('entity.deselected', { entity: previous });
    this.onDeselect?.(previous);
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

  /** 世界空间渲染（相机变换段内调用）：选中淡黑框 + 悬停白框。 */
  renderGround(ctx) {
    if (this.selectedEntity) {
      this._renderFootEllipse(ctx, this.selectedEntity, SELECTION_COLOR, SELECTION_ALPHA, 1);
    }
    if (this.hoverEntity && this.hoverEntity !== this.selectedEntity) {
      this._renderFootEllipse(ctx, this.hoverEntity, HOVER_COLOR, 0.5, 1);
    }
  }

  /** 屏幕空间渲染：手柄右摇杆光标十字准星（非攻击瞄准期间）。 */
  renderScreen(ctx) {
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

  /** 手柄右摇杆光标悬停刷新：仅光标激活（右摇杆推动中）且非攻击瞄准时计算。 */
  _updateHover() {
    const input = this.inputManager;
    const active = input?.isGamepadCursorActive?.() === true;
    const aiming = this.gamepadCombat?.isAiming === true;
    this.hoverScreen = active && !aiming ? (input.getMousePosition?.() || null) : null;
    if (this.hoverScreen && this.camera) {
      const world = this.camera.screenToWorld(this.hoverScreen.x, this.hoverScreen.y);
      this.hoverEntity = this.pickEntityAt(world);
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
    // 选中框上移实体高度的 30%，贴合物体主体而非脚底。
    const offsetY = (Number(sprite?.height) || 48) * spriteScale * SELECTION_UP_RATIO * scale;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(px, py - offsetY, radius, radius * ELLIPSE_SQUASH, 0, 0, Math.PI * 2);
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
