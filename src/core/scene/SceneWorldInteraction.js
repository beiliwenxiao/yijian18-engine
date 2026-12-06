/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 ************************************************************/

import { Logger } from '../Logger.js';
import { ClickFeedbackRenderer } from '../../rendering/ClickFeedbackRenderer.js';
import { InputEventType, PointerButton } from '../input/InputEvent.js';
import { InputHints } from '../input/InputHints.js';

/** 统一处理 UI/世界点击、点击拾取、兼容轻功入口与右键反馈。 */
export class SceneWorldInteraction {
  constructor(scene, options = {}) {
    if (!scene) throw new TypeError('SceneWorldInteraction requires scene');
    const entityStore = options.entityStore || scene.entityStore;
    if (typeof entityStore?.removeMany !== 'function') {
      throw new TypeError('SceneWorldInteraction requires a SceneEntityStore');
    }
    this.scene = scene;
    this.entityStore = entityStore;
    this.feedbackRenderer = options.feedbackRenderer || ClickFeedbackRenderer;
    this.clickRings = [];
  }

  handleUIClick() {
    const scene = this.scene;
    const input = scene.inputManager;
    if (!input?.isMouseClicked() || input.isMouseClickHandled()) return;

    const mousePos = input.getMousePosition();
    const button = input.getMouseButton() === 2 ? 'right' : 'left';
    if (button === 'left' && scene.minimap?.visible &&
        scene.minimap.containsPoint(mousePos.x, mousePos.y) &&
        scene.minimap.handleClick(mousePos.x, mousePos.y)) {
      input.markMouseClickHandled();
      return;
    }
    if (scene.dialogueSystem?.isDialogueActive()) {
      // 卡死自愈：active 但对话 UI 均不可见 = 对话节点渲染回调曾抛错/状态失同步，
      // 此时吞点会让玩家陷入「无对话框却全局无响应」。仅当对话 UI 真正可见才吞，
      // 否则放行（右键移动恢复；对话推进仍可走 E 键路径）。
      const dialogueUiVisible = scene.dialogueChoiceBox?.visible === true
        || scene.dialogueBox?.visible === true;
      if (button === 'right' && !dialogueUiVisible) {
        Logger.info('[MoveProbe] dialogue active but UI hidden — not swallowing right-click (state desync?)');
      }
      if (!dialogueUiVisible) return false;
      // 对话选项弹窗（与文本框拆分）：优先命中选项按钮
      if (scene.dialogueChoiceBox?.visible
          && scene.dialogueChoiceBox.handleMouseClick(mousePos.x, mousePos.y, button)) {
        input.markMouseClickHandled();
        return true;
      }
      if (scene.dialogueBox?.visible &&
          scene.dialogueBox.handleMouseClick(mousePos.x, mousePos.y, button)) {
        input.markMouseClickHandled();
        return true;
      }
      // 对话期间即使点击框外，也不能穿透到世界移动。
      if (button === 'right') {
        Logger.info('[MoveProbe] right-click swallowed by dialogue UI');
      }
      input.markMouseClickHandled();
      return true;
    }

    // 面板拖动启动（2026-12-01 用户裁定：按住标题可拖动面板）：命中可拖面板标题区
    // 即消费本次按下（不派发面板点击/世界点击），拖拽推进与释放由 ScenePanelLayout 每帧接线。
    if (button === 'left' && scene.uiClickHandler?.handleTitleBarPress?.(mousePos.x, mousePos.y)) {
      input.markMouseClickHandled();
      return true;
    }

    if (scene.uiClickHandler.handleClick(mousePos.x, mousePos.y, button)) {
      if (button === 'right') {
        Logger.info('[MoveProbe] right-click swallowed by HUD (uiClickHandler hit)');
      }
      input.markMouseClickHandled();
    } else if (button === 'left' && scene.backpackPanel?.visible) {
      scene.backpackPanel.hide();
      input.markMouseClickHandled();
    }
  }

  /**
   * 小地图输入（必须在攻击系统之前每帧调用）：按下沿分发按钮（M=大地图 /
   * 箭头=切换扩展中间态）并吞掉按住态（防误触攻击），框内其余区域只吞不响应。
   * 定位观察拖拽已取消——小地图纯展示。
   * @returns {boolean} 本帧是否由小地图占用输入
   */
  handleMinimapDrag() {
    const scene = this.scene;
    const minimap = scene.minimap;
    const input = scene.inputManager;
    if (!minimap || !input) return false;
    const down = input.isMouseButtonDown(0);
    const pos = input.getMousePosition();
    const flightOK = scene.flightSystem?.isPlayerFlying?.() !== true;
    const inside = minimap.visible && minimap.containsPoint(pos.x, pos.y);

    // 按下沿：命中按钮 → 分发；框内其余区域 → 只吞（防攻击误触）
    const clicking = input.isMouseClicked() && !input.isMouseClickHandled();
    if (clicking && down && flightOK && inside) {
      if (minimap.isMapButtonHit?.(pos.x, pos.y) || minimap.isToggleHit?.(pos.x, pos.y)) {
        minimap.handleClick(pos.x, pos.y);
      }
      minimap.beginPressCandidate?.(pos.x, pos.y);
      input.markMouseClickHandled();
      return true;
    }

    // 按住中：持续吞（防攻击）
    if (minimap._press && down) {
      input.markMouseClickHandled();
      return true;
    }

    // 松开沿：清按住标记
    if (minimap._press && !down) {
      minimap._press = null;
      input.markMouseClickHandled();
      return true;
    }
    return false;
  }

  handleGatheringCancel(event = {}) {
    const scene = this.scene;
    if (event.type !== InputEventType.KEY_PRESS || String(event.key).toLowerCase() !== 'e') return false;
    if (!scene.gatheringSystem?.isActiveFor?.(scene.playerEntity)) return false;
    scene.gatheringSystem.interrupt('cancelled');
    return true;
  }

  handlePickupInput(event = {}) {
    const scene = this.scene;
    if (scene.dialogueSystem?.isDialogueActive() || scene.backpackPanel?.visible) return false;
    if (this.handleGatheringCancel(event)) return true;

    if (event.type === InputEventType.POINTER_DOWN) {
      if (event.button !== 0) return false;
      return this.tryCanonicalInteract({
        operationId: `input-${event.id}`,
        device: event.device,
        world: event.world || null
      });
    }
    if (event.type === InputEventType.KEY_PRESS && String(event.key).toLowerCase() === 'e') {
      return this.tryCanonicalInteract({ operationId: `input-${event.id}`, device: event.device });
    }
    return false;
  }

  /** 旧直接调用入口仅作为兼容转发；新输入统一走 handlePickupInput。 */
  handlePickupClick() {
    const input = this.scene.inputManager;
    if (!input?.isMouseClicked() || input.isMouseClickHandled() || input.getMouseButton() === 2) return false;
    const screen = input.getMousePosition();
    const world = this.scene.camera
      ? this.scene.camera.screenToWorld(screen.x, screen.y)
      : input.getMouseWorldPosition();
    const handled = this.handlePickupInput({
      id: `legacy-${Date.now()}`,
      type: InputEventType.POINTER_DOWN,
      button: input.getMouseButton(),
      world
    });
    if (handled) input.markMouseClickHandled();
    return handled;
  }

  /**
   * 统一 E、PC 左键与虚拟交互的拾取/采集后备链路。
   * 空间 trigger 与 NPC 已在输入路由的前序 handler 消费；此处只处理地面物品和资源节点。
   */
  tryCanonicalInteract(request = {}) {
    const scene = this.scene;
    if (!scene.playerEntity || !scene.pickupSystem) return false;
    const result = scene.pickupSystem.requestPickup({
      playerEntity: scene.playerEntity,
      pickupItems: scene.pickupItems,
      equipmentItems: scene.equipmentItems,
      ...request
    });
    this._applyPickupResult(result);
    const picked = (result.scheduled || 0) > 0
      || (result.pickedItems?.length || 0) > 0
      || (result.removedEntities?.length || 0) > 0;
    return picked || scene.harvestByFacing?.({ silent: true }) === true;
  }

  /** 兼容旧调用；E 与范围交互均走唯一 canonical 链路。 */
  tryRangePickup(request = {}) {
    return this.tryCanonicalInteract(request);
  }

  /**
   * 交互绑定是否应让位给地面拾取（2026-12-05 用户裁定终态）：
   * - **E 键（KEY_PRESS）永不让位**——横幅「按 E 施粥发剑」所见即所得，掉落堆贴身也
   *   不抢按键（此前 40px 豁免在掉落堆+绑定区重叠时持续抢走 E，拾取失败仅通知栏一条，
   *   感知=按 E 没反应）；
   * - **左键点击命中掉落物**（点击点 40px 内有可拾取物）→ 让位给拾取——点击是精确指向，
   *   按键是区域提示，两者语义不冲突。
   */
  shouldYieldToNearPickup(event = null) {
    const isPointer = event?.type === InputEventType.POINTER_DOWN && event?.button === PointerButton.LEFT;
    if (!isPointer) return false;
    const scene = this.scene;
    const world = event?.world || null;
    const clickX = Number.isFinite(Number(world?.x)) ? Number(world.x) : null;
    const clickY = Number.isFinite(Number(world?.y)) ? Number(world.y) : null;
    if (clickX == null || clickY == null) return false;
    const pickupItems = scene.pickupItems || [];
    const equipmentItems = scene.equipmentItems || [];
    for (const item of [...pickupItems, ...equipmentItems]) {
      if (!item || item.picked) continue;
      const position = item.getComponent?.('transform')?.position || item;
      const x = Number(position?.x);
      const y = Number(position?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const dx = x - clickX;
      const dy = y - clickY;
      if (dx * dx + dy * dy <= 40 * 40) return true;
    }
    return false;
  }

  /** 兼容旧调用；左键不再以命中半径分叉，改为与 E 使用同一候选集合。 */
  tryClickPickup(worldX, worldY, request = {}) {
    return this.tryCanonicalInteract({ ...request, world: { x: worldX, y: worldY } });
  }

  _applyPickupResult(result = {}) {
    this.entityStore.removeMany(result.removedEntities || []);
  }

  /**
   * 拾取焦点提示：范围内最近的可拾取物头顶画「E + 拾取 物品名」提示条。
   * 世界坐标绘制（调用点在 SceneRenderPipeline 相机变换段内）；无焦点时不画。
   * @param {CanvasRenderingContext2D} ctx
   */
  renderPickupFocusHint(ctx) {
    const scene = this.scene;
    const player = scene.playerEntity;
    const pickupSystem = scene.pickupSystem;
    if (!player || !pickupSystem?.getFocusCandidate) return;
    const focus = pickupSystem.getFocusCandidate(player, scene.pickupItems, scene.equipmentItems);
    if (!focus) return;

    const keyLabel = InputHints.key('pickup') || 'E';
    const label = `${focus.name}${focus.quantity > 1 ? ` ×${focus.quantity}` : ''}`;
    ctx.save();
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const keyWidth = ctx.measureText(keyLabel).width + 12;
    const textWidth = ctx.measureText(label).width;
    const gap = 6;
    const boxWidth = keyWidth + gap + textWidth + 16;
    const boxHeight = 22;
    const boxX = focus.x - boxWidth / 2;
    const boxY = focus.y - 46;

    // 背景条（半透明黑 + 描边），带轻微上下浮动
    const bob = Math.sin(Date.now() * 0.004) * 1.5;
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
    ctx.strokeStyle = 'rgba(255, 220, 120, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY + bob, boxWidth, boxHeight, 6);
    ctx.fill();
    ctx.stroke();

    // E 键角标（金底黑字）
    ctx.globalAlpha = 1;
    const keyX = boxX + 8;
    const keyY = boxY + bob + (boxHeight - 15) / 2;
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath();
    ctx.roundRect(keyX, keyY, keyWidth - 12 + 10, 15, 3);
    ctx.fill();
    ctx.fillStyle = '#20180a';
    ctx.fillText(keyLabel, keyX + (keyWidth - 12 + 10) / 2, keyY + 8);

    // 物品名
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText(label, keyX + keyWidth - 12 + 10 + gap, boxY + bob + boxHeight / 2 + 1);
    ctx.restore();
  }

  /** 保留旧 Ctrl+左键轻功入口；当前 PC 主路径由瞄准服务驱动。 */
  handleTeleport() {
    const scene = this.scene;
    const input = scene.inputManager;
    if (!input?.isCtrlClick() || input.isMouseClickHandled()) return;
    if (scene.flightSystem?.isPlayerFlying()) {
      input.markMouseClickHandled();
      return;
    }
    if (!scene.playerEntity || !scene.camera) return;
    const transform = scene.playerEntity.getComponent('transform');
    if (!transform) return;

    try {
      Logger.log('=== 轻功开始 ===');
      const mouseScreenPos = input.getMousePosition();
      const mouseWorld = scene.camera.screenToWorld(mouseScreenPos.x, mouseScreenPos.y);
      if (scene.flightSystem?.startFlight(transform, mouseWorld.x, mouseWorld.y)) {
        input.markMouseClickHandled();
      }
    } catch (error) {
      console.error('轻功过程中发生错误:', error);
      console.error('错误堆栈:', error.stack);
      input.markMouseClickHandled();
    }
  }

  /** 右键移动的正式落点反馈，仅绘制绿色世界光圈。 */
  showRightClickFeedback() {
    const scene = this.scene;
    const input = scene.inputManager;
    const mouseScreen = input.getMousePosition();
    const mouseWorld = input.getMouseWorldPosition();
    const targetPos = scene.camera?.screenToWorld(mouseScreen.x, mouseScreen.y) || mouseWorld;

    this.clickRings.push(this.feedbackRenderer.createRing({
      worldX: targetPos.x,
      worldY: targetPos.y
    }));
  }

  renderClickRings(ctx) {
    if (this.clickRings.length === 0) return;
    this.clickRings = this.feedbackRenderer.prune(this.clickRings);
    this.feedbackRenderer.renderWorldRings(ctx, this.clickRings);
  }

  handleEnemySelection() {
    // 不再需要选中敌人，使用滑动攻击。
  }

  reset() {
    this.clickRings.length = 0;
  }
}

export default SceneWorldInteraction;
