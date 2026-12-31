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
 * MainBannerSystem - 主将大旗 + 旗手阵亡后队伍行为 + 即时战报节拍（模块 17）
 *
 * 主将大旗（2026-12-26 用户裁定：就是一个小兵，只是举着旗）：
 * - 每支军队 1 个（小兵扛旗，体型与普通小兵一致），无攻击力；
 * - 与小兵共用 `ArmyCommandSystem` 姿态机：跟随将领（escort，队尾阵位）/ 原地防守（hold）/
 *   移动目标 / 撤退 / 逃跑等指令一致生效，移动速度 = movement.speed × 姿态倍率（与普通小兵同速，
 *   不再有单独的右键菜单、跟随/停留模式或高速转身冲刺）；
 * - 不占军队人数：不挂 squadMember（不进名册/兵力池/队伍编制），且 NpcSquadSystem /
 *   ArmyCommandSystem 计数均排除 `isMainBanner`；仍占一个阵型站位；
 * - 阴影只按扛旗小兵体型（bannerShadowBodyWidth/Height）计算，不按整张旗面精灵尺寸；
 * - 主将未阵亡前大旗不可被攻击；主将阵亡后大旗摔倒（侧倒）并可被攻击，同时对方达成「夺旗」；
 *   大旗死亡必定掉落「XXX的主将大旗」；
 * - 指挥笼罩：以站立大旗为圆心的影响范围内的小兵才受旗帜指挥（阵型加成生效、不脱队追击）；
 *   范围为营地半径的 2 倍（2026-12-28 扩大一倍）、形状为斜 45° 2.5D 椭圆（ISO45_CAMP_ELLIPSE，与圆营预设同源），
 *   绘制与玩法判定同一椭圆公式（不再用正圆）。
 *
 * 旗手阵亡联动：
 * - 锁定队伍（commandLocked）留守（hold）：持续钉在原地；
 * - 逃跑（flee）：向远离敌军方向推离，越出屏幕/战场边缘或超出逃逸距离后消失并军队减员。
 */
import { isCommanderEntity } from './NpcSquadSystem.js';
import { MovementComponent } from '../ecs/components/MovementComponent.js';
import { ISO45_CAMP_ELLIPSE } from '../core/blueprint/BlueprintFenceGeometry.js';
import { classifyMeritKill } from './MilitaryMeritSystem.js';

/** 主将大旗阵亡后必定掉落的战利品（可作为军功上交 / 商店出售 / 卖给他人）。 */
export const MAIN_BANNER_TROPHY_ITEM_ID = 'item.main_banner_trophy';

/** 1 身位（与方阵站位 2 身位=64px 同口径）：大旗初始落位在主将背后 3~5 身位。 */
const BANNER_BODY_UNIT = 32;

/** 大旗在阵型中的序号：取最大序号 → 排在阵型最后排（队尾旗手位）。 */
const BANNER_FORMATION_INDEX = 9999;

/** 8 向朝向 → 单位向量（与 sprite.direction 字符串一致，主将背后方向 = 朝向取反）。 */
const BANNER_FACING_VECTORS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
  'up-left': Object.freeze({ x: -Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'up-right': Object.freeze({ x: Math.SQRT1_2, y: -Math.SQRT1_2 }),
  'down-left': Object.freeze({ x: -Math.SQRT1_2, y: Math.SQRT1_2 }),
  'down-right': Object.freeze({ x: Math.SQRT1_2, y: Math.SQRT1_2 })
});

/** 速度向量 → 8 向朝向键（分桶与 SpriteComponent.setDirectionFromVelocity 一致）。 */
function facingKeyFromVelocity(vx, vy) {
  const degrees = Math.atan2(vy, vx) * 180 / Math.PI;
  if (degrees >= -22.5 && degrees < 22.5) return 'right';
  if (degrees >= 22.5 && degrees < 67.5) return 'down-right';
  if (degrees >= 67.5 && degrees < 112.5) return 'down';
  if (degrees >= 112.5 && degrees < 157.5) return 'down-left';
  if (degrees >= 157.5 || degrees < -157.5) return 'left';
  if (degrees >= -157.5 && degrees < -112.5) return 'up-left';
  if (degrees >= -112.5 && degrees < -67.5) return 'up';
  return 'up-right';
}

const DEFAULT_CONFIG = Object.freeze({
  /** 扛旗小兵移速（px/s，与普通小兵基准 90 同速；姿态倍率由 ArmyCommandSystem 叠加）。 */
  bannerSpeed: 90,
  bannerImageId: 'war.main-banner.soldier',
  bannerWidth: 132,
  bannerHeight: 160,
  /** 大旗阴影只按扛旗小兵体型计算（不按 132×160 旗面精灵，与普通小兵同口径）。 */
  bannerShadowBodyWidth: 40,
  bannerShadowBodyHeight: 52,
  /** 初始落位距主将的最小/最大身位距离：3~5 个身位。 */
  rearDistanceMin: BANNER_BODY_UNIT * 3,
  rearDistanceMax: BANNER_BODY_UNIT * 5,
  /** 影响范围基准半径兜底：有营地系统时动态取营地半径（与营地同大，较此前 ×2 缩小一半）；无营地时缺省 780。 */
  commandRadius: 780,
  fleeSpeed: 86,
  fleeDistance: 1200,
  despawnMargin: 72
});

export class MainBannerSystem {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.config = { ...DEFAULT_CONFIG, ...(options && typeof options === 'object' ? options : {}) };
    /** @type {Map<string, {armyId:string, entity:Object, factionId:string|null, commanderRef:Object|null, fallen:boolean, captured:boolean}>} */
    this._banners = new Map();
    /** 夺旗奖励回调（场景可注入）：({ armyId, banner }) => void */
    this.onBannerCaptured = null;
    /** 大旗图片是否已触发/完成按需加载（运行时实体不走 PlacementSpawner 预载） */
    this._bannerImageRequested = false;
    this._lastFleeScanAt = 0;
    this._hostileCache = null;
    this._hostileCacheAt = 0;
  }

  update(deltaTimeSeconds = 0) {
    const scene = this.scene;
    if (!scene) return;
    const dt = Math.max(0, Math.min(0.25, Number(deltaTimeSeconds) || 0));
    // dt 为 0 的纯 tick 帧也允许处理（toast/报告节拍），移动由军团姿态机按真实帧 dt 驱动
    this._syncBanners();
    this._updateLockedSquads(dt);
    scene.battleReportSystem?.updateRealtime?.(scene);
  }

  getBanner(armyId) {
    return this._banners.get(String(armyId || '')) || null;
  }

  /** 玩家军团当前站立的主将大旗实体（不存在/已倒旗返回 null）。 */
  getPlayerBanner() {
    const scene = this.scene;
    const armyId = String(scene?.playerArmyId || scene?.companionSquadSystem?.getArmyId?.() || '');
    const banner = armyId ? this._banners.get(armyId) : null;
    return this._isBannerStanding(banner) ? banner.entity : null;
  }

  /** 大旗生成门（场景可注入 scene.canSpawnMainBanner(armyId)；缺省恒放行）。 */
  _canSpawnBannerForArmy(armyId) {
    const gate = this.scene?.canSpawnMainBanner;
    return typeof gate !== 'function' ? true : gate(armyId) !== false;
  }

  /** 确保指定军团主将大旗存在（成军时调用；已有站立旗直接返回）。 */
  ensureArmyBanner(armyId, anchorOverride = null) {
    const key = String(armyId || '');
    if (!key || !this._canSpawnBannerForArmy(key)) return null;
    const existing = this._banners.get(key);
    if (this._isBannerStanding(existing)) return existing.entity;
    const group = this._collectArmyGroups().get(key) || {
      armyId: key, entities: [], sumX: 0, sumY: 0, samples: 0,
      factionId: null, faction: 'ally', name: key,
      commander: this.scene?.playerEntity || null
    };
    const commander = group.commander || this.scene?.playerEntity || null;
    const pos = commander?.getComponent?.('transform')?.position || anchorOverride || { x: 0, y: 0 };
    const anchor = anchorOverride
      || { x: pos.x, y: pos.y + Number(this.config.rearDistanceMin || BANNER_BODY_UNIT * 3) };
    const entity = this._createBanner(group, anchor);
    if (!entity) return null;
    const banner = {
      armyId: key, entity, factionId: group.factionId || null,
      commanderRef: commander, fallen: false, captured: false
    };
    this._banners.set(key, banner);
    this._syncBannerRegistration(banner);
    this._emitPlayerBannerRaised(banner);
    return entity;
  }

  _emitPlayerBannerRaised(banner) {
    const scene = this.scene;
    if (!scene || !banner?.entity) return;
    const playerArmyId = String(scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || '');
    if (!playerArmyId || banner.armyId !== playerArmyId) return;
    const triggers = scene.triggerSystem || scene.gameLoader?.triggerSystem || null;
    triggers?.fire?.('mainBannerRaised', { armyId: banner.armyId, target: banner.entity.id });
  }

  /**
   * 主将大旗影响范围基准半径：与营地半径一样大。
   * 场景有营地系统时取营地实际半径（getCampRadius() → campRadius），无营地系统回退 config.commandRadius。
   */
  _resolveCommandRadius() {
    // 2026-12-31 用户裁定：影响范围圈再缩小（撤回此前 campRadius×2 的翻倍，恢复与营地半径同大），保证放大时圈也能看见
    const camp = this.scene?.campFoundation || null;
    const campRadius = Number(
      typeof camp?.getCampRadius === 'function' ? camp.getCampRadius() : camp?.campRadius
    );
    if (Number.isFinite(campRadius) && campRadius > 0) return Math.round(campRadius);
    const fallback = Number(this.config.commandRadius);
    const base = Number.isFinite(fallback) && fallback > 0 ? fallback : DEFAULT_CONFIG.commandRadius;
    return Math.max(120, base);
  }

  /**
   * 实体所属军团的主将大旗指挥笼罩信息（站立大旗）；无大旗/已倒下返回 null。
   * 供军团姿态机/战斗乘区判断士兵是否在旗帜指挥范围内：
   * radius = 营地半径，ellipse = 斜 45° 2.5D 椭圆归一化参数（与圆营预设同形，乘以 radius 即半轴）。
   * @returns {{armyId:string,x:number,y:number,radius:number,ellipse:Object}|null}
   */
  getCommandAuraForEntity(entity) {
    if (!entity || entity.isDead === true || entity.isDying === true) return null;
    if (entity.isMainBanner === true) return null;
    const armyId = this._resolveEntityArmyId(entity);
    if (!armyId) return null;
    const banner = this._banners.get(armyId);
    if (!this._isBannerStanding(banner)) return null;
    const pos = banner.entity.getComponent?.('transform')?.position;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
    return {
      armyId,
      x: pos.x,
      y: pos.y,
      radius: this._resolveCommandRadius(),
      ellipse: ISO45_CAMP_ELLIPSE
    };
  }

  /** 玩家主将大旗当前移动模式：'follow'（跟随主将）| 'stop'（停在原地）。 */
  getPlayerBannerMoveMode() {
    return this.getPlayerBanner()?.bannerMoveMode || 'follow';
  }

  /** 仅设置玩家主将大旗自身移动模式（不改士兵/军团档位）：mode='follow'|'stop'。 */
  setPlayerBannerMoveMode(mode) {
    const normalized = mode === 'stop' ? 'stop' : 'follow';
    const entity = this.getPlayerBanner();
    if (!entity) return { ok: false, code: 'bannerUnavailable' };
    entity.bannerMoveMode = normalized;
    const command = entity.getComponent?.('commandState');
    const transform = entity.getComponent?.('transform');
    if (command) {
      command.bannerMode = normalized;
      command.goal = null;
      command.carryState = null;
      if (normalized === 'stop' && transform?.position) {
        command.post = { x: transform.position.x, y: transform.position.y };
      } else if (normalized === 'follow') {
        command.post = null;
      }
    }
    const movement = entity.getComponent?.('movement');
    movement?.clearPath?.();
    if (normalized === 'stop' && movement) movement.velocity = { x: 0, y: 0 };
    return { ok: true, mode: normalized };
  }

  /** 大旗是否站立可指挥（存在、存活、未倒下）。 */
  _isBannerStanding(banner) {
    const entity = banner?.entity;
    return Boolean(entity) && entity.isDead !== true && entity.isDying !== true && banner.fallen !== true;
  }

  /** 实体所属军团 id（与编组/大旗 armyId 同口径）。 */
  _resolveEntityArmyId(entity) {
    const member = entity?.getComponent?.('squadMember');
    const armyId = member?.armyId || entity?.armyId || '';
    return armyId ? String(armyId) : null;
  }

  getCommandRangeInfo() {
    const scene = this.scene;
    const preferredId = String(scene?.playerArmyId || scene?.companionSquadSystem?.getArmyId?.() || '');
    let banner = preferredId ? this._banners.get(preferredId) : null;
    if (!this._isBannerStanding(banner)) banner = null;
    if (!banner) {
      for (const candidate of this._banners.values()) {
        if (this._isBannerStanding(candidate)) {
          banner = candidate;
          break;
        }
      }
    }
    if (!banner) return null;
    const pos = banner.entity.getComponent?.('transform')?.position;
    if (!pos) return null;
    return {
      armyId: banner.armyId,
      x: pos.x,
      y: pos.y,
      radius: this._resolveCommandRadius(),
      ellipse: ISO45_CAMP_ELLIPSE
    };
  }

  _collectArmyGroups() {
    const scene = this.scene;
    const entities = scene.entityStore?.all || [];
    const groups = new Map();
    const playerArmyId = String(scene?.playerArmyId || scene?.companionSquadSystem?.getArmyId?.() || '');
    const playerEntity = scene?.playerEntity || null;
    for (const entity of entities) {
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      const member = entity.getComponent?.('squadMember');
      if (!member) continue;
      const armyId = String(member.armyId || '');
      if (!armyId) continue;
      let group = groups.get(armyId);
      if (!group) {
        group = {
          armyId,
          entities: [],
          sumX: 0,
          sumY: 0,
          samples: 0,
          factionId: null,
          faction: null,
          name: entity.name || armyId,
          // 主将：玩家军团=玩家实体；其它军团=组内将领/Boss（缺省回退军队质心）
          commander: playerEntity && playerArmyId && armyId === playerArmyId ? playerEntity : null
        };
        groups.set(armyId, group);
      }
      group.entities.push(entity);
      const pos = entity.getComponent?.('transform')?.position;
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        group.sumX += pos.x;
        group.sumY += pos.y;
        group.samples += 1;
      }
      if (!group.commander && (isCommanderEntity(entity) || entity.npcSquad?.commander === entity)) {
        group.commander = entity;
      }
      if (!group.factionId) group.factionId = entity.factionId || null;
      if (!group.faction) group.faction = entity.faction || null;
    }
    return groups;
  }

  _nearestHostilePosition(factionId, faction, fromX, fromY) {
    const entities = this.scene.entityStore?.all || [];
    let best = null;
    let bestDist = Infinity;
    for (const entity of entities) {
      if (!entity || entity === null || entity.isDead === true || entity.isDying === true) continue;
      if (entity.isMainBanner === true) continue;
      const key = entity.factionId || entity.faction || null;
      if (!key) continue;
      if (factionId && String(key) === String(factionId)) continue;
      if (!factionId && faction && String(key) === String(faction)) continue;
      if (!factionId && !faction) continue;
      const pos = entity.getComponent?.('transform')?.position;
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue;
      const dist = Math.hypot(pos.x - fromX, pos.y - fromY);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x: pos.x, y: pos.y };
      }
    }
    return best;
  }

  /** 主将大旗图片按需加载：运行时创建的实体不经 PlacementSpawner 预载，这里按 Manifest 稳定 ID 懒加载。 */
  _ensureBannerImageLoaded() {
    if (this._bannerImageRequested) return;
    const assetManager = this.scene?.assetManager || null;
    const imageId = String(this.config.bannerImageId || '');
    if (!assetManager || !imageId) return;
    const resolved = assetManager.resolveManifestAsset?.(imageId, '2d') || null;
    const key = resolved?.key || imageId;
    const present = typeof assetManager.hasImage === 'function'
      ? assetManager.hasImage(key)
      : assetManager.getAsset?.(key, '2d');
    if (present) {
      this._bannerImageRequested = true;
      return;
    }
    if (!resolved?.url || typeof assetManager.loadImage !== 'function') return;
    this._bannerImageRequested = true;
    Promise.resolve(assetManager.loadImage(key, resolved.url)).catch(() => {
      // 加载失败允许下次重建大旗时重试；渲染侧未就绪时不画占位块，不阻断关卡
      this._bannerImageRequested = false;
    });
  }

  _createBanner(group, anchor) {
    const factory = this.scene.entityFactory;
    if (!factory?.createNPC) return null;
    this._ensureBannerImageLoaded();
    const entity = factory.createNPC({
      id: `main-banner:${group.armyId}`,
      name: '主将大旗',
      faction: group.faction || 'ally',
      position: { x: anchor.x, y: anchor.y },
      imageId: this.config.bannerImageId,
      sprite: {
        width: this.config.bannerWidth,
        height: this.config.bannerHeight,
        isStatic: true,
        defaultAnimation: 'idle',
        // 静态单图：idle/walk 同帧，姿态机移动时 playAnimation('walk') 不告警
        animations: {
          idle: { frames: [0], frameRate: 1, loop: true },
          walk: { frames: [0], frameRate: 1, loop: true }
        }
      },
      stats: { maxHp: 240, hp: 240, attack: 0, defense: 4, speed: this.config.bannerSpeed },
      interaction: { radius: 0 }
    });
    if (!entity) return null;
    entity.isMainBanner = true;
    entity.bannerFallen = false;
    entity.noAttack = true;
    entity.armyId = group.armyId;
    entity.factionId = group.factionId || group.faction || null;
    entity.faction = group.faction || entity.faction || 'ally';
    entity.tags = Array.isArray(entity.tags) ? entity.tags : [];
    if (!entity.tags.includes('mainBanner')) entity.tags.push('mainBanner');
    if (!entity.tags.includes('rear')) entity.tags.push('rear');
    if (!entity.tags.includes('nonCombat')) entity.tags.push('nonCombat');
    // 大旗战利品由 _dropBannerTrophy 固定掉落「XXX的主将大旗」，不走普通随机掉落表
    entity.lootTable = [];
    entity.placementId = entity.placementId || `main-banner:${group.armyId}`;
    // 大旗阴影只按扛旗小兵体型计算（不按 132×160 旗面精灵撑大基础影与点光长影）
    const shadowBodyWidth = Number(this.config.bannerShadowBodyWidth);
    const shadowBodyHeight = Number(this.config.bannerShadowBodyHeight);
    entity.shadowProfile = {
      ...(entity.shadowProfile && typeof entity.shadowProfile === 'object' ? entity.shadowProfile : {}),
      bodyWidth: shadowBodyWidth > 0 ? shadowBodyWidth : DEFAULT_CONFIG.bannerShadowBodyWidth,
      bodyHeight: shadowBodyHeight > 0 ? shadowBodyHeight : DEFAULT_CONFIG.bannerShadowBodyHeight
    };
    // 与小兵同口径的移动组件（速度=普通小兵基准；无 combat 组件 → 无攻击力，不参与战斗伤害）
    if (!entity.getComponent?.('movement') && typeof entity.addComponent === 'function') {
      const speed = Math.max(1, Number(this.config.bannerSpeed) || DEFAULT_CONFIG.bannerSpeed);
      entity.addComponent(new MovementComponent({ speed }));
    }
    this.scene.entityStore?.add?.(entity);
    return entity;
  }

  /**
   * 主将当前朝向（单位向量 + 8 向键），仅用于新建大旗的初始落位（主将背后）。
   * 优先级：移动中实时速度方向（静态精灵 NPC 不更新 sprite.direction，速度方向才是真实朝向）
   * → 静止时精灵朝向 sprite.direction（玩家/动画精灵停步保持最后朝向）→ null（回退背离敌军）。
   */
  _resolveCommanderFacing(commander) {
    if (!commander) return null;
    const movement = commander.getComponent?.('movement');
    const velocity = movement?.velocity;
    const vx = Number(velocity?.x) || 0;
    const vy = Number(velocity?.y) || 0;
    if (Math.hypot(vx, vy) > 0.5) {
      const key = facingKeyFromVelocity(vx, vy);
      const vec = BANNER_FACING_VECTORS[key];
      return { x: vec.x, y: vec.y, key };
    }
    const direction = commander.getComponent?.('sprite')?.direction;
    const facing = BANNER_FACING_VECTORS[direction];
    if (facing) return { x: facing.x, y: facing.y, key: direction };
    return null;
  }

  /**
   * 站立大旗登记进军团指挥系统（与小兵共用姿态机：跟随将领 / 原地防守 / 移动目标 / 正常移速，
   * 不占军队人数）；已倒旗则注销，使其原地不动、不可再被姿态机驱动。
   */
  _syncBannerRegistration(banner) {
    const entity = banner?.entity;
    const system = this.scene?.armyCommandFlow?.system || null;
    if (!entity || entity.isDead === true || entity.isDying === true) return;
    if (banner.fallen === true) {
      this._unregisterBannerUnit(entity);
      return;
    }
    if (!system?.registerMainBannerUnit) return;
    const existingUnit = system.units?.get?.(entity.id) || null;
    if (existingUnit) {
      if (banner.commanderRef) existingUnit.bannerCommanderRef = banner.commanderRef;
      return;
    }
    system.registerMainBannerUnit(entity, {
      armyId: banner.armyId,
      formationIndex: BANNER_FORMATION_INDEX
    });
    const unit = system.units?.get?.(entity.id);
    if (unit) {
      unit.bannerCommanderRef = banner.commanderRef || null;
      const command = entity.getComponent?.('commandState');
      if (command && !command.bannerMode) {
        entity.bannerMoveMode = entity.bannerMoveMode || 'follow';
        command.bannerMode = entity.bannerMoveMode;
      }
    }
  }

  /** 从军团指挥系统注销大旗单位（倒旗/阵亡/无兵撤旗），并停住速度。 */
  _unregisterBannerUnit(entity) {
    if (!entity) return;
    const movement = entity.getComponent?.('movement');
    if (movement?.velocity) {
      movement.velocity.x = 0;
      movement.velocity.y = 0;
    }
    const system = this.scene?.armyCommandFlow?.system || null;
    if (!system?.unregisterUnit) return;
    const unit = system.units?.get?.(entity.id) || null;
    if (unit && unit.entity !== entity) return; // 同 id 新实体已占位，不误删
    system.unregisterUnit(entity);
  }

  _syncBanners() {
    const scene = this.scene;
    if (!scene) return;
    const groups = this._collectArmyGroups();
    // 清理无兵军团的大旗（主将大旗阵亡则必定掉落战利品并报「大旗失守」）
    for (const [armyId, banner] of [...this._banners.entries()]) {
      if (!banner?.entity) {
        this._banners.delete(armyId);
        continue;
      }
      if (!this._canSpawnBannerForArmy(armyId)) {
        // 未到大旗出现阶段（如 S02 施粥期）：不立大旗也不报失守，仅静默撤下
        this._unregisterBannerUnit(banner.entity);
        scene.entityStore?.remove?.(banner.entity);
        this._banners.delete(armyId);
        continue;
      }
      if (banner.entity.isDead === true || banner.entity.isDying === true) {
        this._unregisterBannerUnit(banner.entity);
        this._dropBannerTrophy(banner);
        this._onMainBannerLost(banner);
        this._banners.delete(armyId);
        continue;
      }
      if (!groups.has(armyId)) {
        this._unregisterBannerUnit(banner.entity);
        scene.entityStore?.remove?.(banner.entity);
        this._banners.delete(armyId);
      }
    }
    const rearMin = Math.max(0, Number(this.config.rearDistanceMin) || DEFAULT_CONFIG.rearDistanceMin);
    const rearMax = Math.max(rearMin, Number(this.config.rearDistanceMax) || DEFAULT_CONFIG.rearDistanceMax);
    for (const group of groups.values()) {
      if (group.samples <= 0) continue;
      let banner = this._banners.get(group.armyId) || null;
      if (banner?.entity?.isDead === true || banner?.entity?.isDying === true) {
        this._unregisterBannerUnit(banner.entity);
        this._dropBannerTrophy(banner);
        this._onMainBannerLost(banner);
        this._banners.delete(group.armyId);
        banner = null;
      }
      // 主将引用跨帧保留：主将阵亡/重伤后 group.commander 会丢失，靠 banner.commanderRef 判定倒旗。
      // 站立大旗跟随当前主将（切控换主将后大旗归属新主将）；已倒下的旗保留原主将身份，
      // 直到同一主将复活才重新立起（切控到别人不会把已倒的旗重新立起）。
      const commander = group.commander || banner?.commanderRef || null;
      const commanderAlive = Boolean(commander)
        && commander.isDead !== true && commander.isDying !== true && commander.isDowned !== true;
      if (banner) {
        if (!banner.fallen && commander) banner.commanderRef = commander;
        const ref = banner.commanderRef || commander;
        const refAlive = Boolean(ref)
          && ref.isDead !== true && ref.isDying !== true && ref.isDowned !== true;
        if (ref && !refAlive && banner.fallen !== true) {
          this._fallBanner(banner);
        } else if (ref && refAlive && banner.fallen === true && ref === commander) {
          this._raiseBanner(banner);
        }
      }
      if (!banner && !this._canSpawnBannerForArmy(group.armyId)) continue;
      if (!banner) {
        // 初始落位 = 主将背后 3~5 个身位（后续走位交给军团姿态机：跟随/原地防守/移动目标同小兵）
        const centroidX = group.sumX / group.samples;
        const centroidY = group.sumY / group.samples;
        let baseX = centroidX;
        let baseY = centroidY;
        const commanderPos = commanderAlive ? commander.getComponent?.('transform')?.position : null;
        if (commanderPos && Number.isFinite(commanderPos.x) && Number.isFinite(commanderPos.y)) {
          baseX = commanderPos.x;
          baseY = commanderPos.y;
        }
        let spread = 0;
        for (const entity of group.entities) {
          const pos = entity.getComponent?.('transform')?.position;
          if (!pos) continue;
          const d = Math.hypot(pos.x - baseX, pos.y - baseY);
          if (d > spread) spread = d;
        }
        const commanderFacing = commanderAlive ? this._resolveCommanderFacing(commander) : null;
        let bx = 0;
        let by = 1;
        if (commanderFacing) {
          bx = -commanderFacing.x;
          by = -commanderFacing.y;
        } else {
          const hostile = this._nearestHostilePosition(group.factionId, group.faction, baseX, baseY);
          if (hostile) {
            const dx = baseX - hostile.x;
            const dy = baseY - hostile.y;
            const len = Math.hypot(dx, dy);
            if (len > 0.001) { bx = dx / len; by = dy / len; }
          }
        }
        const rearOffset = Math.min(rearMax, Math.max(rearMin, spread + BANNER_BODY_UNIT));
        const anchor = { x: baseX + bx * rearOffset, y: baseY + by * rearOffset };
        const entity = this._createBanner(group, anchor);
        if (!entity) continue;
        banner = {
          armyId: group.armyId,
          entity,
          factionId: group.factionId || null,
          commanderRef: commander || null,
          fallen: false,
          captured: false
        };
        this._banners.set(group.armyId, banner);
        this._emitPlayerBannerRaised(banner);
        if (!commanderAlive && commander) this._fallBanner(banner);
        else this._syncBannerRegistration(banner);
        continue;
      }
      // 站立大旗保持与军团指挥系统注册（系统晚装配/重建时补注册）；倒旗则注销
      this._syncBannerRegistration(banner);
      banner.factionId = group.factionId || banner.factionId;
    }
  }

  /**
   * 主将阵亡 → 大旗摔倒（侧倒）、解除不可攻击并授予对方「夺旗」奖励。
   * 主将复活（如玩家灵魂复活）后由 _raiseBanner 重新立起。
   */
  _fallBanner(banner) {
    if (!banner || banner.fallen === true) return;
    banner.fallen = true;
    const entity = banner.entity || null;
    if (entity) {
      entity.bannerFallen = true;
      const transform = entity.getComponent?.('transform');
      if (transform) transform.rotation = Math.PI / 2;
      // 倒旗后退出军团姿态机：停在倒地位置不动，不再接收跟随/移动指令
      this._unregisterBannerUnit(entity);
    }
    if (banner.captured !== true) {
      banner.captured = true;
      this._onBannerCaptured(banner);
    }
  }

  /** 主将重新站起：大旗重新立起并恢复指挥笼罩（重新入列军团姿态机，按当前军团档位归位）。 */
  _raiseBanner(banner) {
    if (!banner || banner.fallen !== true) return;
    banner.fallen = false;
    const entity = banner.entity || null;
    if (entity) {
      entity.bannerFallen = false;
      const transform = entity.getComponent?.('transform');
      if (transform) transform.rotation = 0;
      this._syncBannerRegistration(banner);
    }
  }

  /** 对方达成「夺旗」奖励（战报里程碑 + 场景回调；模块 18 带档位供军功结算）。 */
  _onBannerCaptured(banner) {
    const scene = this.scene;
    const armyId = banner?.armyId || null;
    const commander = banner?.commanderRef || null;
    const tier = this._resolveBannerTier(commander);
    scene?.battleReportSystem?.noteRealtimeEvent(scene?.currentSceneId || scene?.sceneId || 'scene', {
      milestone: 'bannerCaptured',
      text: `夺旗：${armyId || '军团'}主将阵亡，主将大旗倒地（${commander?.name || commander?.id || '主将'}）。`,
      metrics: { armyId, commanderId: commander?.id || null, bannerId: banner?.entity?.id || null, tier },
      gameDay: Number(scene?.gameDay) || null
    });
    if (banner?.entity) banner.entity.bannerCaptured = true;
    try { this.onBannerCaptured?.({ armyId, banner: banner || null }); } catch (error) { /* best-effort */ }
  }

  /** 大旗档位（普通 general / 名将 famous / 主将·君主 lord）：用于夺旗与献旗赏功的军功档位。 */
  _resolveBannerTier(commander) {
    if (!commander) return 'general';
    const tags = Array.isArray(commander.tags) ? commander.tags : [];
    if (commander.isLord === true || tags.includes('lord') || tags.includes('king')) return 'lord';
    if (commander.isFamous === true || tags.includes('famous')) return 'famous';
    const info = classifyMeritKill(commander);
    if (info.commanderTier === 'lord' || info.commanderTier === 'famous') return info.commanderTier;
    return 'general';
  }

  _resolveBannerCommanderName(banner) {
    const commander = banner?.commanderRef || null;
    const nameComponent = commander?.getComponent?.('name');
    const raw = nameComponent?.name || commander?.name || banner?.entity?.name || '主将';
    return String(raw).trim() || '主将';
  }

  /**
   * 主将大旗阵亡掉落：必定掉落一个名为「XXX的主将大旗」的地面物品
   * （可作为军功上交、商店出售或卖给其他人；tags: militaryMerit/sellable/tradeable）。
   */
  _dropBannerTrophy(banner) {
    if (!banner || banner.trophyDropped === true) return null;
    banner.trophyDropped = true;
    const scene = this.scene;
    const factory = scene?.itemRuntimeFactory;
    if (!factory?.createGroundDropProjection) return null;
    const pos = banner.entity?.getComponent?.('transform')?.position || null;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
    const commanderName = this._resolveBannerCommanderName(banner);
    const itemName = `${commanderName}的主将大旗`;
    const bannerTier = this._resolveBannerTier(banner.commanderRef || null);
    this._trophySequence = (Number(this._trophySequence) || 0) + 1;
    const suffix = `${banner.armyId || 'army'}:${this._trophySequence}`;
    const entityId = `banner-trophy-${suffix}`;
    let ground = null;
    try {
      ground = factory.createGroundDropProjection({
        entityId,
        runtimeState: {
          definitionId: MAIN_BANNER_TROPHY_ITEM_ID,
          instanceId: `instance:${entityId}`,
          mutable: { customName: itemName, bannerTier }
        },
        transform: { x: pos.x, y: pos.y },
        presentation: { name: itemName }
      });
    } catch (error) {
      console.warn('[MainBannerSystem] 主将大旗战利品生成失败', error?.message || error);
      ground = null;
    }
    if (!ground) return null;
    scene.entityStore?.add?.(ground);
    scene.entityStore?.addEquipmentItem?.(ground);
    try {
      scene.publishApplicationEvent?.('item.dropped', {
        entityId: ground.id,
        groundId: ground.id,
        definitionId: MAIN_BANNER_TROPHY_ITEM_ID,
        name: itemName,
        quantity: 1,
        position: { x: pos.x, y: pos.y },
        reason: 'mainBannerTrophy'
      }, { operationId: `banner-trophy-revealed:${ground.id}` });
    } catch (error) { /* 表现事件失败不影响地面掉落物 */ }
    banner.trophyDrop = { entityId: ground.id, itemName };
    return ground;
  }

  _onMainBannerLost(banner) {
    const scene = this.scene;
    const armyId = banner?.armyId || null;
    scene?.battleReportSystem?.noteRealtimeEvent(scene?.currentSceneId || scene?.sceneId || 'scene', {
      milestone: 'mainBannerLost',
      text: `主将大旗失守（${armyId || '军团'}）：全军军心动摇。`,
      metrics: { armyId, trophyItem: banner?.trophyDrop?.itemName || null },
      gameDay: Number(scene?.gameDay) || null
    });
  }

  _updateLockedSquads(dt) {
    const scene = this.scene;
    if (!scene) return;
    const squads = scene.npcSquadSystem?.squads?.() || [];
    if (squads.length === 0) return;
    let fleeDirCache = null;
    for (const squad of squads) {
      if (!squad?.commandLocked || !squad.routMode) continue;
      const alive = Array.isArray(squad.alive) ? squad.alive : [];
      if (squad.routMode === 'hold') {
        const lock = squad.lockPosition || null;
        for (const member of alive) {
          if (!member || member.isDead === true || member.isDying === true) continue;
          const command = member.getComponent?.('commandState');
          if (command) {
            command.stance = 'hold';
            command.goal = null;
            if (lock) command.post = { x: lock.x, y: lock.y };
          }
          member.getComponent?.('movement')?.stop?.();
        }
        continue;
      }
      if (squad.routMode === 'flee') {
        // 逃跑方向：远离最近敌军（按全体逃兵共用一次计算，节流到本帧一次）
        if (!fleeDirCache && dt > 0) {
          const center = squad.center || { x: 0, y: 0 };
          const rep = alive[0] || null;
          const factionId = rep?.factionId || rep?.npcSquad?.groupKey?.split?.('|')?.[0] || null;
          const faction = rep?.faction || null;
          const hostile = this._nearestHostilePosition(factionId, faction, center.x, center.y);
          if (hostile) {
            const dx = center.x - hostile.x;
            const dy = center.y - hostile.y;
            const len = Math.hypot(dx, dy);
            fleeDirCache = len > 0.001 ? { x: dx / len, y: dy / len } : { x: 0, y: 1 };
          } else {
            fleeDirCache = { x: 0, y: 1 };
          }
        }
        const dir = fleeDirCache || { x: 0, y: 1 };
        const speed = Math.max(1, Number(this.config.fleeSpeed) || DEFAULT_CONFIG.fleeSpeed);
        for (const member of alive) {
          if (!member || member.isDead === true || member.isDying === true) continue;
          const transform = member.getComponent?.('transform');
          const pos = transform?.position;
          if (!pos) continue;
          const command = member.getComponent?.('commandState');
          if (command) {
            command.stance = 'flee';
            command.goal = null;
          }
          member.getComponent?.('movement')?.stop?.();
          if (dt > 0) {
            const nx = pos.x + dir.x * speed * dt;
            const ny = pos.y + dir.y * speed * dt;
            if (typeof transform.setPosition === 'function') transform.setPosition(nx, ny);
            else { pos.x = nx; pos.y = ny; }
          }
          if (this._shouldDespawnFleeing(member, squad)) {
            this._despawnDeserter(member, squad);
          }
        }
      }
    }
  }

  _shouldDespawnFleeing(entity, squad) {
    const scene = this.scene;
    const pos = entity?.getComponent?.('transform')?.position;
    if (!pos) return false;
    const origin = squad?.lockPosition || null;
    const maxDist = Math.max(240, Number(this.config.fleeDistance) || DEFAULT_CONFIG.fleeDistance);
    if (origin && Math.hypot(pos.x - origin.x, pos.y - origin.y) >= maxDist) return true;
    const camera = scene?.camera || scene?.context?.camera?.instance || null;
    if (!camera?.worldToScreen) return false;
    const screen = camera.worldToScreen(pos.x, pos.y);
    if (!screen) return false;
    const margin = Math.max(16, Number(this.config.despawnMargin) || DEFAULT_CONFIG.despawnMargin);
    const w = Number(scene.logicalWidth) || 1280;
    const h = Number(scene.logicalHeight) || 720;
    return screen.x < -margin || screen.x > w + margin || screen.y < -margin || screen.y > h + margin;
  }

  _despawnDeserter(entity, squad) {
    if (!entity || entity.isDeserted === true) return;
    entity.isDeserted = true;
    const scene = this.scene;
    const pos = entity.getComponent?.('transform')?.position;
    const member = entity.getComponent?.('squadMember');
    const armyId = member?.armyId || squad?.armyId || null;
    const playerArmyId = scene?.playerArmyId || scene?.companionSquadSystem?.getArmyId?.() || null;
    const isPlayer = armyId && (!playerArmyId || String(armyId) === String(playerArmyId));
    if (isPlayer) {
      // 同步玩家名册减员（逃兵离场按阵亡/损失计，不触发掉落）
      scene?.companionSquadSystem?.reportMemberKilled?.(entity.id);
      scene?.companionSquadFlow?.requestPersist?.();
    }
    entity.isDead = true;
    entity.isDying = false;
    try { scene?.entityStore?.remove?.(entity); } catch { /* isolated */ }
    try { scene?.aiSystem?.unregisterAI?.(entity); } catch { /* isolated */ }
    const reports = scene?.battleReportSystem;
    if (reports?.noteRealtimeEvent) {
      reports.noteRealtimeEvent(scene?.currentSceneId || scene?.sceneId || 'scene', {
        text: `逃兵离场（${entity.name || entity.id}），${isPlayer ? '我军' : '敌军'}减员 1。`,
        metrics: { entityId: entity.id, armyId, x: pos?.x ?? null, y: pos?.y ?? null },
        sideKey: isPlayer ? 'ally' : 'enemy',
        casualties: 1
      });
    }
  }

  /** 屏幕层：发号司令影响范围圈（以站立大旗为中心、与营地半径同大的斜 45° 2.5D 椭圆；半轴随 camera.zoom 缩放）。 */
  render(ctx) {
    if (!ctx) return false;
    const scene = this.scene;
    const camera = scene?.camera || scene?.context?.camera?.instance || null;
    if (!camera?.worldToScreen) return false;
    let drawn = false;
    const info = this.getCommandRangeInfo();
    const center = info ? camera.worldToScreen(info.x, info.y) : null;
    if (info && center) {
      const ellipse = info.ellipse || ISO45_CAMP_ELLIPSE;
      const radius = Number(info.radius) || 0;
      const zoom = Number(camera.zoom) > 0 ? Number(camera.zoom) : 1;
      const halfA = ellipse.a * radius * zoom;
      const halfB = ellipse.b * radius * zoom;
      if (halfA > 2 && halfB > 0.5) {
        const commanding = scene.armyCommandInput?.armyMode === true
          || scene.armyCommandInput?.wheel?.visible === true
          || scene.companionListPanel?.visible === true;
        ctx.save();
        // 光圈清晰度：连续柔光垫底 + 高对比亮金虚线主圈（亮地面/草地上也能看清范围）
        ctx.globalAlpha = commanding ? 0.3 : 0.18;
        ctx.strokeStyle = '#ffd66b';
        ctx.lineWidth = commanding ? 8 : 5;
        ctx.beginPath();
        ctx.ellipse(center.x, center.y, halfA, halfB, ellipse.rotation, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = commanding ? 0.95 : 0.7;
        ctx.strokeStyle = '#f8dc86';
        ctx.lineWidth = commanding ? 3 : 2;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.ellipse(center.x, center.y, halfA, halfB, ellipse.rotation, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        drawn = true;
      }
    }
    return drawn;
  }
}

export default MainBannerSystem;
