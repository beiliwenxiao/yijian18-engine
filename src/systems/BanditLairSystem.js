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

const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));
const num = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const DEFAULT_BANDIT_LAIR_CONFIG = Object.freeze({
  factionId: 'bandit',
  rebuildDays: 7,
  raidIntervalDays: 3,
  raidCooldownDays: 1,
  raidManpower: 36,
  maxActiveRaidsPerLair: 1,
  raidFoodRatio: 0.12,
  raidFoodCap: 240,
  treasureCopper: 600,
  treasureFood: 120,
  treasureItems: Object.freeze([
    Object.freeze({ itemId: 'resource.iron', quantity: 4 }),
    Object.freeze({ itemId: 'resource.herb', quantity: 3 })
  ])
});

/**
 * 盗匪老巢长期账：定义只读，状态按 lairId 保存。
 *
 * 老巢的守军/出征小队仍注册为 ArmyOrderSystem 单位，战略战斗与战损复用既有遭遇链；
 * 本类只负责刷新节奏、覆灭/重建、劫掠物资与剿灭奖励，不复制战斗公式。
 */
export class BanditLairSystem {
  /**
   * @param {Object} options
   * @param {Array<Object>|Map<string,Object>} [options.definitions]
   * @param {Object} [options.config]
   * @param {Function} [options.getDay]
   * @param {Function} [options.now]
   * @param {Function} [options.onEvent]
   */
  constructor({
    definitions = [],
    config = null,
    getDay = null,
    now = null,
    onEvent = null
  } = {}) {
    this.config = { ...DEFAULT_BANDIT_LAIR_CONFIG, ...(config && typeof config === 'object' ? config : {}) };
    this.getDay = typeof getDay === 'function' ? getDay : (() => 1);
    this.now = typeof now === 'function' ? now : (() => Date.now());
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;
    this.definitions = new Map();
    this.states = new Map();
    this.raids = new Map();
    this.raidCounter = 0;
    for (const definition of definitions instanceof Map ? definitions.values() : definitions) {
      this.registerDefinition(definition);
    }
  }

  registerDefinition(definition) {
    if (!definition?.id) return { ok: false, code: 'lairIdRequired' };
    this.definitions.set(String(definition.id), clone(definition));
    this._state(definition.id, { create: true });
    return { ok: true };
  }

  listDefinitions() {
    return [...this.definitions.values()].map(clone);
  }

  getDefinition(lairId) {
    return clone(this.definitions.get(String(lairId || '')) || null);
  }

  _state(lairId, { create = false } = {}) {
    const id = String(lairId || '');
    let state = this.states.get(id) || null;
    if (!state && create && this.definitions.has(id)) {
      state = {
        lairId: id,
        status: 'active',
        foundedDay: this.getDay(),
        clearedDay: null,
        rebuildDay: null,
        lastRaidDay: null,
        raidsSpawned: 0,
        raidsDefeated: 0,
        raidsSucceeded: 0,
        stolenFood: 0,
        totalLootedFood: 0,
        clearedCount: 0,
        updatedDay: this.getDay()
      };
      this.states.set(id, state);
    }
    return state;
  }

  getState(lairId) {
    return clone(this._state(lairId) || null);
  }

  listStates() {
    return [...this.states.values()].map(clone);
  }

  isActive(lairId, day = this.getDay()) {
    const state = this._state(lairId);
    if (!state) return false;
    if (state.status === 'cleared') {
      return state.rebuildDay != null && day >= Number(state.rebuildDay);
    }
    return true;
  }

  /** 日切：到期重建；返回本次重建的老巢。 */
  settleDay({ day = null } = {}) {
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const rebuilt = [];
    for (const [lairId, state] of this.states.entries()) {
      if (state.status !== 'cleared' || state.rebuildDay == null || currentDay < state.rebuildDay) continue;
      state.status = 'active';
      state.clearedDay = null;
      state.rebuildDay = null;
      state.lastRaidDay = null;
      state.stolenFood = 0;
      state.updatedDay = currentDay;
      rebuilt.push({ lairId, day: currentDay });
      this._emit('banditLair.rebuilt', { lairId, day: currentDay });
    }
    return { ok: true, day: currentDay, rebuilt };
  }

  /** 是否允许在当日派出劫掠队；不自动修改状态，spawnRaid 成功后才写 lastRaidDay。 */
  canSpawnRaid(lairId, { day = null, activeRaids = 0 } = {}) {
    const definition = this.definitions.get(String(lairId || ''));
    const state = this._state(lairId);
    if (!definition || !state || !this.isActive(lairId, day)) {
      return { ok: false, code: 'lairNotActive' };
    }
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    if (state.lastRaidDay != null) {
      const interval = Math.max(1, Math.floor(num(
        definition.raidIntervalDays ?? this.config.raidIntervalDays,
        this.config.raidIntervalDays
      )));
      if (currentDay - Number(state.lastRaidDay) < interval) {
        return { ok: false, code: 'raidCooldown', nextRaidDay: Number(state.lastRaidDay) + interval };
      }
    }
    const maxActive = Math.max(1, Math.floor(num(
      definition.maxActiveRaids ?? this.config.maxActiveRaidsPerLair,
      this.config.maxActiveRaidsPerLair
    )));
    if (Number(activeRaids) >= maxActive) return { ok: false, code: 'raidActive' };
    return { ok: true, day: currentDay };
  }

  /** 生成劫掠队事实；军团注册由调用方完成，本函数不依赖 ArmyOrderSystem。 */
  createRaid({ lairId, armyId = null, targetNodeId = null, targetPosition = null, day = null } = {}) {
    const definition = this.definitions.get(String(lairId || ''));
    const state = this._state(lairId);
    if (!definition || !state) return { ok: false, code: 'lairNotFound' };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const id = armyId || `bandit.raid.${lairId}.${++this.raidCounter}`;
    const raid = {
      raidId: id,
      lairId: definition.id,
      status: 'marching',
      spawnedDay: currentDay,
      resolvedDay: null,
      targetNodeId: targetNodeId || null,
      targetPosition: targetPosition ? clone(targetPosition) : null,
      manpower: Math.max(1, Math.floor(num(definition.raidManpower, this.config.raidManpower))),
      stolenFood: 0
    };
    this.raids.set(id, raid);
    state.lastRaidDay = currentDay;
    state.raidsSpawned += 1;
    state.updatedDay = currentDay;
    return { ok: true, raid: clone(raid) };
  }

  getRaid(raidId) {
    return clone(this.raids.get(String(raidId || '')) || null);
  }

  /**
   * 劫掠成功：从战败军团粮账按比例提取，实际掠夺量由调用方返回（不允许凭空刷粮）。
   * @param {Object} input
   * @param {string} input.armyId - 劫掠队军团 ID
   * @param {number} input.availableFood - 战败方当前可抢军粮
   * @param {number} [input.ratio]
   */
  resolveRaidSuccess({ armyId, availableFood = 0, ratio = null, day = null } = {}) {
    const raid = this.raids.get(String(armyId || ''));
    if (!raid) return { ok: false, code: 'raidNotFound' };
    if (raid.status !== 'marching') return { ok: true, idempotent: true, raid: clone(raid) };
    const definition = this.definitions.get(raid.lairId) || {};
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    const food = Math.max(0, num(availableFood, 0));
    const raidRatio = clamp(num(
      ratio ?? definition.raidFoodRatio ?? this.config.raidFoodRatio,
      this.config.raidFoodRatio
    ), 0, 1);
    const cap = Math.max(0, num(definition.raidFoodCap ?? this.config.raidFoodCap, this.config.raidFoodCap));
    const stolenFood = Math.min(food, Math.min(cap, Math.floor(food * raidRatio)));
    raid.status = 'succeeded';
    raid.resolvedDay = currentDay;
    raid.stolenFood = stolenFood;
    const state = this._state(raid.lairId);
    if (state) {
      state.raidsSucceeded += 1;
      state.stolenFood += stolenFood;
      state.totalLootedFood += stolenFood;
      state.updatedDay = currentDay;
    }
    this._emit('banditLair.raidSucceeded', { ...clone(raid) });
    return { ok: true, raid: clone(raid), stolenFood };
  }

  /** 劫掠队被击溃/溃散；不与成功账重复结算。 */
  resolveRaidDefeated({ armyId, day = null, escaped = false } = {}) {
    const raid = this.raids.get(String(armyId || ''));
    if (!raid) return { ok: false, code: 'raidNotFound' };
    if (raid.status !== 'marching') return { ok: true, idempotent: true, raid: clone(raid) };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    raid.status = escaped ? 'escaped' : 'defeated';
    raid.resolvedDay = currentDay;
    const state = this._state(raid.lairId);
    if (state) {
      if (!escaped) state.raidsDefeated += 1;
      state.updatedDay = currentDay;
    }
    this._emit('banditLair.raidDefeated', { ...clone(raid) });
    return { ok: true, raid: clone(raid) };
  }

  /**
   * 剿灭老巢：幂等；已在重建期返回 idempotent，不重复发奖励。
   * 奖励只生成描述，实际发放入口由调用方事务执行。
   */
  clearLair({ lairId, day = null, armyId = null } = {}) {
    const definition = this.definitions.get(String(lairId || ''));
    const state = this._state(lairId);
    if (!definition || !state) return { ok: false, code: 'lairNotFound' };
    const currentDay = day != null ? Math.floor(num(day, this.getDay())) : this.getDay();
    if (state.status === 'cleared') {
      return { ok: true, idempotent: true, state: clone(state), reward: null };
    }
    const rebuildDays = Math.max(1, Math.floor(num(definition.rebuildDays, this.config.rebuildDays)));
    const reward = {
      copper: Math.max(0, Math.floor(num(definition.treasureCopper, this.config.treasureCopper))),
      food: Math.max(0, Math.floor(num(definition.treasureFood, this.config.treasureFood))),
      items: clone(definition.treasureItems || this.config.treasureItems || []),
      recoveredStolenFood: state.stolenFood,
      heroId: definition.leaderHeroId || null
    };
    state.status = 'cleared';
    state.clearedDay = currentDay;
    state.rebuildDay = currentDay + rebuildDays;
    state.clearedCount += 1;
    state.updatedDay = currentDay;
    this._emit('banditLair.cleared', {
      lairId: definition.id, armyId, day: currentDay, rebuildDay: state.rebuildDay, reward: clone(reward)
    });
    return { ok: true, state: clone(state), reward };
  }

  serialize() {
    return {
      schemaVersion: 1,
      states: [...this.states.entries()].map(([lairId, state]) => [lairId, clone(state)]),
      raids: [...this.raids.entries()].map(([raidId, raid]) => [raidId, clone(raid)]),
      raidCounter: this.raidCounter
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false, code: 'invalidSnapshot' };
    this.states.clear();
    this.raids.clear();
    const states = Array.isArray(snapshot.states) ? snapshot.states : Object.entries(snapshot.states || {});
    for (const [lairId, saved] of states) {
      if (lairId == null || !saved || !this.definitions.has(String(lairId))) continue;
      const initial = this._state(lairId, { create: true });
      this.states.set(String(lairId), {
        ...initial,
        ...clone(saved),
        lairId: String(lairId),
        status: saved.status === 'cleared' ? 'cleared' : 'active'
      });
    }
    const raids = Array.isArray(snapshot.raids) ? snapshot.raids : Object.entries(snapshot.raids || {});
    // 新内容追加的老巢在旧档中没有 state：按 active 初始状态补齐，不能因 restore 被永久漏掉。
    for (const lairId of this.definitions.keys()) this._state(lairId, { create: true });
    for (const [raidId, raid] of raids) {
      if (raidId != null && raid) this.raids.set(String(raidId), clone(raid));
    }
    this.raidCounter = Math.max(0, Math.floor(num(snapshot.raidCounter, this.raids.size)));
    return { ok: true, lairs: this.states.size, raids: this.raids.size };
  }

  _emit(type, payload) {
    if (typeof this.onEvent === 'function') this.onEvent(type, payload);
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export default BanditLairSystem;
