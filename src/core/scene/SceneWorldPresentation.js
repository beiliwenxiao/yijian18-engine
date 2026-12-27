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
    const frameProfile = scene.debugMode === true && scene._framePerformanceProfile?.current
      ? scene._framePerformanceProfile.current
      : null;
    const bounds = camera?.getViewBounds?.();

    if (terrains.length > 0) {
      const activeTerrain = terrain || terrains[0];
      ctx.fillStyle = activeTerrain?.sceneBackgroundColor || '#1f1a14';
      if (bounds) {
        ctx.fillRect(
          bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      } else {
        ctx.fillRect(0, 0, scene.logicalWidth, scene.logicalHeight);
      }
      // 大地图派生底色：场景层统一画一次（多 terrain 时各 terrain 自画会互相覆盖地面缓存）
      const baseAt = frameProfile ? performance.now() : 0;
      scene.renderWorldMapBaseLayer?.(ctx, bounds);
      if (frameProfile) frameProfile.renderBackgroundWorldBase = performance.now() - baseAt;
      const groundAt = frameProfile ? performance.now() : 0;
      for (const currentTerrain of terrains) {
        // 只绘制与视野相交的 chunk（9 宫格全量遍历时跳过屏外 chunk 的整图 blit）
        if (!this._isTerrainInView(currentTerrain, bounds)) continue;
        currentTerrain.renderGround?.(ctx, bounds);
      }
      if (frameProfile) frameProfile.renderBackgroundGround = performance.now() - groundAt;
      return;
    }
    if (terrain) {
      ctx.fillStyle = terrain.sceneBackgroundColor || '#1f1a14';
      if (bounds) {
        ctx.fillRect(
          bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      } else {
        ctx.fillRect(0, 0, scene.logicalWidth, scene.logicalHeight);
      }
      scene.renderWorldMapBaseLayer?.(ctx, bounds);
      terrain.renderGround?.(ctx, bounds);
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

  /** chunk 缓存包围盒是否与相机视野相交（无包围信息时保守返回 true）。 */
  _isTerrainInView(terrain, bounds) {
    if (!terrain || !bounds) return true;
    const cache = terrain._combinedGroundCache || terrain._bgImageCache || null;
    const cacheX = cache === terrain._combinedGroundCache
      ? terrain._combinedGroundCacheX
      : terrain._bgImageCacheX;
    const cacheY = cache === terrain._combinedGroundCache
      ? terrain._combinedGroundCacheY
      : terrain._bgImageCacheY;
    if (cache && Number.isFinite(cacheX) && Number.isFinite(cacheY)) {
      return cacheX + cache.width >= bounds.left
        && cacheX <= bounds.right
        && cacheY + cache.height >= bounds.top
        && cacheY <= bounds.bottom;
    }
    const offset = terrain.worldOffset;
    if (offset && Number.isFinite(terrain.basinWidth) && Number.isFinite(terrain.basinHeight)
      && terrain.basinWidth > 0 && terrain.basinHeight > 0) {
      return offset.x + terrain.basinWidth >= bounds.left
        && offset.x <= bounds.right
        && offset.y + terrain.basinHeight >= bounds.top
        && offset.y <= bounds.bottom;
    }
    return true;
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
      // ECS 地面掉落物由 EntityRenderer2D 在世界 Y-sort 队列按 transform 绘制（含 45° 斜放外观），
      // 避免在此按缺省 item.x/y 二次绘制或画出 NaN 位置兜底块
      if (item?.type === 'loot' && typeof item.getComponent === 'function') continue;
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
      // 选中物品的常显名称由实体选中浮层（SceneEntitySelection）在物品上方绘制，避免双层重名
      if (this.scene.entitySelection?.selectedEntity === item) continue;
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

}

export default SceneWorldPresentation;
