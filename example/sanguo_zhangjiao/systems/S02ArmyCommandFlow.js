/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { projectArmyInfo, resolveSkirmishMode, resolveAmbushCapacity } from '../../../src/systems/ArmyProject.js';
import { getArmyCommandDefinition, resolveArmyCommandHint } from '../../../src/systems/ArmyCommandCatalog.js';

/**
 * S02ArmyCommandFlow - 军团战略军令下达与行军/扎营/伏击子模块（B3-13 从 S02ArmyRescueFlow 抽出）。
 *
 * 覆盖：军令下发（军令名称/提示口径继续读 ArmyCommandCatalog）、伏击结算、游斗姿态、待选目标指令处理、
 * 行军与扎营、扎营选址确认/取消包装、军团实体质心与投影辅助。
 * 军团/军令状态仍归 S02ArmyRescueCoordinator 宿主：本类通过 `host` 引用读写原字段与方法，
 * 原类保留同名薄委托以兼容既有调用方与测试。
 */
export class S02ArmyCommandFlow {
  /** @param {S02ArmyRescueCoordinator} host 原协调器宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * 军团军令（战略层，模块 15：一级 4 项 出征（二级六项）/ 驻守 / 运输 / 扎营）：
   * - 出征→行军：进入右键选点（军团移动到该点驻守，复用 startMarch）；
   * - 出征→攻击/攻城/围城/劫掠：打开大地图进入目标点选（下一次点目标即下达 unit.order）；
   * - 出征→伏兵：就地隐蔽（场景内按树木容量藏兵，复用 _issueAmbush）；
   * - 驻守：军团名册切 hold（原地驻守、警戒圈接战）；
   * - 运输：打开军团面板「营地」页做营地运输调度；
   * - 扎营：营地选址（复用 enterCampSiteSelection）。
   * 造车/购马/造箭塔/征兵/训练骑兵已迁入营地面板政令页（CampBuildPanel）。
   */
  _issueArmyCommand(armyId, key) {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system || null;
    if (!system || !armyId) return { ok: false };
    // 中文名 / 目标点选方式 / 屏显提示统一取自军令目录单一配置（ArmyCommandCatalog）
    const definition = getArmyCommandDefinition(key);
    const label = definition?.label || key;
    if (key === 'transport') {
      // 运输军令接入营地运输调度：打开军团面板「营地」页，可在任意场景使用
      // 一键调度 / 自动运输路线 / 紧急调拨，把资源调往目标营地（蓝图升级缺口）。
      const panel = scene.context?.ui?.legionPanel;
      if (panel?.openTab) {
        panel.openTab('camps');
        scene._showScreenTip?.(resolveArmyCommandHint('transport'), { title: '军团军令' });
        return { ok: true, tab: 'camps', transport: 'campSchedule' };
      }
      scene._showScreenTip?.('运输调度面板不可用。', { title: '军团军令' });
      return { ok: false, code: 'transportUnavailable' };
    }
    if (key === 'defend') {
      const squad = scene.companionSquadSystem;
      if (squad?.setStance) {
        const switched = squad.setStance('hold');
        if (switched?.ok === false) {
          scene._showScreenTip?.(
            switched.code === 'moraleLocked' ? '士气过低，暂无法下达该指令。' : '军团指令未能下达。',
            { title: '军团军令' }
          );
          return { ok: false, code: switched.code || 'rejected' };
        }
      } else {
        system.applyStanceToArmy(armyId, 'hold');
      }
      host._skirmishActive = false;
      scene._showScreenTip?.(`军团军令：${label}`, { title: '军团军令' });
      return { ok: true, stance: 'hold' };
    }
    if (key === 'ambush') return host._issueAmbush(armyId);
    if (definition?.targeting === 'crosshair') {
      host._pendingCommand = { key, armyId };
      scene._showScreenTip?.(resolveArmyCommandHint(key), { title: '军团军令' });
      return { ok: true };
    }
    if (definition?.targeting === 'marker') {
      const panel = scene.worldMapPanel;
      if (panel?.beginTargetOrder) {
        // 先 open（open 会重置待选状态）再武装目标点选令
        panel.open?.();
        panel.beginTargetOrder({ unitId: armyId, order: key, label });
        scene._showScreenTip?.(resolveArmyCommandHint(key), { title: '军团军令' });
        return { ok: true, targetRequired: true };
      }
      scene._showScreenTip?.('当前无法打开大地图选择目标。', { title: '军团军令' });
      return { ok: false, code: 'worldMapUnavailable' };
    }
    if (key === 'camp') {
      // 扎营门控（2026-12-05 用户裁定：第一场战斗后才允许扎营）——面板按钮已置灰，
      // 此处兜底（大地图指令环/其它入口同守）：起事确认（s02RevoltConfirmed）前拒绝。
      if (host._storyFact('s02RevoltConfirmed') !== true) {
        scene._showScreenTip?.('尚未起事，还无处安营扎寨。', { title: '军团' });
        return { ok: false, code: 'campLocked' };
      }
      // 2026-12-11 营地选址：军团指令 camp 按钮不再直接按质心施工，改走选址模式
      // （外形/尺寸 + 虚线 ghost + 水源约束 + 面板确认）——与令旗交互同一入口。
      return host.enterCampSiteSelection({ source: 'command' });
    }
    return { ok: false, code: 'unknownCommand' };
  }

  /**
   * 伏兵（2026-12-10 用户裁定）：所有场景可用；容量按场景树木计数（1 棵树藏 10 人），
   * 容量内的就近兵力进入埋伏（隐藏、不被索敌，AOE/受击仍可伤害），超出容量的兵力
   * 保持可见（assault 接敌）。伏兵只是隐藏部分兵力——敌人探查到的兵力随之减少。
   */
  _issueAmbush(armyId) {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system || null;
    if (!system) return { ok: false, code: 'armyCommandUnavailable' };
    const trees = host._countSceneTrees();
    const capacity = resolveAmbushCapacity(trees);
    const entities = host._armyEntities(armyId);
    if (!entities.length) {
      scene._showScreenTip?.('伏兵未能展开：军团当前无可调度的兵马。', { title: '伏兵' });
      return { ok: false, code: 'noUnits' };
    }
    if (capacity <= 0) {
      scene._showScreenTip?.('附近没有可藏身的草木，伏兵无法展开。', { title: '伏兵' });
      return { ok: false, code: 'ambushCapacityZero', trees };
    }
    host._skirmishActive = false;
    const anchor = host._armyCentroid(armyId) || { x: 0, y: 0 };
    const ordered = entities
      .map(entity => ({
        entity,
        distance: Math.hypot(
          (entity.getComponent?.('transform')?.position?.x || 0) - anchor.x,
          (entity.getComponent?.('transform')?.position?.y || 0) - anchor.y
        )
      }))
      .sort((a, b) => a.distance - b.distance)
      .map(row => row.entity);
    let hidden = 0;
    for (const entity of ordered) {
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      if (hidden < capacity) {
        const transform = entity.getComponent?.('transform');
        command.stance = 'ambush';
        command.post = transform ? { x: transform.position.x, y: transform.position.y } : null;
        command.goal = null;
        hidden += 1;
      } else {
        command.stance = 'assault';
        command.goal = null;
        command.post = null;
      }
    }
    scene._showScreenTip?.(
      `全军伏兵：树木 ${trees} 棵，藏起 ${hidden} 人；其余兵力保持可见、照常接敌。`,
      { title: '伏兵' }
    );
    return { ok: true, trees, capacity, hidden };
  }

  /**
   * 缠斗：读取我方总兵力与当前战役敌方存活兵力，按 1.3 / 0.8 分界选姿态。
   * 敌方兵力取 BattlefieldRuntime 快照（factions.*.alive）；非战斗场景读不到时按「兵力相当」稳住。
   */
  _applySkirmishStance(armyId) {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system || null;
    const info = host._projectArmyInfo(armyId);
    const friendly = Math.max(0, Number(info?.alive) || 0);
    let enemy = 0;
    try {
      const snapshot = scene.context?.services?.battleRuntime?.battlefieldRuntime?.getSnapshot?.() || null;
      const factions = snapshot?.factions || {};
      const playerFaction = scene.s03s14BattleCoordinator?.getSessionState?.()?.playerFactionId
        || (scene.playerEntity?.factionId === 'han_government' ? 'han_government' : 'yellow_turban');
      for (const [factionId, value] of Object.entries(factions)) {
        if (factionId !== playerFaction) enemy += Math.max(0, Number(value?.alive) || 0);
      }
    } catch (error) {
      enemy = 0;
    }
    const decision = resolveSkirmishMode({ friendly, enemy });
    // hold = 双方兵力在分界之间：保持当前姿态，不做切换（用户裁定）
    if (decision.mode !== 'hold') {
      const squad = scene.companionSquadSystem;
      if (squad?.setStance) squad.setStance(decision.stance);
      else system?.applyStanceToArmy?.(armyId, decision.stance);
    }
    host._skirmishLastMode = decision.mode;
    host._skirmishNextAt = (scene.simulationClock?.now?.() || performance.now()) + 5000;
    return decision;
  }

  /** 缠斗复评（update 每帧调用；仅战斗中且指令仍生效时每 5 秒一次）。 */
  _tickSkirmish() {
    const host = this.host;
    if (host._skirmishActive !== true) return;
    const now = host.scene.simulationClock?.now?.() || performance.now();
    if (now < (Number(host._skirmishNextAt) || 0)) return;
    const armyId = host._playerArmyId();
    if (!armyId) return;
    host._applySkirmishStance(armyId);
  }

  /**
   * 待选目标指令：右键点地面 → 军团行军驻守（module 15 后仅剩 'move'；箭塔归营地政令选址）。
   * 由 AFTER_SCENE 帧钩子驱动（输入清帧前）——update 的旧时机在 updateAfterBase
   * （清帧后），mouse.clicked 恒为 false，右键确认从未生效。UI 消费过的点击
   * （markMouseClickHandled 置 clicked=false）在此自然跳过。
   */
  _handlePendingCommand() {
    const host = this.host;
    const pending = host._pendingCommand;
    if (!pending) return;
    const scene = host.scene;
    const input = scene.inputManager;
    if (!input?.isMouseClicked?.() || input.getMouseButton?.() !== 2 || input.isMouseClickHandled?.()) return;
    const screen = input.getMousePosition?.();
    const world = scene.camera?.screenToWorld
      ? scene.camera.screenToWorld(screen.x, screen.y)
      : screen;
    input.markMouseClickHandled?.();
    host._pendingCommand = null;
    host._orderArmyMove(pending.armyId, world);
  }

  /** 军团移动下令：委托 ArmyCommandSystem.startMarch——与大地图 unit.order 移动同一条行军
   *  原语（阵型偏移目标 + hold 到点驻守；搬运/施工中的单位不脱队）。 */
  _orderArmyMove(armyId, worldPos) {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system || null;
    const goal = { x: Number(worldPos?.x), y: Number(worldPos?.y) };
    if (!system || !Number.isFinite(goal.x) || !Number.isFinite(goal.y)) {
      return { ok: false, code: 'noArmy' };
    }
    const result = system.startMarch({ armyId, waypoints: [goal] });
    if (result?.ok !== true) return { ok: false, code: result?.code || 'noArmy' };
    scene._showScreenTip?.('军团移动：前往指定地点驻守。', { title: '军团' });
    return { ok: true, count: result.count };
  }

  /** 军团实体：squadMember.armyId = 军团 id 命中（一张名册：玩家士兵统一军团 id；存活过滤）。 */
  _armyEntities(armyId) {
    const host = this.host;
    const entities = host.scene.entityStore?.all || [];
    return entities.filter(entity => {
      const member = entity?.getComponent?.('squadMember');
      if (!member || member.armyId !== armyId) return false;
      // 当前由玩家操控的武将只接受玩家输入，不接受军团群体指令。
      if (entity === host.scene.playerEntity) return false;
      return entity.isDead !== true && entity.isDying !== true;
    });
  }

  /** 世界坐标 → 场景局部坐标（减去当前场景的块偏移）。 */
  _worldToSceneLocal(point) {
    const host = this.host;
    const offset = host.scene._worldLoadResult?.worldIndex?.getOffset?.(host.scene.currentSceneId) || { x: 0, y: 0 };
    return { x: Number(point?.x) - (offset.x || 0), y: Number(point?.y) - (offset.y || 0) };
  }

  /** 军团质心（扎营落点；无实体时回退玩家位置）。 */
  _armyCentroid(armyId) {
    const host = this.host;
    const entities = host._armyEntities(armyId);
    if (!entities.length) {
      const position = host.scene.playerEntity?.getComponent?.('transform')?.position;
      return position ? { x: position.x, y: position.y } : null;
    }
    let x = 0;
    let y = 0;
    for (const entity of entities) {
      const position = entity.getComponent?.('transform')?.position;
      if (!position) continue;
      x += Number(position.x) || 0;
      y += Number(position.y) || 0;
    }
    return { x: x / entities.length, y: y / entities.length };
  }

  /**
   * 军团剧情行军（army.march）：沿路径点行军入画，到点停。
   * 路线来源二选一：显式 waypoints（场景局部坐标，一次性剧情覆盖）优先；
   * 否则按 routeId 查场景剧情路径库（scene._scenePathMap，场景 JSON 顶层 paths，
   * 已投影世界坐标）。抵达终点后 fire armyMarchArrived 剧情事件（prologue 等
   * 后续链由触发器数据接管）。
   * @param {{armyId?: string, routeId?: string, waypoints?: Array<{x:number,y:number}>}} params
   */
  marchArmy({ armyId = '', routeId = '', waypoints = [] } = {}) {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system;
    if (!system?.startMarch) return { ok: false, code: 'armyCommandUnavailable' };
    // 同帧竞态防护：触发器序列里 spawnPlacements 与 army.march 同帧先后执行，
    // 编组注册（SceneArmyCommandFlow.syncUnits）原本要等下一帧扫描——此时 startMarch
    // 会因 units 为空返回 noUnits 且步骤抛错，armyMarchArrived 永不触发（任务卡死）。
    // spawn 全程同步（实体已在 entityStore），此处先补一次注册再起行军，确定性消除竞态。
    scene.armyCommandFlow?.syncUnits?.();
    // V3 归属过滤：syncUnits 只登记玩家军（owner!=='player' 的编制被跳过），
    // 剧情行军目标可能是张角信众这类非玩家编制——按行军 armyId 定向补注册
    //（spawn 全程同步，实体已在 entityStore）。亲卫口径不受影响：团队框走
    // companion 流，亲卫计数按 armyId 白名单判定，不经 system.units。
    if (armyId) {
      const armies = scene.gameLoader?.registries?.armies;
      const owner = armies?.get?.(armyId)?.owner;
      if (typeof owner === 'string' && owner !== 'player') {
        for (const entity of scene.entityStore?.all || []) {
          const member = entity?.getComponent?.('squadMember');
          if (member?.armyId !== armyId) continue;
          system.registerUnit(entity, member);
        }
      }
    }
    // routeId 路线未收集时补一次（spawn 同帧调用确定性；帧管线有守卫不重复收集）
    if (waypoints?.length === 0 && routeId && !scene._scenePathsCollected) {
      scene._collectScenePaths?.();
    }
    const pathPoints = (waypoints?.length === 0 && routeId)
      ? scene._scenePathMap?.get(routeId)?.points || null
      : null;
    if (waypoints?.length === 0 && routeId && !pathPoints) {
      return { ok: false, code: 'unknownRoute', routeId };
    }
    const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
    // 显式 waypoints 为场景局部坐标需加 offset；routeId 路径点已是世界坐标直接用
    const worldWaypoints = (pathPoints || (Array.isArray(waypoints) ? waypoints : []))
      .filter(point => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.y)))
      .map(point => ({ x: Number(point.x) + (pathPoints ? 0 : (offset.x || 0)), y: Number(point.y) + (pathPoints ? 0 : (offset.y || 0)) }));
    const result = system.startMarch({ armyId, waypoints: worldWaypoints });
    // 一张名册：玩家军模板的士兵统一军团 id——按模板 id 找不到单位时落到军团 id
    // （剧情行军目标传模板 id，信众队列队入村，抵达后按名册档位归队）。
    let marchArmyId = armyId;
    let marchResult = result;
    const legionId = host._playerArmyId();
    if (!result.ok && result.code === 'noUnits' && armyId && legionId && armyId !== legionId) {
      const owner = scene.gameLoader?.registries?.armies?.get?.(armyId)?.owner;
      if (owner == null || owner === 'player') {
        marchArmyId = legionId;
        marchResult = system.startMarch({ armyId: marchArmyId, waypoints: worldWaypoints });
      }
    }
    if (marchResult.ok) {
      system.onMarchComplete = payload => {
        // 落位驻守：剧情军团（owner!=='player'）行军抵达后全军原地站桩
        //（hold + post=当前位置），消除落位后持续跟随武将的乱跑；玩家亲卫军
        // 保持 escort 跟随语义不变。遇敌自动接战（hold 警戒圈）。
        try {
          const armies = scene.gameLoader?.registries?.armies;
          const owner = armies?.get?.(payload?.armyId || armyId)?.owner;
          if (typeof owner === 'string' && owner !== 'player') {
            for (const entity of scene.entityStore?.all || []) {
              const member = entity?.getComponent?.('squadMember');
              if (member?.armyId !== (payload?.armyId || armyId)) continue;
              const command = entity?.getComponent?.('commandState');
              if (!command) continue;
              const transform = entity?.getComponent?.('transform');
              command.stance = 'hold';
              if (transform?.position) command.post = { x: transform.position.x, y: transform.position.y };
              command.goal = null;
            }
          }
        } catch (error) {
          console.warn('[S02ArmyRescueCoordinator] march settle hold failed', error?.message || error);
        }
        try {
          // 事件 armyId 保持剧情请求的原军 id（companion 回退不影响触发器/任务订阅）
          scene.gameLoader?.triggerSystem?.fire?.('armyMarchArrived', {
            armyId: payload?.armyId === marchArmyId ? armyId : (payload?.armyId || armyId)
          });
        } catch (error) {
          console.warn('[S02ArmyRescueCoordinator] armyMarchArrived fire failed', error?.message || error);
        }
      };
    }
    return marchResult;
  }

  /**
   * 军团扎营（army.camp）：全军切原地防守 → 环绕营地倒计时施工 →
   * 完成后 fire armyCampLaid 剧情事件（装饰生成/事实提交/围剿预警由触发器数据接管）。
   * @param {{x?: number, y?: number}} [params] - 营地坐标（场景局部，缺省玩家脚下）
   */
  campArmy({ x = null, y = null } = {}) {
    const host = this.host;
    const scene = host.scene;
    const system = scene.armyCommandFlow?.system;
    if (!system?.startConstruction) return { ok: false, code: 'armyCommandUnavailable' };
    if (host._campActive) return { ok: true, idempotent: true };
    // 扎营 = 全军施工：加入线招募的荒村黄巾八十归属张角，不在玩家军登记范围内——
    // 不补登记则施工单位只剩起事战后的信众残部（通常已全灭）→ noUnits，扎营永不落成
    host._registerStoryArmy('army.s02.yellow80');
    const units = [...system.units.values()]
      .map(unit => unit.entity)
      .filter(entity => entity && entity.isDead !== true && entity.isDying !== true);
    if (!units.length) return { ok: false, code: 'noUnits' };
    let pos = null;
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
      const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
      pos = { x: Number(x) + (offset.x || 0), y: Number(y) + (offset.y || 0) };
    } else {
      const transform = scene.playerEntity?.getComponent?.('transform');
      pos = transform ? { x: transform.position.x, y: transform.position.y } : { x: 0, y: 0 };
    }
    // 扎营 = 原地防守语义：全军切 hold、驻点记营地中心（剧情直改命令状态，不借玩家选择槽）
    for (const entity of units) {
      const command = entity.getComponent?.('commandState');
      if (!command) continue;
      command.stance = 'hold';
      command.post = { x: pos.x, y: pos.y };
      command.goal = null;
    }
    host._campActive = true;
    const result = system.startConstruction('camp', pos, units);
    if (!result.ok) {
      host._campActive = false;
      return result;
    }
    system.onConstructionComplete = (commandKey, builtPos, def) => {
      if (commandKey === 'tower') {
        // 箭塔建成：注册运行态（自动射击）——塔是逻辑工程物（无实体），造型由
        // SceneArmyCommandFlow._drawConstructions 自绘，射击由 system.updateTowers 推进
        const tower = system.registerTower?.(builtPos, def);
        if (tower) {
          scene._showScreenTip?.('箭塔落成：塔上弓手自动警戒射击。', { title: '军团' });
        }
        return;
      }
      if (commandKey !== 'camp') return;
      host._campActive = false;
      // 营地落成编排（M1 泛化）：粮账登记 → 分批立起营寨建筑（含 S01 同款三件套）→
      // fire armyCampLaid 剧情事件。装饰生成/事实提交/围剿预警由触发器数据接管。
      host.campFoundation.handleCampCompleted(builtPos);
      // 落成后 storyState.s02Camp.site 已写入，按持久化营址再对齐一次组级偏移
      // （幂等；与 _confirmCampSite 的显式注册同值，防中途重载后偏移丢失）。
      host._applyCampSiteOffset();
      return;
    };
    return { ok: true, count: units.length, pos };
  }

  /**
   * 营地选址（2026-12-11，扎营双入口统一：令旗交互 s02.camp.select / 军团指令 camp）：
   * 选外形与尺寸 → 虚线半透明 ghost 跟随鼠标 → 左键钉住营心 → 面板「确认扎营」
   * → campArmy(选中点)。合法性由 CampFoundationFlow 校验：营缘近水源
   * （semanticRole water：村中水井/村南小溪，waterNearRadius 120px）且不入阻挡。
   */
  enterCampSiteSelection({ source = 'command' } = {}) {
    const host = this.host;
    const scene = host.scene;
    if (host._storyFact('s02RevoltConfirmed') !== true) {
      scene._showScreenTip?.('尚未起事，还无处安营扎寨。', { title: '军团' });
      return { ok: false, code: 'campLocked' };
    }
    if (host.campFoundation.isCampReady() === true) {
      scene._showScreenTip?.('营地已经立起，无需再扎。', { title: '扎营' });
      return { ok: true, status: 'blocked', code: 'campAlreadyLaid' };
    }
    // 已在营地选址中：重复按令旗/任务标记不应判失败（触发器会记 buildModeBusy 失败日志），
    // 直接重开面板并提示继续选址。
    if (host.campFoundation.buildMode?.kind === 'camp-site') {
      scene.context?.ui?.campSite?.open?.();
      scene._showScreenTip?.('已在扎营选址中：左键点地面确定位置后，再选营门方位即扎营。', { title: '扎营选址' });
      return { ok: true, status: 'blocked', code: 'campSiteSelecting' };
    }
    if (host.campFoundation.buildMode) {
      scene._showScreenTip?.('当前有其他建造操作进行中，先完成或取消再扎营。', { title: '扎营' });
      return { ok: true, status: 'blocked', code: 'buildModeBusy' };
    }
    const start = host.campFoundation.startCampSiteSelection({ source });
    if (start?.ok !== true) {
      if (start?.code === 'campAlreadyLaid') return { ok: true, status: 'blocked', code: 'campAlreadyLaid' };
      if (start?.code === 'campShapesUnavailable') return start;
      scene._showScreenTip?.('当前有其他建造操作进行中。', { title: '扎营' });
      return start;
    }
    scene.context?.ui?.campSite?.open?.();
    scene._showScreenTip?.(
      '扎营第 1 步：在下方弹窗选营型与小中大（地面虚影实时预览），左键点地面确定位置；随后选择营门方位即直接扎营。',
      { title: '扎营选址' }
    );
    return { ok: true };
  }

  /** 选址面板「确认扎营」：世界落点 → 场景局部归一 → campArmy（契约同 army.camp 传参）。 */
  _confirmCampSite() {
    const host = this.host;
    const scene = host.scene;
    const result = host.campFoundation.confirmCampSite();
    if (result?.ok !== true || !result.world) {
      if (result?.status === 'blocked') {
        // 多步骤弹窗兜底：若落地受阻但仍在选址中，退回第 1 个弹窗让玩家重选位置，而不是关掉弹窗卡住流程
        if (host.campFoundation.buildMode?.kind === 'camp-site') {
          host.campFoundation.setCampSiteDraft?.({ backToParams: true });
          scene.context?.ui?.campSite?.open?.();
        } else {
          scene.context?.ui?.campSite?.close?.();
        }
      }
      return result;
    }
    scene.context?.ui?.campSite?.close?.();
    const local = host._worldToSceneLocal(result.world);
    const campResult = host.campArmy(local);
    if (campResult?.ok === true) {
      // 选址偏移先于施工落成注册（batch/触发器/流式 spawn 按 placement.group 统一平移）：
      // 显式传选定营址——storyState.s02Camp.site 要等施工完成 handleCampCompleted 才落库，
      // 旧调用读到空 site 会把偏移清空，建筑群按原锚点立起，与选址栅栏圈分裂成两块。
      host._applyCampSiteOffset({ world: { x: result.world.x, y: result.world.y } });
      scene._showScreenTip?.('全军开拔，前往选定营址：立栅、布哨、埋锅。', { title: '扎营' });
    } else if (campResult?.code === 'noUnits') {
      scene._showScreenTip?.('扎营失败：军团当前无可调度的兵马。', { title: '军团' });
    }
    return campResult;
  }

  /** 选址面板「取消」/关闭按钮：退出选址模式并收面板，不落任何事实。 */
  _cancelCampSite() {
    const host = this.host;
    host.campFoundation.cancelCampSite();
    host.scene.context?.ui?.campSite?.close?.();
    return { ok: true };
  }

  /** 场景内可藏身物体（树木等）计数：扫当前场景切片对象（swayTree 树木）与树名实体。 */
  _countSceneTrees() {
    const host = this.host;
    const scene = host.scene;
    let count = 0;
    const terrains = Array.isArray(scene._terrains)
      ? scene._terrains
      : (scene._terrains instanceof Map ? [...scene._terrains.values()] : []);
    if (scene.terrain && !terrains.includes(scene.terrain)) terrains.push(scene.terrain);
    for (const terrain of terrains) {
      const layers = terrain?._sceneDataRaw?.layers || [];
      for (const layer of layers) {
        for (const obj of layer?.objects || []) {
          if (obj?.sway?.preset === 'swayTree' || /tree/i.test(String(obj?.id || '') + String(obj?.name || ''))) {
            count += 1;
          }
        }
      }
    }
    return count;
  }

  /**
   * 军团信息投影（详情面板数据源）：聚合口径收敛到 ArmyProject 共享投影——
   * 兵力构成（army 定义 + 兵种名册）+ 总兵力（在册 + 后备）+ 可统兵（(统率+官职)×50）
   * + 同屏/后备 + 当前状态 + 主将中文名 + 战略指令五按钮（进攻/防守/运输/移动/扎营）。
   */
  _projectArmyInfo(armyId) {
    const host = this.host;
    const scene = host.scene;
    return projectArmyInfo(armyId, {
      registries: scene.gameLoader?.registries || null,
      entityStore: scene.entityStore || null,
      armyCommandSystem: scene.armyCommandFlow?.system || null,
      armyOrderSystem: scene.armyOrderSystem || null,
      resolveCommanderState: scene.resolveArmyCommanderState || null,
      companionSquadSystem: scene.companionSquadSystem || null,
      playerName: scene.playerEntity?.name || null
    });
  }
}
