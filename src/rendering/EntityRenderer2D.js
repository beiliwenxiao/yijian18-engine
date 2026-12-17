/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

import { ItemSpriteRenderer } from './ItemSpriteRenderer.js';
import { SkeletonRenderer } from './SkeletonRenderer.js';
import { SkeletonComponent } from '../ecs/components/SkeletonComponent.js';
import { createPlayerSkeletonStateMapper } from '../animation/PlayerSkeletonStateMapper.js';
import { SwayFXRenderer } from './fx/SwayFX.js';

/** NPC 头顶所属势力显示名（2026-12-10 用户裁定②；映射外 factionId 不显示）。 */
const FACTION_LABELS = Object.freeze({
  yellow_turban: '黄巾军',
  han_government: '官军',
  player_faction: '自建势力'
});

/** NPC 头顶攻击倒计时条几何：条高 3px，行距 4px（3 + 1 行间空隙），与血条之间留 1px。 */
const COUNTDOWN_BAR_HEIGHT = 3;
const COUNTDOWN_ROW_STEP = 4;
/** 怒气/体力条：各 3px 高、1px 间距，两条合计让 8px 垂直空间。 */
const OVERHEAD_RESOURCE_BAR_HEIGHT = 3;
const OVERHEAD_RESOURCE_ROW_STEP = 4;
const OVERHEAD_RESOURCE_STACK = OVERHEAD_RESOURCE_ROW_STEP * 2;
/** 普通单位「被攻击」头顶血条保留窗口（毫秒，2026-12-06 用户裁定）：受击后短暂显示。 */
const OVERHEAD_DAMAGE_GRACE_MS = 4000;

/**
 * 可复用的 Canvas 2D 实体渲染器。
 *
 * 坐标由调用方处理相机变换；实体位置使用底部中心锚点。资源和 NPC 样式
 * 均通过构造函数注入，避免耦合具体游戏或 Demo。
 */
export class EntityRenderer2D {
  /** 掉落物名字标签显示距离：玩家靠近才显示（实体头顶文字已改为恒显示，不再使用此门控）。 */
  static LABEL_SHOW_DISTANCE = 280;

  /**
   * @param {object} assetManager 提供 getAsset(key) 的资源管理器
   * @param {(styleKey: string) => Function | null} getRenderStyle 返回代码绘制样式的函数
   */
  constructor(assetManager, getRenderStyle = () => null, options = {}) {
    this.assetManager = assetManager;
    this.getRenderStyle = typeof getRenderStyle === 'function' ? getRenderStyle : () => null;
    this.getRenderOffset = options.getRenderOffset || (() => ({ x: 0, y: 0 }));
    // 摆动风源（M3 SwayFX）：宿主注入（如 WeatherSystem.getWindState）；缺省无风（保留基线微动）
    this.getWind = typeof options.getWind === 'function' ? options.getWind : () => null;
    /** 物体摆动渲染器（M3）：entity.sway 声明的树/草/骨骼实体随风轻摆 */
    this._swayRenderer = new SwayFXRenderer();
    // 玩家战斗状态回调：玩家头顶血条仅战斗状态显示（非战斗隐藏），敌对 NPC 不受影响
    this.isPlayerInCombat = typeof options.isPlayerInCombat === 'function' ? options.isPlayerInCombat : () => false;
    // 实体选中回调（2026-12-04 用户裁定：普通 NPC 默认不显示头顶名字/血条，选中时才显示）。
    // 数据源由宿主注入（ArmyCommandSystem.customSelection 框选/点选 + 背包将领选中）；缺省永不选中。
    this.isEntitySelected = typeof options.isEntitySelected === 'function' ? options.isEntitySelected : () => false;
    // 将领判定回调（2026-12-06 用户裁定：头顶名字+血条常显只保留玩家与将领）。
    // 数据源由宿主注入（场景将领层 getLegionGenerals）；缺省无将领 = 全部按普通单位门控。
    this.isGeneralUnit = typeof options.isGeneralUnit === 'function' ? options.isGeneralUnit : () => false;
    // 敌对判定回调（2026-12-06 用户裁定：敌对势力血条恒红）。数据源由宿主注入
    // （FactionRules.isHostileFaction——纯阵营关系，不含休眠/剧情等索敌状态守卫）；
    // 缺省永不敌对 = 血条维持血量渐变。
    this.isHostileUnit = typeof options.isHostileUnit === 'function' ? options.isHostileUnit : () => false;
    /** NPC 头顶 UI 离屏缓存（entity → {canvas, key}）：名称+血条一次绘成小位图常显，
     *  之后每帧一次 drawImage；失效键=名字|hp|maxHp|颜色——被伤害/升档自动重绘，
     *  平时零 fillText（第一工程原则）。WeakMap 随实体回收。 */
    this._overheadCache = new WeakMap();
    /** 普通单位「被攻击」窗口跟踪（entity → {hp, at}）：血量下降即刷新时间戳，
     *  受击后 OVERHEAD_DAMAGE_GRACE_MS 内显示头顶血条（2026-12-06 用户裁定）。 */
    this._overheadDamage = new WeakMap();
    this.skeletonRenderer = options.skeletonRenderer || new SkeletonRenderer(options.skeletonRendererOptions || {});
    this._readyImageCache = new Map();
    this._renderStyleCache = new Map();
    this._nameMeasureCache = new WeakMap();
    this._promptMeasureCache = new WeakMap();
    /** 立绘骨架实例缓存（entity → { skeleton, sprite, lastFrameAt }），换骨架资产时重建 */
    this._portraitSkeletons = new WeakMap();
    /** 立绘骨架资产已预热实体（WeakSet）：世界首帧渲染时触发一次懒加载 */
    this._portraitWarmed = new WeakSet();
  }

  /**
   * 在 UI 面板矩形内绘制角色立绘（只画精灵与外观层，不画名字/血条）。
   * 复用世界渲染管线，因此已装备的武器/头部/躯干外观层会随当前装备同步显示。
   * 优先级：属性页大图（detailImageId，配置即显示静态图）> 立绘骨架实时动画
   * （skeletonId+'-portrait' 资产存在时，正面待机+装备同步）> 内容库立绘图
   * （portraitImage，cover 填满立绘框）> 实时精灵渲染兜底。
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} entity ECS 实体（玩家/亲卫展示实体）
   * @param {{x:number,y:number,width:number,height:number}} rect 面板内的立绘框
   * @param {{padding?:number,zoom?:number}} [options]
   * @returns {boolean} 是否完成绘制
   */
  renderPortrait(ctx, entity, rect, options = {}) {
    const detailImage = this._resolveEntityImage(entity, 'detailImageId');
    if (detailImage) return this._drawEntityPortraitImage(ctx, detailImage, rect);
    if (this._renderPortraitSkeleton(ctx, entity, rect, options)) return true;
    const portraitImage = this._resolveEntityImage(entity, 'portraitImageId');
    if (portraitImage) return this._drawEntityPortraitImage(ctx, portraitImage, rect);
    // 骨骼实体到这里意味着骨架资产与立绘图都仍在加载：精灵帧图与外观层都是世界拼装
    // 语义，直接画进 UI 立绘框必然错位散架——返回 false 让调用方画占位剪影
    // （骨架资产就绪后骨骼立绘自然接管）。
    if (entity?.getComponent?.('skeleton')) return false;
    const transform = entity?.getComponent?.('transform');
    const sprite = entity?.getComponent?.('sprite');
    if (!transform?.position || !sprite || !rect) return false;
    const spriteWidth = sprite.width || 32;
    const spriteHeight = sprite.height || 32;
    if (spriteWidth <= 0 || spriteHeight <= 0) return false;

    const padding = Number.isFinite(options.padding) ? options.padding : 10;
    const zoom = Number.isFinite(options.zoom) && options.zoom > 0 ? options.zoom : 1;
    const availWidth = Math.max(1, rect.width - padding * 2);
    const availHeight = Math.max(1, rect.height - padding * 2);
    const scale = Math.min(availWidth / spriteWidth, availHeight / spriteHeight) * zoom;
    const anchorX = rect.x + rect.width / 2;
    const anchorY = rect.y + rect.height - padding;
    const elevation = transform.position.elevation || 0;
    const worldX = transform.position.x;
    const worldY = transform.position.y - elevation;

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.translate(anchorX, anchorY);
    ctx.scale(scale, scale);
    ctx.translate(-worldX, -worldY);
    const npc = entity.getComponent?.('npc');
    this._renderSprite(ctx, entity, sprite, npc, worldX, worldY, spriteWidth, spriteHeight);
    this._renderAppearanceLayers(ctx, sprite, worldX, worldY);
    ctx.restore();
    return true;
  }

  /**
   * 立绘骨架实例（按实体缓存）：**与实体同一份骨架资产**（单一来源，无派生文件）。
   * 立绘放大 = 渲染按框尺寸等比缩放（部件图 4× 高清大图缩到附件口径绘制，立绘框内放大即高清）；
   * 装备覆盖件与身体同口径，比例天然一致。换骨架资产（内容库换模型）时自动重建实例。
   */
  _getPortraitSkeletonEntry(entity) {
    const live = entity?.getComponent?.('skeleton');
    if (!live?.skeletonId) return null;
    const portraitId = live.skeletonId;
    let entry = this._portraitSkeletons.get(entity);
    if (entry && entry.skeleton.skeletonId !== portraitId) entry = null;
    if (!entry) {
      // 代理实体：方向/移动状态强制为正面待机，装备栏/战斗持械等其余状态读真实实体——
      // 同一套 PlayerSkeletonStateMapper 驱动，穿脱装备/拔刀收刀在立绘上即时同步。
      const sprite = { direction: 'down', isWalking: false, isStopping: false, flipX: false, width: 0, height: 0 };
      const proxyEntity = Object.create(entity);
      proxyEntity.getComponent = name => (name === 'sprite' ? sprite : entity.getComponent(name));
      proxyEntity.isDead = false;
      proxyEntity.isDying = false;
      proxyEntity.isSoulState = false;
      proxyEntity._climbing = false;
      proxyEntity._jumping = false;
      const skeleton = new SkeletonComponent({
        skeletonId: portraitId,
        deps: live.deps || { getAssetManager: () => this.assetManager }
      });
      skeleton.stateHook = createPlayerSkeletonStateMapper(proxyEntity, live.deps || { getAssetManager: () => this.assetManager });
      entry = { skeleton, sprite, lastFrameAt: null };
      this._portraitSkeletons.set(entity, entry);
      // 立绘骨架资产预热：getSkeletonAsset 未命中即触发懒加载（骨架 JSON + 部件图就绪前
      // 打开背包会先闪几帧兜底散件，预热后首次打开立绘即为骨骼动画）。
      this.assetManager?.getSkeletonAsset?.(portraitId);
    }
    return entry;
  }

  /**
   * 立绘骨架渲染：独立骨架实例（正面待机 idle + 装备槽位联动）绘制进立绘框。
   * 资产未就绪（首次懒加载）返回 false → 调用方回退立绘图路径。
   */
  _renderPortraitSkeleton(ctx, entity, rect, options = {}) {
    const entry = this._getPortraitSkeletonEntry(entity);
    if (!entry) return false;
    const { skeleton, sprite } = entry;

    // 剪辑推进（秒）+ 状态映射（Mapper 经 stateHook 在 update 内驱动）
    const now = performance.now();
    const deltaTime = entry.lastFrameAt != null ? Math.min(0.1, (now - entry.lastFrameAt) / 1000) : 0;
    entry.lastFrameAt = now;
    skeleton.update(deltaTime);
    // 剥离 Mapper 写入的物品声明宽高（world 口径）：立绘与实体同一骨架同一口径后，
    // 沿用骨架附件声明尺寸即可，装备件与身体比例由附件口径统一保证。
    skeleton.stripAllSlotOverrideDimensions();

    const padding = Number.isFinite(options.padding) ? options.padding : 6;
    const height = Math.max(1, rect.height - padding * 2);
    const width = Math.max(1, rect.width - padding * 2);
    sprite.width = width;
    sprite.height = height;
    return this.skeletonRenderer.render(ctx, {
      assetManager: this.assetManager,
      skeletonComponent: skeleton,
      sprite,
      // 骨骼根原点=脚底中心：锚在立绘框底部居中，height 缩放到框内可用高度
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height - padding,
      width,
      height
    });
  }

  /** 实体立绘图解析（detailImageId 属性页大图 / portraitImageId 背包立绘）→ AssetManager 懒加载（未就绪返回 null）。 */
  _resolveEntityImage(entity, field) {
    const imageId = String(entity?.[field] || '').trim();
    if (!imageId || !this.assetManager?.getImage) return null;
    const img = this.assetManager.getImage(imageId);
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  /**
   * 背包立绘图绘制：cover 填满（等比缩放到覆盖矩形，溢出部分居中裁剪），
   * 立绘图始终填满立绘框，不因图片与框比例差异留白。
   */
  _drawEntityPortraitImage(ctx, img, rect) {
    const scale = Math.max(rect.width / img.naturalWidth, rect.height / img.naturalHeight);
    const drawWidth = img.naturalWidth * scale;
    const drawHeight = img.naturalHeight * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.drawImage(
      img,
      rect.x + (rect.width - drawWidth) / 2,
      rect.y + (rect.height - drawHeight) / 2,
      drawWidth, drawHeight
    );
    ctx.restore();
    return true;
  }

  /**
   * 渲染实体及其世界空间标签。
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} entity ECS 实体
   */
  render(ctx, entity) {
    const transform = entity?.getComponent?.('transform');
    if (!transform?.position) return;

    const sprite = entity.getComponent?.('sprite');
    const stats = entity.getComponent?.('stats');
    const npc = entity.getComponent?.('npc');
    // 立绘骨架资产预热：骨骼实体世界首帧渲染时同步请求「{skeletonId}-portrait」资产
    // （WeakSet 去重，每实体只触发一次）——背包打开时立绘首帧即为骨骼动画，
    // 免去骨架 JSON + 部件图加载期间的兜底散件闪现。
    const liveSkeleton = entity.getComponent?.('skeleton');
    if (liveSkeleton?.skeletonId && !this._portraitWarmed?.has(entity)) {
      (this._portraitWarmed ??= new WeakSet()).add(entity);
      this.assetManager?.getSkeletonAsset?.(liveSkeleton.skeletonId);
    }
    const position = transform.position;
    const offset = this.getRenderOffset(entity) || { x: 0, y: 0 };
    const x = position.x + (Number(offset.x) || 0);
    const elevation = position.elevation || 0;
    const y = position.y - elevation + (Number(offset.y) || 0);
    const width = sprite?.width || 32;
    const height = sprite?.height || 32;
    const isCorpse = entity.isCorpse === true;

    const corpsePresentation = isCorpse && entity.corpseDefinition?.presentation
      ? entity.corpseDefinition.presentation
      : null;
    const corpseOffsetX = Number(corpsePresentation?.offsetX) || 0;
    const corpseOffsetY = Number(corpsePresentation?.offsetY) || 0;
    const renderX = x + corpseOffsetX;
    const renderY = y + corpseOffsetY;

    // 玩家死亡遗体：灵魂状态期间在倒下位置绘制骷髅（复活完成由 PlayerSoulRespawn 清除标记）
    if (entity.isSoulState === true && entity.deathSkeletonPosition) {
      const remains = entity.deathSkeletonPosition;
      if (Number.isFinite(remains?.x) && Number.isFinite(remains?.y)) {
        ctx.save();
        ctx.globalAlpha *= 0.92;
        this._renderPlayerRemains(ctx, remains.x, remains.y, width, height);
        ctx.restore();
      }
    }

    if (!sprite || sprite.visible !== false) {
      ctx.save();
      if (isCorpse && entity.corpseHarvested === true) {
        // 剥皮完成的尸体化为骷髅：骨架本身按侧躺姿态绘制，跳过兽尸贴图与侧倒旋转
        const corpseAlpha = Number(corpsePresentation?.alpha);
        ctx.globalAlpha *= Number.isFinite(corpseAlpha)
          ? Math.max(0, Math.min(1, corpseAlpha))
          : 0.86;
        if (sprite?.alpha !== undefined) ctx.globalAlpha *= sprite.alpha;
        this._renderHarvestedSkeleton(ctx, renderX, renderY, width, height);
        ctx.restore();
      } else {
        if (isCorpse) {
          const rotationDegrees = Number.isFinite(Number(corpsePresentation?.rotationDegrees))
            ? Number(corpsePresentation.rotationDegrees)
            : 90;
          if (rotationDegrees !== 0) {
            const centerY = renderY - height / 2;
            ctx.translate(renderX, centerY);
            ctx.rotate(rotationDegrees * Math.PI / 180);
            ctx.translate(-renderX, -centerY);
          }
          const corpseAlpha = Number(corpsePresentation?.alpha);
          ctx.globalAlpha *= Number.isFinite(corpseAlpha)
            ? Math.max(0, Math.min(1, corpseAlpha))
            : 0.86;
        }
        if (sprite?.alpha !== undefined) ctx.globalAlpha *= sprite.alpha;
        // 灵魂状态（死亡待复活）：半透明渲染
        if (entity.isSoulState === true) ctx.globalAlpha *= 0.45;
        // 物体摆动（M3 SwayFX）：entity.sway 声明时用脚底锚定 skew 包裹精灵与外观层
        // （骨骼实体同款包裹 = 顶部偏移等效，脚底不动、头部偏移最大）；drawFn 传
        // 局部坐标 (0,0)，绘制落在 x∈[-w/2,w/2]、y∈[-h,0]。
        if (entity.sway?.preset) {
          this._swayRenderer.setWind(this.getWind() || null);
          this._swayRenderer.render(ctx, {
            x: renderX, y: renderY, w: width, h: height,
            key: entity.id ?? entity.name ?? '',
            sway: entity.sway
          }, (g) => {
            this._renderSprite(g, entity, sprite, npc, 0, 0, width, height);
            this._renderAppearanceLayers(g, sprite, 0, 0);
          });
        } else if (sprite?.isStatic === true
          && Math.abs(Number(transform.rotation) || 0) > 1e-6) {
          // 静态实体旋转（栅栏段等按方向摆放的建筑件/编辑器旋转放置物）：
          // 底边中点为轴（drawImage 底边对齐，y 即地面线），旋转后仍贴地。
          ctx.translate(renderX, renderY);
          ctx.rotate(Number(transform.rotation));
          this._renderSprite(ctx, entity, sprite, npc, 0, 0, width, height);
          this._renderAppearanceLayers(ctx, sprite, 0, 0);
        } else {
          this._renderSprite(ctx, entity, sprite, npc, renderX, renderY, width, height);
          this._renderAppearanceLayers(ctx, sprite, renderX, renderY);
        }
        ctx.restore();
      }
    }

    this._renderResourceAmount(ctx, entity.getComponent?.('resourceNode'), x, y, height);
    if (!isCorpse) {
      // 头顶 UI 门控（2026-12-06 用户裁定）：
      // - 玩家与将领（张角/周仓/廖化/裴元绍/黄巾小信众等，将领集由宿主注入）：
      //   名字+血条**常显**（玩家无 NameComponent，名称走 _renderName 的 entity.name 回退）；
      // - 普通单位：名字不再常显；血条只在战斗中或 4 秒内被伤害时显示（走离屏缓存条式位图）；
      // - boss/选中单位走原路径（倒计时/名字让位/选中高亮语义不变）；
      // - 道具（prop：锅/桌/车等场景静物）与资源节点不进头顶 UI（2026-12-05 用户裁定）；
      //   扎营可攻击工事（building：营栅/营门/箭塔建筑实体）按普通单位规则显血条。
      const isBoss = entity.isBoss === true;
      const isSelected = this.isEntitySelected(entity) === true;
      const entityType = entity.type;
      if (entityType === 'prop' || entityType === 'resourceNode') {
        this._renderInteractionPrompt(ctx, npc, x, y);
        return;
      }
      const isPlayer = entityType === 'player';
      const isGeneral = !isPlayer && !isBoss && this.isGeneralUnit(entity) === true;
      const countdownLayout = isBoss ? this._getAttackCountdownLayout(entity, stats, npc) : null;
      // 玩家/将领/Boss 展示怒气与体力；选中的普通单位只显示血条，避免头顶信息过长。
      const showResourceBars = isPlayer || isGeneral || isBoss;
      const nameUpOffset = (countdownLayout ? countdownLayout.reserve * COUNTDOWN_ROW_STEP + 1 : 0)
        + (showResourceBars ? OVERHEAD_RESOURCE_STACK : 0);
      const persistent = isPlayer || isGeneral || isBoss || isSelected;
      if (!persistent) {
        // 普通单位：战斗中或受击窗口内只显血条（名字不显），其余时刻头顶干净
        const showOrdinaryBar = this.isPlayerInCombat(entity) === true
          || this._isRecentlyDamaged(entity, stats) === true;
        this._renderInteractionPrompt(ctx, npc, x, y);
        if (showOrdinaryBar) this._renderOverheadCache(ctx, entity, x, y, height, false);
        return;
      }
      const showName = isBoss || isSelected || isGeneral || entityType === 'npc';
      if (showName) {
        this._renderName(ctx, entity, npc, x, y, height, nameUpOffset);
      }
      this._renderInteractionPrompt(ctx, npc, x, y);
      // 玩家/将领血条常显（2026-12-06 用户裁定）；boss/选中沿用原路径。
      // 将领传 nearPlayer=true 绕过 _renderHealthBar 的非敌对 faction 过滤
      // （友军将领此前走缓存路径不受该过滤，改原路径后须显式放行）。
      const showBar = isPlayer || isGeneral || isBoss || isSelected;
      if (showBar) {
        this._renderHealthBar(ctx, entity, stats, npc, x, y, height, isGeneral);
        if (showResourceBars) this._renderResourceBars(ctx, stats, x, y, height);
        // 攻击倒计时条叠在资源条之上（名字已上移让位）
        if (countdownLayout) this._drawAttackCountdowns(ctx, countdownLayout, x, y, height);
      }
    }
  }

  /** 兼容以 renderEntity 命名的场景渲染管线。 */
  renderEntity(ctx, entity) {
    this.render(ctx, entity);
  }

  /**
   * 剥皮完成后的骷髅表现：侧躺兽骨架（头骨+脊柱+肋骨+四肢），程序化绘制
   * 而非贴图资源，骨架贴地（脚底为 renderY），朝向固定水平。
   */
  _renderHarvestedSkeleton(ctx, x, y, width, height) {
    const bone = '#e8e2d0';
    const boneShade = '#b8b09a';
    const socket = '#3a372e';
    const bodyWidth = Math.max(24, width * 0.8);
    const bodyHeight = Math.max(10, height * 0.34);
    const centerY = y - bodyHeight / 2 - 2;
    const headR = Math.max(5, bodyHeight * 0.42);
    const headX = x - bodyWidth / 2 + headR;
    const spineEndX = x + bodyWidth / 2;

    ctx.save();
    ctx.lineWidth = Math.max(1.5, bodyHeight * 0.14);
    ctx.lineCap = 'round';

    // 四肢骨（先画，被脊柱压住）
    ctx.strokeStyle = boneShade;
    const legDx = bodyWidth * 0.16;
    const legSpread = bodyHeight * 0.5;
    for (const sign of [-1, 1]) {
      const hipX = x + sign * bodyWidth * 0.18;
      ctx.beginPath();
      ctx.moveTo(hipX, centerY);
      ctx.lineTo(hipX + legDx * sign, centerY + legSpread);
      ctx.moveTo(hipX, centerY);
      ctx.lineTo(hipX - legDx * sign * 0.5, centerY + legSpread * 0.9);
      ctx.stroke();
    }

    // 脊柱
    ctx.strokeStyle = bone;
    ctx.beginPath();
    ctx.moveTo(headX + headR * 0.6, centerY);
    ctx.lineTo(spineEndX, centerY);
    ctx.stroke();

    // 肋骨（脊柱前段几条向下短弧）
    ctx.lineWidth = Math.max(1, bodyHeight * 0.1);
    const ribCount = 4;
    const ribStartX = headX + headR * 1.4;
    const ribSpan = bodyWidth * 0.38;
    for (let index = 0; index < ribCount; index += 1) {
      const ribX = ribStartX + (ribSpan / ribCount) * index;
      ctx.beginPath();
      ctx.moveTo(ribX, centerY);
      ctx.quadraticCurveTo(ribX + 2, centerY + bodyHeight * 0.34, ribX - bodyWidth * 0.05, centerY + bodyHeight * 0.4);
      ctx.stroke();
    }

    // 头骨 + 眼窝 + 吻部
    ctx.fillStyle = bone;
    ctx.beginPath();
    ctx.ellipse(headX, centerY, headR * 1.15, headR, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = bone;
    ctx.lineWidth = Math.max(1, bodyHeight * 0.1);
    ctx.beginPath();
    ctx.moveTo(headX - headR * 1.1, centerY - headR * 0.15);
    ctx.lineTo(headX - headR * 1.9, centerY + headR * 0.25);
    ctx.stroke();
    ctx.fillStyle = socket;
    ctx.beginPath();
    ctx.arc(headX - headR * 0.15, centerY - headR * 0.28, Math.max(1.2, headR * 0.24), 0, Math.PI * 2);
    ctx.fill();

    // 尾椎
    ctx.strokeStyle = boneShade;
    ctx.lineWidth = Math.max(1, bodyHeight * 0.09);
    ctx.beginPath();
    ctx.moveTo(spineEndX, centerY);
    ctx.lineTo(spineEndX + bodyWidth * 0.07, centerY - bodyHeight * 0.18);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * 玩家死亡遗体：贴地人形骷髅（头骨+胸腔肋骨+骨盆+摊开四肢），
   * 程序化绘制与兽尸骷髅同族配色；y 为脚底（地面）位置。
   */
  _renderPlayerRemains(ctx, x, y, width, height) {
    const bone = '#e8e2d0';
    const boneShade = '#b8b09a';
    const socket = '#3a372e';
    const bodyWidth = Math.max(26, width * 0.95);
    const bodyHeight = Math.max(9, height * 0.2);
    const centerY = y - bodyHeight * 0.6 - 1;
    const headR = Math.max(5, bodyHeight * 0.62);
    const headX = x - bodyWidth / 2 + headR;
    const pelvisX = x + bodyWidth * 0.26;

    ctx.save();
    ctx.lineCap = 'round';

    // 双臂：从胸腔向两侧摊开（上举微弯）
    ctx.strokeStyle = boneShade;
    ctx.lineWidth = Math.max(1.4, bodyHeight * 0.22);
    for (const sign of [-1, 1]) {
      const shoulderX = headX + headR * 1.6 + (pelvisX - headX - headR * 1.6) * 0.18;
      ctx.beginPath();
      ctx.moveTo(shoulderX, centerY);
      ctx.lineTo(shoulderX + sign * bodyWidth * 0.2, centerY - bodyHeight * 0.55);
      ctx.lineTo(shoulderX + sign * bodyWidth * 0.3, centerY - bodyHeight * 0.2);
      ctx.stroke();
    }

    // 双腿：从骨盆向右下摊开
    const legDx = bodyWidth * 0.16;
    const legSpread = bodyHeight * 0.75;
    for (const sign of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(pelvisX, centerY);
      ctx.lineTo(pelvisX + legDx * (sign + 1.4), centerY + legSpread);
      ctx.moveTo(pelvisX, centerY);
      ctx.lineTo(pelvisX + legDx * (sign + 1.4) * 0.55, centerY + legSpread * 1.05);
      ctx.stroke();
    }

    // 脊柱（头骨→骨盆）
    ctx.strokeStyle = bone;
    ctx.lineWidth = Math.max(1.8, bodyHeight * 0.26);
    ctx.beginPath();
    ctx.moveTo(headX + headR * 0.5, centerY);
    ctx.lineTo(pelvisX, centerY);
    ctx.stroke();

    // 肋骨（脊柱前段几条向上短弧）
    ctx.lineWidth = Math.max(1, bodyHeight * 0.12);
    const ribCount = 4;
    const ribStartX = headX + headR * 1.3;
    const ribSpan = (pelvisX - ribStartX) * 0.55;
    for (let index = 0; index < ribCount; index += 1) {
      const ribX = ribStartX + (ribSpan / ribCount) * index;
      ctx.beginPath();
      ctx.moveTo(ribX, centerY);
      ctx.quadraticCurveTo(ribX + 1.5, centerY - bodyHeight * 0.42, ribX - bodyWidth * 0.04, centerY - bodyHeight * 0.5);
      ctx.stroke();
    }

    // 骨盆（小圆盘）
    ctx.fillStyle = bone;
    ctx.beginPath();
    ctx.ellipse(pelvisX, centerY, bodyHeight * 0.34, bodyHeight * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // 头骨（侧躺）+ 眼窝
    ctx.beginPath();
    ctx.ellipse(headX, centerY, headR * 1.15, headR, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = socket;
    ctx.beginPath();
    ctx.arc(headX - headR * 0.1, centerY - headR * 0.22, Math.max(1.2, headR * 0.24), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * 施工表现：建筑工人在施工点旁抡锤作业（4 帧循环雪碧图）。
   * 由 SceneRenderPipeline 以 Y-sort 队列项调用（fx.render 闭包），参与前后遮挡排序。
   * 布局：worker-build.png 192×48 横排 4 帧（每帧 48×48，脚底 y≈44，面朝左）。
   * @param {CanvasRenderingContext2D} ctx
   * @param {{x:number, y:number, height?:number, scale?:number, startedAtMs:number}} fx
   */
  drawConstructionWorker(ctx, fx) {
    const x = Number(fx?.x);
    const yFeet = Number(fx?.y);
    if (!Number.isFinite(x) || !Number.isFinite(yFeet)) return;
    const frameSize = 48;
    const scale = Math.max(0.6, Number(fx?.scale) || 1);
    const drawH = frameSize * scale;
    const drawW = frameSize * scale;

    const image = this._getReadyImage('units.worker-build');
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (image) {
      // 4 帧循环：举锤→下砸→砸实+尘土→回位，180ms/帧（约 1.4s 一轮，与敲击节奏匹配）
      const elapsed = Math.max(0, (performance.now() - Number(fx.startedAtMs) || 0));
      const frame = Math.floor(elapsed / 180) % 4;
      ctx.drawImage(image, frame * frameSize, 0, frameSize, frameSize,
        x - drawW / 2, yFeet - drawH, drawW, drawH);
    } else {
      // 图片未就绪的程序化兜底：简化抡锤小人（与死亡骷髅同款纯绘制架构）
      this._renderConstructionWorkerFallback(ctx, x, yFeet, drawW);
    }
    ctx.restore();
  }

  /** 雪碧图未加载时的兜底小人：斗笠 + 褐衣 + 摆动铁锤。 */
  _renderConstructionWorkerFallback(ctx, x, yFeet, size) {
    const s = size / 48;
    const elapsed = Math.max(0, (performance.now() - (this._workerFallbackT0 || (this._workerFallbackT0 = performance.now()))));
    const phase = Math.floor(elapsed / 180) % 4;
    const swing = phase === 0 ? -1 : (phase === 1 || phase === 2) ? 1 : 0;
    const bx = x + 3 * s;

    ctx.save();
    ctx.lineCap = 'butt';
    // 木桩
    ctx.fillStyle = '#6b4a26';
    ctx.fillRect(x - 15 * s, yFeet - 11 * s, 12 * s, 11 * s);
    ctx.fillStyle = '#a67b47';
    ctx.fillRect(x - 15 * s, yFeet - 11 * s, 12 * s, 2 * s);
    // 身体
    ctx.fillStyle = '#7a5230';
    ctx.fillRect(bx - 4 * s, yFeet - 28 * s, 9 * s, 13 * s);
    // 腿与鞋
    ctx.fillStyle = '#5a3c22';
    ctx.fillRect(bx - 4 * s, yFeet - 16 * s, 4 * s, 13 * s);
    ctx.fillRect(bx + 1 * s, yFeet - 16 * s, 4 * s, 13 * s);
    // 头 + 斗笠
    ctx.fillStyle = '#d8a878';
    ctx.fillRect(bx - 3 * s, yFeet - 34 * s, 7 * s, 7 * s);
    ctx.fillStyle = '#c8a050';
    ctx.fillRect(bx - 7 * s, yFeet - 39 * s, 15 * s, 5 * s);
    // 手臂 + 锤（摆动角度随相位）
    ctx.strokeStyle = '#d8a878';
    ctx.lineWidth = 3 * s;
    const shoulderX = bx + 1 * s;
    const shoulderY = yFeet - 26 * s;
    const hammerAngle = swing === -1 ? -1.9 : swing === 1 ? 0.6 : -0.2;
    const handX = shoulderX + Math.cos(hammerAngle) * 10 * s;
    const handY = shoulderY + Math.sin(hammerAngle) * 10 * s;
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.lineTo(handX, handY);
    ctx.stroke();
    ctx.strokeStyle = '#8a6238';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(handX - 14 * s * (swing === 1 ? 0.4 : 0.15), handY + (swing === -1 ? -10 : swing === 1 ? 6 : 2) * s);
    ctx.stroke();
    ctx.fillStyle = '#767e8a';
    ctx.fillRect(handX - 18 * s * (swing === 1 ? 0.4 : 0.15) - 4 * s,
      handY + (swing === -1 ? -10 : swing === 1 ? 6 : 2) * s - 3 * s, 8 * s, 6 * s);
    ctx.restore();
  }

  _renderSprite(ctx, entity, sprite, npc, x, y, width, height) {
    // 骨骼实体：委托 SkeletonRenderer（资产未加载时走样式/色块兜底，
    // 不进入下方图片分支——spriteSheet 是骨骼稳定 ID，查图会告警刷屏）
    if (sprite?.isSkeleton) {
      const handled = this.skeletonRenderer.render(ctx, {
        assetManager: this.assetManager,
        skeletonComponent: entity.getComponent?.('skeleton') || null,
        sprite, x, y, width, height
      });
      if (handled) return;
      this._renderFallbackBody(ctx, entity, npc, sprite, x, y, width, height);
      return;
    }

    let rendered = false;
    const image = sprite?.spriteSheet ? this._getReadyImage(sprite.spriteSheet) : null;

    if (sprite?.isStatic && image) {
      ctx.drawImage(image, x - width / 2, y - height, width, height);
      rendered = true;
    }

    if (!rendered && sprite?.useAnimatedSprite && image) {
      const columns = Math.max(1, sprite.spriteColumns || 4);
      const rows = Math.max(1, sprite.spriteRows || 9);
      const frame = sprite.getAnimatedFrame?.() || sprite.getCurrentFrame?.() || { row: 0, col: 0 };
      const cellWidth = this._imageWidth(image) / columns;
      const cellHeight = this._imageHeight(image) / rows;
      const row = Math.max(0, Math.min(rows - 1, frame.row || 0));
      const col = Math.max(0, Math.min(columns - 1, frame.col || 0));
      ctx.drawImage(image, col * cellWidth, row * cellHeight, cellWidth, cellHeight,
        x - width / 2, y - height, width, height);
      rendered = true;
    }

    if (!rendered && sprite?.useDirectionalSprite && image) {
      const frameIndex = Number(sprite.getCurrentFrame?.()) || 0;
      const cellWidth = this._imageWidth(image) / 3;
      const cellHeight = this._imageHeight(image) / 3;
      const row = Math.floor(frameIndex / 3);
      const col = frameIndex % 3;
      ctx.drawImage(image, col * cellWidth, row * cellHeight, cellWidth, cellHeight,
        x - width / 2, y - height, width, height);
      rendered = true;
    }

    if (!rendered && this._hasSequenceAnimation(sprite) && image) {
      const frameWidth = width;
      const frameHeight = height;
      const columns = Math.max(1, Math.floor(this._imageWidth(image) / frameWidth));
      const frameIndex = Number(sprite.getCurrentFrame?.()) || 0;
      const scale = sprite.scale || 1;
      const destWidth = frameWidth * scale;
      const destHeight = frameHeight * scale;
      ctx.drawImage(image, (frameIndex % columns) * frameWidth,
        Math.floor(frameIndex / columns) * frameHeight, frameWidth, frameHeight,
        x - destWidth / 2, y - destHeight, destWidth, destHeight);
      rendered = true;
    }

    if (!rendered) {
      this._renderFallbackBody(ctx, entity, npc, sprite, x, y, width, height);
    }
  }

  /** 兜底绘制：代码渲染样式 → 掉落物 → 色块。 */
  _renderFallbackBody(ctx, entity, npc, sprite, x, y, width, height) {
    const styleKey = npc?.renderStyle || entity.renderStyle;
    const drawStyle = styleKey ? this._getRenderStyle(styleKey) : null;
    if (typeof drawStyle === 'function') {
      drawStyle(ctx, x, y, sprite?.scale || 1);
      return;
    }
    if (entity.type === 'loot') {
      this._renderLootFallback(ctx, entity, x, y);
      return;
    }
    if (sprite) {
      // 资源尚未就绪（骨骼 JSON / 精灵图集仍在加载）时不要画彩色占位块：
      // 那会在角色正式出现前闪一个彩色方框。就绪前该实体不绘制即可。
      if (sprite.isSkeleton === true) return;
      if (sprite.spriteSheet && !this._getReadyImage(sprite.spriteSheet)) return;
      ctx.fillStyle = sprite.color || '#00ff00';
      ctx.fillRect(x - width / 2, y - height, width, height);
      ctx.strokeStyle = entity.type === 'player' ? '#4CAF50' : '#ff4444';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - width / 2, y - height, width, height);
    }
  }

  _renderAppearanceLayers(ctx, sprite, x, y) {
    const layers = sprite?.appearanceLayers;
    if (!Array.isArray(layers) || layers.length === 0) return;

    for (const layer of layers) {
      if (!layer?.visible || !layer.assetId) continue;
      const image = this._getReadyImage(layer.assetId);
      if (!image) continue;
      const width = layer.width || sprite.width || 32;
      const height = layer.height || sprite.height || 32;
      ctx.save();
      ctx.globalAlpha *= layer.alpha ?? 1;
      ctx.drawImage(
        image,
        x - width / 2 + (layer.offsetX || 0),
        y - height + (layer.offsetY || 0),
        width,
        height
      );
      ctx.restore();
    }
  }

  _getReadyImage(key) {
    const cached = this._readyImageCache.get(key);
    if (cached) return cached;
    const image = this.assetManager?.getAsset?.(key);
    if (!image) return null;
    const isCanvas = typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement;
    if (!isCanvas && (!image.complete || this._imageWidth(image) <= 0)) return null;
    this._readyImageCache.set(key, image);
    return image;
  }

  _getRenderStyle(key) {
    const cached = this._renderStyleCache.get(key);
    if (cached) return cached;
    const style = this.getRenderStyle(key);
    // 未注册样式不缓存，允许内容库稍后完成注册。
    if (typeof style === 'function') this._renderStyleCache.set(key, style);
    return style;
  }

  /** 资源热重载或内容库重装后由宿主显式清理缓存。 */
  clearCaches() {
    this._readyImageCache.clear();
    this._renderStyleCache.clear();
    this._nameMeasureCache = new WeakMap();
    this._promptMeasureCache = new WeakMap();
    this.skeletonRenderer?.clearCaches?.();
  }

  _imageWidth(image) {
    return image.naturalWidth || image.width || 0;
  }

  _imageHeight(image) {
    return image.naturalHeight || image.height || 0;
  }

  _hasSequenceAnimation(sprite) {
    return Boolean(sprite?.spriteSheet && !sprite.isStatic && !sprite.useAnimatedSprite
      && !sprite.useDirectionalSprite && (sprite.animations?.size > 0 || sprite.animations?.length > 0));
  }

  _renderLootFallback(ctx, entity, x, y) {
    const item = entity.itemData || {};
    const itemId = item.id || item.type || entity.itemId || entity.id;
    // 内容定义的稳定 imageId/assetId 优先于硬编码手绘画法。
    const stableId = item.imageId || item.assetId || item.sprite?.imageId || item.sprite?.assetId;
    if (stableId) {
      const key = this.assetManager?.resolveManifestAsset?.(stableId, '2d')?.key || stableId;
      const image = this._getReadyImage(key);
      if (image) {
        const width = item.sprite?.width || item.width || 32;
        const height = item.sprite?.height || item.height
          || Math.round(width * this._imageHeight(image) / this._imageWidth(image));
        ctx.drawImage(image, x - width / 2, y - height, width, height);
        return;
      }
    }
    if (itemId && ItemSpriteRenderer.draw(ctx, itemId, x, y)) return;

    ctx.fillStyle = '#ffaa00';
    ctx.beginPath();
    ctx.arc(x, y - 5, 10, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * 场景文字标签（名字/资源数量）恒显示：有文字就一直画，无距离门控。
   */
  _renderResourceAmount(ctx, node, x, y, height) {
    if (!node || !Number.isFinite(node.maxRemaining) || node.maxRemaining < 0) return;
    const remaining = Math.max(0, Math.floor(Number(node.remaining) || 0));
    const maximum = Math.max(0, Math.floor(Number(node.maxRemaining) || 0));
    const label = `${remaining}/${maximum}`;
    const textY = y - height - 28;
    ctx.save();
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const width = ctx.measureText(label).width + 10;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
    ctx.fillRect(x - width / 2, textY - 15, width, 17);
    ctx.fillStyle = remaining > 0 ? '#d8f3b2' : '#f1a4a4';
    ctx.fillText(label, x, textY - 2);
    ctx.restore();
  }

  _renderName(ctx, entity, npc, x, y, height, upOffset = 0) {
    const name = entity.getComponent?.('name');
    // 名称回退链与头顶缓存路径同源：NameComponent.name → entity.name——玩家实体
    // （createPlayer）没有 NameComponent，只有 entity.name（角色配置名/张角），
    // 2026-12-06 用户裁定：玩家与将领头顶名称+血条都要常显，玩家走本回退显示。
    const text = String(name?.name || entity?.name || '').trim();
    if (!text) return;
    // 显式隐藏（组件 visible=false）仍然生效：回退只服务「没有名字组件」的实体
    if (name && name.visible === false) return;

    const nameY = y - height + (name?.offsetY || -10) - upOffset;
    ctx.save();
    const font = `bold ${name?.fontSize || 14}px Arial`;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    const padding = 4;
    // 测量缓存键：有组件用组件（ WeakMap 键），无组件退实体——null 不是合法 WeakMap 键
    const measureKey = name || entity;
    let measured = this._nameMeasureCache.get(measureKey);
    if (!measured || measured.text !== text || measured.font !== font) {
      measured = { text, font, width: ctx.measureText(text).width };
      this._nameMeasureCache.set(measureKey, measured);
    }
    const textWidth = measured.width;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(x - textWidth / 2 - padding, nameY - 16, textWidth + padding * 2, 18);
    ctx.fillStyle = name?.color || '#ffffff';
    ctx.fillText(text, x, nameY);

    if (npc?.title) {
      ctx.font = '11px Arial';
      ctx.fillStyle = '#FFD700';
      ctx.fillText(npc.title, x, nameY - 18);
    }
    ctx.restore();
  }

  _renderInteractionPrompt(ctx, npc, x, y) {
    const canInteract = typeof npc?.hasInteraction !== 'function' || npc.hasInteraction();
    if (!npc?.inRange || npc.interactionTrigger !== 'interact' || !canInteract || !npc.interactionPrompt) return;

    ctx.save();
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    let measured = this._promptMeasureCache.get(npc);
    if (!measured || measured.text !== npc.interactionPrompt) {
      measured = { text: npc.interactionPrompt, width: ctx.measureText(npc.interactionPrompt).width + 8 };
      this._promptMeasureCache.set(npc, measured);
    }
    const width = measured.width;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - width / 2, y + 4, width, 18);
    ctx.fillStyle = '#ffff88';
    ctx.fillText(npc.interactionPrompt, x, y + 17);
    ctx.restore();
  }

  /** 单调毫秒时钟（performance 不可用时回退 Date.now，jsdom 兼容）。 */
  _nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  /**
   * 普通单位「被攻击」窗口跟踪（2026-12-06 用户裁定：血条只在战斗时/被攻击时显示）：
   * 每帧记录当前 hp，血量下降即刷新受击时间戳；受击后 OVERHEAD_DAMAGE_GRACE_MS
   * 内返回 true（头顶短暂显示血条）。治疗（hp 上升）不触发。WeakMap 随实体回收。
   */
  _isRecentlyDamaged(entity, stats) {
    if (!entity || !stats || !(Number(stats.maxHp) > 0)) return false;
    const hp = Math.max(0, Math.min(Number(stats.maxHp), Number(stats.hp) || 0));
    const now = this._nowMs();
    const previous = this._overheadDamage.get(entity);
    const damagedAt = previous && hp < previous.hp ? now : (previous?.at || 0);
    this._overheadDamage.set(entity, { hp, at: damagedAt });
    return now - damagedAt < OVERHEAD_DAMAGE_GRACE_MS;
  }

  /**
   * 近战临近头顶 UI 离屏缓存（2026-12-05 用户裁定，第一工程原则）：
   * 名字 + 血条一次绘制进小位图（内容与 _renderName/_renderHealthBar 同款布局），
   * 之后每帧一次 drawImage——零 fillText。失效键 = `名字|hp|maxHp|颜色`：
   * 被伤害（hp 变）/升档/换色自动重绘一次，平时键命中零重绘。
   * canvas 不可用（jsdom 等）回退直接绘制；WeakMap 随实体回收。
   * 布局锚定：缓存底边 = 原血条底边（y-height-4），名字基准线与 _renderName 对齐。
   * @param {boolean} showName false = 只画血条（普通单位战斗/受击窗口，2026-12-06 裁定：
   *   名字仅玩家与将领常显）。
   */
  _renderOverheadCache(ctx, entity, x, y, height, showName = true) {
    const name = entity.getComponent?.('name');
    // 所属势力后缀（2026-12-10 用户裁定②）：NPC 头顶名称标注所属势力，阵营关系一目了然；
    // 无 factionId 或映射外的实体不显示（与旧行为一致）。
    const factionLabel = FACTION_LABELS[String(entity?.factionId || '')] || '';
    const baseName = String(name?.name || entity.name || '');
    const text = factionLabel && baseName ? `${baseName}〔${factionLabel}〕` : baseName;
    const stats = entity.getComponent?.('stats');
    // 建筑实体（营地防御工事等）无 stats 组件：血条读 BuildingComponent（M3 栅栏/营门/箭塔）
    const building = stats ? null : entity.getComponent?.('building');
    const maxHp = Math.max(1, Number(stats?.maxHp) || Number(building?.maxHp) || 1);
    const hp = Math.max(0, Math.min(maxHp, Number(stats?.hp ?? building?.hp) || 0));
    const color = name?.color || '#ffffff';
    // 敌对标记进缓存键：位图烘焙血条颜色（敌对恒红），阵营翻转时重绘一次
    const hostile = this.isHostileUnit(entity) === true;
    const key = `${text}|${hp}|${maxHp}|${color}|${showName ? 1 : 0}|${hostile ? 1 : 0}`;
    const barWidth = 40;
    const barHeight = 4;
    let cache = this._overheadCache.get(entity);

    // 命中：位图直贴（唯一每帧成本 = 一次小 drawImage）
    if (cache && cache.key === key && cache.canvas) {
      ctx.drawImage(cache.canvas, x - cache.canvas.width / 2, y - height - 4 - cache.canvas.height);
      return;
    }

    // 重绘：主 ctx 测名字宽（font 同 _renderName）
    ctx.save();
    ctx.font = 'bold 14px Arial';
    const measured = text && showName ? ctx.measureText(text).width : 0;
    ctx.restore();
    const canvasW = Math.ceil(Math.max(showName ? measured + 8 : 0, barWidth + 4));
    const canvasH = text && showName ? 24 : 8;

    let canvas = cache?.canvas || null;
    let c2d = canvas?.getContext?.('2d') || null;
    if (!c2d) {
      canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      c2d = canvas?.getContext?.('2d') || null;
    }
    if (!c2d) {
      // canvas 不可用（jsdom 等）：回退直接绘制，并清掉不可用缓存防止每帧重建尝试
      this._overheadCache.delete(entity);
      this._renderName(ctx, entity, { name: text, color, visible: true }, x, y, height, 0);
      this._renderHealthBar(ctx, entity, stats, null, x, y, height, true);
      return;
    }
    if (canvas.width !== canvasW || canvas.height !== canvasH) {
      canvas.width = canvasW;
      canvas.height = canvasH;
    } else {
      c2d.clearRect(0, 0, canvasW, canvasH);
    }
    if (text && showName) {
      // 名字（黑底条 + 彩字，同 _renderName 风格；canvas 内顶部区 0~18）
      c2d.font = 'bold 14px Arial';
      c2d.textAlign = 'center';
      c2d.textBaseline = 'bottom';
      c2d.fillStyle = 'rgba(0, 0, 0, 0.6)';
      c2d.fillRect((canvasW - measured) / 2 - 4, 0, measured + 8, 18);
      c2d.fillStyle = color;
      c2d.fillText(text, canvasW / 2, 18);
    }
    // 血条（canvas 底部，同 _renderHealthBar：黑底 + 档位色 + 白描边）
    const barX = (canvasW - barWidth) / 2;
    const barY = canvasH - barHeight;
    const ratio = hp / maxHp;
    c2d.fillStyle = '#333333';
    c2d.fillRect(barX, barY, barWidth, barHeight);
    c2d.fillStyle = this._resolveHealthBarColor(entity, ratio);
    c2d.fillRect(barX, barY, barWidth * ratio, barHeight);
    c2d.strokeStyle = '#ffffff';
    c2d.lineWidth = 1;
    c2d.strokeRect(barX, barY, barWidth, barHeight);

    cache = { canvas, key };
    this._overheadCache.set(entity, cache);
    ctx.drawImage(canvas, x - canvasW / 2, y - height - 4 - canvasH);
  }

  /**
   * 血条填充色（两条血条路径共用一档）：
   * - 敌对势力恒红（2026-12-06 用户裁定：阵营敌我识别优先于血量读数）；
   * - 中立生物（faction=neutral，如野兔）恒定黄色以示「非敌对」；
   * - 其余（友军/玩家方）按血量绿→黄→红渐变。
   */
  _resolveHealthBarColor(entity, hpRatio) {
    if (entity?.faction === 'neutral') return '#ffdd33';
    if (this.isHostileUnit(entity) === true) return '#ff0000';
    return hpRatio > 0.5 ? '#00ff00' : hpRatio > 0.2 ? '#ffaa00' : '#ff0000';
  }

  _renderHealthBar(ctx, entity, stats, npc, x, y, height, nearPlayer = false) {
    // 与场景原逻辑保持一致：明确非敌对的 NPC 不显示血条。
    // 例外（2026-12-05 用户裁定）：玩家近战距离 2 倍内显式显示——近距绕过 faction 过滤。
    if (!stats || stats.maxHp <= 0 || (npc && npc.faction !== 'hostile' && !nearPlayer)) return;

    const barWidth = 40;
    const barHeight = 4;
    const barX = x - barWidth / 2;
    const barY = y - height - 8;
    const hpRatio = Math.max(0, Math.min(1, stats.hp / stats.maxHp));

    ctx.fillStyle = '#333333';
    ctx.fillRect(barX, barY, barWidth, barHeight);
    ctx.fillStyle = this._resolveHealthBarColor(entity, hpRatio);
    ctx.fillRect(barX, barY, barWidth * hpRatio, barHeight);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barWidth, barHeight);
  }

  /** 怒气（橘红）与体力（橙黄）两条；无对应属性时跳过该条。 */
  _renderResourceBars(ctx, stats, x, y, height) {
    if (!stats) return;
    const barWidth = 40;
    const barX = Math.round(x - barWidth / 2);
    const healthTop = y - height - 8;
    const rows = [
      { value: stats.mp, max: stats.maxMp, color: '#ff5a1f' },
      { value: stats.stamina, max: stats.maxStamina, color: '#ffc02d' }
    ];
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const max = Math.max(0, Number(row.max) || 0);
      if (!(max > 0)) continue;
      const ratio = Math.max(0, Math.min(1, (Number(row.value) || 0) / max));
      // 血条顶向上：怒气紧邻血条，体力位于怒气上方。
      const barY = Math.round(healthTop - (index + 1) * OVERHEAD_RESOURCE_ROW_STEP);
      ctx.fillStyle = 'rgba(20, 16, 12, 0.88)';
      ctx.fillRect(barX, barY, barWidth, OVERHEAD_RESOURCE_BAR_HEIGHT);
      ctx.fillStyle = row.color;
      ctx.fillRect(barX, barY, Math.round(barWidth * ratio), OVERHEAD_RESOURCE_BAR_HEIGHT);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, barY + 0.5, barWidth - 1, OVERHEAD_RESOURCE_BAR_HEIGHT - 1);
    }
  }

  /**
   * 攻击倒计时布局计算（render 主流程先调，行数驱动名字上移；血条显示则倒计时显示）：
   * - 编排 NPC：EnemySkillDirector 发布的 entity.attackActionCountdowns（接敌期间恒存在，
   *   含已就绪行 remaining=0）→ 预留行数 = 条目数，战斗期间稳定不跳；
   * - 无编排回退：combat.attackCooldown 普攻冷却，首次攻击后永久预留 1 行
   *   （避免每次攻击名字上下弹跳），条仅在冷却中绘制。
   * 返回 null = 不显示（无血条/玩家/无数据）。reserve=预留行数，drawReady=是否绘制就绪满条。
   */
  _getAttackCountdownLayout(entity, stats, npc) {
    if (!stats || stats.maxHp <= 0) return null;
    // 与 _renderHealthBar 同一显示规则：npc 组件存在且非敌对才隐藏
    // （野怪等无 npc 组件的敌对实体 npc=null，血条显示则倒计时也显示）
    if (npc && npc.faction !== 'hostile') return null;
    if (entity.type === 'player') return null;

    const entries = Array.isArray(entity.attackActionCountdowns) ? entity.attackActionCountdowns : null;
    if (entries && entries.length > 0) {
      return { entries, reserve: entries.length, drawReady: true };
    }

    // 无编排回退：普攻冷却（最后一次攻击后 attackCooldown 内可见）
    const combat = entity.getComponent?.('combat');
    if (!combat || !(combat.attackCooldown > 0) || !(combat.lastAttackTime > 0)) return null;
    const remaining = Math.max(0, (combat.lastAttackTime + combat.attackCooldown - performance.now()) / 1000);
    return {
      entries: [{ type: 'basic', remaining, total: combat.attackCooldown / 1000, casting: false }],
      reserve: 1,
      drawReady: false
    };
  }

  /**
   * 绘制攻击倒计时条（血条正上方，自下而上堆叠）：
   * 普攻间隔 = 橙色（与玩家头顶冷却条同色系）；技能冷却 = 蓝色；
   * 技能前摇（casting）= 红色；冷却中条右端标剩余秒数，就绪行画满条不打秒数。
   */
  _drawAttackCountdowns(ctx, layout, x, y, height) {
    const barWidth = 40;
    const top = y - height - 9 - COUNTDOWN_BAR_HEIGHT - OVERHEAD_RESOURCE_STACK; // 资源条上方 1px
    let row = 0;
    for (const entry of layout.entries) {
      if (!entry) continue;
      if (!layout.drawReady && !entry.casting && !(entry.remaining > 0)) continue;
      this._drawCountdownRow(ctx, entry, x, top - row * COUNTDOWN_ROW_STEP, barWidth);
      row += 1;
    }
  }

  /** 单行倒计时条：黑底 + 按进度填充（向就绪方向增长）+ 右端剩余秒数（就绪满条不打秒数）。 */
  _drawCountdownRow(ctx, entry, x, barY, barWidth) {
    const total = entry.total > 0 ? entry.total : 1;
    const ready = !entry.casting && !(entry.remaining > 0);
    const progress = ready ? 1 : Math.max(0, Math.min(1, 1 - entry.remaining / total));
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(x - barWidth / 2, barY, barWidth, COUNTDOWN_BAR_HEIGHT);
    ctx.fillStyle = entry.casting ? '#ff5555' : (entry.type === 'basic' ? '#ffaa00' : '#5599ff');
    ctx.fillRect(x - barWidth / 2, barY, barWidth * progress, COUNTDOWN_BAR_HEIGHT);
    if (!ready) {
      ctx.font = '8px Arial';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${entry.remaining.toFixed(1)}s`, x + barWidth / 2 + 3, barY + COUNTDOWN_BAR_HEIGHT / 2 + 0.5);
    }
    ctx.restore();
  }
}

export default EntityRenderer2D;
