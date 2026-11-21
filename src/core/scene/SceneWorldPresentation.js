/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 ************************************************************/

import { ItemSpriteRenderer } from '../../rendering/ItemSpriteRenderer.js';
import { EntityRenderer2D } from '../../rendering/EntityRenderer2D.js';

/** 通用世界背景、掉落物和战斗空间表现。 */
export class SceneWorldPresentation {
  constructor(scene, options = {}) {
    if (!scene) throw new TypeError('SceneWorldPresentation requires scene');
    this.scene = scene;
    this.itemRenderer = options.itemRenderer || ItemSpriteRenderer;
    this.getAssetManager = options.getAssetManager || (() => this.scene.assetManager || null);
    this.getRenderOffset = options.getRenderOffset || (() => ({ x: 0, y: 0 }));
  }

  renderBackground(ctx) {
    const scene = this.scene;
    const context = scene.context || null;
    const terrains = Array.isArray(context?.world?.terrains)
      ? context.world.terrains.filter(Boolean)
      : [];
    const terrain = context?.world?.terrain || scene.terrain || null;
    const camera = context?.camera?.instance || scene.camera || null;

    if (terrains.length > 0) {
      const bounds = camera?.getViewBounds?.();
      const activeTerrain = terrain || terrains[0];
      ctx.fillStyle = activeTerrain?.sceneBackgroundColor || '#1f1a14';
      if (bounds) {
        ctx.fillRect(
          bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      } else {
        ctx.fillRect(0, 0, scene.logicalWidth, scene.logicalHeight);
      }
      // 大地图派生底色：场景层统一画一次（多 terrain 时各 terrain 自画会互相覆盖地面缓存）
      scene.renderWorldMapBaseLayer?.(ctx);
      for (const currentTerrain of terrains) currentTerrain.renderGround?.(ctx);
      return;
    }
    if (terrain) {
      const bounds = camera?.getViewBounds?.();
      ctx.fillStyle = terrain.sceneBackgroundColor || '#1f1a14';
      if (bounds) {
        ctx.fillRect(
          bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      } else {
        ctx.fillRect(0, 0, scene.logicalWidth, scene.logicalHeight);
      }
      scene.renderWorldMapBaseLayer?.(ctx);
      terrain.renderGround?.(ctx);
      return;
    }
    if (scene.isometricRenderer) {
      scene.isometricRenderer.drawInfiniteGrid(camera?.getViewBounds?.());
      if (scene.mapData) scene.isometricRenderer.drawMap();
      return;
    }
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(0, 0, scene.logicalWidth, scene.logicalHeight);
  }

  renderPickupItems(ctx) {
    this._renderPickupList(ctx, this.scene.pickupItems);
    this._renderPickupList(ctx, this.scene.equipmentItems);
  }

  _renderPickupList(ctx, items) {
    // 名称标签距离门控：玩家靠近才显示掉落物名字，远处隐藏（与实体标签同一默认距离）
    const playerPosition = this.scene.playerEntity?.getComponent?.('transform')?.position || null;
    const showDistance = EntityRenderer2D.LABEL_SHOW_DISTANCE;
    for (const item of items) {
      if (item.picked) continue;
      const offset = this.getRenderOffset(item) || { x: 0, y: 0 };
      const x = item.x + (Number(offset.x) || 0);
      const y = item.y + (Number(offset.y) || 0);
      // 优先使用内容定义的稳定 imageId/assetId；其次手绘画法；最后通用兜底圆点。
      if (!this._drawPickupImage(ctx, item, x, y)
        && !this.itemRenderer.draw(ctx, item.id, x, y)) {
        ctx.fillStyle = '#ffaa00';
        ctx.beginPath();
        ctx.arc(x, y - 5, 10, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!playerPosition
        || (x - playerPosition.x) ** 2 + (y - playerPosition.y) ** 2 > showDistance * showDistance) {
        continue;
      }
      ctx.fillStyle = '#ffffff';
      ctx.font = '12px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(item.name, x, y - 20);
    }
  }

  /**
   * 用稳定 imageId/assetId 绘制地面物品；资源未就绪时返回 false 交给后续兜底。
   * 坐标语义与手绘画法一致：(x, y) 是落地点，图片按底部中心对齐。
   */
  _drawPickupImage(ctx, item, x, y) {
    const sprite = item.sprite || {};
    const stableId = item.imageId || item.assetId || sprite.imageId || sprite.assetId;
    if (!stableId) return false;
    const manager = this.getAssetManager();
    if (!manager) return false;
    const key = manager.resolveManifestAsset?.(stableId, '2d')?.key || stableId;
    const image = manager.getAsset?.(key);
    if (!image) return false;
    const naturalWidth = image.naturalWidth || image.width || 0;
    const naturalHeight = image.naturalHeight || image.height || 0;
    if (naturalWidth <= 0 || naturalHeight <= 0) return false;
    if (image.complete === false) return false;

    const width = sprite.width || item.width || 32;
    const height = sprite.height || item.height || Math.round(width * naturalHeight / naturalWidth);
    ctx.save();
    if (sprite.alpha !== undefined) ctx.globalAlpha = sprite.alpha;
    ctx.drawImage(image, x - width / 2, y - height, width, height);
    ctx.restore();
    return true;
  }

  renderFlightShadow(ctx) {
    const scene = this.scene;
    if (!scene.flightSystem?.isFlying || !scene.playerEntity) return;
    const position = scene.playerEntity.getComponent('transform')?.position;
    const elevation = position?.elevation || 0;
    if (!position || elevation <= 2) return;
    const ratio = Math.min(1, elevation / 120);
    const scale = 1 - ratio * 0.4;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(position.x, position.y, 20 * scale, 8 * scale, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(0, 0, 0, ${0.3 * (1 - ratio * 0.5)})`;
    ctx.fill();
    ctx.restore();
  }

  /**
   * 格挡盾牌半球：一面立在角色面向正前方的半球盾（位置随 8 向朝向偏移），
   * 不再是“以角色为圆心的正面半圆攻击范围”。
   * 圆心/半径/朝向前移量全部取自 combatSystem.getBlockGeometry()——与格挡判定同一数据源，
   * 且与近战扇形一致：以地面为投影平面、按 1:0.42 压扁贴合 2.5D 视角。
   */
  renderBlockShield(ctx, pass) {
    const scene = this.scene;
    const combatSystem = scene.combatSystem;
    const geometry = combatSystem?.getBlockGeometry?.();
    if (!geometry?.active) return;
    // 分层绘制：盾心在角色身后（面向偏上）→ 由实体前那一层画，避免穹顶盖住角色；
    // 以盾心与角色锚点的屏幕 y 关系判定（世界 y 同向）。
    const behind = geometry.cy < geometry.y - 0.5;
    if (pass === 'behind' && !behind) return;
    if (pass === 'front' && behind) return;

    // 时钟必须与格挡状态同源（simulationClock，暂停时不走表）：
    // 旧实现用 performance.now() 对 startTime 求进度，场景暂停累计超过 300ms 后
    // 进度会被算成 1 → 透明度归零，遮罩看起来「完全没画出来」。
    const now = Number(combatSystem.now()) || 0;
    const activeBlock = combatSystem._activeBlock || {};
    const duration = Number(activeBlock.duration) || 0;
    const elapsed = Math.max(0, now - (Number(activeBlock.startTime) || 0));
    const progress = duration > 0 ? Math.min(1, elapsed / duration) : 1;
    const fade = progress > 0.7 ? 1 - (progress - 0.7) / 0.3 : 1; // 末段 30% 淡出
    const pulse = 1 + Math.sin(now / 120) * 0.05;
    const radius = Math.max(1, geometry.radius * pulse);
    const baseRy = radius * 0.42;   // 半球落地投影（2.5D 压扁）
    const domeHeight = radius;      // 穹顶离地高度
    const alpha = Math.max(0, Math.min(1, fade)) * 0.6;
    const solid = (value) => Math.max(0, Math.min(1, value)).toFixed(3);

    ctx.save();
    ctx.setLineDash([]);
    // 盾心 = 角色物理中心沿面向前移（格挡位置就是用户面向的方向）
    ctx.translate(geometry.cx, geometry.cy);

    // 1) 地面底座：半球落地投影
    const baseGradient = ctx.createRadialGradient(0, 0, radius * 0.1, 0, 0, radius);
    baseGradient.addColorStop(0, `rgba(120, 210, 255, ${solid(alpha * 0.10)})`);
    baseGradient.addColorStop(0.7, `rgba(60, 160, 240, ${solid(alpha * 0.30)})`);
    baseGradient.addColorStop(1, `rgba(30, 120, 220, ${solid(alpha * 0.50)})`);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, baseRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = baseGradient;
    ctx.fill();
    ctx.strokeStyle = `rgba(170, 230, 255, ${solid(alpha * 0.85)})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 2) 穹顶轮廓：上半椭圆起拱 + 底座前半圈收口 = 立起的半球
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, domeHeight, 0, Math.PI, Math.PI * 2);
    ctx.ellipse(0, 0, radius, baseRy, 0, 0, Math.PI);
    ctx.closePath();
    const domeGradient = ctx.createLinearGradient(0, -domeHeight, 0, 0);
    domeGradient.addColorStop(0, `rgba(190, 235, 255, ${solid(alpha * 0.06)})`);
    domeGradient.addColorStop(0.55, `rgba(90, 185, 250, ${solid(alpha * 0.22)})`);
    domeGradient.addColorStop(1, `rgba(40, 135, 225, ${solid(alpha * 0.42)})`);
    ctx.fillStyle = domeGradient;
    ctx.fill();
    ctx.strokeStyle = `rgba(215, 244, 255, ${solid(alpha * 1.25)})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // 3) 内层弧：盾面层次（穹顶内侧的护盾面）
    ctx.beginPath();
    ctx.ellipse(0, 0, radius * 0.72, domeHeight * 0.76, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = `rgba(150, 220, 255, ${solid(alpha * 0.7)})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 4) 盾心：半球正面的圆形盾钉（让效果读起来是「盾」而不是「气泡」）
    const bossY = -domeHeight * 0.36;
    const bossRadius = radius * 0.2;
    const bossGradient = ctx.createRadialGradient(0, bossY - bossRadius * 0.35, 1, 0, bossY, bossRadius);
    bossGradient.addColorStop(0, `rgba(235, 250, 255, ${solid(alpha * 0.85)})`);
    bossGradient.addColorStop(1, `rgba(90, 180, 240, ${solid(alpha * 0.35)})`);
    ctx.beginPath();
    ctx.arc(0, bossY, bossRadius, 0, Math.PI * 2);
    ctx.fillStyle = bossGradient;
    ctx.fill();
    ctx.strokeStyle = `rgba(235, 250, 255, ${solid(alpha * 1.1)})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 5) 盾脊与盾面横弧：把「半球」读成一面盾（顶点—盾心竖线 + 盾心两侧弧）
    ctx.beginPath();
    ctx.moveTo(0, -domeHeight * 0.92);
    ctx.lineTo(0, bossY - bossRadius);
    ctx.strokeStyle = `rgba(220, 246, 255, ${solid(alpha * 0.45)})`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, bossY, radius * 0.46, radius * 0.16, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = `rgba(200, 238, 255, ${solid(alpha * 0.4)})`;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 6) 左上高光弧：玻璃护盾的反光
    ctx.beginPath();
    ctx.ellipse(0, 0, radius * 0.9, domeHeight * 0.9, 0, Math.PI * 1.12, Math.PI * 1.55);
    ctx.strokeStyle = `rgba(240, 252, 255, ${solid(alpha * 0.9)})`;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }
}

export default SceneWorldPresentation;
