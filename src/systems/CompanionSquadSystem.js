/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-10
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * CompanionSquadSystem - 军团名册（原随行小队；一张名册合并后即玩家军团的人数/档位/士气领域）
 *
 * 设计依据：.trae/specs/military-supply-strategy/03-army-squads.md §4.1 / §4.2 / §5.2
 *
 * 职责（纯领域，不依赖 Blackboard/场景实体）：
 * - 军团 id：rule.armyId（配置给出）——名册成员 squadMember.armyId 与姿态机整军应用同一键
 * - 可统兵（总兵力上限）：(统率 command + 官职 rankValue) × 50，封顶 10000——军团只认总兵力
 *   （2026-12-03 裁定：亲卫队时代的「名额 = floor((统率+官职)/2)」作废）
 * - 兵力池：总兵力 = 在册（同屏）成员 + 后备 reserve；1 名士兵 = 1 兵力。增兵先上场，
 *   同屏满员后编入后备；阵亡损失 1 兵力，由后备补位上场
 * - 同屏上限：rule.screenCap（缺省取 capacityMax）——同屏实体数的技术上限，不是设定
 * - 五档指令：跟随 escort / 进攻 assault / 防守 hold / 冲锋 charge / 撤退 retreat
 *   —— 姿态本体仍由 ArmyCommandSystem 姿态机执行，本系统只持有"玩家档位"并做冲锋倒计时
 * - 小队层士气：初值（从军镜像 / 征召 60）、阵亡 -2/人（单场封顶 -10）、胜利 +5、
 *   逃亡 -5、休整 +3/日、驻扎 +2/日（同日取高）、连续 3 日未休整 -3/日、clamp [5, 100]
 * - 低士气惩罚：< 10 锁定防守档、拒绝冲锋档
 * - 阵亡补位：扣后备 1 兵，约 8 秒后从入场点跑入补位（后备为空则中断）
 * - 玩家倒地：自动转防守护主，起立后恢复原档
 *
 * 场景侧（SceneCompanionSquadFlow）负责：实体注册、姿态转发、补位生成、storyState 读写。
 */

/** 战场指挥五档（玩家唯一操作；模块 15 术语重划：跟随将领/全军进攻/原地防守/骑兵冲锋/全军撤退）。 */
export const COMPANION_STANCES = Object.freeze([
  { key: 'escort', label: '跟随将领' },
  { key: 'assault', label: '全军进攻' },
  { key: 'hold', label: '原地防守' },
  { key: 'charge', label: '骑兵冲锋' },
  { key: 'retreat', label: '全军撤退' }
]);

/**
 * 解析军团 id（一张名册合并裁定）：所有玩家士兵 squadMember.armyId 统一为军团 id，
 * 由 game.project.json companionRule.armyId 给出（须是 armies 注册表里的定义），引擎不写死。
 * @param {Object} [rule] - game.project.json.companionRule
 * @returns {string} 空串 = 未配置（名册不建立，装配层负责告警）
 */
export function resolveLegionArmyId(rule = {}) {
  return typeof rule?.armyId === 'string' ? rule.armyId.trim() : '';
}

/**
 * 可统兵（总兵力上限）唯一口径：(统率 + 官职值) × 50，封顶 10000。
 * 旧写法 `floor((command + rankValue) / 2)`（亲卫名额）作废；需要兼容读的场景直接调本函数。
 * @param {{command?:number, rankValue?:number, cap?:number}} values
 * @returns {number}
 */
export function resolveCommandCap({ command = 0, rankValue = 0, cap = 10000 } = {}) {
  const ceiling = Number.isFinite(Number(cap)) ? Math.max(0, Math.floor(Number(cap))) : 10000;
  const commandValue = Math.max(0, Math.floor(Number(command) || 0));
  const rankValueNumber = Math.max(0, Math.floor(Number(rankValue) || 0));
  return Math.max(0, Math.min((commandValue + rankValueNumber) * 50, ceiling));
}

/**
 * 统兵上限主体的英雄 id：rule.heroIdWhen 按「剧情事实键 → 英雄 id」声明换绑时机，
 * 第一个在 storyState 中为 true 的事实生效；未声明或都未成立时用 rule.heroId。
 * @param {Object|null} rule - game.project.json.companionRule
 * @param {Object|null} story - storyState
 * @returns {string|null}
 */
export function resolveCommandHeroId(rule = null, story = null) {
  const switches = rule?.heroIdWhen;
  if (switches && typeof switches === 'object') {
    for (const [factKey, heroId] of Object.entries(switches)) {
      if (story?.[factKey] === true && typeof heroId === 'string' && heroId) return heroId;
    }
  }
  return typeof rule?.heroId === 'string' ? rule.heroId : null;
}

import { ARMY_FORMATION_KEYS } from './UnitCombatModifiers.js';
import { compression } from './resolvers/AttributeMath.js';

const STANCE_KEYS = new Set(COMPANION_STANCES.map(stance => stance.key));

const DEFAULT_MORALE_RULE = Object.freeze({
  initial: 60,
  deathPenalty: 2,
  deathCapPerBattle: 10,
  victoryBonus: 5,
  fleePenalty: 5,
  restBonus: 3,
  campBonus: 2,
  idleDaysBeforeDecay: 3,
  decayPerDay: 3,
  floor: 5,
  ceiling: 100,
  lowThreshold: 10
});

const clampNumber = (value, min, max) => Math.min(max, Math.max(min, value));
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

/** 成员姓氏首字（HUD 方格用）：取 id 最后一段的首字符。 */
function initialOf(unitId) {
  const segments = String(unitId || '').split(/[.:_\-/]/).filter(Boolean);
  const tail = segments[segments.length - 1] || String(unitId || '');
  return tail.slice(0, 1) || '兵';
}

export class CompanionSquadSystem {
  /**
   * @param {Object} [options]
   * @param {Object} [options.rule] - game.project.json.companionRule（缺省取内置默认）
   * @param {Function} [options.now] - 挂钟注入（ms），测试可注入
   * @param {Function} [options.getCommand] - 统御值提供器（heroes[].stats.leadership，D3 改键）
   * @param {Function} [options.getRankValue] - 官职值提供器（ranks[].value / storyState.playerRank.value）
   * @param {Function} [options.getRankLabel] - 军衔名提供器（storyState.playerRank.title / ranks[].title），HUD 状态行显示
   * @param {Function} [options.spawnMember] - 补位生成回调 (unitId, entry) => boolean
   * @param {Function} [options.onEvent] - 事件回调 (event, payload) => void
   */
  constructor({
    rule = {},
    now = () => Date.now(),
    getCommand = () => 0,
    getRankValue = () => 0,
    getRankLabel = () => '',
    spawnMember = null,
    onEvent = null
  } = {}) {
    // 同屏小兵上限 2000（引擎同屏实体预算）；capacityMax 为同屏名册技术上限
    const capacityMax = clampNumber(Math.floor(Number(rule.capacityMax) || 2000), 1, 2000);
    this.rule = {
      reinforceDelayMs: Math.max(0, Math.floor(Number(rule.reinforceDelayMs) || 8000)),
      chargeDurationMs: Math.max(0, Math.floor(Number(rule.chargeDurationMs) || 4000)),
      capacityMax,
      // 同屏上限（技术约束，不是设定）：缺省沿用 capacityMax，且不得高于 capacityMax
      screenCap: clampNumber(Math.floor(Number(rule.screenCap ?? capacityMax) || capacityMax), 1, capacityMax),
      morale: { ...DEFAULT_MORALE_RULE, ...(rule.morale || {}) }
    };
    /** 军团 id（companionRule.armyId）：名册成员与姿态机整军应用的唯一键 */
    this.armyId = resolveLegionArmyId(rule);
    this.now = now;
    this.getCommand = typeof getCommand === 'function' ? getCommand : () => 0;
    this.getRankValue = typeof getRankValue === 'function' ? getRankValue : () => 0;
    this.getRankLabel = typeof getRankLabel === 'function' ? getRankLabel : () => '';
    this.spawnMember = typeof spawnMember === 'function' ? spawnMember : null;
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};

    /** @type {string[]} 成员 unitId（整体一队，无分队） */
    this.unitIds = [];
    /** @type {Map<string, {state:'active'|'downed'|'dead', hpRatio:number, downedAt:number|null}>} */
    this.members = new Map();
    // 默认档=防守（2026-11-29 用户裁定：S02 任务执行时亲卫列表默认防守——警戒圈内自动接战，
    // 不主动追击；玩家可随时 1-5 切档，战斗沿由开战预设/玩家指令接管）
    this.stance = 'hold';
    /** 玩家是否显式切过档（随档入档）：读档据此区分「旧档遗留的默认跟随」与「玩家选择的跟随」。 */
    this.stanceChosen = false;
    /** 阵型档位（指挥条第二排；运行时战术态不入档，随场景重置为方阵） */
    this.formation = 'square';
    this.morale = this.rule.morale.initial;
    this.moraleLedger = {
      lastRestDay: null,
      lossThisFight: 0,
      lastBattleId: null,
      lastVictoryBattleId: null,
      lastDecayDay: null,
      dayBonus: {}
    };
    /** 后备兵数（兵力池中未上场的部分；补位时扣 1） */
    this.reserve = 0;
    /** 已编入后备的出兵位 id（重入 spawn / 读档时跳过，不重复入列） */
    this.consumedPlacements = new Set();
    /** 名册位蓝图提供者（场景流注入）：补位在途入档时随带，读档后据此重建 */
    this.getBlueprint = null;
    /** @type {Array<{unitId:string, readyAt:number}>} */
    this.reinforcements = [];
    this.chargeRemainingMs = 0;
    this._stanceBeforeDowned = null;
    this._downed = false;
    this._startDay = null;
  }

  // ─── 容量 ────────────────────────────────────────────────

  /** 可统兵 = 总兵力上限 = (统率 + 官职) × 50，封顶 10000（唯一设定口径）。 */
  getCommandCap() {
    return resolveCommandCap({
      command: this.getCommand(),
      rankValue: this.getRankValue()
    });
  }

  /** 同屏上限（技术约束）：名册（同屏实体）人数上限，与可统兵无关。 */
  getCapacity() {
    return this.rule.screenCap;
  }

  /**
   * 兵势 S = 总兵力 / 可统兵（0~1；可统兵为 0 时 = 0），兵力打光自动回落。
   * 军团气势 P = L(统御)·S（M3 2026-12-12 §3.4）：供 AOE 半径与 M4 伤害乘区消费。
   * @returns {number} 0~0.98+
   */
  getTroopPressure() {
    const cap = this.getCommandCap();
    const troops = this.getTroops();
    const s = cap > 0 ? Math.min(1, Math.max(0, troops / cap)) : 0;
    return compression(this.getCommand()) * s;
  }

  /** 当前在册成员数（含倒地/阵亡待补位——补位前仍占位）。 */
  getMemberCount() {
    return this.unitIds.length;
  }

  /** 后备兵数（已入池、未上场）。 */
  getReserve() {
    return this.reserve;
  }

  /** 总兵力 = 在册成员 + 后备（1 名士兵 = 1 兵力）。 */
  getTroops() {
    return this.unitIds.length + this.reserve;
  }

  /** 编入后备（同屏已满时的增兵去向）；负数=从后备冲减（抽调/折损），不允许减成负数。 */
  addReserve(count = 1) {
    const delta = Math.floor(Number(count) || 0);
    this.reserve = Math.max(0, this.reserve + delta);
    return this.reserve;
  }

  /**
   * 战略层减员唯一入口（大地图伤亡/断粮逃散）：先扣后备，再移除可牺牲的名册位。
   * 将领与当前操控者由调用方通过 protectedIds 保护；返回被移除的实体 id，
   * 场景层负责删除实体，否则下一帧实体扫描会把士兵重新登记回名册。
   * @param {number} count
   * @param {{protectedIds?: Iterable<string>}} [options]
   * @returns {{requested:number, applied:number, reserveLost:number, unitIds:string[], unapplied:number}}
   */
  applyStrategicLosses(count = 1, { protectedIds = [] } = {}) {
    let remaining = Math.max(0, Math.floor(Number(count) || 0));
    const requested = remaining;
    const reserveLost = Math.min(this.reserve, remaining);
    this.reserve -= reserveLost;
    remaining -= reserveLost;
    const protectedSet = new Set([...(protectedIds || [])].map(id => String(id)));
    const removed = [];
    for (let index = this.unitIds.length - 1; index >= 0 && remaining > 0; index -= 1) {
      const id = String(this.unitIds[index]);
      if (protectedSet.has(id)) continue;
      removed.push(id);
      remaining -= 1;
    }
    if (removed.length > 0) {
      const removedSet = new Set(removed);
      this.unitIds = this.unitIds.filter(id => !removedSet.has(String(id)));
      for (const id of removed) this.members.delete(id);
      this.reinforcements = this.reinforcements.filter(entry => !removedSet.has(String(entry.unitId)));
      this._applyMoraleLock();
    }
    return {
      requested,
      applied: reserveLost + removed.length,
      reserveLost,
      unitIds: removed,
      unapplied: remaining
    };
  }

  /** 军团 id（companionRule.armyId；空串 = 未配置）。 */
  getArmyId() {
    return this.armyId;
  }

  // ─── 名册 ────────────────────────────────────────────────

  /**
   * 设置名册（招募/读档恢复共用）。超出同屏上限时拒绝（不静默截断）。
   * @param {Object} options
   * @param {string[]} [options.unitIds]
   * @param {number} [options.morale] - 初始士气（从军=来源军团士气；征召=60）
   * @param {number} [options.reserve] - 后备兵数
   * @param {number} [options.day]
   * @returns {{ok:boolean, code?:string, capacity?:number, count?:number}}
   */
  setRoster({ unitIds = [], morale = null, reserve = 0, day = null } = {}) {
    const ids = [...new Set((Array.isArray(unitIds) ? unitIds : []).map(id => String(id || '')).filter(Boolean))];
    const capacity = this.getCapacity();
    if (ids.length > capacity) {
      return { ok: false, code: 'capacityExceeded', capacity, count: ids.length };
    }
    this.unitIds = ids;
    this.members = new Map(ids.map(id => [id, { state: 'active', hpRatio: 1, downedAt: null }]));
    if (morale != null) this.morale = this._clampMorale(morale);
    this.reserve = Math.max(0, Math.floor(Number(reserve) || 0));
    if (day != null && this._startDay == null) this._startDay = Math.floor(Number(day) || 0);
    this._applyMoraleLock();
    return { ok: true, capacity, count: this.unitIds.length };
  }

  /**
   * 追加成员（实体上场）。名册不得超同屏上限；未经入列许可直接出现的实体按新增士兵计，
   * 总兵力不得超可统兵（legionFull）。
   */
  assign(unitIds = [], { morale = null } = {}) {
    const incoming = (Array.isArray(unitIds) ? unitIds : [unitIds])
      .map(id => String(id || ''))
      .filter(id => id && !this.members.has(id));
    const capacity = this.getCapacity();
    if (incoming.length === 0) return { ok: true, capacity, count: this.unitIds.length };
    if (this.getTroops() + incoming.length > this.getCommandCap()) {
      return {
        ok: false, code: 'legionFull',
        capacity: this.getCommandCap(), count: this.getTroops() + incoming.length
      };
    }
    if (this.unitIds.length + incoming.length > capacity) {
      return { ok: false, code: 'capacityExceeded', capacity, count: this.unitIds.length + incoming.length };
    }
    for (const id of incoming) {
      this.unitIds.push(id);
      this.members.set(id, { state: 'active', hpRatio: 1, downedAt: null });
    }
    if (morale != null && this.unitIds.length === incoming.length) this.morale = this._clampMorale(morale);
    this._applyMoraleLock();
    return { ok: true, capacity, count: this.unitIds.length };
  }

  /** 遣返成员（移出名册）。 */
  dismiss(unitIds = []) {
    const removing = new Set((Array.isArray(unitIds) ? unitIds : [unitIds]).map(id => String(id || '')));
    const before = this.unitIds.length;
    this.unitIds = this.unitIds.filter(id => !removing.has(id));
    for (const id of removing) this.members.delete(id);
    this.reinforcements = this.reinforcements.filter(entry => !removing.has(entry.unitId));
    return { ok: true, removed: before - this.unitIds.length, count: this.unitIds.length };
  }

  getMembers() {
    return this.unitIds.map(id => ({ unitId: id, ...(this.members.get(id) || { state: 'active', hpRatio: 1, downedAt: null }) }));
  }

  // ─── 五档 ────────────────────────────────────────────────

  /** 士气 < 阈值时锁定非防守档（模块 3 §4.1 低士气惩罚）。 */
  isStanceLocked(stanceKey) {
    return this.morale < this.rule.morale.lowThreshold && stanceKey !== 'hold';
  }

  /**
   * 切档（玩家唯一操作）。冲锋档进入 4s 倒计时，结束后自动转进攻。
   * @returns {{ok:boolean, code?:string, stance?:string}}
   */
  setStance(stanceKey) {
    const key = String(stanceKey || '');
    if (!STANCE_KEYS.has(key)) return { ok: false, code: 'unknownStance' };
    if (this.isStanceLocked(key)) return { ok: false, code: 'moraleLocked', stance: this.stance };
    const result = this._setStanceInternal(key);
    this.stanceChosen = true;
    return result;
  }

  _setStanceInternal(stanceKey) {
    const before = this.stance;
    this.stance = stanceKey;
    this.chargeRemainingMs = stanceKey === 'charge' ? this.rule.chargeDurationMs : 0;
    if (before !== stanceKey) {
      this._emit('companion.stanceChanged', { from: before, to: stanceKey, morale: this.morale });
    }
    return { ok: true, stance: stanceKey };
  }

  getStance() { return this.stance; }

  /**
   * 切换阵型档位（指挥条第二排，非法 key 忽略；返回 {ok, formation}）。
   * 站位为手感级选择，不发事件——姿态机消费由场景流对比转发（与 _forwardStance 同式）。
   */
  setFormation(key) {
    const formationKey = String(key || '').trim();
    if (!ARMY_FORMATION_KEYS.has(formationKey)) {
      return { ok: false, code: 'unknownFormation', formation: this.formation };
    }
    const changed = this.formation !== formationKey;
    this.formation = formationKey;
    return { ok: true, formation: this.formation, changed };
  }

  getFormation() { return this.formation; }

  // ─── 士气 ────────────────────────────────────────────────

  _clampMorale(value) {
    return clampNumber(Number(value) || 0, this.rule.morale.floor, this.rule.morale.ceiling);
  }

  _applyMoraleLock() {
    if (this.morale < this.rule.morale.lowThreshold && this.stance !== 'hold') {
      this._setStanceInternal('hold');
      return true;
    }
    return false;
  }

  _changeMorale(delta, reason) {
    const before = this.morale;
    this.morale = this._clampMorale(this.morale + delta);
    const changed = this.morale !== before;
    if (changed) this._emit('companion.moraleChanged', { before, after: this.morale, delta: this.morale - before, reason });
    this._applyMoraleLock();
    return this.morale;
  }

  /**
   * 成员倒地：-2/人（单场封顶 -10），并从后备补位（扣 1 后备，8s 后上场）。
   * 阵亡 = 损失 1 兵力；同一战役内逐帧重复上报幂等（不重复扣后备/士气/发事件，换战役除外）。
   * 后备为空上报 replenishBlocked。
   * @param {string} unitId
   * @param {{battleId?:string, hpRatio?:number}} [options]
   */
  reportMemberDowned(unitId, { battleId = null, hpRatio = 0 } = {}) {
    const id = String(unitId || '');
    if (!id) return { ok: false, code: 'unknownUnit' };
    const member = this.members.get(id) || { state: 'active', hpRatio: 1, downedAt: null };
    const ledger = this.moraleLedger;
    if (member.state === 'downed' && (!battleId || ledger.lastBattleId === battleId)) {
      return { ok: true, idempotent: true, morale: this.morale, locked: this.morale < this.rule.morale.lowThreshold };
    }
    member.state = 'downed';
    member.hpRatio = clampNumber(Number(hpRatio) || 0, 0, 1);
    member.downedAt = this.now();
    this.members.set(id, member);

    if (battleId && ledger.lastBattleId !== battleId) {
      ledger.lastBattleId = battleId;
      ledger.lossThisFight = 0;
    }
    const applied = this._applyDeathPenalty();
    if (applied > 0) this._changeMorale(-applied, 'memberDowned');

    if (this.reserve > 0) {
      this.refillFromReserve(id);
    } else if (!this.hasPendingRefill(id)) {
      this._emit('companion.replenishBlocked', { unitId: id, reason: 'reserveEmpty' });
    }
    this._emit('companion.memberDowned', { unitId: id, morale: this.morale, battleId });
    return { ok: true, morale: this.morale, locked: this.morale < this.rule.morale.lowThreshold };
  }

  /** 阵亡：名册位记 dead（损失 1 兵力）；已付账的补位不取消，有后备则登记补位。 */
  reportMemberKilled(unitId, { battleId = null } = {}) {
    const id = String(unitId || '');
    if (!id) return { ok: false, code: 'unknownUnit' };
    const member = this.members.get(id) || { state: 'active', hpRatio: 1, downedAt: null };
    if (member.state === 'dead') {
      return { ok: true, idempotent: true, morale: this.morale };
    }
    member.state = 'dead';
    member.hpRatio = 0;
    this.members.set(id, member);
    this.refillFromReserve(id);
    const ledger = this.moraleLedger;
    if (battleId && ledger.lastBattleId !== battleId) {
      ledger.lastBattleId = battleId;
      ledger.lossThisFight = 0;
    }
    const applied = this._applyDeathPenalty();
    if (applied > 0) this._changeMorale(-applied, 'memberKilled');
    return { ok: true, morale: this.morale };
  }

  /**
   * 后备补位：扣 1 后备并登记该名册位 8s 后上场（倒地/阵亡共用）。
   * 已有补位在途或后备为空时不重复登记。
   * @param {string} unitId
   * @returns {boolean} 是否新登记了补位
   */
  refillFromReserve(unitId) {
    const id = String(unitId || '');
    if (!id || this.reserve <= 0 || this.hasPendingRefill(id)) return false;
    this.reserve -= 1;
    this.reinforcements.push({
      unitId: id,
      readyAt: this.now() + this.rule.reinforceDelayMs,
      blueprint: this.getBlueprint ? this.getBlueprint(id) || null : null
    });
    return true;
  }

  /** 该名册位是否已有补位在途。 */
  hasPendingRefill(unitId) {
    const id = String(unitId || '');
    return this.reinforcements.some(entry => entry.unitId === id);
  }

  /** 出兵位是否已编入后备（重入 spawn / 读档时跳过，不重复入列）。 */
  isConsumedPlacement(placementId) {
    return this.consumedPlacements.has(String(placementId || ''));
  }

  /** 出兵位的士兵编入后备时登记（与 addReserve 成对）。 */
  consumePlacement(placementId) {
    const id = String(placementId || '');
    if (id) this.consumedPlacements.add(id);
  }

  /**
   * 单场阵亡扣士气：-deathPenalty/人，累计逼近 deathCapPerBattle 时截断。
   * @returns {number} 本次实际扣除值（0 = 本场已封顶）
   * @private
   */
  _applyDeathPenalty() {
    const ledger = this.moraleLedger;
    const remaining = this.rule.morale.deathCapPerBattle - ledger.lossThisFight;
    if (remaining <= 0) return 0;
    const applied = Math.min(this.rule.morale.deathPenalty, remaining);
    ledger.lossThisFight += applied;
    return applied;
  }

  /** 战斗胜利 +5（同一 battleId 幂等）。 */
  reportBattleResult({ battleId = null, victory = false } = {}) {
    if (!victory) return { ok: true, morale: this.morale, applied: false };
    if (battleId && this.moraleLedger.lastVictoryBattleId === battleId) {
      return { ok: true, morale: this.morale, applied: false, idempotent: true };
    }
    if (battleId) this.moraleLedger.lastVictoryBattleId = battleId;
    this._changeMorale(this.rule.morale.victoryBonus, 'victory');
    return { ok: true, morale: this.morale, applied: true };
  }

  /** 玩家亲自逃亡 -5。 */
  reportPlayerFlee() {
    this._changeMorale(-this.rule.morale.fleePenalty, 'playerFlee');
    return { ok: true, morale: this.morale };
  }

  /** 休整 +3/日（同日不重复）。 */
  rest(day = null) {
    const targetDay = this._resolveDay(day);
    return this._applyDailyBonus(targetDay, this.rule.morale.restBonus, 'rest', true);
  }

  /** 军营驻扎 +2/日（与休整同日取高，不叠乘）。 */
  camp(day = null) {
    const targetDay = this._resolveDay(day);
    return this._applyDailyBonus(targetDay, this.rule.morale.campBonus, 'camp', false);
  }

  _resolveDay(day) {
    return day == null ? Math.floor(this.now() / 86400000) : Math.floor(Number(day) || 0);
  }

  _applyDailyBonus(day, amount, reason, resetsIdle) {
    const ledger = this.moraleLedger;
    const bonus = ledger.dayBonus || (ledger.dayBonus = {});
    const current = Number(bonus[day]) || 0;
    if (amount <= current) return { ok: true, morale: this.morale, applied: false, idempotent: true };
    bonus[day] = amount;
    this._changeMorale(amount - current, reason);
    if (resetsIdle) ledger.lastRestDay = day;
    return { ok: true, morale: this.morale, applied: true };
  }

  /**
   * 日切：连续 idleDaysBeforeDecay 日未休整，-decayPerDay/日（同日幂等）。
   * @param {number} day
   */
  onDayChanged(day) {
    const targetDay = Math.floor(Number(day) || 0);
    if (this._startDay == null) this._startDay = targetDay;
    const ledger = this.moraleLedger;
    const lastRest = ledger.lastRestDay == null ? this._startDay : ledger.lastRestDay;
    const idleDays = targetDay - lastRest;
    if (idleDays < this.rule.morale.idleDaysBeforeDecay) return { ok: true, morale: this.morale, decayed: false };
    if (ledger.lastDecayDay === targetDay) return { ok: true, morale: this.morale, decayed: false, idempotent: true };
    ledger.lastDecayDay = targetDay;
    this._changeMorale(-this.rule.morale.decayPerDay, 'idleDecay');
    return { ok: true, morale: this.morale, decayed: true };
  }

  // ─── 玩家倒地护主 ────────────────────────────────────────

  /** 玩家倒地 → 自动防守护主；起立 → 恢复原档（低士气/非法档回退跟随）。 */
  setPlayerDowned(downed) {
    const next = downed === true;
    if (next === this._downed) return { ok: true, changed: false, stance: this.stance };
    this._downed = next;
    if (next) {
      this._stanceBeforeDowned = this.stance;
      this._setStanceInternal('hold');
    } else {
      const restore = this._stanceBeforeDowned && STANCE_KEYS.has(this._stanceBeforeDowned)
        && !this.isStanceLocked(this._stanceBeforeDowned)
        ? this._stanceBeforeDowned
        : 'hold';
      this._stanceBeforeDowned = null;
      this._setStanceInternal(restore);
    }
    return { ok: true, changed: true, stance: this.stance };
  }

  // ─── 帧推进 ──────────────────────────────────────────────

  /**
   * 帧更新：冲锋 4s → 进攻；补位计时到期触发 spawnMember。
   * @param {number} deltaTime - 毫秒
   * @returns {{chargeConverted:boolean, reinforced:string[]}}
   */
  tick(deltaTime = 0) {
    const dt = Math.max(0, Number(deltaTime) || 0);
    let chargeConverted = false;
    if (this.stance === 'charge' && this.chargeRemainingMs > 0) {
      this.chargeRemainingMs = Math.max(0, this.chargeRemainingMs - dt);
      if (this.chargeRemainingMs === 0) {
        this._setStanceInternal('assault');
        chargeConverted = true;
      }
    }
    const reinforced = [];
    if (this.reinforcements.length > 0) {
      const now = this.now();
      const pending = [];
      for (const entry of this.reinforcements) {
        if (entry.readyAt > now) { pending.push(entry); continue; }
        const member = this.members.get(entry.unitId);
        // dead 名册位同样可被后备补位（阵亡 = 损失 1 兵，补位者顶替该位）
        if (!member) continue;
        const spawned = this.spawnMember ? this.spawnMember(entry.unitId, entry) !== false : true;
        if (!spawned) { pending.push(entry); continue; }
        member.state = 'active';
        member.hpRatio = 1;
        member.downedAt = null;
        this.members.set(entry.unitId, member);
        reinforced.push(entry.unitId);
        this._emit('companion.memberReinforced', { unitId: entry.unitId });
      }
      this.reinforcements = pending;
    }
    return { chargeConverted, reinforced };
  }

  // ─── 快照 ────────────────────────────────────────────────

  /** HUD 消费的快照。 */
  getSnapshot() {
    const members = this.unitIds.map(id => {
      const member = this.members.get(id) || { state: 'active', hpRatio: 1, downedAt: null };
      return {
        unitId: id,
        initial: initialOf(id),
        state: member.state,
        hpRatio: member.hpRatio
      };
    });
    return {
      capacity: this.getCapacity(),
      commandCap: this.getCommandCap(),
      troops: this.getTroops(),
      reserve: this.reserve,
      memberCount: members.length,
      stance: this.stance,
      morale: this.morale,
      moraleLocked: this.morale < this.rule.morale.lowThreshold,
      rankLabel: String(this.getRankLabel?.() || ''),
      members
    };
  }

  /** 入档快照（storyState.companionSquad）。 */
  serialize() {
    return {
      unitIds: [...this.unitIds],
      stance: this.stance,
      stanceChosen: this.stanceChosen === true,
      morale: this.morale,
      moraleLedger: clone(this.moraleLedger),
      reserve: this.reserve,
      consumedPlacements: [...this.consumedPlacements],
      // 补位在途（剩余毫秒 + 蓝图）：读档后继续倒计时，已扣的后备不丢
      reinforcements: this.reinforcements.map(entry => ({
        unitId: entry.unitId,
        remainingMs: Math.max(0, Math.floor(entry.readyAt - this.now())),
        blueprint: entry.blueprint ? clone(entry.blueprint) : null
      })),
      members: this.unitIds.map(id => ({ unitId: id, ...(this.members.get(id) || { state: 'active', hpRatio: 1 }) })),
      startDay: this._startDay
    };
  }

  /** 读档恢复（幂等；非法输入返回失败，不改现有状态）。 */
  restore(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.unitIds)) return { ok: false, code: 'invalidSnapshot' };
    this.unitIds = [...new Set(snapshot.unitIds.map(id => String(id || '')).filter(Boolean))];
    this.members = new Map(this.unitIds.map(id => [id, { state: 'active', hpRatio: 1, downedAt: null }]));
    for (const entry of Array.isArray(snapshot.members) ? snapshot.members : []) {
      const member = this.members.get(String(entry?.unitId || ''));
      if (!member) continue;
      member.state = ['active', 'downed', 'dead'].includes(entry.state) ? entry.state : 'active';
      member.hpRatio = clampNumber(Number(entry.hpRatio) || 0, 0, 1);
    }
    this.stanceChosen = snapshot.stanceChosen === true;
    const restoredStance = STANCE_KEYS.has(snapshot.stance) ? snapshot.stance : 'hold';
    // 读档一律降「跟随」为防守（2026-12-05 用户裁定「信众不应该自动走向张角」终裁）：
    // 跟随档会整队离开岗位，旧档里的 escort 多为指挥条误触残留（1 键时代无提示）；
    // 玩家要跟随就在会话内显式重选——档位不跨存档持久化 escort。
    this.stance = restoredStance === 'escort' ? 'hold' : restoredStance;
    this.morale = this._clampMorale(snapshot.morale);
    this.moraleLedger = {
      lastRestDay: null,
      lossThisFight: 0,
      lastBattleId: null,
      lastVictoryBattleId: null,
      lastDecayDay: null,
      dayBonus: {},
      ...(clone(snapshot.moraleLedger) || {})
    };
    this.reserve = Math.max(0, Math.floor(Number(snapshot.reserve) || 0));
    this.consumedPlacements = new Set(
      (Array.isArray(snapshot.consumedPlacements) ? snapshot.consumedPlacements : []).map(id => String(id || ''))
    );
    const now = this.now();
    this.reinforcements = (Array.isArray(snapshot.reinforcements) ? snapshot.reinforcements : [])
      .filter(entry => entry?.unitId && this.members.has(String(entry.unitId)))
      .map(entry => ({
        unitId: String(entry.unitId),
        readyAt: now + Math.max(0, Math.floor(Number(entry.remainingMs) || 0)),
        blueprint: entry.blueprint && typeof entry.blueprint === 'object' ? clone(entry.blueprint) : null
      }));
    this.chargeRemainingMs = 0;
    this._startDay = Number.isFinite(Number(snapshot.startDay)) ? Number(snapshot.startDay) : null;
    this._downed = false;
    this._stanceBeforeDowned = null;
    this._applyMoraleLock();
    return { ok: true };
  }

  _emit(event, payload) {
    try {
      this.onEvent(event, payload);
    } catch (error) {
      /* 事件订阅方异常不影响领域状态 */
    }
  }
}

export default CompanionSquadSystem;
