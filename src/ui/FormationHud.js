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
 * FormationHud - 军阵状态 HUD 与减员动画（模块 16 阶段 3）
 *
 * - 人数壳徽章：按当前有效壳层级以中文队伍名展示（伍5 / 什10 / 队50 / 屯100 / 曲500 / 部1000，25 纯内部块不显示），
 *   显示「队伍名 存活人数/壳容量」与人数格条（非个人血条）；文本用阵营色区分敌我（敌红/友绿），只画视野内。
 * - Boss/将领个人血条常显（P42）：不被队伍人数格条取代、不隐藏；有将领的队伍在人数格条冠名展示（如「张角队 40/50」），
 *   将领本人头顶仍并行显示其个人血条。
 * - 减员动画：收到 FormationCombatSystem 的阵亡事件时，在阵亡成员世界坐标处画扩散环 +
 *   聚合飘字「阵亡 -N」并淡出（纯 Canvas 2D，零 DOM，动画列表上限截断）。
 * - 性能：编制池扫描 120ms 节流（10Hz 足够 UI 读取），逐帧只画缓存的徽章与少量动画。
 */
import {
  getFormationPoolMembers,
  computeFormationPoolHp,
  resolveEffectivePoolForSquad,
  isFormationBroken,
  getFormationBreakRatio
} from '../systems/FormationPool.js';
import { NPC_BU_SIZE, NPC_QU_SIZE, NPC_BIG_SQUAD_SIZE } from '../systems/NpcSquadSystem.js';
import { isHostileTarget, isHostileFaction } from '../core/FactionRules.js';

/** 血条前的中文队伍名（P42：可见壳仅 伍5×1 → 什5×2 → 队50 → 屯100 → 曲500 → 部1000；25 是内部块容量，不设 5x5 队标签）。 */
export const FORMATION_TIER_LABELS = Object.freeze({
  bu: '部',
  qu: '曲',
  big: '屯',
  team: '队',
  '5x2': '什',
  '5x1': '伍'
});

/**
 * 队伍人数格条样式（P41/P43）：
 * - 自身/友方军队用琥珀金色格（SQUAD_BAR_OWN_GOLD = #eab44c），敌方军队用朱红色格（SQUAD_BAR_ENEMY_RED = #e2543f）；
 * - 形状统一为分段人数格条（与个人红绿连续血条区分），颜色负责区分敌我（我方金格、敌方红格，混战一眼分清）；
 * - SQUAD_BAR_GOLD 开关保留：设为 false 时退回「按阵营关系色填充格条」的旧兼容行为。
 */
export const SQUAD_BAR_GOLD = true;
export const SQUAD_BAR_OWN_GOLD = '#eab44c';
export const SQUAD_BAR_ENEMY_RED = '#e2543f';

/** 人数格条是否代表己方/友方（优先取 _collectPools 写入的 isFriendly，回退到阵营关系色）。 */
export function isFriendlySquadPool(pool) {
  if (pool?.isFriendly === true) return true;
  if (pool?.isFriendly === false) return false;
  return pool?.color === '#55c86a';
}

/** 解析人数格条点亮格颜色：己方金格、敌方红格（SQUAD_BAR_GOLD=false 时回退池阵营色）。 */
export function resolveSquadBarLitColor(pool) {
  if (!SQUAD_BAR_GOLD) return pool?.color || SQUAD_BAR_OWN_GOLD;
  return isFriendlySquadPool(pool) ? SQUAD_BAR_OWN_GOLD : SQUAD_BAR_ENEMY_RED;
}

/** 人数格条格数（伍 5 格=1格1人、什 10 格=1格1人、25 队块 5 格=1格5人、50/100/500/1000 大层 10 格=1/10编制）。 */
export function resolveSquadBarSegmentCount(capacity) {
  const cap = Math.max(1, Number(capacity) || 5);
  if (cap <= 5) return 5;
  if (cap <= 10) return 10;
  if (cap <= 25) return 5;
  return 10;
}

/** 最小编制伍 = 5 人（伍 5×1）：初始编组 1~4 人余数按单个算；已成伍壳减员到伍 2/5 仍显示伍人数条，降至 1 人才破为单兵。 */
export const FORMATION_TEAM_MIN_3X3 = 5;
/** 主将（玩家操控实体）绑定“最近的己方队伍”的最大搜索距离（世界像素）。 */
export const MAIN_GENERAL_TEAM_RANGE = 600;
const EMPTY_OVERHEAD_INFO = Object.freeze({ hideOwnBar: false, teamLabel: '' });

const POOL_SCAN_INTERVAL_MS = 120;
const MAX_BADGES = 18;
const MAX_ANIMATIONS = 24;

export class FormationHud {
  constructor(scene) {
    this.scene = scene;
    this._pools = [];
    this._poolScanAt = 0;
    this._animations = [];
    /** @type {Array<{entity:Object}>} 120ms 节流收集的旗手（身上小旗绘制） */
    this._flagBearers = [];
    /** 主将绑定的最近己方队伍（{squad, aliveCount, tierLabel, ...}|null） */
    this._mainGeneralTeamInfo = null;
    /** 主将自身头顶血条门控（{hideOwnBar, teamLabel}） */
    this._playerOverheadInfo = EMPTY_OVERHEAD_INFO;
    /** 其他将领实体 → 自身头顶血条门控（Map<entity, {hideOwnBar, teamLabel}>） */
    this._generalOverheadInfo = new Map();
    /** 将领层实体集合（scene.getLegionGenerals，10Hz 刷新） */
    this._legionGeneralSet = null;
  }

  /** FormationCombatSystem 回调：军阵受击/减员事件 → 减员动画。 */
  notifyFormationDamage(info) {
    if (!info) return;
    const killedCount = Math.max(0, Math.floor(Number(info.killedCount) || 0));
    if (killedCount <= 0) return;
    const killedPositions = Array.isArray(info.killedPositions) ? info.killedPositions.slice(0, 8) : [];
    this._animations.push({
      kind: 'attrition',
      x: Number(info.x) || 0,
      y: Number(info.y) || 0,
      killedCount,
      killedPositions,
      startedAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      duration: 760
    });
    if (this._animations.length > MAX_ANIMATIONS) {
      this._animations.splice(0, this._animations.length - MAX_ANIMATIONS);
    }
  }

  /** FormationCombatSystem 回调：陷阵破阵 / 旗手阵亡事件 → 碎裂环 + 飘字。 */
  notifyFormationBreak(info) {
    if (!info) return;
    this._animations.push({
      kind: 'break',
      x: Number(info.x) || 0,
      y: Number(info.y) || 0,
      killedCount: 0,
      killedPositions: [],
      label: info.flagBearerKilled === true ? '旗倒' : '阵破',
      startedAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      duration: 900
    });
    if (this._animations.length > MAX_ANIMATIONS) {
      this._animations.splice(0, this._animations.length - MAX_ANIMATIONS);
    }
  }

  _now() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  _playerEntity() {
    const scene = this.scene;
    return scene?.playerEntity || scene?.context?.player?.entity || null;
  }

  _entityName(entity) {
    if (!entity) return '';
    const comp = entity.getComponent?.('name');
    return String(comp?.name || entity.name || '').trim();
  }

  /** 将领判定：玩家 / Boss·将领标记 / 将领层（scene.getLegionGenerals）成员。 */
  _isGeneralEntity(entity, legionSet = this._legionGeneralSet) {
    if (!entity) return false;
    if (entity.type === 'player') return true;
    if (entity.isBoss === true || entity.isGeneral === true) return true;
    if (Array.isArray(entity.tags) && entity.tags.includes('boss')) return true;
    return legionSet ? legionSet.has(entity) : false;
  }

  /** 将领层实体集合：兼容 getLegionGenerals 返回实体数组或 {entity} 数组。 */
  _collectLegionGeneralSet() {
    let raw = null;
    try {
      raw = this.scene?.getLegionGenerals?.();
    } catch (_) {
      raw = null;
    }
    if (!Array.isArray(raw)) return null;
    const set = new Set();
    for (let index = 0; index < raw.length; index += 1) {
      const item = raw[index];
      if (!item) continue;
      const entity = typeof item.getComponent === 'function' ? item : (item.entity || null);
      if (entity) set.add(entity);
    }
    return set;
  }

  /** 队伍内的将领：优先 squad.commander（存活），否则扫存活成员里的将领实体。 */
  _resolveSquadGeneral(squad, legionSet) {
    const commander = squad?.commander;
    if (commander && commander.isDead !== true && commander.isDying !== true
      && this._isGeneralEntity(commander, legionSet)) {
      return commander;
    }
    const alive = Array.isArray(squad?.alive) ? squad.alive : [];
    for (let index = 0; index < alive.length; index += 1) {
      const member = alive[index];
      if (!member || member.isDead === true || member.isDying === true) continue;
      if (this._isGeneralEntity(member, legionSet)) return member;
    }
    return null;
  }

  /** 高层编制节点（部/曲/百人/大队）内查找第一个存活将领。 */
  _findGeneralInGroup(group, squadGeneralMap) {
    if (!group || !squadGeneralMap) return null;
    if (Array.isArray(group.qus)) {
      for (let index = 0; index < group.qus.length; index += 1) {
        const found = this._findGeneralInGroup(group.qus[index], squadGeneralMap);
        if (found) return found;
      }
      return null;
    }
    if (Array.isArray(group.bigs)) {
      for (let index = 0; index < group.bigs.length; index += 1) {
        const found = this._findGeneralInGroup(group.bigs[index], squadGeneralMap);
        if (found) return found;
      }
      return null;
    }
    const squads = group.alive || group.squads || [];
    for (let index = 0; index < squads.length; index += 1) {
      const info = squadGeneralMap.get(squads[index]);
      if (info) return info;
    }
    return null;
  }

  /** 编制节点（部/曲/百人/大队）是否包含指定队伍。 */
  _groupContainsSquad(group, squad) {
    if (!group || !squad) return false;
    if (Array.isArray(group.qus)) {
      return group.qus.some(qu => this._groupContainsSquad(qu, squad));
    }
    if (Array.isArray(group.bigs)) {
      return group.bigs.some(big => this._groupContainsSquad(big, squad));
    }
    const squads = group.alive || group.squads || [];
    return squads.includes(squad);
  }

  /** 已显示队伍血条的池里找到包含该队伍的池（用于将领自身血条门控与编制标注）。 */
  _findDisplayedPoolForSquad(pools, squad) {
    if (!squad) return null;
    for (let index = 0; index < pools.length; index += 1) {
      const pool = pools[index];
      if (pool.kind === 'squad') {
        if (pool.node === squad) return pool;
        continue;
      }
      if (pool.kind === 'big') {
        const aliveSquads = pool.node?.alive || pool.node?.squads || [];
        if (aliveSquads.includes(squad)) return pool;
        continue;
      }
      if (this._groupContainsSquad(pool.node, squad)) return pool;
    }
    return null;
  }

  /**
   * 主将（玩家操控实体）绑定“最近的己方队伍”：优先无将领的普通己方队伍，
   * 其次任意己方队伍；超出 MAIN_GENERAL_TEAM_RANGE 或无己方队伍返回 null。
   */
  _findMainGeneralTeam(squads, player, squadGeneralMap) {
    if (!player || player.isDead === true || player.isDying === true) return null;
    // 主将本身已在某支编制队伍里（如入编的将领被切控）：直接以该队伍为主将队伍
    const ownSquad = player.npcSquad || null;
    if (ownSquad && squads.includes(ownSquad) && (Number(ownSquad.aliveCount) || 0) > 0) {
      const aliveCount = Number(ownSquad.aliveCount) || 0;
      const cap = Number(ownSquad.capacity) || aliveCount;
      const hasTeam = ownSquad.team && !ownSquad.team._dissolved;
      const spec = hasTeam ? { tier: 'team', capacity: 50 } : { tier: cap <= 5 ? '5x1' : '5x2', capacity: cap <= 5 ? 5 : 10 };
      return {
        squad: ownSquad,
        aliveCount,
        tier: spec.tier,
        capacity: spec.capacity,
        tierLabel: FORMATION_TIER_LABELS[spec.tier] || spec.tier || '',
        distance: 0
      };
    }
    const playerPos = player.getComponent?.('transform')?.position;
    if (!playerPos || !Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.y)) return null;
    let nearest = null;
    let nearestDistance = Infinity;
    let nearestPlain = null;
    let nearestPlainDistance = Infinity;
    for (let index = 0; index < squads.length; index += 1) {
      const squad = squads[index];
      const aliveCount = Number(squad?.aliveCount) || 0;
      if (aliveCount <= 0) continue;
      const alive = Array.isArray(squad.alive) ? squad.alive : [];
      let rep = null;
      for (let memberIndex = 0; memberIndex < alive.length; memberIndex += 1) {
        const member = alive[memberIndex];
        if (!member || member === player || member.isDead === true || member.isDying === true) continue;
        rep = member;
        break;
      }
      if (!rep) continue;
      if (isHostileFaction(player, rep) === true) continue;
      const center = squad.center;
      if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) continue;
      const distance = Math.hypot(center.x - playerPos.x, center.y - playerPos.y);
      if (distance > MAIN_GENERAL_TEAM_RANGE) continue;
      const candidate = { squad, aliveCount, distance };
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = candidate;
      }
      if (!squadGeneralMap.has(squad) && distance < nearestPlainDistance) {
        nearestPlainDistance = distance;
        nearestPlain = candidate;
      }
    }
    const chosen = nearestPlain || nearest;
    if (!chosen) return null;
    const cap = Number(chosen.squad.capacity) || chosen.aliveCount || 5;
    const hasTeam = chosen.squad.team && !chosen.squad.team._dissolved;
    const spec = hasTeam ? { tier: 'team', capacity: 50 } : { tier: cap <= 5 ? '5x1' : '5x2', capacity: cap <= 5 ? 5 : 10 };
    return {
      squad: chosen.squad,
      aliveCount: chosen.aliveCount,
      tier: spec.tier,
      capacity: spec.capacity,
      tierLabel: FORMATION_TIER_LABELS[spec.tier] || spec.tier || '',
      distance: chosen.distance
    };
  }

  /**
   * 将领/主将自身头顶血条门控（P42：个人血条恒常显，hideOwnBar 恒 false）：
   * - 无论所在队伍是否显示人数格条，Boss/将领本人的个人血条都继续显示；
   * - teamLabel 仅作其所在编制层级的说明标签（伍/什/队/屯/曲/部），散兵/孤员为 ''。
   * @returns {{hideOwnBar:boolean, teamLabel:string}|null} null = 非将领实体（按普通单位规则）
   */
  getGeneralOverheadInfo(entity) {
    if (!entity) return null;
    const player = this._playerEntity();
    if (player && entity === player) return this._playerOverheadInfo;
    if (!this._isGeneralEntity(entity, this._legionGeneralSet)) return null;
    return this._generalOverheadInfo.get(entity) || EMPTY_OVERHEAD_INFO;
  }

  /** 扫描当前有效人数壳池（120ms 节流；高层未破壳优先，破壳下钻到下级壳，<5 散兵不入池）。 */
  _collectPools(now) {
    if (now - this._poolScanAt < POOL_SCAN_INTERVAL_MS) return;
    this._poolScanAt = now;
    const pools = this._pools;
    pools.length = 0;
    const flags = this._flagBearers;
    flags.length = 0;
    const system = this.scene?.npcSquadSystem;
    if (!system) {
      this._mainGeneralTeamInfo = null;
      this._playerOverheadInfo = EMPTY_OVERHEAD_INFO;
      this._generalOverheadInfo.clear();
      return;
    }
    const legionSet = this._collectLegionGeneralSet();
    this._legionGeneralSet = legionSet;
    const squads = system.squads?.() || [];
    const squadGeneralMap = new Map();
    for (let index = 0; index < squads.length; index += 1) {
      const squad = squads[index];
      const aliveCount = Number(squad?.aliveCount) || 0;
      if (aliveCount <= 0) continue;
      const flagBearer = squad.flagBearer;
      if (flagBearer && squad.flagBearerKilled !== true && flagBearer.isDead !== true && flagBearer.isDying !== true) {
        flags.push({ entity: flagBearer });
      }
      const general = this._resolveSquadGeneral(squad, legionSet);
      if (general) squadGeneralMap.set(squad, { entity: general, name: this._entityName(general) });
    }
    const player = this._playerEntity();
    const playerName = this._entityName(player);
    const mainTeam = this._findMainGeneralTeam(squads, player, squadGeneralMap);
    this._mainGeneralTeamInfo = mainTeam;
    const mainTeamSquad = mainTeam?.squad || null;
    const pushPool = (kind, tier, capacity, aliveCount, node, generalName, isMainGeneralTeam) => {
      pools.push({
        kind,
        tier,
        capacity,
        aliveCount,
        node,
        generalName: generalName || '',
        isMainGeneralTeam: isMainGeneralTeam === true
      });
    };
    const poolOfSquad = new Map();
    const pushedNodes = new Set();
    for (const squad of squads) {
      const aliveCount = Number(squad?.aliveCount ?? squad?.alive?.length) || 0;
      if (aliveCount <= 0) continue;
      const poolInfo = resolveEffectivePoolForSquad(squad, now);
      if (!poolInfo || poolInfo.aliveCount <= 0) continue;
      poolOfSquad.set(squad, poolInfo);
      if (pushedNodes.has(poolInfo.node)) continue;
      pushedNodes.add(poolInfo.node);
      const isBound = poolInfo.kind === 'squad'
        ? mainTeamSquad === poolInfo.node
        : mainTeamSquad != null && this._groupContainsSquad(poolInfo.node, mainTeamSquad);
      const generalInfo = poolInfo.kind === 'squad'
        ? (squadGeneralMap.get(poolInfo.node) || (isBound && playerName ? { name: playerName } : null))
        : (this._findGeneralInGroup(poolInfo.node, squadGeneralMap) || (isBound && playerName ? { name: playerName } : null));
      pushPool(poolInfo.kind, poolInfo.tier, poolInfo.capacity, poolInfo.aliveCount, poolInfo.node, generalInfo?.name || '', isBound);
    }

    // 将领自身血条门控：所在队伍有已显示队伍血条 → 隐藏自身；否则显自身并标当前编制名
    const generalOverhead = this._generalOverheadInfo;
    generalOverhead.clear();
    for (const [squad, info] of squadGeneralMap) {
      const pool = poolOfSquad.get(squad) && pushedNodes.has(poolOfSquad.get(squad).node) ? poolOfSquad.get(squad) : null;
      if (pool) {
        generalOverhead.set(info.entity, {
          hideOwnBar: false,
          teamLabel: FORMATION_TIER_LABELS[pool.tier] || pool.tier || ''
        });
      } else {
        const cap = Number(squad.capacity) || Number(squad.aliveCount) || 0;
        const teamLabel = cap === 5 ? '伍' : (cap === 10 ? '什' : '');
        generalOverhead.set(info.entity, {
          hideOwnBar: false,
          teamLabel: cap >= 5 && cap <= 10 && Number(squad.aliveCount) >= 2 ? teamLabel : ''
        });
      }
    }
    let playerInfo = EMPTY_OVERHEAD_INFO;
    if (mainTeam) {
      const teamPool = pools.find(pool => pool.isMainGeneralTeam === true) || null;
      if (teamPool) {
        playerInfo = {
          hideOwnBar: false,
          teamLabel: FORMATION_TIER_LABELS[teamPool.tier] || teamPool.tier || ''
        };
      }
    }
    this._playerOverheadInfo = playerInfo;
    // 10Hz 扫描时缓存 HP 池读数/阵营色/阵破状态，逐帧渲染零池遍历
    const wallNow = Date.now();
    for (let index = 0; index < pools.length; index += 1) {
      const pool = pools[index];
      pool.members = getFormationPoolMembers(pool);
      pool.hp = computeFormationPoolHp(pool.members);
      pool.color = this._relationColor(pool);
      pool.isFriendly = pool.color === '#55c86a';
      pool.broken = isFormationBroken(pool.node, wallNow);
      pool.breakRatio = pool.broken ? 1 : getFormationBreakRatio(pool.node, wallNow);
    }
  }

  _relationColor(pool) {
    const members = pool.members || getFormationPoolMembers(pool);
    let rep = null;
    for (let index = 0; index < members.length; index += 1) {
      const candidate = members[index];
      if (candidate && candidate.isDead !== true && candidate.isDying !== true) {
        rep = candidate;
        break;
      }
    }
    const player = this._playerEntity();
    if (player && rep && isHostileTarget(player, rep)) return '#e2543f';
    if (rep && (rep.faction === 'ally' || rep.faction === 'friendly' || rep.type === 'player')) return '#55c86a';
    return '#e2543f';
  }

  _drawPoolBadge(ctx, pool, camera, width, height) {
    const node = pool.node;
    if (!node?.center) return;
    const screen = camera.worldToScreen(node.center.x, node.center.y);
    if (!screen) return;
    if (screen.x < -160 || screen.x > width + 160 || screen.y < -40 || screen.y > height + 90) return;
    const broken = pool.broken === true;
    const tierLabel = FORMATION_TIER_LABELS[pool.tier] || pool.tier || '';
    const generalName = String(pool.generalName || '').trim();
    // 人数壳条：分子=当前存活人数、分母=固定编制容量（队 45/50、什 6/10、伍 2/5），明确表达「军队人数」而非个人血条
    const displayAlive = Math.max(0, Math.floor(Number(pool.aliveCount) || 0));
    const baseLabel = `${generalName}${tierLabel} ${displayAlive}/${pool.capacity}`;
    const label = broken ? `${baseLabel} · 阵破` : baseLabel;
    const barWidth = 64;
    const barHeight = 6;
    const cx = Math.round(screen.x);
    const x = cx - barWidth / 2;
    const y = Math.round(screen.y - 46);
    const color = broken ? '#ffb347' : (pool.color || '#e2543f');
    const breakRatio = broken ? 1 : Math.max(0, Math.min(1, Number(pool.breakRatio) || 0));
    const showBreakBar = broken || breakRatio > 0;
    ctx.save();
    // 底板宽度随文字自适应（「张梁队 100/100 · 阵破」等比旧版更长）
    ctx.font = 'bold 10px system-ui, sans-serif';
    const textWidth = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : label.length * 10;
    const boardWidth = Math.max(68, Math.ceil(textWidth) + 14);
    const boardHeight = showBreakBar ? 33 : 27;
    // 底板
    ctx.fillStyle = 'rgba(12, 10, 8, 0.72)';
    this._roundRect(ctx, cx - boardWidth / 2, y - 15, boardWidth, boardHeight, 3);
    ctx.fill();
    ctx.strokeStyle = broken ? 'rgba(255, 179, 71, 0.85)' : 'rgba(201, 162, 39, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // 文本
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(label, cx, y - 5);
    // 人数格条（一格一格的人数槽）：按剩余人数比例点亮格子，空格留暗框，避免误读成单人连续血条
    const segs = resolveSquadBarSegmentCount(pool.capacity);
    const gap = segs > 6 ? 1.5 : 2;
    const segW = (barWidth - gap * (segs - 1)) / segs;
    const litCount = displayAlive <= 0 ? 0 : Math.max(1, Math.min(segs, Math.ceil((displayAlive / Math.max(1, pool.capacity)) * segs)));
    for (let i = 0; i < segs; i += 1) {
      const sx = x + i * (segW + gap);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(sx, y + 4, segW, barHeight);
      if (i < litCount) {
        ctx.fillStyle = resolveSquadBarLitColor(pool);
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      }
      ctx.fillRect(sx, y + 4, segW, barHeight);
    }
    // 破阵进度条（陷阵）：金色累积，满值转为阵破标识
    if (showBreakBar) {
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x, y + 12, barWidth, 3);
      ctx.fillStyle = broken ? '#ff8a2b' : '#ffd166';
      ctx.fillRect(x, y + 12, Math.max(1, Math.round(barWidth * breakRatio)), 3);
    }
    ctx.restore();
  }

  _drawAnimations(ctx, camera, now) {
    const animations = this._animations;
    for (let index = animations.length - 1; index >= 0; index -= 1) {
      const anim = animations[index];
      const elapsed = now - anim.startedAt;
      if (elapsed >= anim.duration) {
        animations.splice(index, 1);
        continue;
      }
      const progress = Math.max(0, Math.min(1, elapsed / anim.duration));
      const alpha = 1 - progress;
      const screen = camera.worldToScreen(anim.x, anim.y);
      if (!screen) continue;
      const isBreak = anim.kind === 'break';
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      if (isBreak) {
        // 陷阵破阵：双层金色碎裂环 + 「阵破」飘字
        ctx.strokeStyle = '#ffb347';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y - 20, 10 + progress * 34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y - 20, 4 + progress * 22, 0, Math.PI * 2);
        ctx.stroke();
        const rise = progress * 26;
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillStyle = '#ffb347';
        const text = anim.label || '阵破';
        ctx.strokeText(text, screen.x, screen.y - 40 - rise);
        ctx.fillText(text, screen.x, screen.y - 40 - rise);
        ctx.restore();
        continue;
      }
      // 扩散环
      ctx.strokeStyle = '#ff5a3c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y - 18, 6 + progress * 20, 0, Math.PI * 2);
      ctx.stroke();
      // 阵亡成员位置的小爆点
      for (let k = 0; k < anim.killedPositions.length; k += 1) {
        const pos = anim.killedPositions[k];
        const memberScreen = camera.worldToScreen(pos.x, pos.y);
        if (!memberScreen) continue;
        const radius = 3 + progress * 9;
        ctx.strokeStyle = 'rgba(255, 140, 90, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(memberScreen.x, memberScreen.y - 14, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 聚合飘字「阵亡 -N」
      const rise = progress * 26;
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillStyle = '#ff7a5c';
      const text = `阵亡 -${anim.killedCount}`;
      ctx.strokeText(text, screen.x, screen.y - 30 - rise);
      ctx.fillText(text, screen.x, screen.y - 30 - rise);
      ctx.restore();
    }
  }

  render(ctx) {
    const scene = this.scene;
    if (!scene) return;
    const camera = scene.camera || scene.context?.camera?.instance || null;
    if (!camera?.worldToScreen) return;
    const now = this._now();
    this._collectPools(now);
    const width = Number(scene.logicalWidth) || 1280;
    const height = Number(scene.logicalHeight) || 720;
    const pools = this._pools;
    const prioritized = pools.length > MAX_BADGES;
    let drawnCount = 0;
    // 超上限时分两遍：优先画主将绑定队伍与有将领的队伍（避免主将/将领看不到自己的队伍血条）
    for (let pass = prioritized ? 0 : 1; pass < 2 && drawnCount < MAX_BADGES; pass += 1) {
      for (let index = 0; index < pools.length && drawnCount < MAX_BADGES; index += 1) {
        const pool = pools[index];
        const priority = pool.isMainGeneralTeam === true || Boolean(pool.generalName);
        if (prioritized && ((pass === 0 && !priority) || (pass === 1 && priority))) continue;
        this._drawPoolBadge(ctx, pool, camera, width, height);
        drawnCount += 1;
      }
    }
    this._drawFlagBearers(ctx, camera, width, height);
    if (this._animations.length > 0) this._drawAnimations(ctx, camera, now);
  }

  /** 旗手身上小旗标志（模块 17）：只画视野内旗手，属表现层负担极轻。 */
  _drawFlagBearers(ctx, camera, width, height) {
    const flags = this._flagBearers;
    if (!flags || flags.length === 0) return;
    for (let index = 0; index < flags.length; index += 1) {
      const entity = flags[index]?.entity;
      const pos = entity?.getComponent?.('transform')?.position;
      if (!pos) continue;
      const screen = camera.worldToScreen(pos.x, pos.y);
      if (!screen) continue;
      if (screen.x < -24 || screen.x > width + 24 || screen.y < -40 || screen.y > height + 40) continue;
      const hostile = entity.factionId !== (this.scene?.playerEntity?.factionId || 'yellow_turban')
        && !(entity.faction === 'ally' || entity.faction === 'friendly');
      const color = hostile ? '#e2543f' : '#55c86a';
      const x = Math.round(screen.x);
      const top = Math.round(screen.y - 30);
      ctx.save();
      ctx.strokeStyle = 'rgba(24, 18, 12, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + 16);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x + 1, top);
      ctx.lineTo(x + 13, top + 4);
      ctx.lineTo(x + 1, top + 9);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  _roundRect(ctx, x, y, w, h, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }
}

export default FormationHud;
