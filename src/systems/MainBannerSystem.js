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
 * 主将大旗：
 * - 每支军队 1 个（双马拉车 + 车上大旗），无攻击力、可缓慢移动，默认处于军阵后方；
 * - 不受 AI 乱跑/击退，由军阵锚点牵引；
 * - 两种模式（默认跟随主将）：`follow` 跟随主将（玩家军团=玩家实体，其它军团=组内将领/Boss，
 *   缺省回退军队质心）并在军阵后方落位；`hold` 停在原地不再移动；
 * - 右键可选中大旗并操作（切换 跟随主将 / 停在原地，见 SceneArmyCommandInputFlow）；
 * - 不限制主将移动范围，只提供“发号司令的范围”显示（以主将大旗为圆心的范围圈）。
 *
 * 旗手阵亡联动：
 * - 锁定队伍（commandLocked）留守（hold）：持续钉在原地；
 * - 逃跑（flee）：向远离敌军方向推离，越出屏幕/战场边缘或超出逃逸距离后消失并军队减员。
 */
import { isCommanderEntity } from './NpcSquadSystem.js';

export const MAIN_BANNER_MODES = Object.freeze({
  FOLLOW: 'follow',
  HOLD: 'hold'
});

const DEFAULT_CONFIG = Object.freeze({
  bannerSpeed: 36,
  /** 远离锚点时用追赶速度（否则默认跟随慢速会被主将甩开）。 */
  followCatchUpSpeed: 140,
  followCatchUpDistance: 260,
  bannerImageId: 'war.main-banner.carriage',
  bannerWidth: 256,
  bannerHeight: 232,
  commandRadius: 420,
  fleeSpeed: 86,
  fleeDistance: 1200,
  despawnMargin: 72
});

export class MainBannerSystem {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.config = { ...DEFAULT_CONFIG, ...(options && typeof options === 'object' ? options : {}) };
    /** @type {Map<string, {armyId:string, entity:Object, factionId:string|null, commandRadius:number, mode:string}>} */
    this._banners = new Map();
    /** 右键选中的主将大旗所属 armyId（运行时状态，不持久化） */
    this._selectedArmyId = null;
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
    // dt 为 0 的纯 tick 帧也允许处理（toast/报告节拍），移动按 dt 为 0 不动
    this._syncBanners(dt);
    this._updateLockedSquads(dt);
    scene.battleReportSystem?.updateRealtime?.(scene);
  }

  getBanner(armyId) {
    return this._banners.get(String(armyId || '')) || null;
  }

  /** 主将大旗当前模式（'follow' 跟随主将 / 'hold' 停在原地；缺省跟随主将）。 */
  getBannerMode(armyId) {
    const banner = this._banners.get(String(armyId || ''));
    return banner?.mode || MAIN_BANNER_MODES.FOLLOW;
  }

  /**
   * 切换主将大旗模式：follow 跟随主将 / hold 停在原地。
   * @returns {{ok:boolean, armyId?:string, mode?:string, code?:string}}
   */
  setBannerMode(armyId, mode) {
    const id = String(armyId || '');
    const next = mode === MAIN_BANNER_MODES.HOLD
      ? MAIN_BANNER_MODES.HOLD
      : (mode === MAIN_BANNER_MODES.FOLLOW ? MAIN_BANNER_MODES.FOLLOW : null);
    if (!next) return { ok: false, code: 'invalidMode' };
    const banner = this._banners.get(id);
    if (!banner?.entity || banner.entity.isDead === true) return { ok: false, code: 'bannerNotFound' };
    banner.mode = next;
    return { ok: true, armyId: id, mode: next };
  }

  /** 选中主将大旗（右键命中时调用；返回大旗记录或 null）。 */
  selectBanner(armyId) {
    const id = String(armyId || '');
    const banner = this._banners.get(id);
    if (!banner?.entity || banner.entity.isDead === true || banner.entity.isDying === true) return null;
    this._selectedArmyId = id;
    return banner;
  }

  /** 当前选中的主将大旗 armyId（未选中返回 null）。 */
  getSelectedArmyId() {
    return this._selectedArmyId;
  }

  /** 取消主将大旗选中。 @returns {boolean} 是否原本处于选中态 */
  clearBannerSelection() {
    if (this._selectedArmyId == null) return false;
    this._selectedArmyId = null;
    return true;
  }

  /**
   * 世界坐标命中主将大旗（按精灵包围盒：底边中心为 transform.position）。
   * @returns {Object|null} 命中的大旗记录（取距离最近者）
   */
  pickBannerAt(worldX, worldY) {
    const x = Number(worldX);
    const y = Number(worldY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    let best = null;
    let bestDistance = Infinity;
    for (const banner of this._banners.values()) {
      const entity = banner?.entity;
      if (!entity || entity.isDead === true || entity.isDying === true) continue;
      const pos = entity.getComponent?.('transform')?.position;
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue;
      const sprite = entity.getComponent?.('sprite');
      const scale = Number(sprite?.scale) || 1;
      const width = (Number(sprite?.width) || this.config.bannerWidth) * scale;
      const height = (Number(sprite?.height) || this.config.bannerHeight) * scale;
      const dx = Math.abs(x - pos.x);
      if (dx > width / 2 + 12) continue;
      if (y > pos.y + 16) continue;
      if (y < pos.y - height - 12) continue;
      const distance = dx * dx + (y - pos.y) * (y - pos.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = banner;
      }
    }
    return best;
  }

  getCommandRangeInfo() {
    const scene = this.scene;
    const preferredId = String(scene?.playerArmyId || scene?.companionSquadSystem?.getArmyId?.() || '');
    let banner = preferredId ? this._banners.get(preferredId) : null;
    if (!banner && this._banners.size > 0) banner = this._banners.values().next().value;
    if (!banner?.entity || banner.entity.isDead === true) return null;
    const pos = banner.entity.getComponent?.('transform')?.position;
    if (!pos) return null;
    return {
      armyId: banner.armyId,
      x: pos.x,
      y: pos.y,
      radius: Number(banner.commandRadius) || DEFAULT_CONFIG.commandRadius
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
        defaultAnimation: 'idle'
      },
      stats: { maxHp: 240, hp: 240, attack: 0, defense: 4, speed: this.config.bannerSpeed },
      interaction: { radius: 0 }
    });
    if (!entity) return null;
    entity.isMainBanner = true;
    entity.noAttack = true;
    entity.armyId = group.armyId;
    entity.factionId = group.factionId || group.faction || null;
    entity.faction = group.faction || entity.faction || 'ally';
    entity.tags = Array.isArray(entity.tags) ? entity.tags : [];
    if (!entity.tags.includes('mainBanner')) entity.tags.push('mainBanner');
    if (!entity.tags.includes('rear')) entity.tags.push('rear');
    if (!entity.tags.includes('nonCombat')) entity.tags.push('nonCombat');
    entity.placementId = entity.placementId || `main-banner:${group.armyId}`;
    // 主将大旗不参与普通 AI/攻击（无 combat/movement 组件，由本系统缓慢牵引）
    this.scene.entityStore?.add?.(entity);
    return entity;
  }

  _syncBanners(dt) {
    const scene = this.scene;
    if (!scene) return;
    const groups = this._collectArmyGroups();
    // 清理无兵军团的大旗（主将大旗阵亡则报「大旗失守」并移除）
    for (const [armyId, banner] of [...this._banners.entries()]) {
      if (!banner?.entity) {
        this._banners.delete(armyId);
        if (this._selectedArmyId === armyId) this._selectedArmyId = null;
        continue;
      }
      if (banner.entity.isDead === true) {
        this._onMainBannerLost(banner);
        this._banners.delete(armyId);
        if (this._selectedArmyId === armyId) this._selectedArmyId = null;
        continue;
      }
      if (!groups.has(armyId)) {
        scene.entityStore?.remove?.(banner.entity);
        this._banners.delete(armyId);
        if (this._selectedArmyId === armyId) this._selectedArmyId = null;
      }
    }
    for (const group of groups.values()) {
      if (group.samples <= 0) continue;
      let banner = this._banners.get(group.armyId) || null;
      if (banner?.entity?.isDead === true) {
        this._onMainBannerLost(banner);
        this._banners.delete(group.armyId);
        if (this._selectedArmyId === group.armyId) this._selectedArmyId = null;
        banner = null;
      }
      const centroidX = group.sumX / group.samples;
      const centroidY = group.sumY / group.samples;
      // 跟随主将：基准点取主将位置（缺失/阵亡回退军队质心），锚点仍落在军阵后方
      let baseX = centroidX;
      let baseY = centroidY;
      const commander = group.commander;
      const commanderPos = commander && commander.isDead !== true && commander.isDying !== true
        ? commander.getComponent?.('transform')?.position
        : null;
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
      const hostile = this._nearestHostilePosition(group.factionId, group.faction, baseX, baseY);
      let bx = 0;
      let by = 1;
      if (hostile) {
        const dx = baseX - hostile.x;
        const dy = baseY - hostile.y;
        const len = Math.hypot(dx, dy);
        if (len > 0.001) { bx = dx / len; by = dy / len; }
      }
      const rearOffset = Math.max(72, spread + 44);
      const anchor = { x: baseX + bx * rearOffset, y: baseY + by * rearOffset };
      if (!banner) {
        const entity = this._createBanner(group, anchor);
        if (!entity) continue;
        banner = {
          armyId: group.armyId,
          entity,
          factionId: group.factionId || null,
          commandRadius: Math.max(120, Number(this.config.commandRadius) || DEFAULT_CONFIG.commandRadius),
          mode: MAIN_BANNER_MODES.FOLLOW
        };
        this._banners.set(group.armyId, banner);
        continue;
      }
      const transform = banner.entity.getComponent?.('transform');
      const pos = transform?.position;
      if (!pos) continue;
      // 停在原地：保持当前位置不动（仍保留锚点计算，切回跟随时可继续追赶）
      if (banner.mode !== MAIN_BANNER_MODES.HOLD) {
        const dx = anchor.x - pos.x;
        const dy = anchor.y - pos.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 1.5 && dt > 0) {
          const baseSpeed = Math.max(1, Number(this.config.bannerSpeed) || DEFAULT_CONFIG.bannerSpeed);
          const catchUpDistance = Math.max(0, Number(this.config.followCatchUpDistance) || DEFAULT_CONFIG.followCatchUpDistance);
          const catchUpSpeed = Math.max(baseSpeed, Number(this.config.followCatchUpSpeed) || DEFAULT_CONFIG.followCatchUpSpeed);
          const speed = dist > catchUpDistance ? catchUpSpeed : baseSpeed;
          const step = Math.min(dist, speed * dt);
          const nx = pos.x + (dx / dist) * step;
          const ny = pos.y + (dy / dist) * step;
          if (typeof transform.setPosition === 'function') transform.setPosition(nx, ny);
          else { pos.x = nx; pos.y = ny; }
        }
      }
      banner.factionId = group.factionId || banner.factionId;
    }
  }

  _onMainBannerLost(banner) {
    const scene = this.scene;
    const armyId = banner?.armyId || null;
    scene?.battleReportSystem?.noteRealtimeEvent(scene?.currentSceneId || scene?.sceneId || 'scene', {
      milestone: 'mainBannerLost',
      text: `主将大旗失守（${armyId || '军团'}）：全军军心动摇。`,
      metrics: { armyId },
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

  /** 屏幕层：发号司令范围圈（以主将大旗为圆心；不限制主将移动）+ 选中大旗高亮/模式标签。 */
  render(ctx) {
    if (!ctx) return false;
    const scene = this.scene;
    const camera = scene?.camera || scene?.context?.camera?.instance || null;
    if (!camera?.worldToScreen) return false;
    let drawn = false;
    const info = this.getCommandRangeInfo();
    const center = info ? camera.worldToScreen(info.x, info.y) : null;
    const edge = info ? camera.worldToScreen(info.x + info.radius, info.y) : null;
    if (info && center && edge) {
      const radius = Math.abs(edge.x - center.x);
      if (radius > 2) {
        const commanding = scene.armyCommandInput?.armyMode === true
          || scene.armyCommandInput?.wheel?.visible === true
          || scene.companionListPanel?.visible === true;
        ctx.save();
        ctx.globalAlpha = commanding ? 0.34 : 0.14;
        ctx.strokeStyle = '#e5c06a';
        ctx.lineWidth = commanding ? 2 : 1;
        ctx.setLineDash([8, 8]);
        ctx.beginPath();
        ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        drawn = true;
      }
    }
    if (this._renderSelection(ctx, camera)) drawn = true;
    return drawn;
  }

  /** 选中大旗：脚下金环 + 顶部「主将大旗 · 跟随主将/停在原地」标签。 */
  _renderSelection(ctx, camera) {
    const banner = this._selectedArmyId != null ? this._banners.get(this._selectedArmyId) : null;
    const entity = banner?.entity;
    if (!entity || entity.isDead === true || entity.isDying === true) return false;
    const pos = entity.getComponent?.('transform')?.position;
    if (!pos) return false;
    const screen = camera.worldToScreen(pos.x, pos.y);
    if (!screen) return false;
    const sprite = entity.getComponent?.('sprite');
    const scale = Number(sprite?.scale) || 1;
    const width = (Number(sprite?.width) || this.config.bannerWidth) * scale;
    const height = (Number(sprite?.height) || this.config.bannerHeight) * scale;
    const rx = Math.max(30, width * 0.45);
    const ry = Math.max(9, Math.min(26, rx * 0.26));
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pulse = 0.5 + 0.5 * Math.sin(now / 180);
    const modeLabel = banner.mode === MAIN_BANNER_MODES.HOLD ? '停在原地' : '跟随主将';
    const text = `主将大旗 · ${modeLabel}`;
    ctx.save();
    // 脚下选中金环（呼吸）
    ctx.beginPath();
    ctx.ellipse(screen.x, screen.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(240, 210, 122, ${0.55 + 0.35 * pulse})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // 顶部模式标签
    ctx.font = 'bold 12px "Microsoft YaHei", system-ui, sans-serif';
    const textWidth = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : text.length * 12;
    const chipW = Math.max(70, Math.round(textWidth) + 18);
    const chipH = 22;
    const cx = Math.round(screen.x);
    const cy = Math.round(screen.y - height - 22);
    ctx.fillStyle = 'rgba(13, 18, 26, 0.84)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(cx - chipW / 2, cy - chipH / 2, chipW, chipH, 5);
    else ctx.rect(cx - chipW / 2, cy - chipH / 2, chipW, chipH);
    ctx.fill();
    ctx.strokeStyle = 'rgba(240, 210, 122, 0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#f0d27a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
    ctx.restore();
    return true;
  }
}

export default MainBannerSystem;
