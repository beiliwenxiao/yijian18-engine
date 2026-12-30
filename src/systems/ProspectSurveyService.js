/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { DEFAULT_PROSPECTING_PARAMS } from './VeinLedgerService.js';
import { toLedgerResourceKey } from '../core/blueprint/BuildingBlueprints.js';

/**
 * ProspectSurveyService - 初勘与远勘纯逻辑状态机与查询（勘探经济 M2）
 *
 * 纯 JS、无 DOM/Canvas 依赖：
 * - 初勘：范围查询 + 地质线索汇总 + 落营/旧营补勘（幂等写 storyState.campInitialProspect）；
 * - 远勘：marching → surveying → 完成/中断状态机；
 *   - 高频计时只存内存 activeSurveys（每帧零黑板写入、零深拷贝）；
 *   - 黑板 storyState.surveyOrders 只在创建、行军→驻扎切换、完成、中断（以及存档前 flush）写入；
 *   - 完成结算先写揭示事实与 surveyAreas 并提交黑板，后发布 resource.surveyCompleted 事件与教程信号。
 *
 * 坐标契约：输入与内部统一使用世界全局坐标（worldX / worldY）；
 * resourceDeposits.deposits[].x/y 为场景局部坐标，由 VeinLedgerService 换算并缓存世界坐标。
 */

export const INITIAL_PROSPECT_BUTTON_TEXT = '勘察周边';
export const INITIAL_PROSPECT_DONE_TEXT = '已完成初勘';
export const CANCEL_SURVEY_BUTTON_TEXT = '取消勘探';
export const CANCEL_SURVEY_NOTE = '中途撤回不退粮草';

const COMPASS_8 = Object.freeze(['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function compassSector(dx, dy) {
  if (!dx && !dy) return 'N';
  const angle = Math.atan2(dy, dx);
  const octant = Math.round(angle / (Math.PI / 4)) & 7;
  return COMPASS_8[octant];
}

function gridInfoFor(worldX, worldY, radius) {
  const gridX = Math.floor(Number(worldX) / radius);
  const gridY = Math.floor(Number(worldY) / radius);
  return { gridX, gridY };
}

export function buildSurveyGridKey(sceneId, worldX, worldY, radius = 900) {
  const { gridX, gridY } = gridInfoFor(worldX, worldY, radius);
  return `${sceneId}:${gridX}:${gridY}`;
}

export class ProspectSurveyService {
  constructor(options = {}) {
    this.veinLedger = options.veinLedger || null;
    this.prospecting = {
      ...DEFAULT_PROSPECTING_PARAMS,
      ...(this.veinLedger?.prospecting || {}),
      ...(isObject(options.prospecting) ? options.prospecting : {})
    };

    this._getStory = typeof options.getStoryState === 'function'
      ? options.getStoryState
      : (() => (typeof this.veinLedger?._readStory === 'function' ? this.veinLedger._readStory() : {}));
    this._canCommitStory = typeof options.commitStoryState === 'function'
      || typeof this.veinLedger?._commitStoryState === 'function';
    this._commitStory = typeof options.commitStoryState === 'function'
      ? options.commitStoryState
      : (next => (typeof this.veinLedger?._commitStory === 'function' ? this.veinLedger._commitStory(next) : false));

    this._revealAndRefreshFn = typeof options.revealAndRefresh === 'function'
      ? options.revealAndRefresh
      : ((ids, opts) => this.veinLedger?.revealAndRefresh?.(ids, opts));

    this.publishApplicationEvent = typeof options.publishApplicationEvent === 'function' ? options.publishApplicationEvent : null;
    this.notifyTutorial = typeof options.notifyTutorial === 'function' ? options.notifyTutorial : null;
    this.getCurrentDay = typeof options.getCurrentDay === 'function'
      ? options.getCurrentDay
      : () => Number(this.veinLedger?.getCurrentDay?.() ?? this._read().day) || 1;
    this.hinterlandSites = Array.isArray(options.hinterlandSites) ? options.hinterlandSites : [];

    // 外部适配器（全部由注入函数执行真实行军/扣粮/取位置，纯服务不直接碰场景单例）
    this.getExecutorPosition = options.getExecutorPosition || null;
    this.isExecutorValid = options.isExecutorValid || null;
    this.isExecutorInCombat = options.isExecutorInCombat || null;
    this.isExecutorCombatOrStoryLocked = options.isExecutorCombatOrStoryLocked || null;
    this.isExecutorOrderReplaced = options.isExecutorOrderReplaced || null;
    this.resolveSceneIdAtWorld = options.resolveSceneIdAtWorld || null;
    this.consumeSurveyFood = options.consumeSurveyFood || null;
    this.moveExecutorTo = options.moveExecutorTo || null;
    this.holdExecutor = options.holdExecutor || null;
    this.releaseExecutorHold = options.releaseExecutorHold || null;
    this.onFeedback = options.onFeedback || null;

    /** @type {Map<string, Object>} 内存高频热状态 */
    this.activeSurveys = new Map();
    this._positionOverrides = new Map();

    // 地图标记脏标记缓存：黑板 immutable 替换 prospected / veins / resourceSites 引用即触发重建
    this._markersCache = {
      prospected: undefined,
      veins: undefined,
      resourceSites: undefined,
      list: Object.freeze([])
    };

    this.restoreFromBlackboard();
  }

  _read() {
    const value = this._getStory();
    return isObject(value) ? value : {};
  }

  _nowDay() {
    try {
      return Number(this.getCurrentDay()) || 1;
    } catch (_) {
      return 1;
    }
  }

  /** 读档/切场景恢复：从 storyState.surveyOrders 重建内存 Map，不重复扣粮、不重发开始事件。 */
  restoreFromBlackboard() {
    const story = this._read();
    const orders = isObject(story.surveyOrders) ? story.surveyOrders : {};
    this.activeSurveys.clear();
    for (const [surveyId, order] of Object.entries(orders)) {
      if (!isObject(order)) continue;
      this.activeSurveys.set(surveyId, {
        surveyId,
        unitId: order.unitId ? String(order.unitId) : null,
        personal: order.personal === true,
        sceneId: order.sceneId || null,
        worldX: Number(order.worldX) || 0,
        worldY: Number(order.worldY) || 0,
        radius: Number(order.radius) > 0 ? Number(order.radius) : this.prospecting.surveyRadius,
        phase: order.phase === 'surveying' ? 'surveying' : 'marching',
        elapsedSec: Math.max(0, Number(order.progressSec) || 0),
        lastPosX: Number(order.worldX) || 0,
        lastPosY: Number(order.worldY) || 0,
        lastDistance: null,
        foodCost: Number(order.foodCost) || 0,
        foodOperationId: order.foodOperationId || `survey:food:${surveyId}`,
        startedDay: Number(order.startedDay) || this._nowDay(),
        surveyLockedHold: order.phase === 'surveying'
      });
    }
    return this.activeSurveys.size;
  }

  // ─── 4. 初勘：选址预览与落营揭示 ─────────────────────────

  /**
   * 初勘查询：输入局部坐标（默认）或显式 worldX/worldY。
   * nearbyDeposits 每项严格为 { depositId, kind, resourceType, tier, distance, guardCount, sectorFromCamp }；
   * groundMarkers 附带世界坐标供地面预览圈方位点绘制。
   */
  getSiteSurveyPreview({ sceneId = null, localX = null, localY = null, worldX = null, worldY = null } = {}) {
    const targetSceneId = sceneId || null;
    const offset = targetSceneId ? this.veinLedger?.getSceneOffset?.(targetSceneId) || { x: 0, y: 0 } : { x: 0, y: 0 };
    // 注意：worldX/worldY 缺省为 null，Number(null) === 0 有限值，必须先判非 null 再转数值
    const hasWorldInput = worldX != null && worldY != null
      && Number.isFinite(Number(worldX)) && Number.isFinite(Number(worldY));
    const wx = hasWorldInput ? Number(worldX) : (Number(localX) || 0) + (offset.x || 0);
    const wy = hasWorldInput ? Number(worldY) : (Number(localY) || 0) + (offset.y || 0);

    const initialRadius = Number(this.prospecting.initialRadius) || 1000;
    const leashHintRadius = Number(this.prospecting.leashHintRadius) || 2200;
    const nearbyRaw = this.veinLedger?.getDepositsInCircle?.(targetSceneId, wx, wy, initialRadius) || [];
    const wideRaw = leashHintRadius > initialRadius
      ? (this.veinLedger?.getDepositsInCircle?.(targetSceneId, wx, wy, leashHintRadius) || [])
      : nearbyRaw;

    const nearbyDeposits = nearbyRaw.map(deposit => {
      const pos = this.veinLedger.getWorldPosition(deposit) || { x: deposit.x, y: deposit.y };
      const dx = pos.x - wx;
      const dy = pos.y - wy;
      return {
        depositId: deposit.id,
        kind: deposit.kind,
        resourceType: deposit.resourceType,
        tier: deposit.tier,
        distance: Math.round(Math.hypot(dx, dy)),
        guardCount: Array.isArray(deposit.guardUnitIds) ? deposit.guardUnitIds.length : 0,
        sectorFromCamp: compassSector(dx, dy)
      };
    });

    const groundMarkers = nearbyRaw.map(deposit => {
      const pos = this.veinLedger.getWorldPosition(deposit) || { x: deposit.x, y: deposit.y };
      return {
        depositId: deposit.id,
        x: pos.x,
        y: pos.y,
        localX: Number(deposit.x),
        localY: Number(deposit.y),
        mode: deposit.mode,
        kind: deposit.kind,
        tier: deposit.tier,
        resourceType: deposit.resourceType,
        prospected: this.veinLedger.isProspected(deposit.id)
      };
    });

    // 远方地质线索：只给方向扇区与模糊 hintText，不给坐标/不显形；iron 优先于 flora，按 hintSector 去重最多 2 条
    const priorityOf = d => (d.resourceType === 'iron' && d.kind !== 'flora' ? 0 : (d.kind === 'flora' ? 2 : 1));
    const distantCandidates = wideRaw
      .map(deposit => {
        const pos = this.veinLedger.getWorldPosition(deposit) || { x: deposit.x, y: deposit.y };
        return { deposit, distance: Math.hypot(pos.x - wx, pos.y - wy) };
      })
      .filter(item => item.distance > initialRadius && item.distance <= leashHintRadius)
      .sort((a, b) => {
        const p = priorityOf(a.deposit) - priorityOf(b.deposit);
        if (p !== 0) return p;
        if (Math.abs(a.distance - b.distance) > 0.001) return a.distance - b.distance;
        return String(a.deposit.id).localeCompare(String(b.deposit.id));
      });
    const seenSectors = new Set();
    const distantHints = [];
    for (const item of distantCandidates) {
      const hintText = typeof item.deposit.hintText === 'string' ? item.deposit.hintText.trim() : '';
      if (!hintText) continue;
      const pos = this.veinLedger.getWorldPosition(item.deposit) || { x: 0, y: 0 };
      const sector = item.deposit.hintSector || compassSector(pos.x - wx, pos.y - wy);
      if (seenSectors.has(sector)) continue;
      seenSectors.add(sector);
      distantHints.push(hintText);
      if (distantHints.length >= 2) break;
    }

    const ironDirect = nearbyRaw.filter(d => d.mode === 'direct' && d.resourceType === 'iron');
    const richIron = ironDirect.filter(d => d.tier === 'rich');
    const floraNearby = nearbyRaw.filter(d => d.kind === 'flora' || (d.mode === 'direct' && d.resourceType !== 'iron'));
    const cityNearby = nearbyRaw.filter(d => d.mode === 'city');

    const parts = [];
    if (ironDirect.length > 0) {
      parts.push(`近圈（${initialRadius}px）有铁矿脉 ${ironDirect.length} 处（含富矿 ${richIron.length} 处）`);
    } else {
      parts.push('近圈未见铁矿脉');
    }
    if (floraNearby.length > 0) parts.push('附近有林地与野菜可采');
    if (cityNearby.length > 0) {
      const names = cityNearby.slice(0, 2).map(d => this._siteNameForDeposit(d));
      parts.push(`近处可见官营/地方矿场或农庄据点（${names.join('、')}）`);
    }
    const mainText = parts.join('；');
    const summaryText = distantHints.length > 0 ? `${mainText}\n远方线索：${distantHints.join('；')}` : mainText;

    return {
      sceneId: targetSceneId,
      worldX: wx,
      worldY: wy,
      initialRadius,
      nearbyDeposits,
      groundMarkers,
      distantHints,
      ironCount: ironDirect.length,
      richIronCount: richIron.length,
      hasIronNearby: ironDirect.length > 0,
      summaryText
    };
  }

  _siteNameForDeposit(deposit) {
    if (deposit?.siteId) {
      const site = this.hinterlandSites.find(item => item?.id === deposit.siteId);
      if (site?.name) return site.name;
    }
    return deposit?.name || deposit?.siteId || deposit?.id || '产业据点';
  }

  isCampInitiallyProspected(campId) {
    return Boolean(this._read().campInitialProspect?.[String(campId || '')]);
  }

  /**
   * 落营初勘 / 旧营手动补勘统一入口（幂等 operationId = prospect:initial:<campId>）：
   * - 已记录 campInitialProspect[campId] 时直接返回 idempotent:true（不重复揭示、不重复弹摘要）；
   * - 不触发 surveyCompleted 事件与教程完成信号。
   */
  commitCampInitialProspect(campId, options = {}) {
    const cid = String(campId || '').trim();
    if (!cid) return { ok: false, code: 'campIdRequired' };
    const story = this._read();
    const existing = story.campInitialProspect?.[cid];
    if (existing) {
      return {
        ok: true,
        idempotent: true,
        campId: cid,
        count: Number(existing.count) || 0,
        hasIronNearby: existing.hasIronNearby === true,
        summaryText: ''
      };
    }

    let sceneId = options.sceneId || null;
    let wx = options.worldX != null && options.worldY != null ? Number(options.worldX) : NaN;
    let wy = options.worldX != null && options.worldY != null ? Number(options.worldY) : NaN;
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
      if (Number.isFinite(Number(options.localX)) && Number.isFinite(Number(options.localY)) && sceneId) {
        const offset = this.veinLedger.getSceneOffset(sceneId) || { x: 0, y: 0 };
        wx = Number(options.localX) + offset.x;
        wy = Number(options.localY) + offset.y;
      } else {
        return { ok: false, code: 'positionRequired' };
      }
    }
    if (!sceneId && this.resolveSceneIdAtWorld) {
      try { sceneId = this.resolveSceneIdAtWorld(wx, wy); } catch (_) { sceneId = null; }
    }

    const preview = this.getSiteSurveyPreview({ sceneId, worldX: wx, worldY: wy });
    const ids = preview.nearbyDeposits.map(item => item.depositId);
    let revealResult = { ok: true, newlyRevealedIds: [] };
    if (ids.length > 0) {
      revealResult = this._revealAndRefreshFn(ids, {
        operationId: `prospect:initial:${cid}`,
        source: 'initial'
      });
    }
    if (!revealResult || revealResult.ok === false) {
      return { ok: false, code: revealResult?.code || 'initialProspectFailed' };
    }

    const latest = this._read();
    const campInitialProspect = {
      ...(isObject(latest.campInitialProspect) ? latest.campInitialProspect : {}),
      [cid]: {
        day: this._nowDay(),
        count: ids.length,
        hasIronNearby: preview.hasIronNearby
      }
    };
    const committed = this._commitStory({ ...latest, campInitialProspect });
    if (committed === false) return { ok: false, code: 'storyStateCommitUnavailable' };

    return {
      ok: true,
      idempotent: false,
      campId: cid,
      count: ids.length,
      hasIronNearby: preview.hasIronNearby,
      summaryText: preview.summaryText,
      newlyRevealedIds: revealResult.newlyRevealedIds || []
    };
  }

  // ─── 6. 远勘开始条件与状态机 ─────────────────────────────

  _hasActiveSurveyFor(unitId, personal) {
    for (const rt of this.activeSurveys.values()) {
      if (personal) {
        if (rt.personal) return true;
      } else if (unitId && rt.unitId === unitId) {
        return true;
      }
    }
    return false;
  }

  startSurvey(input = {}) {
    const target = isObject(input.intentTarget) ? input.intentTarget : input;
    const targetDomain = target.targetDomain || target.domain || input.targetDomain || 'mapPoint';
    const worldX = Number(target.worldX ?? target.x);
    const worldY = Number(target.worldY ?? target.y);
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) {
      return { ok: false, code: 'invalidTarget', hint: '勘探目标点无效' };
    }

    let sceneId = target.sceneId || input.sceneId || null;
    if (!sceneId && this.resolveSceneIdAtWorld) {
      try { sceneId = this.resolveSceneIdAtWorld(worldX, worldY); } catch (_) { sceneId = null; }
    }
    if (!sceneId) {
      return { ok: false, code: 'unknownScene', hint: '无法确定目标区域所属场景，请在地图上点选' };
    }

    const unitId = input.unitId != null && String(input.unitId) ? String(input.unitId) : null;
    const personal = input.personal === true;
    if (!personal && !unitId) {
      return { ok: false, code: 'unitRequired', hint: '请选择要派遣的队伍，或选择主角亲往' };
    }

    // 1. 执行者空闲与合法性（不顶单）
    if (this._hasActiveSurveyFor(unitId, personal)) {
      return { ok: false, code: 'unitAlreadySurveying', hint: personal ? '主角已在执行一项勘探任务' : '该队伍已在执行勘探任务' };
    }
    const executorCheck = this._checkExecutorValid({ unitId, personal, sceneId });
    if (!executorCheck.ok) {
      return {
        ok: false,
        code: executorCheck.code || 'executorUnavailable',
        hint: executorCheck.hint || '该执行者当前状态无法执行勘探'
      };
    }
    if (this.isExecutorInCombat && this.isExecutorInCombat({ unitId, personal, sceneId })) {
      return { ok: false, code: 'battleActive', hint: '交战中无法开展勘探' };
    }

    // 2. 防重复区域预检（每次实算圈内覆盖，不只看历史 surveyAreas）
    const radius = Number(this.prospecting.surveyRadius) || 900;
    const candidates = this.veinLedger?.getDepositsInCircle?.(sceneId, worldX, worldY, radius) || [];
    const unprospected = candidates.filter(d => !this.veinLedger.isProspected(d.id));
    if (unprospected.length === 0) {
      return { ok: false, code: 'areaAlreadySurveyed', hint: '该区域已探明，无新矿脉' };
    }

    // 3. 粮草扣除（扣军团随身粮/主角随身粮，绝不自动远程扣营仓；失败不创建不扣粮）
    // 预先确认黑板可写，杜绝「已扣粮但 storyState 无法提交」的跨账本半截窗口
    if (!this._canCommitStory) {
      return { ok: false, code: 'storyStateCommitUnavailable', hint: '勘探命令记录失败' };
    }
    const foodCost = Math.max(0, Math.floor(Number(this.prospecting.surveyFoodCost) || 0));
    const story = this._read();
    const nextSeq = (Math.floor(Number(story.surveySeq) || 0) || 0) + 1;
    const surveyId = `sv-${nextSeq}`;
    const foodOperationId = `survey:food:${surveyId}`;
    if (foodCost > 0 && this.consumeSurveyFood) {
      let foodResult = null;
      try {
        foodResult = this.consumeSurveyFood({ surveyId, unitId, personal, foodCost, operationId: foodOperationId });
      } catch (error) {
        foodResult = { ok: false, code: 'foodDeductFailed', hint: error?.message || '粮草扣除失败' };
      }
      if (!foodResult || foodResult.ok !== true) {
        return {
          ok: false,
          code: foodResult?.code || 'insufficientFood',
          hint: foodResult?.hint || `该队伍军粮不足，派遣勘探需要 ${foodCost} 粮草`
        };
      }
    }

    // 4. 写低频黑板镜像（surveySeq 与 surveyOrders 同一事务）并初始化内存热状态
    const startedDay = this._nowDay();
    const surveyOrders = {
      ...(isObject(story.surveyOrders) ? story.surveyOrders : {}),
      [surveyId]: {
        unitId: personal ? (unitId || null) : unitId,
        personal,
        sceneId,
        worldX,
        worldY,
        radius,
        phase: 'marching',
        progressSec: 0,
        foodCost,
        foodOperationId,
        startedDay
      }
    };
    const committed = this._commitStory({ ...story, surveySeq: nextSeq, surveyOrders });
    if (committed === false) {
      return { ok: false, code: 'storyStateCommitUnavailable', hint: '勘探命令记录失败' };
    }

    const rt = {
      surveyId,
      unitId: personal ? (unitId || null) : unitId,
      personal,
      sceneId,
      worldX,
      worldY,
      radius,
      phase: 'marching',
      elapsedSec: 0,
      lastPosX: worldX,
      lastPosY: worldY,
      lastDistance: null,
      foodCost,
      foodOperationId,
      startedDay,
      surveyLockedHold: false
    };
    this.activeSurveys.set(surveyId, rt);

    const payload = {
      surveyId,
      unitId: rt.unitId || null,
      personal: rt.personal,
      sceneId,
      x: worldX,
      y: worldY,
      radius,
      day: startedDay
    };
    this._safePublish('resource.surveyStarted', payload, `application:resource.surveyStarted:${surveyId}`, sceneId);
    try { this.notifyTutorial?.('surveyStarted', payload); } catch (error) {
      console.warn('[ProspectSurveyService] surveyStarted 教程信号异常', error);
    }

    // 5. 复用既有行军/移动指令（军团走战略 move 键，不走九键之外的假 key；主角走指针寻路）
    try { this.moveExecutorTo?.(rt); } catch (error) {
      console.warn('[ProspectSurveyService] 下达勘探行军指令失败', error);
    }

    return { ok: true, surveyId, order: { ...surveyOrders[surveyId] }, payload };
  }

  _checkExecutorValid(rt) {
    if (!this.isExecutorValid) return { ok: true };
    try {
      const res = this.isExecutorValid(rt);
      if (res === false) return { ok: false, code: 'unitLost' };
      if (res && res.ok === false) return res;
      return { ok: true };
    } catch (_) {
      return { ok: true };
    }
  }

  /** 外部玩家改令入口：对正在勘探的执行者下达新行军/攻击/撤退等非勘探指令时调用（orderReplaced）。 */
  handleExternalOrderForUnit(unitId = null, { keepSurveyId = null, personal = null } = {}) {
    let aborted = 0;
    for (const rt of [...this.activeSurveys.values()]) {
      if (keepSurveyId && rt.surveyId === keepSurveyId) continue;
      const matches = personal === true ? rt.personal : (unitId && rt.unitId === String(unitId));
      if (!matches) continue;
      const result = this.abortSurvey(rt.surveyId, 'orderReplaced');
      if (result.ok) aborted += 1;
    }
    return { ok: true, aborted };
  }

  update(dt = 0) {
    const step = Number(dt);
    if (!Number.isFinite(step) || step <= 0 || this.activeSurveys.size === 0) return;

    for (const rt of [...this.activeSurveys.values()]) {
      if (!this.activeSurveys.has(rt.surveyId)) continue;

      // 单位失效（覆灭/溃散/被俘）
      const valid = this._checkExecutorValid(rt);
      if (!valid.ok) {
        this.abortSurvey(rt.surveyId, valid.code === 'combatOrStoryLock' ? 'combatOrStoryLock' : 'unitLost');
        continue;
      }

      // 战斗/剧情硬锁中断
      if (this.isExecutorCombatOrStoryLocked && this.isExecutorCombatOrStoryLocked(rt)) {
        this.abortSurvey(rt.surveyId, 'combatOrStoryLock');
        continue;
      }

      const pos = this._executorPosition(rt);
      let distance = null;
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        distance = Math.hypot(pos.x - rt.worldX, pos.y - rt.worldY);
        rt.lastPosX = pos.x;
        rt.lastPosY = pos.y;
      }
      // 内存缓存当帧距离供改令判定区分「圈内自然到达停下」与「半路被取消军令」（纯数字赋值零分配）
      rt.lastDistance = distance;

      // 玩家改令检查（marching 与 surveying 均生效）
      if (this.isExecutorOrderReplaced && this.isExecutorOrderReplaced(rt)) {
        this.abortSurvey(rt.surveyId, 'orderReplaced');
        continue;
      }

      if (rt.phase === 'marching') {
        if (distance !== null && distance <= rt.radius) {
          rt.phase = 'surveying';
          rt.elapsedSec = 0;
          // 驻留保护只约束派遣队伍（主角亲往不接管移动自由）
          rt.surveyLockedHold = !rt.personal;
          if (rt.surveyLockedHold) {
            try { this.holdExecutor?.(rt); } catch (error) {
              console.warn('[ProspectSurveyService] 驻留保护指令失败', error);
            }
          }
          this._writeOrderPhase(rt, 'surveying', 0);
        }
        continue;
      }

      if (rt.phase === 'surveying') {
        const leashRadius = rt.radius * (Number(this.prospecting.interruptRadiusFactor) || 1.5);
        if (distance === null || distance <= rt.radius) {
          rt.elapsedSec += step;
        } else if (distance <= leashRadius) {
          // 宽限带：进度冻结（不清零也不累计）
        } else {
          this.abortSurvey(rt.surveyId, 'leftArea');
          continue;
        }

        const surveySeconds = Number(this.prospecting.surveySeconds) || 10;
        if (rt.elapsedSec >= surveySeconds) {
          this.completeSurvey(rt.surveyId);
        }
      }
    }
  }

  _executorPosition(rt) {
    if (this.getExecutorPosition) {
      try {
        const pos = this.getExecutorPosition(rt);
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) return pos;
      } catch (_) { /* 回退测试覆盖位置 */ }
    }
    const key = rt.personal ? '__personal__' : `unit:${rt.unitId || ''}`;
    return this._positionOverrides.get(key) || null;
  }

  /** 测试/仿真覆盖执行者世界坐标（生产环境由 getExecutorPosition 适配器实时提供）。 */
  setExecutorPositionOverride(unitIdOrNull, x, y, { personal = false } = {}) {
    const key = personal ? '__personal__' : `unit:${unitIdOrNull || ''}`;
    this._positionOverrides.set(key, { x: Number(x), y: Number(y) });
  }

  _writeOrderPhase(rt, phase, progressSec) {
    const story = this._read();
    if (!isObject(story.surveyOrders) || !story.surveyOrders[rt.surveyId]) return;
    const surveyOrders = {
      ...story.surveyOrders,
      [rt.surveyId]: {
        ...story.surveyOrders[rt.surveyId],
        phase,
        progressSec: Math.max(0, Number(progressSec) || 0)
      }
    };
    this._commitStory({ ...story, surveyOrders });
  }

  /** 存档捕获前调用：将内存 elapsedSec 一次性批量写回 storyState.surveyOrders（只写一次黑板）。 */
  flushProgressToBlackboard() {
    if (this.activeSurveys.size === 0) return { ok: true, flushed: 0 };
    const story = this._read();
    if (!isObject(story.surveyOrders)) return { ok: true, flushed: 0 };
    let surveyOrders = null;
    let flushed = 0;
    for (const rt of this.activeSurveys.values()) {
      const current = story.surveyOrders[rt.surveyId];
      if (!current) continue;
      if (!surveyOrders) surveyOrders = { ...story.surveyOrders };
      surveyOrders[rt.surveyId] = {
        ...current,
        phase: rt.phase,
        progressSec: Math.round(rt.elapsedSec * 1000) / 1000
      };
      flushed += 1;
    }
    if (surveyOrders && flushed > 0) {
      this._commitStory({ ...story, surveyOrders });
    }
    return { ok: true, flushed };
  }

  completeSurvey(surveyId) {
    const rt = this.activeSurveys.get(String(surveyId || ''));
    if (!rt) return { ok: false, code: 'surveyNotFound' };
    const minSeconds = Number(this.prospecting.surveySeconds) || 10;
    if (rt.phase !== 'surveying' || rt.elapsedSec < minSeconds) {
      return { ok: false, code: 'surveyNotReady' };
    }

    const surveySeconds = Number(this.prospecting.surveySeconds) || 10;
    const day = this._nowDay();
    // 1. 完成时重新实算圈内 deposits（行军途中可能已被其他队伍/初勘探过一部分）
    const depositsInArea = this.veinLedger?.getDepositsInCircle?.(rt.sceneId, rt.worldX, rt.worldY, rt.radius) || [];
    const unprospectedIds = depositsInArea.filter(d => !this.veinLedger.isProspected(d.id)).map(d => d.id);

    let revealRes = { ok: true, newlyRevealedIds: [], newlyRevealedDeposits: [] };
    if (unprospectedIds.length > 0) {
      revealRes = this._revealAndRefreshFn(unprospectedIds, {
        operationId: `survey:done:${surveyId}`,
        source: 'survey'
      });
      if (!revealRes || revealRes.ok === false) {
        rt.elapsedSec = surveySeconds;
        return { ok: false, code: revealRes?.code || 'surveyRevealFailed' };
      }
    }

    const newlyRevealedIds = Array.isArray(revealRes.newlyRevealedIds) ? [...revealRes.newlyRevealedIds] : [];
    const newlyRevealedDeposits = Array.isArray(revealRes.newlyRevealedDeposits) && revealRes.newlyRevealedDeposits.length
      ? revealRes.newlyRevealedDeposits
      : newlyRevealedIds.map(id => this.veinLedger.getDepositById(id)).filter(Boolean);

    // 2. 先写 surveyAreas 与移除 surveyOrders 并提交黑板（此时 prospected 已在黑板可读）
    let ironCount = 0;
    let siteCount = 0;
    for (const d of newlyRevealedDeposits) {
      if (d.mode === 'direct' && d.resourceType === 'iron') ironCount += 1;
      else if (d.mode === 'city') siteCount += 1;
    }
    const otherCount = Math.max(0, newlyRevealedIds.length - ironCount - siteCount);
    const resultTag = ironCount > 0
      ? 'ironFound'
      : (siteCount > 0 ? 'siteIntel' : (newlyRevealedIds.length > 0 ? 'floraFound' : 'alreadyExplored'));

    const { gridX, gridY } = gridInfoFor(rt.worldX, rt.worldY, rt.radius);
    const gridKey = `${rt.sceneId}:${gridX}:${gridY}`;
    const latest = this._read();
    const surveyOrders = isObject(latest.surveyOrders) ? { ...latest.surveyOrders } : {};
    delete surveyOrders[surveyId];
    const surveyAreas = {
      ...(isObject(latest.surveyAreas) ? latest.surveyAreas : {}),
      [gridKey]: {
        regionId: rt.sceneId,
        gridX,
        gridY,
        completedDay: day,
        totalDepositsInArea: depositsInArea.length,
        revealedCountAtCompletion: depositsInArea.filter(d => this.veinLedger.isProspected(d.id)).length
      }
    };
    this._commitStory({ ...latest, surveyOrders, surveyAreas });

    // 3. 清内存热状态与驻留锁（部队原地驻守待命，不自动开矿、不自动回城）
    this.activeSurveys.delete(rt.surveyId);
    const hadHold = rt.surveyLockedHold === true;
    rt.surveyLockedHold = false;
    if (hadHold) {
      try { this.releaseExecutorHold?.(rt); } catch (error) {
        console.warn('[ProspectSurveyService] 释放驻留锁异常', error);
      }
    }

    const payload = {
      surveyId: rt.surveyId,
      unitId: rt.unitId || null,
      personal: rt.personal === true,
      sceneId: rt.sceneId,
      x: rt.worldX,
      y: rt.worldY,
      radius: rt.radius,
      revealedCount: newlyRevealedIds.length,
      ironCount,
      siteCount,
      otherCount,
      resultTag,
      depositIds: [...newlyRevealedIds],
      day
    };

    // 4. 发布持久化应用事件（事实已提交不回滚；异常只 warn）与教程完成信号
    this._safePublish('resource.surveyCompleted', payload, `application:resource.surveyCompleted:${rt.surveyId}`, rt.sceneId);
    try { this.notifyTutorial?.('surveyCompleted', payload); } catch (error) {
      console.warn('[ProspectSurveyService] surveyCompleted 教程信号异常', error);
    }

    const summaryText = this._describeCompletion(resultTag, ironCount);
    try { this.onFeedback?.(summaryText, { tone: 'success', resultTag, surveyId: rt.surveyId }); } catch (_) { /* ignore */ }

    return { ok: true, payload, resultTag, summaryText, newlyRevealedIds };
  }

  _describeCompletion(resultTag, ironCount = 0) {
    switch (resultTag) {
      case 'ironFound':
        return `勘探完成：发现铁矿脉 ${ironCount} 处！已在地图上标记（剩余储量与守卫需前往查看）。`;
      case 'siteIntel':
        return '勘探完成：查明附近矿场/农庄产业据点，位置已标注在地图上。';
      case 'floraFound':
        return '勘探完成：已标注附近可采集的木草资源。';
      default:
        return '勘探完成：该区域矿脉已被先行探明，无新增发现。';
    }
  }

  cancelSurvey(surveyId) {
    return this.abortSurvey(surveyId, 'orderReplaced');
  }

  abortSurvey(surveyId, reason = 'orderReplaced') {
    const id = String(surveyId || '');
    let rt = this.activeSurveys.get(id) || null;
    const storyBefore = this._read();
    if (!rt && storyBefore.surveyOrders?.[id]) {
      const saved = storyBefore.surveyOrders[id];
      rt = {
        surveyId: id,
        unitId: saved.unitId ? String(saved.unitId) : null,
        personal: saved.personal === true,
        sceneId: saved.sceneId || null,
        worldX: Number(saved.worldX) || 0,
        worldY: Number(saved.worldY) || 0,
        radius: Number(saved.radius) || this.prospecting.surveyRadius,
        surveyLockedHold: false
      };
    }
    if (!rt) return { ok: true, idempotent: true, surveyId: id };

    const validReasons = new Set(['leftArea', 'orderReplaced', 'unitLost', 'combatOrStoryLock']);
    const finalReason = validReasons.has(reason) ? reason : 'orderReplaced';
    const day = this._nowDay();

    if (isObject(storyBefore.surveyOrders) && storyBefore.surveyOrders[id]) {
      const surveyOrders = { ...storyBefore.surveyOrders };
      delete surveyOrders[id];
      this._commitStory({ ...storyBefore, surveyOrders });
    }
    this.activeSurveys.delete(id);

    const hadHold = rt.surveyLockedHold === true;
    rt.surveyLockedHold = false;
    if (hadHold) {
      try { this.releaseExecutorHold?.(rt); } catch (_) { /* ignore */ }
    }

    const payload = {
      surveyId: id,
      unitId: rt.unitId || null,
      personal: rt.personal === true,
      sceneId: rt.sceneId,
      reason: finalReason,
      day
    };
    this._safePublish('resource.surveyFailed', payload, `application:resource.surveyFailed:${id}`, rt.sceneId);

    const texts = {
      leftArea: '队伍脱离勘探区域，本次勘探中止（粮草已耗）',
      orderReplaced: `已取消本次勘探（${CANCEL_SURVEY_NOTE}）`,
      unitLost: '勘探队伍已损失，本次勘探中止（粮草已耗）',
      combatOrStoryLock: '受战斗或剧情影响，本次勘探中止（粮草已耗）'
    };
    const text = texts[finalReason] || texts.orderReplaced;
    try { this.onFeedback?.(text, { tone: finalReason === 'orderReplaced' ? 'info' : 'warn', reason: finalReason, surveyId: id }); } catch (_) { /* ignore */ }

    return { ok: true, reason: finalReason, payload };
  }

  getActiveSurveysSnapshot() {
    const surveySeconds = Number(this.prospecting.surveySeconds) || 10;
    const list = [];
    for (const rt of this.activeSurveys.values()) {
      list.push({
        surveyId: rt.surveyId,
        unitId: rt.unitId || null,
        personal: rt.personal === true,
        sceneId: rt.sceneId,
        worldX: rt.worldX,
        worldY: rt.worldY,
        radius: rt.radius,
        phase: rt.phase,
        phaseText: rt.phase === 'surveying' ? '驻扎勘探中' : '行军中',
        progressSec: Math.round(rt.elapsedSec * 10) / 10,
        surveySeconds,
        progressPct: rt.phase === 'surveying' ? Math.min(100, Math.round((rt.elapsedSec / surveySeconds) * 100)) : 0,
        foodCost: rt.foodCost,
        startedDay: rt.startedDay
      });
    }
    return list;
  }

  isAreaFullySurveyed(sceneId, worldX, worldY, radius = null) {
    const r = Number(radius) > 0 ? Number(radius) : (Number(this.prospecting.surveyRadius) || 900);
    const list = this.veinLedger?.getDepositsInCircle?.(sceneId, worldX, worldY, r) || [];
    if (list.length === 0) return false;
    return list.every(d => this.veinLedger.isProspected(d.id));
  }

  // ─── 8. 地图已探明矿点标记（只读、O(1) 脏检查缓存、绝不透视未探明点） ──

  invalidateMapMarkersCache() {
    this._markersCache.prospected = undefined;
    this._markersCache.veins = undefined;
    this._markersCache.resourceSites = undefined;
  }

  getResourceMapMarkers() {
    const story = this._read();
    const cache = this._markersCache;
    if (cache.prospected === story.prospected
      && cache.veins === story.veins
      && cache.resourceSites === story.resourceSites) {
      return cache.list;
    }

    const list = [];
    const sourceDeposits = Array.isArray(this.veinLedger?.deposits)
      ? this.veinLedger.deposits
      : (this.veinLedger?.getDepositsInCircle?.(null, 0, 0, Number.MAX_SAFE_INTEGER / 4) || []);
    for (const deposit of sourceDeposits) {
      if (!deposit?.id || !this.veinLedger.isProspected(deposit.id)) continue;
      const pos = this.veinLedger.getWorldPosition(deposit);
      if (!pos) continue;
      const isDirect = deposit.mode === 'direct';
      const depleted = isDirect && deposit.placementId ? this.veinLedger.isDepleted(deposit.placementId) : false;
      let label;
      let ownerFactionId = null;
      let baseYieldPerDay = null;
      if (isDirect) {
        if (deposit.resourceType === 'iron') label = deposit.tier === 'rich' ? '富铁矿脉' : '铁矿脉';
        else label = deposit.name || '资源点';
        if (depleted) label += '（已枯竭）';
      } else {
        const site = deposit.siteId ? this.hinterlandSites.find(item => item?.id === deposit.siteId) : null;
        label = site?.name || deposit.name || deposit.siteId || '产业据点';
        const siteState = deposit.siteId ? story.resourceSites?.[deposit.siteId] : null;
        ownerFactionId = siteState?.ownerFactionId || site?.initialOwnerFactionId || null;
        if (Number.isFinite(Number(site?.baseYieldPerDay))) baseYieldPerDay = Number(site.baseYieldPerDay);
      }
      const resourceKey = deposit.resourceKey || toLedgerResourceKey(deposit.itemId);
      list.push({
        id: deposit.id,
        depositId: deposit.id,
        placementId: deposit.placementId || null,
        siteId: deposit.siteId || null,
        sceneId: deposit.sceneId,
        x: pos.x,
        y: pos.y,
        mode: deposit.mode,
        kind: deposit.kind,
        tier: deposit.tier,
        resourceType: deposit.resourceType,
        resourceKey,
        label,
        depleted,
        ownerFactionId,
        remaining: isDirect && deposit.placementId ? this.veinLedger.getRemaining(deposit.placementId) : null,
        guardCount: Array.isArray(deposit.guardUnitIds) ? deposit.guardUnitIds.length : 0,
        baseYieldPerDay
      });
    }

    cache.prospected = story.prospected;
    cache.veins = story.veins;
    cache.resourceSites = story.resourceSites;
    cache.list = Object.freeze(list);
    return cache.list;
  }

  _safePublish(type, payload, operationId, sceneId) {
    if (typeof this.publishApplicationEvent !== 'function') return;
    try {
      Promise.resolve(this.publishApplicationEvent(type, payload, { operationId, sceneId }))
        .then(res => {
          if (res && res.ok === false) console.warn(`[ProspectSurveyService] ${type} 发布返回非 ok（事实保持已提交）`, res);
        })
        .catch(error => console.warn(`[ProspectSurveyService] ${type} 发布异常（事实保持已提交）`, error));
    } catch (error) {
      console.warn(`[ProspectSurveyService] ${type} 发布同步异常（事实保持已提交）`, error);
    }
  }
}

export default ProspectSurveyService;
