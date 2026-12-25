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
 * BattleReportSystem - 统一战斗日志与战报系统（模块 17）
 *
 * 职责：
 * - 战斗进行中只做轻量会话记录（内存草案），不逐击写日志；
 * - 战斗完成后生成完整战报（BattleReport）并写入独立 BattleReportStore；
 * - 战略战斗（围城/强攻/野外）与即时战斗共用同一数据契约与类型标签；
 * - 即时战报以现实时间每 60 秒聚合摘要（由战斗流程/系统调用 addPeriod）；
 * - 主存档只保留战报引用（getReportRefs/restoreReportRefs），战报正文独立存储。
 */

export const BATTLE_REPORT_SCHEMA_VERSION = 1;

/** 战斗类型。 */
export const BATTLE_REPORT_TYPES = Object.freeze({
  strategicSiege: 'strategic.siege',
  strategicAssault: 'strategic.assault',
  strategicField: 'strategic.field',
  strategicRaid: 'strategic.raid',
  realtimeBattle: 'realtime.battle'
});

/** 关键节点枚举与中文名。 */
export const BATTLE_REPORT_MILESTONES = Object.freeze({
  wallBreached: '城墙破',
  gateCaptured: '攻占城门',
  firstLanding: '先登',
  formationBroken: '陷阵 · 阵破',
  largestFormationBroken: '最大队伍阵破',
  flagBearerKilled: '旗手被击杀',
  commanderSlain: '斩将',
  bannerCaptured: '夺旗',
  mainBannerLost: '主将大旗失守',
  routed: '溃逃',
  supplyBroken: '断粮/断饷',
  citySupplyDepleted: '城中粮尽',
  siegeAbortedSupply: '缺粮饷撤围',
  draw: '30回合平局',
  battleStart: '开战',
  battleEnd: '战斗结束'
});

const MILESTONE_TAGS = Object.freeze({
  wallBreached: '城墙破',
  gateCaptured: '攻占城门',
  firstLanding: '先登',
  formationBroken: '陷阵',
  largestFormationBroken: '阵破',
  flagBearerKilled: '旗手阵亡',
  commanderSlain: '斩将',
  bannerCaptured: '夺旗',
  mainBannerLost: '大旗失守',
  routed: '溃逃',
  supplyBroken: '断粮',
  citySupplyDepleted: '城中粮尽',
  siegeAbortedSupply: '后勤撤围',
  draw: '平局'
});

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function nowMs(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : Date.now();
}

function asStringList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of value) {
    const text = String(entry || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function createEmptyMeritMetrics() {
  return {
    kills: { normal: 0, elite: 0, champion: 0 },
    firstLanding: 0,
    formationBroken: 0,
    largestFormationBroken: 0,
    commanderSlain: { general: 0, famous: 0, lord: 0 },
    bannerCaptured: { general: 0, famous: 0, lord: 0 }
  };
}

function normalizeMeritTier(tier, fallback = 'general') {
  const key = String(tier || '').trim();
  return key === 'general' || key === 'famous' || key === 'lord' ? key : fallback;
}

/** 现实时长格式：mm:ss 或 h:mm:ss。 */
export function formatBattleDuration(durationMs) {
  const total = Math.max(0, Math.floor(Number(durationMs) || 0) / 1000);
  const seconds = Math.floor(total);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 列表用摘要（去掉 entries，降低历史列表读取/渲染开销）。 */
export function summarizeBattleReport(report) {
  if (!report) return null;
  const copy = { ...report };
  delete copy.entries;
  return copy;
}

/**
 * 生成稳定战报 id：battle:<gameId>:<playerId>:<nonce>:<seq>。
 * @param {{gameId?:string, playerId?:string|null, sequence?:number, bootNonce?:string|null}} input
 */
export function createBattleReportId({
  gameId = 'yijian18',
  playerId = null,
  sequence = 1,
  bootNonce = null
} = {}) {
  const game = String(gameId || 'yijian18').trim() || 'yijian18';
  const player = String(playerId || 'local').trim() || 'local';
  const nonce = String(bootNonce || '').trim()
    || (globalThis.crypto?.randomUUID?.()
      ? String(globalThis.crypto.randomUUID()).slice(0, 8)
      : `${Date.now().toString(36)}${Math.floor(Math.random() * 0xffff).toString(36)}`);
  const seq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `battle:${game}:${player}:${nonce}:${seq}`;
}

export class BattleReportSystem {
  /**
   * @param {Object} [options]
   * @param {Object|null} [options.store] - BattleReportStore（saveReport/getReport/listReports）
   * @param {string} [options.gameId]
   * @param {string|null} [options.playerId]
   * @param {Function|null} [options.now] - 现实时间毫秒
   * @param {string|null} [options.bootNonce]
   * @param {number} [options.periodMs=60000] - 即时战报周期摘要间隔（现实毫秒）
   * @param {Function|null} [options.onSaved] - 战报落库回调
   */
  constructor({
    store = null,
    gameId = 'yijian18',
    playerId = null,
    now = null,
    bootNonce = null,
    periodMs = 60000,
    onSaved = null
  } = {}) {
    this.store = store || null;
    this.gameId = String(gameId || 'yijian18');
    this.playerId = playerId != null ? String(playerId) : null;
    this._now = typeof now === 'function' ? now : (() => Date.now());
    this.bootNonce = String(bootNonce || '').trim() || null;
    this.periodMs = Math.max(1000, Math.floor(Number(periodMs) || 60000));
    this.onSaved = typeof onSaved === 'function' ? onSaved : null;
    /** 战报 finalize 后回调（模块 18：军功结算挂载点，在落库前执行以便战报带上军功明细） */
    this.onFinalized = null;
    this._sessions = new Map();
    this._seq = 0;
    this._reportRefs = [];
    this._pendingWrites = [];
    /** 场景级即时战报代次（同一场景多场战斗避免固定 id 互相覆盖） */
    this._realtimeGeneration = new Map();
  }

  /** 保留最近战报 id 引用（主存档只存引用，不存正文）。 */
  getReportRefs() {
    return [...this._reportRefs];
  }

  restoreReportRefs(refs) {
    this._reportRefs = asStringList(refs).slice(-256);
  }

  beginSession({
    id = null,
    type = BATTLE_REPORT_TYPES.realtimeBattle,
    tags = [],
    location = null,
    sides = [],
    gameDay = null,
    metadata = null,
    startedAt = null
  } = {}) {
    const sessionId = id || this._nextId();
    const start = nowMs(startedAt != null ? startedAt : this._now());
    const session = {
      id: sessionId,
      type: String(type || BATTLE_REPORT_TYPES.realtimeBattle),
      tags: asStringList(tags),
      location: location && typeof location === 'object' ? clone(location) : {},
      sides: this._normalizeSides(sides),
      gameDay: Number.isFinite(Number(gameDay)) ? Number(gameDay) : null,
      metadata: metadata && typeof metadata === 'object' ? clone(metadata) : null,
      startedAt: start,
      lastPeriodAt: start,
      entries: [],
      milestones: [],
      outcome: null,
      merit: createEmptyMeritMetrics()
    };
    session.entries.push({
      order: 0,
      kind: 'start',
      tSec: 0,
      text: this._normalizeText(null) || '战斗开始',
      metrics: null
    });
    this._sessions.set(sessionId, session);
    return session;
  }

  ensureSession(id, options = {}) {
    const existing = this._sessions.get(id);
    if (existing) return existing;
    return this.beginSession({ ...options, id });
  }

  getSession(id) {
    return this._sessions.get(id) || null;
  }

  hasSession(id) {
    return this._sessions.has(id);
  }

  activeSessionIds() {
    return [...this._sessions.keys()];
  }

  openStrategicSessionId(kind, stateId, nodeId, startDay) {
    const tag = kind === 'assault' ? 'assault' : 'siege';
    return `battle:${this.gameId}:${this.playerId || 'local'}:${tag}:${stateId}:${nodeId}:${startDay}`;
  }

  /** 追加通用条目。 */
  addEntry(sessionId, entry = {}) {
    const session = this._sessions.get(sessionId);
    if (!session || !entry) return null;
    const now = nowMs(entry.at != null ? entry.at : this._now());
    const item = {
      order: session.entries.length,
      kind: entry.kind || 'period',
      tSec: entry.tSec != null
        ? Math.max(0, Math.round(Number(entry.tSec) || 0))
        : Math.max(0, Math.round((now - session.startedAt) / 1000)),
      text: String(entry.text || '').trim(),
      ...(Number.isFinite(Number(entry.round)) ? { round: Number(entry.round) } : {}),
      ...(entry.milestone ? { milestone: String(entry.milestone) } : {}),
      ...(entry.metrics && typeof entry.metrics === 'object' ? { metrics: clone(entry.metrics) } : {})
    };
    if (entry.milestone) this._recordMilestone(session, entry.milestone, entry.metrics || null);
    session.entries.push(item);
    return item;
  }

  /** 设置战报收尾回调（军功结算：在落库前把结算明细挂到战报上）。 */
  setFinalizedListener(listener) {
    this.onFinalized = typeof listener === 'function' ? listener : null;
  }

  /**
   * 记录即时战斗有效击杀（军功结算数据源）：将领不计入普通击杀（由 commanderSlain 里程碑计斩将）。
   * @param {string} sceneId
   * @param {{entityId?:string, tier?:'normal'|'elite'|'champion'|'commander', enemy?:boolean}} [info]
   */
  noteRealtimeKill(sceneId, info = {}) {
    const tier = String(info?.tier || 'normal');
    if (tier === 'commander') return null;
    // 只有真正的敌对战斗单位击杀计入军功（显式排除标记）
    if (info?.enemy === false) return null;
    const session = this.ensureRealtimeSession({ sceneId });
    if (!session) return null;
    const merit = session.merit || (session.merit = createEmptyMeritMetrics());
    const key = tier === 'elite' || tier === 'champion' ? tier : 'normal';
    merit.kills[key] = Math.max(0, Number(merit.kills[key]) || 0) + 1;
    return session.id;
  }

  addRound(sessionId, { round = null, day = null, text = '', metrics = null } = {}) {
    return this.addEntry(sessionId, { kind: 'round', round: round ?? day, text, metrics });
  }

  addPeriod(sessionId, { tSec = null, text = '', metrics = null, milestone = null } = {}) {
    const entry = this.addEntry(sessionId, {
      kind: milestone ? 'milestone' : 'period',
      tSec,
      text,
      metrics,
      ...(milestone ? { milestone } : {})
    });
    const session = this._sessions.get(sessionId);
    if (session) session.lastPeriodAt = nowMs(this._now());
    return entry;
  }

  addMilestone(sessionId, { milestone = null, text = '', metrics = null, round = null } = {}) {
    if (!milestone) return this.addPeriod(sessionId, { text, metrics });
    return this.addEntry(sessionId, { kind: 'milestone', milestone, text, metrics, round });
  }

  /** 更新某一方战果指标（兼容按 sideIndex 或 sideId 定位）。 */
  updateSide(sessionId, sideKey, patch = {}) {
    const session = this._sessions.get(sessionId);
    if (!session || !patch || typeof patch !== 'object') return null;
    let side = null;
    if (typeof sideKey === 'number') side = session.sides[sideKey] || null;
    else side = session.sides.find(item => item.id === sideKey || item.factionId === sideKey) || null;
    if (!side) return null;
    Object.assign(side, patch);
    return side;
  }

  addCasualties(sessionId, sideKey, amount = 0) {
    const session = this._sessions.get(sessionId);
    if (!session) return 0;
    let side = null;
    if (typeof sideKey === 'number') side = session.sides[sideKey] || null;
    else side = session.sides.find(item => item.id === sideKey || item.factionId === sideKey) || null;
    if (!side) return 0;
    const loss = Math.max(0, Math.floor(Number(amount) || 0));
    if (loss <= 0) return Math.max(0, Number(side.casualties) || 0);
    side.casualties = Math.max(0, Number(side.casualties) || 0) + loss;
    if (Number.isFinite(Number(side.troopStart))) {
      side.troopEnd = Math.max(0, Number(side.troopStart) - side.casualties);
    }
    return side.casualties;
  }

  /** 即时战斗周期摘要：判断是否到 60 秒周期。 */
  isPeriodDue(sessionId, at = null) {
    const session = this._sessions.get(sessionId);
    if (!session) return false;
    const time = nowMs(at != null ? at : this._now());
    return time - (Number(session.lastPeriodAt) || session.startedAt) >= this.periodMs;
  }

  /** 完成战斗，生成并写入独立战报存储。 */
  finalizeSession(sessionId, {
    outcome = 'draw',
    summary = null,
    endedAt = null,
    tags = [],
    metrics = null
  } = {}) {
    const session = this._sessions.get(sessionId);
    if (!session) return null;
    const end = nowMs(endedAt != null ? endedAt : this._now());
    const durationMs = Math.max(0, end - session.startedAt);
    const tSec = Math.max(0, Math.round(durationMs / 1000));
    const report = {
      schemaVersion: BATTLE_REPORT_SCHEMA_VERSION,
      id: session.id,
      gameId: this.gameId,
      playerId: this.playerId,
      type: session.type,
      tags: asStringList([...(session.tags || []), ...(tags || [])]),
      startedAt: session.startedAt,
      endedAt: end,
      realDurationMs: durationMs,
      gameDay: session.gameDay,
      location: clone(session.location || {}),
      sides: clone(session.sides || []),
      outcome: String(outcome || 'draw'),
      summary: String(summary || '').trim() || this._defaultSummary(session, outcome),
      milestones: [...session.milestones],
      meritMetrics: clone(session.merit || createEmptyMeritMetrics()),
      entries: [...session.entries, {
        order: session.entries.length,
        kind: 'end',
        tSec,
        text: String(summary || '').trim() || this._defaultSummary(session, outcome),
        ...(metrics && typeof metrics === 'object' ? { metrics: clone(metrics) } : {})
      }]
    };
    this._sessions.delete(sessionId);
    // 模块 18：战斗收尾统一结算军功（幂等由账本按 battleId 去重）；回调必须在落库前执行，
    // 以便 report.merit 明细随战报一起保存/回看。回调异常隔离，不阻断战报归档。
    if (typeof this.onFinalized === 'function') {
      try {
        this.onFinalized(report);
      } catch (error) {
        // 消费方错误隔离
      }
    }
    this._reportRefs.push(report.id);
    if (this._reportRefs.length > 256) this._reportRefs.splice(0, this._reportRefs.length - 256);
    if (this.store?.saveReport) {
      try {
        const pending = Promise.resolve(this.store.saveReport(report))
          .then(saved => {
            if (this.onSaved) {
              try { this.onSaved(saved || report); } catch { /* consumer errors isolated */ }
            }
            return saved;
          })
          .catch(() => null);
        this._pendingWrites.push(pending);
        if (this._pendingWrites.length > 64) this._pendingWrites.splice(0, this._pendingWrites.length - 64);
      } catch { /* store failure must not break battle flow */ }
    } else if (this.onSaved) {
      try { this.onSaved(report); } catch { /* isolated */ }
    }
    return report;
  }

  async flush() {
    if (this._pendingWrites.length === 0) return;
    const writes = this._pendingWrites.splice(0, this._pendingWrites.length);
    await Promise.allSettled(writes);
  }

  async listReports(filter = {}) {
    if (!this.store?.listReports) return [];
    return this.store.listReports({ ...filter, gameId: filter.gameId || this.gameId, playerId: filter.playerId ?? this.playerId });
  }

  async getReport(id) {
    if (!id) return null;
    if (!this.store?.getReport) return null;
    return this.store.getReport(String(id));
  }

  // ─── 即时战斗战报（模块 17）────────────────────────────────

  getRealtimeSessionId(sceneId) {
    const key = String(sceneId || 'scene');
    const generation = Math.max(1, Math.floor(Number(this._realtimeGeneration.get(key)) || 1));
    return `battle:${this.gameId}:${this.playerId || 'local'}:realtime:${key}:${generation}`;
  }

  _bumpRealtimeGeneration(sceneId) {
    const key = String(sceneId || 'scene');
    const next = Math.max(1, Math.floor(Number(this._realtimeGeneration.get(key)) || 1)) + 1;
    this._realtimeGeneration.set(key, next);
  }

  ensureRealtimeSession({
    sceneId = 'scene',
    location = null,
    gameDay = null,
    startedAt = null,
    tags = []
  } = {}) {
    const id = this.getRealtimeSessionId(sceneId);
    const existing = this._sessions.get(id);
    if (existing) return existing;
    return this.beginSession({
      id,
      type: BATTLE_REPORT_TYPES.realtimeBattle,
      tags: ['realtime', String(sceneId || 'scene'), ...(Array.isArray(tags) ? tags : [])],
      location: location || { sceneId: String(sceneId || 'scene'), name: String(sceneId || '战场') },
      gameDay,
      startedAt,
      sides: [
        { id: 'ally', name: '我方', factionId: null, troopStart: 0 },
        { id: 'enemy', name: '敌方', factionId: null, troopStart: 0 }
      ]
    });
  }

  /** 即时战斗关键事件/减员写入（自动建当前场景实时战报会话）。 */
  noteRealtimeEvent(sceneId, {
    milestone = null,
    text = '',
    metrics = null,
    sideKey = null,
    casualties = 0,
    location = null,
    gameDay = null
  } = {}) {
    const session = this.ensureRealtimeSession({ sceneId, location, gameDay });
    if (milestone) this.addMilestone(session.id, { milestone, text: text || BATTLE_REPORT_MILESTONES[milestone] || milestone, metrics });
    else if (text) this.addPeriod(session.id, { text, metrics });
    if (sideKey != null && casualties > 0) this.addCasualties(session.id, sideKey, casualties);
    return session.id;
  }

  _collectRealtimeMetrics(scene) {
    const squads = scene?.npcSquadSystem?.squads?.() || [];
    let aliveMembers = 0;
    let brokenSquads = 0;
    let flagDead = 0;
    const now = Date.now();
    for (const squad of squads) {
      aliveMembers += Math.max(0, Number(squad.aliveCount) || 0);
      if (squad.flagBearerKilled === true) flagDead += 1;
      if (typeof squad._formationBreakUntil === 'number' && squad._formationBreakUntil > now) brokenSquads += 1;
    }
    return {
      squads: squads.filter(squad => (Number(squad.aliveCount) || 0) > 0).length,
      aliveMembers,
      brokenSquads,
      flagDead,
      activePlayers: 0
    };
  }

  /**
   * 每帧调用（MainBannerSystem AFTER_SCENE）：现实时间每 periodMs（默认 60s）写一条摘要；
   * 脱离交战 10s 后自动收尾生成即时战报。只在已有会话时工作（零活跃会话零开销）。
   */
  updateRealtime(scene) {
    const sceneId = String(scene?.currentSceneId || scene?.sceneId || 'scene');
    const sessionId = this.getRealtimeSessionId(sceneId);
    const session = this._sessions.get(sessionId);
    if (!session) return;
    const now = nowMs(this._now());
    if (now - session.lastPeriodAt >= this.periodMs) {
      const metrics = this._collectRealtimeMetrics(scene);
      const minute = Math.max(1, Math.round((now - session.startedAt) / this.periodMs));
      this.addPeriod(sessionId, {
        text: `第 ${minute} 分钟：在场军阵 ${metrics.squads} 队，存活 ${metrics.aliveMembers} 人。`,
        metrics
      });
    }
    const recentCombat = now - (Number(scene?._formationCombatAt) || 0) < 15000;
    const inCombat = scene?.combatSystem?.isInCombat?.() === true || recentCombat;
    if (inCombat) {
      session._idleSince = 0;
      return;
    }
    if (!session._idleSince) session._idleSince = now;
    if (now - session._idleSince >= 10000) {
      const report = this.finalizeSession(sessionId, {
        outcome: 'draw',
        summary: '即时战斗结束：脱离交战，战报已归档。',
        endedAt: now
      });
      if (report) this._bumpRealtimeGeneration(sceneId);
    }
  }

  finalizeRealtime(sceneId, options = {}) {
    const key = String(sceneId || 'scene');
    const id = this.getRealtimeSessionId(key);
    if (!this._sessions.has(id)) return null;
    const report = this.finalizeSession(id, options);
    if (report) this._bumpRealtimeGeneration(key);
    return report;
  }

  _nextId() {
    this._seq += 1;
    return createBattleReportId({
      gameId: this.gameId,
      playerId: this.playerId,
      sequence: this._seq,
      bootNonce: this.bootNonce
    });
  }

  _normalizeSides(sides) {
    const list = Array.isArray(sides) ? sides : [];
    return list.map((side, index) => ({
      id: String(side?.id || `side-${index + 1}`),
      factionId: side?.factionId != null ? String(side.factionId) : null,
      armyId: side?.armyId != null ? String(side.armyId) : null,
      name: String(side?.name || side?.factionId || `方 ${index + 1}`),
      commanderHeroId: side?.commanderHeroId != null ? String(side.commanderHeroId) : null,
      commanderName: side?.commanderName != null ? String(side.commanderName) : null,
      troopStart: Number.isFinite(Number(side?.troopStart)) ? Math.max(0, Number(side.troopStart)) : 0,
      troopEnd: Number.isFinite(Number(side?.troopEnd)) ? Math.max(0, Number(side.troopEnd)) : (Number.isFinite(Number(side?.troopStart)) ? Math.max(0, Number(side.troopStart)) : 0),
      casualties: Math.max(0, Number(side?.casualties) || 0)
    }));
  }

  _recordMilestone(session, milestone, metrics = null) {
    if (!milestone) return;
    if (!session.milestones.includes(milestone)) session.milestones.push(milestone);
    const tag = MILESTONE_TAGS[milestone];
    if (tag && !session.tags.includes(tag)) session.tags.push(tag);
    this._bumpMeritMetric(session, milestone, metrics);
  }

  /** 里程碑计数 → 军功结算 metrics（多次阵破/斩将/夺旗按次数累计，不被去重吞掉）。 */
  _bumpMeritMetric(session, milestone, metrics = null) {
    const merit = session.merit || (session.merit = createEmptyMeritMetrics());
    switch (milestone) {
      case 'firstLanding':
        merit.firstLanding = Math.max(0, Number(merit.firstLanding) || 0) + 1;
        break;
      case 'formationBroken':
        merit.formationBroken = Math.max(0, Number(merit.formationBroken) || 0) + 1;
        break;
      case 'largestFormationBroken':
        merit.largestFormationBroken = Math.max(0, Number(merit.largestFormationBroken) || 0) + 1;
        break;
      case 'commanderSlain': {
        const tier = normalizeMeritTier(metrics?.tier || metrics?.commanderTier, 'general');
        merit.commanderSlain[tier] = Math.max(0, Number(merit.commanderSlain[tier]) || 0) + 1;
        break;
      }
      case 'bannerCaptured': {
        const tier = normalizeMeritTier(metrics?.tier || metrics?.bannerTier, 'general');
        merit.bannerCaptured[tier] = Math.max(0, Number(merit.bannerCaptured[tier]) || 0) + 1;
        break;
      }
      default:
        break;
    }
  }

  _normalizeText(text) {
    return typeof text === 'string' ? text.trim() : '';
  }

  _defaultSummary(session, outcome) {
    const label = BATTLE_REPORT_TYPES.strategicSiege === session.type ? '围城'
      : BATTLE_REPORT_TYPES.strategicAssault === session.type ? '强攻'
        : BATTLE_REPORT_TYPES.strategicField === session.type ? '野战'
          : BATTLE_REPORT_TYPES.strategicRaid === session.type ? '劫掠' : '战斗';
    const resultText = outcome === 'attackerWin' ? '攻方胜'
      : outcome === 'defenderWin' ? '守方胜'
        : outcome === 'retreat' ? '撤退'
          : outcome === 'aborted' ? '中断' : '平局';
    return `${label}结束：${resultText}（历时 ${formatBattleDuration(session.startedAt ? nowMs(this._now()) - session.startedAt : 0)}）`;
  }
}

export default BattleReportSystem;
