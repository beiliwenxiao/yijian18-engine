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

import { SceneFlowCoordinator } from '../../../src/core/scene/SceneFlowCoordinator.js';
import { FramePhase } from '../../../src/core/scene/GameSceneRuntime.js';
import { normalizeBattleScale } from '../../../src/systems/BattleScale.js';
import { isPoolExhausted, planRefill, recordPoolDeaths } from '../../../src/systems/BattlePoolReserve.js';
import { CityStateSummaryPanel } from '../../../src/ui/CityStateSummaryPanel.js';
import { SupplyStatusBar } from '../../../src/ui/SupplyStatusBar.js';

export const CITY_SCENE_ID = 'S09';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

/**
 * 广宗攻城战规模（粮道三期）：守城官兵 3000（总池）/ 同屏上限 2000，
 * 与 S02 围剿、S13 精山共用同一套 pool/screen 归一与 BattlePoolReserve 补员算法。
 */
const ASSAULT_SCALE = normalizeBattleScale({ pool: 3000, screen: 2000 });
const ASSAULT = {
  total: ASSAULT_SCALE.pool,
  screenCap: ASSAULT_SCALE.screen,
  soldierId: 'enemy.s03_han_soldier',
  faction: 'han_government',
  bossThreshold: 1500,
  bossId: 'S09-garrison-boss',
  guardPrefix: 'S09-garrison-boss-guard',
  entries: [
    { x: 430, y: 420 },
    { x: 640, y: 300 },
    { x: 820, y: 520 },
    { x: 950, y: 300 },
    { x: 520, y: 180 },
    { x: 760, y: 170 }
  ]
};

/**
 * S09 城市流程协调器。采粮政策仅在
 * GatheringSystem 的既有 prepare/commit/rollback 事务中投影 Story/City 结果，
 * coordinator 自身只持有可快照恢复的操作幂等记录。
 * （饥民争斗事件已于 S01/S02 剧情修订中整体移除，相关处理随之清退。）
 */
const methods = {
  _submit(definitionId, payload = {}) {
    const gateway = this.sceneRuntime?.commandGateway;
    const actorRef = this.playerEntity?.id;
    if (!gateway || !actorRef) return Promise.resolve({ ok: false, code: 'commandGatewayUnavailable' });
    this._s09CommandSequence = (this._s09CommandSequence || 0) + 1;
    return gateway.execute({
      intentType: 'state.transaction', actorRef,
      operationId: `story:${definitionId}:${this._s09CommandSequence}`,
      payload: { definitionId, ...payload }
    });
  },

  async acceptEnlistment() {
    const result = await methods._submit.call(this, 'story.s09.enlist');
    if (result.ok) this._showScreenTip('你已加入黄巾。前往战士、弓手或军师旗帜确认职业。');
    return result.ok === true;
  },

  advanceGameDay(days = 1) {
    const currentDay = this.timeSystem?.advanceDays?.(Math.max(1, Math.floor(Number(days) || 1)));
    if (!currentDay) return false;
    void this._onGameDayChanged(currentDay);
    return currentDay;
  }
};

export class S09RefugeeCoordinator extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, methods, { name: 'S09RefugeeCoordinator' });
    this._unauthorizedHarvestOperations = new Set();
    // 广宗攻城战（粮道三期）：3000 守军状态机挂 AFTER_SCENE 帧钩子；易主在攻占时点翻转（方案 A）
    this._guangzongTaken = false;
    this._guangzongSyncFailed = false;
    /** 亲自介入：绑定后是否已实际抵达 S09（抵达前不算撤离，修复介入竞态）。 */
    this._interventionArrived = false;
    scene.sceneRuntime?.onFramePhase?.(FramePhase.AFTER_SCENE, () => this._updateGuangzongAssault(), 's09GuangzongAssault');
  }

  /** 围城「亲自介入」绑定：胜利（守军耗尽）时由易主流程统一回写；失败走 failIntervention。 */
  bindSiegeIntervention({ unitId = null, nodeId = null } = {}) {
    if (!unitId) return { ok: false, code: 'unitIdRequired' };
    this._siegeIntervention = { unitId, nodeId: nodeId || 'city.s09', settled: false };
    this._interventionArrived = false;
    return { ok: true, ...this._siegeIntervention };
  }

  /** 介入失败（玩家撤离/战败由剧情调用）：恢复围城自动结算。 */
  failSiegeIntervention(reason = 'defeated') {
    const intervention = this._siegeIntervention;
    if (!intervention || intervention.settled) return { ok: false, code: 'noActiveIntervention' };
    intervention.settled = true;
    const result = this.scene.armyOrderFlow?.finishSiegeIntervention?.({
      unitId: intervention.unitId, victory: false
    });
    this._siegeIntervention = null;
    return result || { ok: false, code: 'siegeUnavailable', reason };
  }

  _completeSiegeInterventionVictory() {
    const intervention = this._siegeIntervention;
    if (!intervention || intervention.settled) return null;
    intervention.settled = true;
    const result = this.scene.armyOrderFlow?.finishSiegeIntervention?.({
      unitId: intervention.unitId,
      victory: true
    });
    this._siegeIntervention = null;
    return result;
  }

  /** 攻城状态机（3000 守军 / 同屏上限 2000 / 补员）：起义爆发后自动开始，全歼守军 → 广宗易主。
   *  帧钩子全场景运行，但守军逻辑只在 S09 推进（守军不得乱行动）：
   *  - S09 内：重绑介入、标记抵达、阵亡/灵魂态判介入失败、推进补员与结算；
   *  - 非 S09：仅在「已抵达后离开」时按撤离判介入失败，其余一律跳过。 */
  _updateGuangzongAssault() {
    if (this._guangzongTaken) return;
    const scene = this.scene;
    const inS09 = scene.currentSceneId === 'S09';
    if (!inS09) {
      // 介入竞态修复（2026-12-10）：绑定后尚未抵达 S09 不算撤离；抵达后离开才算。
      if (this._siegeIntervention && this._interventionArrived) {
        this.failSiegeIntervention('leftScene');
      }
      return;
    }
    // 读档后按围城状态恢复绑定（仅在 S09 内做，守军状态机不跨场景跑）。
    if (!this._siegeIntervention) {
      const active = scene.armyOrderFlow?.listSieges?.()
        ?.find?.(siege => siege.nodeId === 'city.s09' && siege.intervened === true);
      if (active?.unitId) this.bindSiegeIntervention({ unitId: active.unitId, nodeId: active.nodeId });
    }
    if (this._siegeIntervention) {
      this._interventionArrived = true;
      if (scene.playerEntity?.isDead === true || scene.playerEntity?.isSoulState === true) {
        this.failSiegeIntervention('defeated');
      }
    }
    const storyState = scene.gameLoader?.blackboard?.get?.('storyState') || {};
    if (storyState.s02RevoltConfirmed !== true) return;
    if (!this._assault) {
      this._assault = {
        total: ASSAULT.total,
        screen: ASSAULT.screenCap,
        reserve: ASSAULT.total - ASSAULT.screenCap,
        defeated: 0,
        lastAlive: 0
      };
      for (let index = 0; index < ASSAULT.screenCap; index += 1) this._spawnGarrison(index);
      return;
    }
    const raid = this._assault;
    const alive = this._countGarrisonAlive();
    if (alive === 0 && raid.defeated === 0 && raid.lastAlive === 0) return;
    if (alive < raid.lastAlive) recordPoolDeaths(raid, raid.lastAlive - alive);
    raid.lastAlive = alive;
    this._maybeSpawnGarrisonBoss(raid);
    if (raid.reserve > 0 && alive < ASSAULT.screenCap) {
      const spawnCount = planRefill(raid, alive);
      for (let index = 0; index < spawnCount; index += 1) this._spawnGarrison(raid.defeated + index);
      raid.lastAlive = alive + spawnCount;
    }
    if (!isPoolExhausted(raid)) return;
    // 3000 守军尽没：必须先经统一换旗口完成行政归属 + 监狱移交，再提交占领事实。
    // 不允许直写 blackboard 造成“城头已变色、监狱仍属旧主”的半成功状态；
    // 失败时保留待结算状态逐帧重试，并只提示一次错误。
    const synced = typeof scene.syncCityFaction === 'function'
      ? scene.syncCityFaction({
        cityId: 'city.s09_guangzong_camp',
        factionId: 'yellow_turban',
        byUnitId: this._siegeIntervention?.unitId || null
      })
      : { ok: false, code: 'cityFactionSyncUnavailable' };
    if (synced?.ok !== true) {
      if (!this._guangzongSyncFailed) {
        this._guangzongSyncFailed = true;
        const code = synced?.code || 'cityFactionSyncFailed';
        console.error('[S09RefugeeFlow] 广宗换旗/监狱移交失败，占领事实暂不提交:', code, synced);
        scene._showScreenTip?.(
          `广宗守军已覆灭，但城市归属与监狱移交未完成（${code}）。请检查城市状态；系统会自动重试。`,
          { title: '广宗占领结算失败' }
        );
      }
      return;
    }
    this._guangzongSyncFailed = false;
    this._guangzongTaken = true;
    this._completeSiegeInterventionVictory();
    scene.foodLedgerSystem?.registerCamp?.({
      campId: 'granary.guangzong',
      ownerFactionId: 'yellow_turban'
    });
    void methods._submit.call(this, 'story.s09.guangzongTaken');
    scene.floatingTextManager?.addText?.(
      Number(scene.playerEntity?.getComponent?.('transform')?.position?.x) || 600,
      Number(scene.playerEntity?.getComponent?.('transform')?.position?.y) || 400,
      '广宗易主！城头易帜',
      '#f6e7a8'
    );
  }

  _countGarrisonAlive() {
    let alive = 0;
    for (const entity of this.scene.entityStore?.enemies || []) {
      if (!String(entity?.placementId || '').startsWith('S09-garrison')) continue;
      const stats = entity.getComponent?.('stats');
      const isAlive = entity.isDead !== true
        && (typeof stats?.isAlive === 'function' ? stats.isAlive() !== false : (Number(stats?.hp) || 1) > 0);
      if (isAlive) alive += 1;
    }
    return alive;
  }

  _spawnGarrison(index) {
    const scene = this.scene;
    const definition = scene.gameLoader?.getRegistry?.('enemies')?.get?.(ASSAULT.soldierId);
    if (!definition || typeof scene.entityFactory?.createEnemy !== 'function') return null;
    const entry = ASSAULT.entries[index % ASSAULT.entries.length];
    const jitter = (index % 7) * 14;
    const entity = scene.entityFactory.createEnemy({
      ...JSON.parse(JSON.stringify(definition)),
      id: `S09-garrison-r${index + 1}`,
      contentId: definition.id,
      templateId: definition.templateId || definition.id,
      position: { x: entry.x + jitter, y: entry.y + jitter },
      faction: ASSAULT.faction
    });
    if (!entity) return null;
    entity.placementId = 'S09-garrison';
    entity.faction = ASSAULT.faction;
    // 守军不得乱行动（2026-12-10）：锚定出生点、限制追击半径——超出即放弃目标回家。
    entity.spawnAnchor = { x: entry.x + jitter, y: entry.y + jitter };
    entity.aiProfile = { ...(entity.aiProfile || {}), pursuitRange: 320 };
    if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(entity);
    else scene.entityStore?.add?.(entity);
    scene.aiSystem?.activateAI?.(entity, entity.aiType || 'aggressive');
    return entity;
  }

  /** 守将登场（击破过半）：官军将领登城督战，带 8 护兵环形压阵（S02 傅燮同款模式）。 */
  _maybeSpawnGarrisonBoss(raid) {
    if (raid.bossSpawned || raid.defeated < ASSAULT.bossThreshold) return;
    raid.bossSpawned = true;
    this._spawnGarrisonBoss();
    this._tip('广宗守将登城督战——斩将，则守军胆寒！', '守将登场');
  }

  _spawnGarrisonBoss() {
    const scene = this.scene;
    const definition = scene.gameLoader?.getRegistry?.('enemies')?.get?.('enemy.s02_lu_commander');
    if (!definition || typeof scene.entityFactory?.createEnemy !== 'function') return null;
    const position = { x: 690, y: 350 };
    const boss = scene.entityFactory.createEnemy({
      ...JSON.parse(JSON.stringify(definition)),
      id: ASSAULT.bossId,
      contentId: definition.id,
      templateId: definition.templateId || definition.id,
      position,
      faction: ASSAULT.faction
    });
    if (boss) {
      boss.placementId = ASSAULT.bossId;
      boss.faction = ASSAULT.faction;
      boss.spawnAnchor = { x: position.x, y: position.y };
      boss.aiProfile = { ...(boss.aiProfile || {}), pursuitRange: 360 };
      if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(boss);
      else scene.entityStore?.add?.(boss);
      scene.aiSystem?.activateAI?.(boss, boss.aiType || 'aggressive');
    }
    for (let index = 0; index < 8; index += 1) {
      const guardDefinition = scene.gameLoader?.getRegistry?.('enemies')?.get?.(ASSAULT.soldierId);
      if (!guardDefinition) break;
      const angle = (Math.PI * 2 * index) / 8;
      const guard = scene.entityFactory.createEnemy({
        ...JSON.parse(JSON.stringify(guardDefinition)),
        id: `${ASSAULT.guardPrefix}-${index + 1}`,
        contentId: guardDefinition.id,
        templateId: guardDefinition.templateId || guardDefinition.id,
        position: {
          x: position.x + Math.cos(angle) * 46,
          y: position.y + Math.sin(angle) * 46
        },
        faction: ASSAULT.faction
      });
      if (!guard) continue;
      guard.placementId = `${ASSAULT.guardPrefix}-${index + 1}`;
      guard.faction = ASSAULT.faction;
      const guardX = position.x + Math.cos(angle) * 46;
      const guardY = position.y + Math.sin(angle) * 46;
      guard.spawnAnchor = { x: guardX, y: guardY };
      guard.aiProfile = { ...(guard.aiProfile || {}), pursuitRange: 320 };
      if (typeof scene.entityStore?.addEnemy === 'function') scene.entityStore.addEnemy(guard);
      else scene.entityStore?.add?.(guard);
      scene.aiSystem?.activateAI?.(guard, guard.aiType || 'aggressive');
    }
    return boss;
  }

  _tip(text, title = '战况') {
    this._showScreenTip?.(text, { title });
  }

  _onGameDayChanged(currentDay) {
    const day = Math.max(1, Math.floor(Number(currentDay) || 0));
    if (!day) return Promise.resolve(false);
    return Promise.resolve(this._submit('story.s09.day.advance', { day }))
      .then(result => result?.ok === true);
  }

  _getS09CityContext() {
    const blackboard = this.scene.gameLoader?.blackboard;
    const storyState = blackboard?.get?.('storyState') || null;
    const cityStates = blackboard?.get?.('locationStates');
    const city = Array.isArray(cityStates)
      ? cityStates.find(entry => entry?.id === 'city.s09_guangzong_camp') || null
      : null;
    return blackboard && storyState && city ? { blackboard, storyState, city } : null;
  }

  /** S09 只读城市摘要只投影已提交的 Blackboard 状态，不参与领域写入。 */
  installCitySummaryUI(gameLoader) {
    const scene = this.scene;
    if (!gameLoader?.blackboard) return false;
    const compact = scene.isMobileLayout === true;
    const width = compact ? Math.min(224, scene.logicalWidth - 24) : 270;
    const height = compact ? 112 : 126;
    const panel = new CityStateSummaryPanel({
      x: compact ? 12 : scene.logicalWidth - width - 16,
      y: 12,
      width,
      height,
      compact,
      visible: false,
      zIndex: 45,
      resolveImage: imageId => scene.assetManager?.getAsset?.(imageId) || null
    });
    Object.assign(scene.context.ui, { cityStateSummary: panel });
    scene.cityStateSummaryPanel = panel;
    this.updateCitySummary();
    scene.resourceScope?.track(() => {
      if (scene.context.ui.cityStateSummary === panel) scene.context.ui.cityStateSummary = null;
      if (scene.cityStateSummaryPanel === panel) scene.cityStateSummaryPanel = null;
    });
    return true;
  }

  /**
   * 粮草条 HUD：军团「还剩 N 日」/ 军营「存粮 N」；只读 FoodLedgerSystem，不写领域状态。
   * 与城市摘要并列安装，随场景资源域释放。
   */
  installSupplyStatusUI(gameLoader) {
    const scene = this.scene;
    if (!gameLoader?.blackboard) return false;
    if (scene.supplyStatusBar) return true;
    const compact = scene.isMobileLayout === true;
    const width = compact ? Math.min(224, scene.logicalWidth - 24) : 232;
    const panel = new SupplyStatusBar({
      x: compact ? 12 : scene.logicalWidth - width - 16,
      y: compact ? 132 : 196,
      width,
      height: compact ? 132 : 150,
      compact,
      visible: false,
      zIndex: 46
    });
    Object.assign(scene.context.ui, { warSupply: panel });
    scene.supplyStatusBar = panel;
    this.updateSupplyStatus(gameLoader);
    scene.resourceScope?.track(() => {
      if (scene.context.ui.warSupply === panel) scene.context.ui.warSupply = null;
      if (scene.supplyStatusBar === panel) scene.supplyStatusBar = null;
    });
    return true;
  }

  /** 从粮草账本投影条目；无账本/无条目/场景开关关闭时隐藏。 */
  updateSupplyStatus(gameLoader = this.scene.gameLoader) {
    const scene = this.scene;
    const panel = scene.supplyStatusBar;
    const ledger = scene.foodLedgerSystem || scene.context?.systems?.logistics || null;
    if (!panel || !ledger) {
      panel?.hide?.();
      return false;
    }
    // 场景维度 HUD 开关：场景数据 gameplay.hud.supply === false 时整条隐藏
    // （S01 荒原求生不显示军需框；判定读场景数据，不在代码里写场景名）
    const sceneData = scene._worldLoadSession?.getSceneData?.(scene.currentSceneId)
      || scene._worldLoadSession?.getChunk?.(scene.currentSceneId)?.sceneData
      || null;
    if (sceneData?.gameplay?.hud?.supply === false) {
      panel.hide();
      return false;
    }
    const entries = [];
    for (const army of ledger.armies?.values?.() || []) {
      const query = ledger.queryDays(army.id);
      if (!query?.ok) continue;
      entries.push({
        kind: 'army',
        armyId: army.id,
        name: army.name || army.id,
        days: query.days,
        state: query.state
      });
    }
    for (const camp of ledger.camps?.values?.() || []) {
      const stock = camp?.stock;
      const food = stock && typeof stock === 'object' ? stock.food : stock;
      entries.push({
        kind: 'camp',
        campId: camp.campId,
        name: camp.name || camp.campId,
        stock: Number(food) || 0
      });
    }
    panel.setEntries(entries);
    if (entries.length) panel.show();
    else panel.hide();
    return entries.length > 0;
  }


  updateCitySummary() {
    const scene = this.scene;
    const panel = scene.cityStateSummaryPanel;
    if (!panel) return false;
    if (scene.currentSceneId !== CITY_SCENE_ID) {
      panel.hide();
      return false;
    }
    const context = this._getS09CityContext();
    if (!context) {
      panel.hide();
      return false;
    }
    const adminCity = scene.cityAdministrationService?.getCity?.(context.city.id) || null;
    panel.setSnapshot({
      cityName: context.city.name,
      resources: context.city.resources,
      damageRatio: context.city.damageRatio,
      morale: context.city.morale,
      reputation: context.blackboard.get('reputation'),
      currentDay: scene.timeSystem?.getCurrentDay?.() || context.storyState.currentDay || 1,
      refugeeStatus: '饥民事已在山道了结',
      siegeStatus: adminCity?.siegeStatus || adminCity?.siege?.state || context.city.siegeStatus || null,
      stockDays: adminCity?.stockDays ?? null,
      icons: {
        morale: 's09.ui.morale',
        reputation: 's09.ui.reputation',
        story: 's09.ui.storyChoice'
      }
    });
    panel.show();
    this.updateSupplyStatus();
    return true;
  }

  /** S09 历史采粮政策参与通用 GatheringSystem 的 prepare/commit/rollback 链。 */
  prepareUnauthorizedHarvestSettlement(context = {}) {
    const { operationId, node, owner } = context;
    const scene = this.scene;
    if (scene.currentSceneId !== CITY_SCENE_ID || node?.resourceType !== 'food') return null;
    if (!operationId) return { ok: false, code: 'missingGatheringOperationId' };
    if (this._unauthorizedHarvestOperations.has(operationId)) return { ok: true, idempotent: true };

    const blackboard = scene.gameLoader?.blackboard;
    const permissions = blackboard?.get?.('resourcePermissions') || {};
    if (permissions.S09?.food === true) return null;
    const cityStates = blackboard?.get?.('locationStates');
    const cityIndex = Array.isArray(cityStates)
      ? cityStates.findIndex(city => city?.id === 'city.s09_guangzong_camp')
      : -1;
    if (cityIndex < 0 || !owner?.id) return { ok: false, code: 'missingS09CityState' };
    const cityValidation = scene.gameLoader?.contentValidator?.validate?.(
      cityStates[cityIndex], 'city', `variables.locationStates[${cityIndex}]`
    );
    if (cityValidation && !cityValidation.ok) return { ok: false, code: 'invalidS09CityState' };
    const reputationBefore = Number(blackboard.get('reputation'));
    if (!Number.isFinite(reputationBefore)) return { ok: false, code: 'invalidReputation' };

    const storyBefore = cloneData(blackboard.get('storyState') || {});
    const guardIds = Array.isArray(node.guardUnitIds) ? node.guardUnitIds : [];
    const guards = guardIds
      .map(id => (scene.enemies || []).find(enemy => enemy?.id === id))
      .filter(Boolean);
    if (guards.length !== guardIds.length) return { ok: false, code: 'missingS09GranaryGuards' };
    const guardStates = guards.map(guard => ({
      guard,
      state: scene.aiSystem?.getRuntimeState?.(guard)
    }));

    return {
      ok: true,
      commit: () => {
        blackboard.set('reputation', Math.max(0, reputationBefore - 5));
        blackboard.set('storyState', {
          ...storyBefore,
          s09UnauthorizedHarvests: Math.max(0, Number(storyBefore.s09UnauthorizedHarvests) || 0) + 1
        });
        for (const guard of guards) {
          if (scene._isEntityDead(guard)) continue;
          if (!scene.aiSystem?.activateAI?.(guard, guard.aiType || 'aggressive')) {
            throw new Error(`无法激活粮仓哨兵: ${guard.id}`);
          }
        }
        this._unauthorizedHarvestOperations.add(operationId);
        return { ok: true };
      },
      rollback: () => {
        blackboard.set('reputation', reputationBefore);
        blackboard.set('storyState', storyBefore);
        for (const entry of guardStates) {
          if (entry.state) scene.aiSystem?.restoreRuntimeState?.(entry.guard, entry.state);
        }
        this._unauthorizedHarvestOperations.delete(operationId);
      }
    };
  }

  hasUnauthorizedHarvest(operationId) {
    return this._unauthorizedHarvestOperations.has(operationId);
  }

  captureUnauthorizedHarvestOperations() {
    return [...this._unauthorizedHarvestOperations];
  }

  restoreUnauthorizedHarvestOperations(operationIds = []) {
    this._unauthorizedHarvestOperations = new Set(
      (Array.isArray(operationIds) ? operationIds : [])
        .filter(operationId => typeof operationId === 'string' && operationId.length > 0)
        .slice(-256)
    );
  }
}

export default S09RefugeeCoordinator;