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

import { ItemSpriteRenderer } from './ItemSpriteRenderer.js';
import { SkeletonRenderer } from './SkeletonRenderer.js';
import { resolveUnitGesture, resolveUnitGesturePose, renderUnitGesture } from './UnitGesture.js';
import { SkeletonComponent } from '../ecs/components/SkeletonComponent.js';
import { createPlayerSkeletonStateMapper } from '../animation/PlayerSkeletonStateMapper.js';
import { resolveAttachmentFormKey } from '../animation/SkeletonDirection.js';
import { SwayFXRenderer } from './fx/SwayFX.js';
import { GROUND_ALIGN_MIN_COS } from '../core/blueprint/BlueprintFenceGeometry.js';
import { drawFenceSpriteThickness, drawIsoBuildingSprite, resolveFenceExtrudeLean } from '../core/blueprint/FenceSpriteDraw.js';

/** NPC 头顶所属势力显示名（2026-12-10 用户裁定②；映射外 factionId 不显示）。 */
const FACTION_LABELS = Object.freeze({
  yellow_turban: '黄巾军',
  han_government: '官军',
  player_faction: '自建势力'
});

/** 普通单位「被攻击」头顶血条保留窗口（毫秒，2026-12-06 用户裁定）：受击后短暂显示。 */
const OVERHEAD_DAMAGE_GRACE_MS = 4000;

/** 骨骼头像低帧率动画：时间桶长度（毫秒）——桶切换才重渲染离屏快照，命中帧只做一次 blit。 */
const AVATAR_FRAME_INTERVAL_MS = 120;
/** 头部槽位 id 匹配（头/发/帽/饰/面部）：头像取景 = 这些槽位绘制矩形的并集，
 *  不同模型头身比、发型、帽子自适应，无需逐资产配裁剪框。 */
const AVATAR_HEAD_SLOT_PATTERN = /^(head|hair|helmet|hat|mask|face|ear|horn|crown|beard|bangs|goggle|eye|brow|mouth)/;
/** 快照取景框像素目标 = 头像框高度的放大系数（各 crop 通用：框高×1.2 ≈ blit 后 ≈1:1）。 */
const AVATAR_HEAD_PIXEL_FACTOR = 1.2;
/** 头部取景余量（占头部尺寸比例，每侧）：留出发型/帽子边缘，避免贴边裁切。 */
const AVATAR_HEAD_MARGIN_RATIO = 0.08;
/** 脖子以上取景：裁切线 = 颈骨世界 y 再向下余量（设计 px——含下巴、排除肩；设计 y 向上为负）。 */
const AVATAR_NECK_CUT_MARGIN = 6;
/** 半身取景：裁切线 = 髋骨世界 y 再向下余量（设计 px——头+躯干到大腿根）。 */
const AVATAR_HIPS_CUT_MARGIN = 4;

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
    // 军阵/队伍血条优先（模块 16/17）：将领/主将头顶血条门控与编制标注。
    // 返回 { hideOwnBar, teamLabel }：队伍可组成 3×3 时隐藏自身血条（由队伍血条显示「人名+队伍」），
    // 无法组成 3×3（或无绑定队伍）时显示自身血条（头顶名称只显示人名，不拼接编制名）；返回 null 按普通单位规则。
    this.getFormationOverheadInfo = typeof options.getFormationOverheadInfo === 'function'
      ? options.getFormationOverheadInfo
      : () => null;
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
    /** 骨骼头像离屏快照（entity → Map<快照像素高, {canvas, ctx, key, headRect, ...}>） */
    this._avatarSnapshots = new WeakMap();
    /** 附件实际可见内容比例框（attachment → {sx,sy,sw,sh,f0x,f1x,f0y,f1y}，终身缓存） */
    this._avatarOpaqueCache = new WeakMap();
    /** 附件 alpha 探针画布（首次使用懒建；结果缓存后不再逐帧读取） */
    this._avatarOpaqueProbe = null;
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

  /**
   * 统一骨骼头像（HUD 头像 / 对话框 / 旁白共用入口，2026-12-19 用户裁定：骨骼头像优先）：
   * 把实体骨架动画按取景等级画进目标框。与立绘共用同一份骨架实例缓存
   * （_getPortraitSkeletonEntry：实体同一骨架资产 + 代理正面待机 + 装备实时同步）；
   * 取景 = 渲染时收集的头槽（head*、hair*、helmet 等 id 前缀）与内容包围盒，
   * 不同模型头身比、发型、帽子自适应，无需逐资产配裁剪框。
   * 性能（第一工程原则）：离屏快照 + 低帧率动画——时间桶（AVATAR_FRAME_INTERVAL_MS）
   * 切换才重渲染快照（换帽/发型随下一桶 ≤120ms 生效，身体装备不影响取景不触发）；
   * 命中帧只有一次 drawImage。不做边框——HUD/对话框样式由调用方自理。
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} entity 带骨架组件的实体
   * @param {{x:number,y:number,width:number,height:number}} rect 目标框
   * @param {{crop?:string, fit?:string}} [options] crop：'head'（缺省，脖子以上特写，
   *        HUD/方形头像/旁白，底线钳到颈骨）| 'halfBody'（半身：半身对话窗口，底线钳到
   *        髋骨）| 'fullBody'（全身：全身对话窗口）。fit：'cover'（缺省，填满裁剪）|
   *        'containBottom'（contain 底对齐：半身/全身立绘区，保留完整轮廓）。
   * @returns {boolean} 是否完成绘制（无骨架组件/资产未就绪/头槽无匹配返回 false，
   *                    调用方走各自静态图链兜底）
   */
  renderAvatar(ctx, entity, rect, options = {}) {
    if (!ctx || !entity || !rect || !(rect.width > 0) || !(rect.height > 0)) return false;
    const entry = this._getPortraitSkeletonEntry(entity);
    if (!entry) return false;
    const crop = options.crop || 'head';
    const snap = this._getAvatarSnapshot(entity, entry, rect, crop);
    if (!snap?.cropRect) return false;

    const frame = snap.cropRect;
    const frameW = frame.maxX - frame.minX;
    const frameH = frame.maxY - frame.minY;
    if (!(frameW > 0) || !(frameH > 0)) return false;
    const k = snap.designToPixel;
    // 快照像素 = 脚底锚点偏移 + 设计坐标 × k：锚点 x=画布中、y=画布底
    // （设计 y 向上为负，头中心 ≈ canvasH - 94×k，漏加锚点会取到画布外的空白）
    ctx.imageSmoothingEnabled = false;
    if (options.fit === 'containBottom') {
      // contain + 底对齐（半身/全身立绘区：保留完整轮廓，水平居中、贴底）
      const s = Math.min(rect.width / frameW, rect.height / frameH);
      ctx.drawImage(
        snap.canvas,
        snap.canvas.width / 2 + frame.minX * k,
        snap.canvas.height + frame.minY * k,
        frameW * k, frameH * k,
        rect.x + (rect.width - frameW * s) / 2,
        rect.y + rect.height - frameH * s,
        frameW * s, frameH * s
      );
      return true;
    }
    // cover 取景：取景框等比放大到填满目标框，溢出部分居中裁掉
    const destScale = Math.max(rect.width / frameW, rect.height / frameH);
    const srcW = rect.width / destScale;
    const srcH = rect.height / destScale;
    const srcX = snap.canvas.width / 2 + ((frame.minX + frame.maxX) / 2 - srcW / 2) * k;
    const srcY = snap.canvas.height + ((frame.minY + frame.maxY) / 2 - srcH / 2) * k;
    ctx.drawImage(
      snap.canvas,
      srcX, srcY, srcW * k, srcH * k,
      rect.x, rect.y, rect.width, rect.height
    );
    return true;
  }

  /**
   * 骨骼头像快照获取（按实体 + 取景等级 + 像素目标分桶缓存）：时间桶构成失效键——
   * 桶切换推进低帧率动画并顺带吸收换装；头槽并集为空（非人形骨架）标记
   * noHead 后不再重试（换骨架资产时随 snap 重建复位）。
   */
  _getAvatarSnapshot(entity, entry, rect, crop) {
    const skeletonId = entry.skeleton.skeletonId;
    const targetPx = Math.max(16, Math.ceil(rect.height * AVATAR_HEAD_PIXEL_FACTOR));
    let snapMap = this._avatarSnapshots.get(entity);
    if (!snapMap) {
      snapMap = new Map();
      this._avatarSnapshots.set(entity, snapMap);
    }
    const snapKey = `${crop}|${targetPx}`;
    let snap = snapMap.get(snapKey);
    if (!snap || snap.skeletonId !== skeletonId) {
      snap = { canvas: null, ctx: null, key: null, cropRect: null, designToPixel: 1, skeletonId, noHead: false };
      snapMap.set(snapKey, snap);
    }
    if (snap.noHead) return null;
    const bucket = Math.floor(performance.now() / AVATAR_FRAME_INTERVAL_MS);
    const key = `${skeletonId}|${crop}|${bucket}`;
    if (snap.key === key) return snap;
    return this._rebuildAvatarSnapshot(snap, entry, key, crop, targetPx) ? snap : null;
  }

  /**
   * 重渲染头像快照（两遍）：**部件实际内容普遍超出 meta 声明框**（实测 girl-002
   * 头顶到设计 y=-126.7 而 meta.height=96，脚底锚定按 meta 映射会把头顶裁出画布），
   * 所以不能按 meta 定画布——先测量渲染（collectBounds 收集全部槽位绘制包围盒，
   * 设计坐标与画布尺寸/裁剪无关），再按「取景框像素目标 + 内容包围盒」定画布尺寸
   * 与比例实拍。两遍共用同一次 update 后的姿势，包围盒一致。
   * 取景框按 crop 裁切：头=头槽并集±余量且底线钳到颈骨（脖子以上）；半身=内容并集
   * 底线钳到髋骨；全身=内容并集。颈/髋骨缺省时按分支回退（比例线或原包围盒）。
   * @returns {boolean} 是否成功（资产未就绪/无头槽返回 false，键已清空待重试）
   */
  _rebuildAvatarSnapshot(snap, entry, key, crop, targetPx) {
    const { skeleton, sprite } = entry;
    // 与 SkeletonRenderer.render 同源解析（资产缓存优先，组件旧资产兜底）：meta 口径一致
    const asset = this.assetManager?.getSkeletonAsset?.(skeleton.skeletonId)
      || skeleton.skeletonAsset
      || null;
    if (!asset) return false;

    // 剪辑推进（秒）：低帧率——只有桶切换才走到这里，姿势按真实流逝时间推进
    // （entry 与立绘路径共享，立绘打开时由立绘路径推进，此处接续计时不重不漏）
    const now = performance.now();
    const deltaTime = entry.lastFrameAt != null ? Math.min(0.1, (now - entry.lastFrameAt) / 1000) : 0;
    entry.lastFrameAt = now;
    skeleton.update(deltaTime);
    // 剥离 Mapper 写入的物品声明宽高（world 口径）：与立绘同口径，沿附件声明尺寸
    skeleton.stripAllSlotOverrideDimensions();

    // Pass 1：测量渲染。scratch 画布任意小即可——collectBounds 坐标是骨架设计坐标
    let headBounds = null;
    let contentBounds = null;
    if (!this._avatarMeasureCanvas) {
      this._avatarMeasureCanvas = document.createElement('canvas');
      this._avatarMeasureCanvas.width = 8;
      this._avatarMeasureCanvas.height = 8;
    }
    const drew = this.skeletonRenderer.render(this._avatarMeasureCanvas.getContext('2d'), {
      assetManager: this.assetManager,
      skeletonComponent: skeleton,
      sprite,
      x: 4,
      y: 8,
      width: 8,
      height: 8,
      collectBounds: (slotId, minX, minY, maxX, maxY, info) => {
        // 细化到「实际可见内容」：附件声明矩形普遍带透明边（大画布小图形），
        // 按声明框收集会把取景撑大（人物显小）；细化失败回退声明框
        const refined = info ? this._refineCollectBounds(minX, minY, maxX, maxY, info) : null;
        const rx0 = refined ? refined.minX : minX;
        const ry0 = refined ? refined.minY : minY;
        const rx1 = refined ? refined.maxX : maxX;
        const ry1 = refined ? refined.maxY : maxY;
        if (!contentBounds) {
          contentBounds = { minX: rx0, minY: ry0, maxX: rx1, maxY: ry1 };
        } else {
          if (rx0 < contentBounds.minX) contentBounds.minX = rx0;
          if (ry0 < contentBounds.minY) contentBounds.minY = ry0;
          if (rx1 > contentBounds.maxX) contentBounds.maxX = rx1;
          if (ry1 > contentBounds.maxY) contentBounds.maxY = ry1;
        }
        if (!AVATAR_HEAD_SLOT_PATTERN.test(slotId)) return;
        if (!headBounds) {
          headBounds = { minX: rx0, minY: ry0, maxX: rx1, maxY: ry1 };
        } else {
          if (rx0 < headBounds.minX) headBounds.minX = rx0;
          if (ry0 < headBounds.minY) headBounds.minY = ry0;
          if (rx1 > headBounds.maxX) headBounds.maxX = rx1;
          if (ry1 > headBounds.maxY) headBounds.maxY = ry1;
        }
      }
    });

    if (!drew || !headBounds) {
      snap.key = null;
      snap.cropRect = null;
      // 资产里根本没有头槽（非人形骨架）才永久跳过（约 8 次/秒的渲染纯浪费）；
      // 有头槽但本轮没收集到（部件图比骨架 JSON 晚就绪/源未解析）→ 清键下桶重试
      if (drew && !asset.slots.some(slot => AVATAR_HEAD_SLOT_PATTERN.test(slot.id))) {
        snap.noHead = true;
      }
      return false;
    }

    const headW = headBounds.maxX - headBounds.minX;
    const headH = headBounds.maxY - headBounds.minY;
    if (!(headW > 0) || !(headH > 0)) {
      snap.key = null;
      snap.cropRect = null;
      return false;
    }

    // 取景框（设计坐标，y 向上为负）：按 crop 裁切——裁切线取骨骼世界姿态的颈骨/髋骨，
    // 模型自适应；骨名缺省按分支回退（比例线或原包围盒）
    const worldPose = skeleton.getWorldPose(resolveAttachmentFormKey(sprite.direction));
    const neckY = worldPose?.get('neck')?.y ?? worldPose?.get('head')?.y ?? null;
    const hipsY = worldPose?.get('hips')?.y ?? null;
    let cropRect;
    if (crop === 'halfBody') {
      const cut = hipsY != null
        ? Math.min(contentBounds.maxY, hipsY + AVATAR_HIPS_CUT_MARGIN)
        : contentBounds.minY + (0 - contentBounds.minY) * 0.55;
      cropRect = { minX: contentBounds.minX, maxX: contentBounds.maxX, minY: contentBounds.minY, maxY: cut };
    } else if (crop === 'fullBody') {
      cropRect = { minX: contentBounds.minX, maxX: contentBounds.maxX, minY: contentBounds.minY, maxY: contentBounds.maxY };
    } else {
      // 脖子以上：头槽并集 ± 边缘余量，底线钳到颈骨下方（含下巴、排除肩）
      const mx = headW * AVATAR_HEAD_MARGIN_RATIO;
      const my = headH * AVATAR_HEAD_MARGIN_RATIO;
      const bottom = neckY != null ? Math.min(headBounds.maxY, neckY + AVATAR_NECK_CUT_MARGIN) : headBounds.maxY;
      cropRect = { minX: headBounds.minX - mx, maxX: headBounds.maxX + mx, minY: headBounds.minY - my, maxY: bottom };
    }
    const cropH = cropRect.maxY - cropRect.minY;
    if (!(cropH > 0)) {
      snap.key = null;
      snap.cropRect = null;
      return false;
    }

    // 快照比例：取景框像素高 ≈ targetPx（blit 后 ≈1:1，动画桶化不糊）
    const designHeight = asset.meta?.height > 0 ? asset.meta.height : 0;
    const scale = designHeight > 0 ? targetPx / cropH : 1;
    // 画布按内容包围盒取景（脚底锚点 x=画布中、y=画布底）：脚底以上的内容高度
    // = -minY（设计 y 向上为负；实测 girl-002 头顶 -126.7 而 meta.height=96），
    // 脚底以下取 max(maxY, 0)；底部余量 10 设计 px 吸收 8% 取景边距的外扩。
    // 16px 步进量化防逐桶抖动。
    const step = 16;
    const maxAbsX = Math.max(Math.abs(contentBounds.minX), Math.abs(contentBounds.maxX));
    const canvasW = Math.max(16, Math.ceil(((maxAbsX * 2 + 4) * scale) / step) * step);
    const canvasH = Math.max(16, Math.ceil(((Math.max(-contentBounds.minY, contentBounds.maxY) + 10) * scale) / step) * step);

    if (!snap.canvas) {
      snap.canvas = document.createElement('canvas');
      snap.ctx = snap.canvas.getContext('2d');
    }
    if (snap.canvas.width !== canvasW || snap.canvas.height !== canvasH) {
      snap.canvas.width = canvasW;
      snap.canvas.height = canvasH;
    } else {
      snap.ctx.clearRect(0, 0, canvasW, canvasH);
    }

    // Pass 2：实拍。render 的映射 scale = height/designHeight，传 scale*designHeight
    // 即得目标比例（designHeight 缺省时 render 内部 scale=1，与上面 scale=1 分支一致）
    this.skeletonRenderer.render(snap.ctx, {
      assetManager: this.assetManager,
      skeletonComponent: skeleton,
      sprite,
      x: canvasW / 2,
      y: canvasH,
      width: canvasW,
      height: designHeight > 0 ? scale * designHeight : 1
    });

    snap.key = key;
    snap.cropRect = cropRect;
    snap.designToPixel = scale;
    return true;
  }

  /**
   * 附件「实际可见内容」占源矩形的比例框（按附件 WeakMap 终身缓存）：
   * 附件声明的绘制矩形普遍大于实际像素内容（透明边/大画布小图形）——按声明框
   * 收集的取景包围盒会把头像取景撑大（人物显小）。一次性读源矩形 alpha 求不透明
   * 包围盒；探针画布仅附件首次遇到时使用（结果缓存，非逐帧路径）。
   * 源矩形变化（序列帧换帧等）时自动重算。
   * @returns {{f0x:number,f1x:number,f0y:number,f1y:number}|null} 全透明返回 null
   */
  _getAttachmentOpaqueFractions(attachment, info) {
    let cached = this._avatarOpaqueCache.get(attachment);
    if (cached && cached.sx === info.sx && cached.sy === info.sy
      && cached.sw === info.sw && cached.sh === info.sh) {
      return cached;
    }
    const { image, sx, sy, sw, sh } = info;
    if (!image || !(sw > 0) || !(sh > 0)) return null;
    if (!this._avatarOpaqueProbe) this._avatarOpaqueProbe = document.createElement('canvas');
    const probe = this._avatarOpaqueProbe;
    if (probe.width < sw || probe.height < sh) {
      probe.width = sw;
      probe.height = sh;
    }
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    pctx.clearRect(0, 0, probe.width, probe.height);
    pctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
    const data = pctx.getImageData(0, 0, sw, sh).data;
    let ox0 = sw;
    let oy0 = sh;
    let ox1 = -1;
    let oy1 = -1;
    for (let y = 0; y < sh; y++) {
      const row = y * sw * 4;
      for (let x = 0; x < sw; x++) {
        if (data[row + x * 4 + 3] > 8) {
          if (x < ox0) ox0 = x;
          if (x > ox1) ox1 = x;
          if (y < oy0) oy0 = y;
          if (y > oy1) oy1 = y;
        }
      }
    }
    if (ox1 < 0) return null;
    cached = {
      sx, sy, sw, sh,
      f0x: ox0 / sw,
      f1x: (ox1 + 1) / sw,
      f0y: oy0 / sh,
      f1y: (oy1 + 1) / sh
    };
    this._avatarOpaqueCache.set(attachment, cached);
    return cached;
  }

  /**
   * 把槽位声明框包围盒细化为「实际可见内容」包围盒：源比例框 → 绘制盒局部坐标
   * （盒以锚点为中心）→ 水平镜像修正 → 旋转回设计坐标取角点包围。
   * 细化失败（全透明/信息缺失）返回原声明框。
   */
  _refineCollectBounds(minX, minY, maxX, maxY, info) {
    const frac = this._getAttachmentOpaqueFractions(info.attachment, info);
    if (!frac) return null;
    const drawW = info.drawW > 0 ? info.drawW : frac.sw;
    const drawH = info.drawH > 0 ? info.drawH : frac.sh;
    let lx0 = (frac.f0x - 0.5) * drawW;
    let lx1 = (frac.f1x - 0.5) * drawW;
    const ly0 = (frac.f0y - 0.5) * drawH;
    const ly1 = (frac.f1y - 0.5) * drawH;
    if (info.flipX) {
      const t = -lx0;
      lx0 = -lx1;
      lx1 = t;
    }
    const cos = Math.cos(info.angle);
    const sin = Math.sin(info.angle);
    let nMinX = Infinity;
    let nMinY = Infinity;
    let nMaxX = -Infinity;
    let nMaxY = -Infinity;
    for (const lx of [lx0, lx1]) {
      for (const ly of [ly0, ly1]) {
        const x = info.x + lx * cos - ly * sin;
        const y = info.y + lx * sin + ly * cos;
        if (x < nMinX) nMinX = x;
        if (x > nMaxX) nMaxX = x;
        if (y < nMinY) nMinY = y;
        if (y > nMaxY) nMaxY = y;
      }
    }
    return { minX: nMinX, minY: nMinY, maxX: nMaxX, maxY: nMaxY };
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
    // 静态立绘单位短时动作（挥拳/握拳欢呼，UnitGesture）：无 unitGesture 的实体零开销
    const unitGesture = !isCorpse ? resolveUnitGesture(entity) : null;
    const unitGesturePose = unitGesture ? resolveUnitGesturePose(unitGesture, height) : null;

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
        // 单位短时动作：脚底锚定的弹跳/侧移/摇摆（与精灵同受变换）
        if (unitGesturePose) {
          ctx.translate(renderX + unitGesturePose.shiftX, renderY - unitGesturePose.hop);
          if (unitGesturePose.tilt) ctx.rotate(unitGesturePose.tilt);
          ctx.translate(-renderX, -renderY);
        }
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
          && (transform.groundAlign === true || Math.abs(Number(transform.rotation) || 0) > 1e-6)) {
          // 静态实体旋转（栅栏段等按方向摆放的建筑件/编辑器旋转放置物）：
          // 底边中点为轴（drawImage 底边对齐，y 即地面线），旋转后仍贴地。
          // groundAlign=true 走 2.5D 地面贴合：底边沿地面方向倾斜、立面保持竖直
          // （剪切变换而非整图旋转——整图旋转会让侧向栅栏躺倒）；|cos| 钳到
          // GROUND_ALIGN_MIN_COS 保底，防止环的左右极值处整段塌成一条线。
          const angle = Number(transform.rotation) || 0;
          ctx.translate(renderX, renderY);
          if (transform.groundAlign === true) {
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            const xAxis = (cos >= 0 ? 1 : -1) * Math.max(Math.abs(cos), GROUND_ALIGN_MIN_COS);
            ctx.transform(xAxis, sin, 0, 1, 0, 0);
            // 2.5D 厚度（2026-12-23）：栅栏单张平面贴图像纸片——先向下挤出一层暗色剪影侧厚再画正贴图
            // （与蓝图编辑器预览共用 FenceSpriteDraw，预览=落成表现；非静态/贴图未就绪自动跳过）。
            const fenceImage = sprite?.isStatic ? this._getReadyImage(sprite.spriteSheet) : null;
            if (fenceImage) {
              drawFenceSpriteThickness(ctx, fenceImage, {
                width,
                height,
                leanRatio: resolveFenceExtrudeLean(angle, xAxis)
              });
            }
          } else {
            ctx.rotate(angle);
          }
          this._renderSprite(ctx, entity, sprite, npc, 0, 0, width, height);
          this._renderAppearanceLayers(ctx, sprite, 0, 0);
        } else {
          this._renderSprite(ctx, entity, sprite, npc, renderX, renderY, width, height);
          this._renderAppearanceLayers(ctx, sprite, renderX, renderY);
        }
        ctx.restore();
      }
    }

    // 举拳手臂叠加层（独立 save/restore，避免与旋转贴图分支的局部变换叠加）；
    // 变换与精灵同步（弹跳/侧移/摇摆），绘制在身体之上。
    if (unitGesture && unitGesturePose && sprite && sprite.visible !== false) {
      ctx.save();
      ctx.translate(renderX + unitGesturePose.shiftX, renderY - unitGesturePose.hop);
      if (unitGesturePose.tilt) ctx.rotate(unitGesturePose.tilt);
      ctx.translate(-renderX, -renderY);
      renderUnitGesture(ctx, unitGesture, {
        x: renderX,
        y: renderY,
        width,
        height,
        entityId: entity.id ?? entity.name ?? ''
      });
      ctx.restore();
    }

    this._renderResourceAmount(ctx, entity.getComponent?.('resourceNode'), x, y, height);
    if (!isCorpse) {
      // 头顶 UI 门控（2026-12-06 用户裁定）：
      // - 玩家与将领（张角/周仓/廖化/裴元绍/黄巾小信众等，将领集由宿主注入）：
      //   名字+血条**常显**（玩家无 NameComponent，名称走 _renderName 的 entity.name 回退）；
      // - 普通单位：名字不再常显；血条只在战斗中或 4 秒内被伤害时显示（走离屏缓存条式位图）；
      // - boss：头顶名字 + 个人血条常显（P42：不被队伍人数格条取代；顶部 BossStatusHud 技能条面板并存）；
      // - 选中单位：名字+血条显示（选中高亮语义不变）；
      // - 道具（prop：锅/桌/车等场景静物）与资源节点不进头顶 UI（2026-12-05 用户裁定）；
      //   扎营可攻击工事（building：营栅/营门/箭塔建筑实体）按普通单位规则显血条。
      const isBoss = entity.isBoss === true || (Array.isArray(entity.tags) && entity.tags.includes('boss'));
      const isSelected = this.isEntitySelected(entity) === true;
      const entityType = entity.type;
      if (entityType === 'loot') {
        // 地面掉落物常显中文名称（取定义中文名 itemData.name / NameComponent.name），方便辨认战利品
        const lootLabel = String(entity.itemData?.name || entity.getComponent?.('name')?.name || '').trim();
        if (lootLabel) {
          ctx.save();
          ctx.font = '11px Microsoft YaHei, Arial';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          const lw = ctx.measureText(lootLabel).width + 8;
          ctx.fillStyle = 'rgba(12, 16, 24, 0.68)';
          ctx.fillRect(x - lw / 2, y - height - 24, lw, 15);
          ctx.fillStyle = '#f4e3b2';
          ctx.fillText(lootLabel, x, y - height - 11);
          ctx.restore();
        }
        this._renderInteractionPrompt(ctx, npc, x, y);
        return;
      }
      if (entityType === 'prop' || entityType === 'resourceNode') {
        this._renderInteractionPrompt(ctx, npc, x, y);
        return;
      }
      const isPlayer = entityType === 'player';
      const isGeneral = !isPlayer && !isBoss && (entity.isGeneral === true || this.isGeneralUnit(entity) === true);
      // P42（2026-12-31 用户裁定）：Boss 与将领的个人血条始终显示，不因所在队伍有人数格条而隐藏；
      // 队伍人数格条与个人血条并存，Boss 顶部 BossStatusHud 仍照常展示技能/施法条。
      const persistent = isPlayer || isGeneral || isBoss || isSelected;
      if (!persistent) {
        // 普通单位：战斗中或受击窗口内只显血条（名字不显），其余时刻头顶干净
        const showOrdinaryBar = this.isPlayerInCombat(entity) === true
          || this._isRecentlyDamaged(entity, stats) === true;
        this._renderInteractionPrompt(ctx, npc, x, y);
        if (showOrdinaryBar) this._renderOverheadCache(ctx, entity, x, y, height, false);
        return;
      }
      const showName = isBoss || isSelected || isGeneral || entityType === 'npc' || isPlayer;
      if (showName) {
        this._renderName(ctx, entity, npc, x, y, height, 0, null);
      }
      this._renderInteractionPrompt(ctx, npc, x, y);
      // 玩家/将领/Boss 个人血条常显（P42）：Boss 头顶血条恢复常显（顶部 BossStatusHud 技能条面板保留）。
      // 将领与 Boss 传 nearPlayer=true 绕过 _renderHealthBar 的非敌对 faction 过滤（友方/特殊阵营血条也能常显）。
      // 怒气/体力条保持移出头顶（玩家挂底部按钮条上方）。
      const showBar = isBoss || isPlayer || isGeneral || isSelected;
      if (showBar) {
        this._renderHealthBar(ctx, entity, stats, npc, x, y, height, isGeneral || isBoss);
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
    if (!ctx) return;
    const x = Number(fx?.x);
    const yFeet = Number(fx?.y);
    if (!Number.isFinite(x) || !Number.isFinite(yFeet)) return;
    const frameSize = 48;
    const scale = Math.max(0.6, Number(fx?.scale) || 1.6);
    const drawH = frameSize * scale;
    const drawW = frameSize * scale;
    const progress = Math.max(0, Math.min(1, Number(fx?.progress) || 0));

    const image = this._getReadyImage('units.worker-build');
    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // 在建庇护所轮廓（半透明显影，随进度渐显）+ 工地木料底座，让施工点一眼可辨
    const shelterImage = fx?.shelterImageId ? this._getReadyImage(fx.shelterImageId) : null;
    if (shelterImage) {
      const ghostW = drawW * 2.1;
      const ratio = this._imageHeight(shelterImage) / Math.max(1, this._imageWidth(shelterImage));
      const ghostH = ghostW * (ratio > 0 ? ratio : 1);
      ctx.save();
      ctx.globalAlpha = 0.3 + progress * 0.35;
      ctx.drawImage(shelterImage, x - ghostW * 0.62, yFeet - ghostH - drawH * 0.3, ghostW, ghostH);
      ctx.restore();
    }
    ctx.fillStyle = '#5d3f20';
    ctx.fillRect(x - drawW * 1.05, yFeet - 5, drawW * 1.6, 5);
    ctx.fillStyle = '#a67c48';
    ctx.fillRect(x - drawW * 0.98, yFeet - 9, drawW * 0.62, 4);
    ctx.fillStyle = '#8a6236';
    ctx.fillRect(x - drawW * 0.94, yFeet - 13, drawW * 0.56, 4);

    if (image) {
      // 4 帧循环：举锤→下砸→砸实+尘土→回位，180ms/帧（约 0.72s 一轮，与敲击节奏匹配）
      const elapsed = Math.max(0, (performance.now() - Number(fx.startedAtMs) || 0));
      const frame = Math.floor(elapsed / 180) % 4;
      ctx.drawImage(image, frame * frameSize, 0, frameSize, frameSize,
        x - drawW * 0.1, yFeet - drawH, drawW, drawH);
      if (frame === 2) {
        // 敲击扬尘（像素方块，零渐变/零 shadowBlur）
        ctx.fillStyle = 'rgba(222, 198, 146, 0.8)';
        ctx.fillRect(x - drawW * 0.42, yFeet - drawH * 0.12, 4 * scale, 4 * scale);
        ctx.fillRect(x - drawW * 0.56, yFeet - drawH * 0.06, 3 * scale, 3 * scale);
        ctx.fillRect(x - drawW * 0.3, yFeet - drawH * 0.05, 3 * scale, 3 * scale);
      }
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
      const groundAligned = entity.getComponent?.('transform')?.groundAlign === true;
      if (entity.type === 'building' && !groundAligned) {
        // 2.5D 体积：建筑先挤出右下暗侧+顶部亮边再画正贴图（与编辑器 ref 预览同一函数）
        drawIsoBuildingSprite(ctx, image, { x: x - width / 2, y: y - height, width, height });
      } else {
        ctx.drawImage(image, x - width / 2, y - height, width, height);
      }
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
    const projectionState = entity.getComponent?.('itemProjection')?.runtimeState || null;
    const item = entity.itemData || {};
    const itemId = item.id || entity.itemId || entity.definitionId || projectionState?.definitionId
      || (item.type !== 'death_drop' ? item.type : '') || entity.id;
    const dropVisual = item.dropVisual || entity.dropVisual || projectionState?.mutable?.dropVisual || null;

    // 钱袋外观（内部仍是 currency.copper，拾取直接入账铜钱）
    if (dropVisual === 'moneyBag') {
      ItemSpriteRenderer.drawMoneyBag(ctx, x, y);
      return;
    }

    // 贴地投影 + 斜 45° 摆放效果（兵器/立绘类倾斜 45° 落地，不直立在地面）
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
    ctx.beginPath();
    ctx.ellipse(x, y, 13, 5, -Math.PI / 4, 0, Math.PI * 2);
    ctx.fill();
    const stableId = item.imageId || item.assetId || entity.imageId || entity.assetId || projectionState?.imageId || null;
    if (stableId) {
      const key = this.assetManager?.resolveManifestAsset?.(stableId, '2d')?.key || stableId;
      const image = this._getReadyImage(key);
      if (image) {
        const naturalW = this._imageWidth(image) || 32;
        const naturalH = this._imageHeight(image) || 32;
        const width = item.width || item.sprite?.width || 32;
        const height = item.height || item.sprite?.height || Math.round(width * naturalH / naturalW);
        ctx.translate(x, y - 4);
        ctx.rotate(-Math.PI / 4);
        ctx.drawImage(image, -width / 2, -height / 2, width, height);
        ctx.restore();
        return;
      }
    }
    ctx.restore();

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

  _renderName(ctx, entity, npc, x, y, height, upOffset = 0, displayText = null) {
    const name = entity.getComponent?.('name');
    // 名称回退链与头顶缓存路径同源：NameComponent.name → entity.name——玩家实体
    // （createPlayer）没有 NameComponent，只有 entity.name（角色配置名/张角），
    // 2026-12-06 用户裁定：玩家与将领头顶名称+血条都要常显，玩家走本回退显示。
    // displayText：可选覆盖文本（外部显式传入时才覆盖，不再拼接编制后缀）。
    const text = String(displayText != null ? displayText : (name?.name || entity?.name || '')).trim();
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
    const key = `${text}|${hp}|${maxHp}|${color}|${showName ? 1 : 0}|${hostile ? 1 : 0}|h6`;
    const barWidth = 40;
    const barHeight = 6;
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
    const canvasH = text && showName ? 26 : 10;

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
    const barHeight = 6;
    const barX = x - barWidth / 2;
    const barY = y - height - 10;
    const hpRatio = Math.max(0, Math.min(1, stats.hp / stats.maxHp));

    ctx.fillStyle = '#333333';
    ctx.fillRect(barX, barY, barWidth, barHeight);
    ctx.fillStyle = this._resolveHealthBarColor(entity, hpRatio);
    ctx.fillRect(barX, barY, barWidth * hpRatio, barHeight);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barWidth, barHeight);
  }
}

export default EntityRenderer2D;
