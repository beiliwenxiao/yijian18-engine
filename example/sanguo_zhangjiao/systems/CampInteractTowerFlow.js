/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-28
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/



/**
 * CampInteractTowerFlow - 营地世界交互、箭塔驻守与建设面板交互子模块（B3-13 从 CampFoundationFlow 抽出）。
 *
 * 覆盖：世界交互目标查找与执行（城门/修理/破口/箭塔/仓库/交互提示绘制）、箭塔上下塔与驻守登记、
 * 面板快照投影与建设面板开关、栅栏放置/草稿/调整模式入口、营地半径绘制。
 * 状态字段保留在宿主 CampFoundationFlow，通过 `host` 引用读写并跨模块调回薄委托；原类保留同名薄委托。
 */
import { CAMP_ARROW_TOWER_SEATS, ensureCampTowerSeats } from './CampLifecycleBlueprintFlow.js';

export class CampInteractTowerFlow {
  /** @param {CampFoundationFlow} host 营地基础 Flow 宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * E 键交互入口（SceneInputFlow 'scene-camp-interact' 注册；空间触发绑定未消费时兜底）。
   * 动态生成的工事不进触发器绑定表，交互由本流就近寻址（56px）。
   */
  handleInteract(event) {
    const host = this.host;
    if (String(event?.key || '').toLowerCase() !== 'e') return false;
    const target = host._campInteractTarget;
    if (!target) return false;
    return host._executeCampInteract(target);
  }

  /** 最近可交互工事（56px 内）：营门开关 / 箭塔乘降派驻 / 栅栏修理与缺口修补。 */
  _findCampInteractTarget() {
    const host = this.host;
    const scene = host.scene;
    const player = scene.playerEntity?.getComponent?.('transform')?.position;
    if (!player) return null;
    let best = null;
    let bestDistance = 56;
    const consider = (entity, position, action, label, payload) => {
      if (!position) return;
      const distance = Math.hypot(position.x - player.x, position.y - player.y);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = { entity, action, label, payload: payload || null };
      }
    };
    // 营门开关（未摧毁）
    const openSet = host._gateOpenSet();
    for (const entry of host._fenceEntities) {
      const building = entry.entity?.getComponent?.('building');
      if (entry.entity?.campGate !== true || building?.destroyed === true) continue;
      const position = entry.entity.getComponent?.('transform')?.position;
      consider(entry.entity, position, 'toggleGate',
        openSet.has(entry.segId) ? 'E 关门' : 'E 开门',
        { segId: entry.segId, gate: entry });
    }
    // 箭塔乘降/派驻（未摧毁；玩家在塔上=下塔，有驻守=上塔，空塔=派驻）
    const playerRiderVehicleId = scene.playerEntity?.getComponent?.('rider')?.vehicleId || null;
    for (const [siteId, entity] of host._campBuildingEntities) {
      if (entity?.campTower !== true) continue;
      const building = entity.getComponent?.('building');
      if (building?.destroyed === true) continue;
      const info = host._campState()?.buildings?.[siteId];
      const position = entity.getComponent?.('transform')?.position;
      if (playerRiderVehicleId === entity.id) {
        consider(entity, position, 'dismountTower', 'E 下塔', { siteId });
      } else if (info?.garrison === true) {
        consider(entity, position, 'mountTower', 'E 上塔', { siteId });
      } else {
        consider(entity, position, 'garrisonTower', 'E 派驻弓箭手', { siteId });
      }
    }
    // M4 生产工位（E 制作 → 配方选择 UI；弓箭坊等营地生产建筑）
    for (const entity of host._campBuildingEntities.values()) {
      const stationId = entity?.campStationId;
      if (!stationId) continue;
      const building = entity.getComponent?.('building');
      if (building?.destroyed === true) continue;
      const position = entity.getComponent?.('transform')?.position;
      consider(entity, position, 'openStation', 'E 制作', { stationId });
    }
    // M5/M7 后勤入口（E 存取物资——营地仓库：粮食/木材/铁矿/铁锭/成品皆可堆）
    for (const entity of host._campBuildingEntities.values()) {
      if (entity?.campGranary !== true) continue;
      const building = entity.getComponent?.('building');
      if (building?.destroyed === true) continue;
      const position = entity.getComponent?.('transform')?.position;
      consider(entity, position, 'openStorage', 'E 存取物资', {});
    }
    // 栅栏修理（受损段）与缺口修补（摧毁段按记录几何寻址）：仅战斗结束后可修，消耗铜钱+材料
    if (host._canRepairFence()) {
      const damagedLabel = `E 修理(${host._fenceRepairCostLabel(host._fenceRepairCosts('damaged'))})`;
      for (const entry of host._fenceEntities) {
        const building = entry.entity?.getComponent?.('building');
        if (building?.destroyed === true) continue;
        if (!(Number(building?.hp) < Number(building?.maxHp))) continue;
        const position = entry.entity.getComponent?.('transform')?.position;
        consider(entry.entity, position, 'repairSegment', damagedLabel, { segId: entry.segId });
      }
      const destroyedLabel = `E 修补缺口(${host._fenceRepairCostLabel(host._fenceRepairCosts('destroyed'))})`;
      for (const breach of host._fenceBreachGeometries()) {
        consider(null, breach, 'repairBreach', destroyedLabel, { breach });
      }
    }
    return best;
  }

  _executeCampInteract(target) {
    const host = this.host;
    if (target.action === 'toggleGate') return host._toggleGate(target.payload);
    if (target.action === 'dismountTower') return host._dismountTower();
    if (target.action === 'mountTower') return host._mountTower(target.payload.siteId);
    if (target.action === 'garrisonTower') return host._garrisonTower(target.payload.siteId);
    if (target.action === 'repairSegment') return host._repairSegment(target.payload.segId);
    if (target.action === 'repairBreach') return host._repairBreach(target.payload.breach);
    if (target.action === 'openStation') {
      // M4：打开工位配方选择 UI（复用 S01 制皮架同款 recipeSelectionView）
      const opened = host.scene._s01s02Coordinator?.openRecipeSelection?.(target.payload.stationId);
      if (opened?.ok !== true) {
        host.scene._showScreenTip?.('配方界面暂不可用。', { title: '营地生产' });
      }
      return true;
    }
    if (target.action === 'openStorage') {
      // M5：打开粮仓存取转运 UI（军团粮草↔军营存粮）
      host.openCampStorage();
      return true;
    }
    return false;
  }

  /** 玩家上塔：operator 席位载具化 + 塔顶射程加成（×1.5，下塔还原）。 */
  _mountTower(siteId) {
    const host = this.host;
    const scene = host.scene;
    const entity = host._campBuildingEntities.get(siteId);
    const player = scene.playerEntity;
    if (!entity || !player) return false;
    const mounted = scene.mannedStructureAdapter?.mount?.(player, entity, 'operator');
    if (mounted !== true) {
      scene._showScreenTip?.('无法上塔。', { title: '箭塔' });
      return true;
    }
    const combat = player.getComponent?.('combat');
    if (combat && combat._campTowerRangeOriginal == null) {
      combat._campTowerRangeOriginal = Number(combat.attackRange) || 0;
      combat.attackRange = Math.round(combat._campTowerRangeOriginal * 1.5);
    }
    scene._showScreenTip?.('登上箭塔：视野与射程获得加成（E 下塔）。', { title: '箭塔' });
    return true;
  }

  _dismountTower() {
    const host = this.host;
    const scene = host.scene;
    scene.vehicleSystem?.dismount?.(scene.playerEntity);
    this._restorePlayerTowerRange();
    scene._showScreenTip?.('已下塔。', { title: '箭塔' });
    return true;
  }

  /**
   * 还原登塔时的 1.5 倍射程加成（手动下塔与箭塔被摧毁强制弹下玩家共用）。
   * 补齐原 CampFoundationFlow 调用但未定义的 _restorePlayerTowerRange：
   * 原先塔毁弹员时调用抛 TypeError 被 best-effort catch 吞掉，导致玩家射程加成残留。
   */
  _restorePlayerTowerRange() {
    const host = this.host;
    const combat = host.scene?.playerEntity?.getComponent?.('combat');
    if (combat && combat._campTowerRangeOriginal != null) {
      combat.attackRange = combat._campTowerRangeOriginal;
      delete combat._campTowerRangeOriginal;
    }
  }

  /** 派驻弓箭手：最近远程军团兵登上本塔空闲 archer 席 + 注册自动射击运行态。 */
  _garrisonTower(siteId) {
    const host = this.host;
    const scene = host.scene;
    const entity = host._campBuildingEntities.get(siteId);
    const system = scene.armyCommandFlow?.system;
    if (!entity || !system) return false;
    this._ensureTowerReady(entity);
    const vc = entity.getComponent?.('vehicle');
    const freeSeat = CAMP_ARROW_TOWER_SEATS
      .filter(seat => seat.id.startsWith('archer-'))
      .find(seat => vc?.seats?.[seat.id] && !vc.seats[seat.id].riderId);
    if (!freeSeat) {
      scene._showScreenTip?.('这座箭塔的弓手席位已满，可再建一座箭塔分流。', { title: '箭塔' });
      return true;
    }
    const towerPos = entity.getComponent?.('transform')?.position;
    let bestUnit = null;
    let bestDistance = Infinity;
    for (const unit of system.units.values()) {
      const candidate = unit?.entity;
      if (!this._isAutoGarrisonCandidate(unit, candidate)) continue;
      const position = candidate.getComponent?.('transform')?.position;
      if (!position || !towerPos) continue;
      const distance = Math.hypot(position.x - towerPos.x, position.y - towerPos.y);
      if (distance < bestDistance) { bestDistance = distance; bestUnit = candidate; }
    }
    if (!bestUnit) {
      scene._showScreenTip?.('军团里没有可派驻的弓箭手（远程兵种）。', { title: '箭塔' });
      return true;
    }
    const mounted = this._mountArcherOnTower(bestUnit, entity, freeSeat.id);
    if (mounted !== true) {
      scene._showScreenTip?.('弓箭手上塔失败。', { title: '箭塔' });
      return true;
    }
    this._markTowerGarrisoned(entity);
    scene._showScreenTip?.('弓箭手登塔驻守：塔将自动警戒射击。', { title: '箭塔' });
    void host._requestCheckpoint('checkpoint.camp.towerGarrisoned').catch(() => {});
    return true;
  }

  _isAutoGarrisonCandidate(unit, candidate) {
    if (!candidate || candidate.isDead === true || candidate.isDying === true || candidate.isCorpse === true) return false;
    if (candidate.plotDowned === true || candidate.isMainBanner === true || candidate.isGeneral === true || candidate.heroId) return false;
    if (candidate === this.host.scene.playerEntity) return false;
    if (candidate.hasComponent?.('rider')) return false;
    const range = Number(candidate.getComponent?.('combat')?.attackRange);
    return candidate.isArcher === true || unit?.unitClass === 'ranged' || (Number.isFinite(range) && range >= 80);
  }

  _ensureTowerReady(towerEntity) {
    const scene = this.host.scene;
    if (!towerEntity || !scene.mannedStructureAdapter) return;
    if (!scene.mannedStructureAdapter.isMannedStructure?.(towerEntity)) {
      scene.mannedStructureAdapter.registerStructure(towerEntity, {
        vehicleType: 'mannedStructure:campTower',
        seats: CAMP_ARROW_TOWER_SEATS.map(seat => ({ id: seat.id, role: seat.role, offset: [seat.offset[0], seat.offset[1]] }))
      });
    }
    ensureCampTowerSeats(towerEntity.getComponent?.('vehicle'));
  }

  _mountArcherOnTower(rider, towerEntity, seatId) {
    const host = this.host;
    if (!rider || !towerEntity) return false;
    const mounted = host.scene.mannedStructureAdapter?.mount?.(rider, towerEntity, seatId);
    if (mounted !== true) return false;
    // 站在塔顶前平台、绘制在塔体贴图之上（sortY 抬升），让弓箭手真的「站上箭塔」可见
    if (rider._campTowerPrevSortOffset === undefined) rider._campTowerPrevSortOffset = Number(rider.sortYOffset) || 0;
    rider.sortYOffset = 90;
    rider._mountedTowerEntityId = towerEntity.id;
    rider.getComponent?.('sprite')?.playAnimation?.('idle');
    const tracked = host._towerMountedArchers || (host._towerMountedArchers = new Set());
    tracked.add(rider);
    return true;
  }

  _restoreArcherFromTower(rider) {
    if (!rider) return;
    if (rider._campTowerPrevSortOffset !== undefined) {
      rider.sortYOffset = rider._campTowerPrevSortOffset;
      delete rider._campTowerPrevSortOffset;
    }
    delete rider._mountedTowerEntityId;
    this.host._towerMountedArchers?.delete?.(rider);
  }

  _markTowerGarrisoned(towerEntity) {
    const host = this.host;
    const siteId = towerEntity?.campSiteId || null;
    const campState = host._campState() || {};
    const info = siteId ? campState.buildings?.[siteId] : null;
    const key = siteId || towerEntity?.id || info?.key;
    if (!key) return;
    if (info && info.garrison !== true) {
      const buildings = { ...(campState.buildings || {}) };
      buildings[siteId] = { ...info, garrison: true };
      host._setCampState({ buildings });
    }
    const pos = towerEntity?.getComponent?.('transform')?.position || info || {};
    host._registerTowerRuntime(key, info || { key: 'arrowTower' }, { x: pos.x, y: pos.y });
  }

  /**
   * 自动上塔：当箭塔存在且附近有空闲弓箭手时自动登塔补满席位；已下塔/阵亡的乘员同步恢复阴影排序与席位。
   * 由 S02 协调器每 0.5s 节流调用（也可在组兵/完工后即时调用）。
   */
  autoGarrisonTowers() {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system;
    if (!system || !scene.mannedStructureAdapter) return 0;

    // 清理已不在塔上的追踪乘员（塔毁弹员/手动下塔/切场景），恢复其原 sortYOffset
    const tracked = host._towerMountedArchers;
    if (tracked?.size) {
      for (const rider of tracked) {
        if (!rider?.getComponent?.('rider') || rider.isDead === true || rider.isDying === true) {
          this._restoreArcherFromTower(rider);
        }
      }
    }

    const towers = [];
    for (const entity of scene.entityStore?.all || []) {
      const building = entity?.getComponent?.('building');
      if (!building || building.buildingType !== 'tower' || building.destroyed === true) continue;
      if (Number(building.hp) <= 0 || entity.isDestroyed === true) continue;
      towers.push(entity);
    }
    if (towers.length === 0) return 0;

    const allUnits = [...system.units.values()];
    const assigned = new Set();
    let mountedTotal = 0;
    for (const towerEntity of towers) {
      this._ensureTowerReady(towerEntity);
      const vc = towerEntity.getComponent?.('vehicle');
      if (!vc || vc.destroyed === true) continue;
      const towerPos = towerEntity.getComponent?.('transform')?.position;
      if (!towerPos) continue;

      // 席位里已死亡/消失的弓手先释放，避免死尸占位
      for (const spec of CAMP_ARROW_TOWER_SEATS) {
        if (!spec.id.startsWith('archer-')) continue;
        const seat = vc.seats[spec.id];
        if (!seat?.riderId) continue;
        const rider = scene.entityStore?.getById?.(seat.riderId) || null;
        if (!rider || rider.isDead === true || rider.isDying === true) {
          const riderId = seat.riderId;
          const released = rider ? scene.vehicleSystem?.releaseRider?.(rider, { relocate: false }) : false;
          if (!released) vc.releaseSeat?.(riderId);
          this._restoreArcherFromTower(rider);
          continue;
        }
        assigned.add(rider.id);
      }

      const seatIds = CAMP_ARROW_TOWER_SEATS.map(spec => spec.id).filter(id => id.startsWith('archer-'));
      for (const seatId of seatIds) {
        const seat = vc.seats[seatId];
        if (!seat || seat.riderId) continue;
        let bestUnit = null;
        let bestDist = Math.min(Number(host.campRadius) || 780, 900);
        for (const unit of allUnits) {
          const candidate = unit?.entity;
          if (assigned.has(candidate?.id) || !this._isAutoGarrisonCandidate(unit, candidate)) continue;
          const pos = candidate.getComponent?.('transform')?.position;
          if (!pos) continue;
          const dist = Math.hypot(pos.x - towerPos.x, pos.y - towerPos.y);
          if (dist <= bestDist) { bestDist = dist; bestUnit = candidate; }
        }
        if (!bestUnit) continue;
        if (this._mountArcherOnTower(bestUnit, towerEntity, seatId)) {
          assigned.add(bestUnit.id);
          mountedTotal += 1;
        }
      }
      const hasArcher = seatIds.some(id => Boolean(vc.seats[id]?.riderId));
      if (hasArcher) this._markTowerGarrisoned(towerEntity);
    }
    return mountedTotal;
  }

  /** 注册/恢复营地箭塔射击运行态（派驻弓箭手与读档对账共用；箭矢从塔顶射出）。 */
  _registerTowerRuntime(siteId, info, fallbackPos = null) {
    const host = this.host;
    const scene = host.scene;
    if (host._towerRuntimes.has(siteId)) return host._towerRuntimes.get(siteId);
    const buildable = host.buildables.find(entry => entry.key === info?.key)
      || host.buildables.find(entry => entry.key === 'arrowTower');
    const system = scene.armyCommandFlow?.system;
    if (!buildable?.towerCombat || !system?.registerTower) return null;
    const baseX = Number(fallbackPos?.x ?? info?.x) || 0;
    const baseY = Number(fallbackPos?.y ?? info?.y) || 0;
    const tower = system.registerTower({ x: baseX, y: baseY - 88 }, {
      key: 'tower',
      attackRange: buildable.towerCombat.attackRange,
      attackDamage: buildable.towerCombat.attackDamage,
      attackInterval: buildable.towerCombat.attackInterval
    });
    if (tower) host._towerRuntimes.set(siteId, tower);
    return tower || null;
  }

  /**
   * 营建面板数据快照（逐帧投影；CampBuildPanel 数据源）。
   * 建筑行含材料缺口预览与施工进度；栅栏区含材质/形状/半径与调整态。
   */
  getPanelSnapshot() {
    const host = this.host;
    const scene = host.scene;
    const construction = scene.constructionSystem;
    const inventory = scene.playerEntity?.getComponent?.('inventory');
    const campState = host._campState() || {};
    // viaDecree 的建筑（如营地箭塔）入口已迁至政令页，不在营建页列表重复出现
    const buildings = host.buildables.filter(buildable => buildable.viaDecree !== true).map(buildable => {
      const definition = construction?.getDefinition?.(buildable.definitionId) || null;
      const instances = Object.keys(campState.buildings || {})
        .filter(siteId => campState.buildings[siteId]?.key === buildable.key);
      const pendingSiteId = instances.find(siteId => construction?.getPending?.(siteId)?.status === 'active')
        || (host.buildMode?.kind === 'anchor' && host.buildMode.key === buildable.key
          ? 'placement' : null);
      const pending = pendingSiteId && pendingSiteId !== 'placement'
        ? construction?.getPending?.(pendingSiteId) : null;
      const costs = Array.isArray(definition?.costs) ? definition.costs.map(entry => ({
        itemId: entry.itemId,
        quantity: entry.quantity,
        owned: Math.max(0, Math.floor(Number(inventory?.getItemCount?.(entry.itemId)) || 0))
      })) : [];
      const missing = costs.some(entry => entry.owned < entry.quantity);
      return {
        key: buildable.key,
        name: definition?.name || buildable.name || buildable.key,
        costs,
        duration: Math.ceil(Number(definition?.duration) || 0),
        instances: instances.length,
        pendingProgress: pending ? pending.progress : null,
        disabled: missing === true || pending != null || host.buildMode != null,
        disabledReason: missing ? '材料不足' : (pending ? '施工中' : '')
      };
    });
    const fence = host._fenceSnapshot(campState);
    return {
      campReady: host.isCampReady(),
      buildMode: host.buildMode ? {
        kind: host.buildMode.kind,
        hint: host._buildModeHint()
      } : null,
      buildings,
      fence,
      campUpgrade: host.getCampUpgradeSnapshot({ campId: host.campId })
    };
  }

  _buildModeHint() {
    const host = this.host;
    if (host.buildMode?.kind === 'anchor') {
      const buildable = host.buildables.find(entry => entry.key === host.buildMode.key);
      return `左键世界落点确认「${buildable?.name || host.buildMode.key}」位置（营地范围内自动吸附），面板「取消」退出。`;
    }
    if (host.buildMode?.kind === 'fence-place') return '左键世界确认按当前参数成圈，面板「取消」退出。';
    if (host.buildMode?.kind === 'fence-adjust') return '调整栅栏环顶点与门位，完成后点「完成调整」。';
    return '';
  }

  /** 打开/关闭营建面板（军营营帐交互入口路由到此）。 */
  toggleBuildPanel() {
    const host = this.host;
    const panel = host.scene.context?.ui?.campBuild;
    if (!panel) {
      host.scene._showScreenTip?.('营建面板尚未装配。', { title: '营建' });
      return { ok: false, code: 'panelUnavailable' };
    }
    if (panel.visible === false && host.isCampReady() !== true) {
      host.scene._showScreenTip?.('先完成扎营，才能开始营建。', { title: '营寨未立' });
      return { ok: true, status: 'blocked', code: 'campNotLaid' };
    }
    panel.toggle();
    return { ok: true, visible: panel.visible };
  }

  /** 进入栅栏成圈模式（面板「成圈」回调；材质由 styleKey 指定）。 */
  startFencePlacement(styleKey, { shape = 'circle', radius = null } = {}) {
    const host = this.host;
    if (host.buildMode) return { ok: false, code: 'buildModeBusy' };
    if (!host._resolveFenceStyles()?.[styleKey]) return { ok: false, code: 'styleUnknown' };
    host.buildMode = {
      kind: 'fence-place',
      styleKey,
      shape: shape === 'square' ? 'square' : 'circle',
      radius: Math.max(80, Math.min(host.campRadius, Number(radius) || Number(host.fenceConfig.defaultRadius) || 220))
    };
    return { ok: true };
  }

  /** 调整成圈预设参数（面板形状/半径控件回调；仅在成圈模式生效）。 */
  setFenceDraft({ shape, radius } = {}) {
    const host = this.host;
    if (host.buildMode?.kind !== 'fence-place') return { ok: false, code: 'notPlacing' };
    if (shape === 'circle' || shape === 'square') host.buildMode.shape = shape;
    if (Number.isFinite(Number(radius))) {
      host.buildMode.radius = Math.max(80, Math.min(host.campRadius, Number(radius)));
    }
    return { ok: true };
  }

  /** 进入栅栏调整模式（面板「调整布局」回调）。 */
  enterFenceAdjust() {
    const host = this.host;
    if (host.buildMode) return { ok: false, code: 'buildModeBusy' };
    const fence = host._campState()?.fence;
    if (fence?.built !== true || !Array.isArray(fence.vertices)) {
      host.scene._showScreenTip?.('先成圈栅栏，才能调整布局。', { title: '栅栏' });
      return { ok: true, status: 'blocked', code: 'fenceNotBuilt' };
    }
    // 调整在草稿顶点上做，完成时一次性重建段实体与碰撞
    host.buildMode = {
      kind: 'fence-adjust',
      styleKey: fence.style,
      preset: fence.preset || host._campState()?.site?.shapeId || null,
      vertices: fence.vertices.map(entry => [...entry]),
      gateEdges: [...(fence.gates || [])],
      selectedVertex: -1
    };
    return { ok: true };
  }

  _drawCampRadius(ctx, camera, center) {
    const host = this.host;
    const screen = camera.worldToScreen(center.x, center.y);
    if (!screen) return;
    const rx = host.campRadius;
    const ry = host.campRadius * 0.6;
    ctx.strokeStyle = 'rgba(201, 162, 39, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.ellipse(screen.x, screen.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** 交互提示（世界叠加层）：标签贴在工事头顶。 */
  _drawInteractPrompt(ctx, camera, target) {
    const host = this.host;
    const position = target.entity?.getComponent?.('transform')?.position
      || target.payload?.breach;
    if (!position) return;
    const screen = camera.worldToScreen(position.x, position.y);
    if (!screen) return;
    const label = String(target.label || '');
    ctx.font = 'bold 13px Microsoft YaHei, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const width = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(8, 10, 24, 0.82)';
    ctx.fillRect(screen.x - width / 2, screen.y - 68, width, 22);
    ctx.strokeStyle = 'rgba(196, 154, 82, 0.8)';
    ctx.lineWidth = 1;
    ctx.strokeRect(screen.x - width / 2, screen.y - 68, width, 22);
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText(label, screen.x, screen.y - 50);
    ctx.textAlign = 'left';
  }
}
