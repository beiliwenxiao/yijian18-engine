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

import { resolveSceneSpatialGeometry } from './SceneSpatialGeometry.js';

const GET_OBJECT = () => ({});
const GET_NULL = () => null;
const GET_ENTITIES = () => [];

function entityArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.all)) return value.all;
  if (typeof value?.values === 'function') return Array.from(value.values());
  return [];
}

function finitePosition(value) {
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}

/**
 * 小地图圆点阵营关系（2026-12-03 用户裁定：己方绿/同盟蓝/敌对红/中立黄）：
 * - self：玩家军团成员（squadMember.armyId = 军团 id）或 player 阵营实体——己方可控士兵；
 * - ally：同阵营非军团（legacy 'ally'，或 factionId 与玩家方一致的同阵营部队）——同盟军队；
 * - neutral：剧情友方/被动生物（friendly/neutral）——中立方；
 * - hostile：其余（han_government/'enemy' 等）——敌对方。
 * （导出供战场信息弹窗等消费方共用同一阵营口径，2026-12-07）
 */
export function resolveMarkerRelation(entity, playerEntity, legionId) {
  const member = entity?.getComponent?.('squadMember');
  if (legionId && member?.armyId === legionId) return 'self';
  const faction = entity?.faction;
  if (faction === 'player') return 'self';
  if (faction === 'ally') return 'ally';
  const factionId = entity?.factionId || null;
  const playerFactionId = playerEntity?.factionId || playerEntity?.faction || null;
  if (factionId && playerFactionId && factionId === playerFactionId) return 'ally';
  if (faction === 'friendly' || faction === 'neutral') return 'neutral';
  return 'hostile';
}

/** 将领（大号白描边标记）：库定义 isBoss（EntityFactory 透传）或 placement boss 标签。 */
export function isGeneralEntity(entity) {
  return entity?.isBoss === true || (Array.isArray(entity?.tags) && entity.tags.includes('boss'));
}

/** 只依赖分组 getter 的 HUD 帧更新器。 */
export class SceneHudUpdater {
  constructor({
    getUI = GET_OBJECT,
    getSystems = GET_OBJECT,
    getWorld = GET_OBJECT,
    getContext = GET_OBJECT,
    getPlayer = GET_NULL,
    getTaskActorId = null,
    getEntities = GET_ENTITIES,
    getEntitySelection = null,
    performanceOptimizer = null
  } = {}) {
    this.getUI = typeof getUI === 'function' ? getUI : GET_OBJECT;
    this.getSystems = typeof getSystems === 'function' ? getSystems : GET_OBJECT;
    this.getWorld = typeof getWorld === 'function' ? getWorld : GET_OBJECT;
    this.getContext = typeof getContext === 'function' ? getContext : GET_OBJECT;
    this.getPlayer = typeof getPlayer === 'function' ? getPlayer : GET_NULL;
    // 任务投影的 actor 口径：附身剧情会切换 playerEntity，但任务实例归属稳定主角
    //（context.player.entity）；缺省回退 player.id 保持旧行为。
    this.getTaskActorId = typeof getTaskActorId === 'function' ? getTaskActorId : null;
    this.getEntities = typeof getEntities === 'function' ? getEntities : GET_ENTITIES;
    // 实体点选状态机（手柄悬停刷新 + 选中存活校验，每帧驱动）
    this.getEntitySelection = typeof getEntitySelection === 'function' ? getEntitySelection : null;
    this.performanceOptimizer = performanceOptimizer;
    this._enemyMarkers = null;
    this._taskMarkers = [];
    this._taskMarkerKeys = new Set();
    // 任务标记缓存：目标集签名不变时跳过逐帧 inspectPlacement/findProjectedObject 全量扫描
    //（updateUiCleanupMinimap 长帧元凶），位置按 1s 周期刷新以兼容跟随类目标。
    this._taskMarkerCache = null;
    this._taskMarkerCacheTtl = 1000;
    this._panelBuffer = [null, null, null, null, null];
    this._updatedPanels = new Set();
  }

  _shouldUpdate(channel) {
    return typeof this.performanceOptimizer?.shouldUpdate !== 'function' ||
      this.performanceOptimizer.shouldUpdate(channel);
  }

  updateCooldowns() {
    const ui = this.getUI() || {};
    const systems = this.getSystems() || {};
    this._updateCooldown(ui.flightButton, systems.flightSystem || systems.flight,
      'getCooldownRemaining', 'getCooldownTotal');
    this._updateCooldown(ui.throwButton, systems.weaponRenderer || systems.throw,
      'getThrowCooldownRemaining', 'getThrowCooldownTotal');
    this._updateCooldown(ui.blockButton, systems.combatSystem || systems.combat,
      'getBlockCooldownRemaining', 'getBlockCooldownTotal');
    this._updateCooldown(ui.dodgeButton, systems.dodgeSystem || systems.dodge,
      'getDodgeCooldownRemaining', 'getDodgeCooldownTotal');
  }

  _updateCooldown(button, system, remaining, total) {
    if (!button?.setCooldown || typeof system?.[remaining] !== 'function') return;
    button.setCooldown(system[remaining](), system[total]?.());
  }

  updateDialogue(dt = 0) {
    const ui = this.getUI() || {};
    const systems = this.getSystems() || {};
    const dialogue = systems.dialogueSystem || systems.dialogue;
    const box = ui.dialogueBox || ui.dialogue;
    if (!dialogue || !box) return;

    const active = dialogue.isDialogueActive?.() === true;
    if (active && !box.visible) box.show?.();
    else if (!active && box.visible) box.hide?.();
    box.update?.(dt);
  }

  updatePanels(dt = 0) {
    const ui = this.getUI() || {};
    // 决策弹窗倒计时属于业务可见时间，必须逐帧推进，不能被普通 HUD 节流拉长。
    ui.itemGainedPopup?.update?.(dt);
    if (!this._shouldUpdate('ui')) return;
    const updated = this._updatedPanels;
    const panels = this._panelBuffer;
    updated.clear();
    panels[0] = ui.backpackPanel || ui.backpack;
    panels[1] = ui.bottomControlBar;
    panels[2] = ui.playerStatusHUD;
    panels[3] = ui.gamepadPanel;
    panels[4] = ui.companionList || ui.companionListPanel;
    for (let index = 0; index < panels.length; index++) {
      const panel = panels[index];
      if (!panel || updated.has(panel)) continue;
      updated.add(panel);
      panel.update?.(dt);
    }
    ui.updatePanelHover?.();
  }

  _resolveTaskMarkerPosition(target, services) {
    const direct = finitePosition(target);
    if (direct) return direct;
    if (!target?.targetId || !target?.sceneId) return null;

    const inspection = services.placements?.inspectPlacement?.(target.targetId) || null;
    const placementSceneId = inspection?.placement?.sceneId || null;
    if (placementSceneId === target.sceneId) {
      const placementPosition = finitePosition(inspection.actual) || finitePosition(inspection.expected);
      if (placementPosition) return placementPosition;
    }

    // 空间触发绑定的几何锚点（含目标偏移，营地选址等整组平移随交互区一起移动）：
    // 绑定目标可能指向已平移的区域对象/zone，直接读投影对象会拿到未偏移的静态坐标。
    const bindingAnchor = services.triggerBindings?.resolveBindingAnchor?.(target.targetId) || null;
    if (bindingAnchor && Number.isFinite(bindingAnchor.x) && Number.isFinite(bindingAnchor.y)) {
      return bindingAnchor;
    }

    const projectedObject = services.worldQuery?.findProjectedObject?.(target.sceneId, target.targetId) || null;
    if (projectedObject) {
      const geometry = resolveSceneSpatialGeometry(projectedObject);
      const projectedPosition = finitePosition(geometry?.anchor);
      if (projectedPosition) return projectedPosition;
    }

    const triggerObject = services.triggerBindings?.sceneObjects?.find?.(candidate => (
      candidate?.sceneId === target.sceneId && candidate?.id === target.targetId
    )) || null;
    const staticPosition = triggerObject
      ? finitePosition(resolveSceneSpatialGeometry(triggerObject)?.anchor)
      : null;
    if (staticPosition) return staticPosition;

    // 运行时实体锚点兜底（如主将大旗 main-banner:<armyId>，非 placement/trigger 静态对象）
    const entities = services.entityStore?.all || this.getEntities?.() || [];
    const runtimeEntity = services.entityStore?.getById?.(target.targetId)
      || entities.find(entry => entry?.id === target.targetId);
    const entityPosition = runtimeEntity?.getComponent?.('transform')?.position;
    return Number.isFinite(entityPosition?.x) && Number.isFinite(entityPosition?.y)
      ? { x: entityPosition.x, y: entityPosition.y }
      : null;
  }

  _updateTaskMarkers(minimap, player) {
    const context = this.getContext() || {};
    const services = context.services || {};
    const projection = services.taskGraph?.getProjection?.(this.getTaskActorId?.() ?? player?.id ?? null) || [];
    // 目标集签名：仅由 mapTargets 的 sceneId:targetId 组成（廉价）。签名不变且未过期时，
    // 直接复用上次解析结果——placements/worldQuery/triggerBindings 的逐帧全量扫描是长帧元凶。
    let signature = '';
    for (const task of projection) {
      for (const node of task?.nodes || []) {
        const targets = Array.isArray(node?.mapTargets) && node.mapTargets.length > 0
          ? node.mapTargets
          : (node?.mapTarget ? [node.mapTarget] : []);
        for (const target of targets) {
          if (!target) continue;
          signature += `${target.sceneId}:${target.targetId || ''};`;
        }
      }
    }
    const nowMs = performance.now();
    const cached = this._taskMarkerCache;
    if (cached && cached.signature === signature
      && (nowMs - cached.resolvedAt) < this._taskMarkerCacheTtl) {
      // 缓冲 this._taskMarkers 仍持有上次解析的等价标记（信标链路继续可用），不交换引用
      minimap.setTaskMarkers?.(cached.markers);
      return;
    }

    const markers = this._taskMarkers;
    const keys = this._taskMarkerKeys;
    markers.length = 0;
    keys.clear();

    for (const task of projection) {
      for (const node of task?.nodes || []) {
        // mapTargets（多锚点，如多棵枯木）优先；单个 mapTarget 兼容为单元素列表。
        const targets = Array.isArray(node?.mapTargets) && node.mapTargets.length > 0
          ? node.mapTargets
          : (node?.mapTarget ? [node.mapTarget] : []);
        for (const target of targets) {
          if (!target) continue;
          const position = this._resolveTaskMarkerPosition(target, services);
          if (!position) continue;
          const key = `${target.sceneId}:${target.targetId || ''}:${position.x}:${position.y}`;
          if (keys.has(key)) continue;
          keys.add(key);
          markers.push({
            ...position,
            sceneId: target.sceneId,
            targetId: target.targetId || null,
            instanceId: task.instanceId,
            nodeId: node.nodeId,
            label: target.label || node.label || task.title
          });
        }
      }
    }
    this._taskMarkerCache = {
      signature,
      markers: markers.map(marker => ({ ...marker })),
      resolvedAt: nowMs
    };
    minimap.setTaskMarkers?.(markers);
  }

  updateMinimap(dt = 0) {
    const ui = this.getUI() || {};
    const world = this.getWorld() || {};
    const minimap = ui.minimap || world.minimap;
    if (!minimap) return;

    // 局部战争迷雾：惰性注入查询 provider（场景未开启时返回 null，Minimap 自动短路）
    if (typeof minimap.fogOfWarProvider !== 'function') {
      minimap.fogOfWarProvider = () => this.getContext()?.systems?.fogOfWar || null;
    }

    const terrainBinding = world.terrainBinding || world.binding;
    terrainBinding?.updateMinimap?.(minimap);
    const worldIndex = world.worldIndex || null;
    const region = world.worldRegion || world.region;
    const regionRef = region?.id ?? region ?? null;
    if (worldIndex && regionRef != null &&
        (minimap._worldIndex !== worldIndex || minimap._regionRef !== regionRef)) {
      minimap.setWorldIndex?.(worldIndex, regionRef);
    }

    const player = this.getPlayer();
    const playerTransform = player?.getComponent?.('transform');
    if (playerTransform) minimap.setPlayerPosition?.(playerTransform.position);

    // 小地图点击定位观察中：玩家一旦移动就结束观察，相机平滑回到跟随。
    // 轻功飞行期间不释放（飞行自己管理 externalControl，落地后玩家位移会自然触发释放）。
    // 按住拖动期间也不释放：拖动拥有相机控制权，松手后恢复“玩家移动→释放”检测。
    const seek = world.cameraSeek;
    if (seek?.active === true && world.minimap?.seekDragging !== true &&
        this.getSystems?.()?.flight?.isPlayerFlying?.() !== true) {
      const position = playerTransform?.position;
      const playerMoved = !position
        || Math.abs(position.x - seek.playerX) > 1
        || Math.abs(position.y - seek.playerY) > 1;
      if (playerMoved) {
        seek.active = false;
        const seekCamera = world.camera || world.cameraInstance;
        if (seekCamera) {
          seekCamera.externalControl = false;
          seekCamera.beginSmoothFollow?.(0.12);
        }
        minimap.clearSeek?.();
      }
    }

    this._updateTaskMarkers(minimap, player);

    // 任务点引导闪光：与小地图同一份任务投影，喂给世界粒子信标。
    // 过滤键必须是"当前场景 id"（与 mapTarget.sceneId 同一命名空间，如 S01）；
    // region.id 是世界区域（如 mainland），比场景大，不能混用。
    const beacon = this.getContext()?.presentation?.taskMarkerBeacon || world.taskMarkerBeacon || null;
    if (beacon) beacon.setMarkers?.(this._taskMarkers, world.currentSceneId || '');

    if (!this._enemyMarkers || this._shouldUpdate('minimap')) {
      // 标记对象原地复用（零分配）：位置/关系/将领逐字段刷新，数量变化裁剪数组尾部。
      const markers = this._enemyMarkers || [];
      let count = 0;
      const playerEntity = this.getPlayer();
      const legionId = this.getSystems()?.companionSquad?.getArmyId?.() || null;
      for (const entity of entityArray(this.getEntities())) {
        if (entity?.type !== 'enemy' || entity.isDead || entity.isDying) continue;
        const transform = entity.getComponent?.('transform');
        if (!transform) continue;
        const marker = markers[count] || (markers[count] = { x: 0, y: 0, relation: 'hostile', general: false, entity: null });
        marker.x = transform.position.x;
        marker.y = transform.position.y;
        marker.entity = entity;
        marker.relation = resolveMarkerRelation(entity, playerEntity, legionId);
        marker.general = isGeneralEntity(entity);
        count++;
      }
      markers.length = count;
      this._enemyMarkers = markers;
    }
    minimap.setEnemyMarkers?.(this._enemyMarkers);

    const camera = world.camera || world.cameraInstance;
    if (typeof camera?.getViewBounds === 'function') {
      minimap.setViewBounds?.(camera.getViewBounds());
    }
    minimap.update?.(dt);
  }

  update(dt = 0) {
    this.updateCooldowns();
    this.updateDialogue(dt);
    this.updatePanels(dt);
    this.updateMinimap(dt);
    this.getEntitySelection?.()?.update?.(dt);
  }
}

export default SceneHudUpdater;
