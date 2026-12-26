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
 * NpcSquadSystem - NPC 队伍编制（军职阶梯自适应方阵 / 百人大队）与站位槽位
 *
 * 覆盖所有战斗 NPC：敌人、己方小兵、队内非操控将领、Boss（凡带 squadMember /
 * commandState / isBoss 或 type==='enemy' 的实体）。
 * 方阵规格按存活人数自适应（对齐军职：什/队/百人级，2026-12-22 用户拍板方案一）：
 * - ≤9 人：3 列内缩方阵；10 人：3×3 九宫 + 1 领队前出（什长/什级编制）；
 * - 11~16 人：4×4 方阵；17~25 人：5×5 方阵（队级，25 人上限）；
 * - 每 100 人一大队（最多 12 队兜底）：寻路按大队共享（1 次/大队），碰撞按队/大队聚合；
 * - 间距 2 个身位左右（64×44px）；远程同样按方阵展开，不挤成一堆；
 * - 槽位偏移使用模块加载时预计算的静态模板（1..25 全覆盖，逐帧仅赋值引用，零分配）。
 */
import { resolveEdgeBlockIndices, SQUAD_BLOCK_SIZE } from './CollisionPolygonProbe.js';

/** 一队上限：25 人（5×5 队级方阵；10 人时自动用 3×3+1 什级方阵） */
export const NPC_SQUAD_SIZE = SQUAD_BLOCK_SIZE;
/** 一大队上限：100 人（4×5×5 / 6×4×4 / 10×3×3+1，按实际队伍规格） */
export const NPC_BIG_SQUAD_SIZE = 100;
/** 一大队最多队伍数（兜底：残队很多时也不无限合队） */
export const NPC_BIG_SQUAD_MAX_SQUADS = 12;
/** 曲：500 人（5 个百人大队） */
export const NPC_QU_SIZE = 500;
export const NPC_QU_MAX_BIGS = 5;
/** 部：1000 人（2 曲 / 10 百人大队，最高编制） */
export const NPC_BU_SIZE = 1000;
export const NPC_BU_MAX_QUS = 2;
/** NPC 站位间距（≈2 个身位；比旧阵型 44×28 更疏） */
export const NPC_SPACING_X = 64;
export const NPC_SPACING_Y = 44;
/** 大队内队伍中心间距（5×5 队占地 4×64=256 宽 / 4×44=176 高 + 2 身位间隔） */
export const SQUAD_BLOCK_SPACING_X = 320;
export const SQUAD_BLOCK_SPACING_Y = 224;

/**
 * 预计算各存活人数的静态方阵布局（1..25）：
 * offsets[i] = 第 i 个存活成员的站位偏移；cornerFlags[i] = 是否四角/边界极值代表
 * （地形碰撞聚合时作为锚点采样，避免大间隔方阵边缘穿障）。
 * n===10 采用「3×3 九宫 + 1 领队前出」：offsets[0] 为领队位（什长）。
 */
function buildSquadLayout(count) {
  const offsets = [];
  if (count === 10) {
    offsets.push({ x: 0, y: NPC_SPACING_Y * 2 });
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        offsets.push({
          x: (col - 1) * NPC_SPACING_X,
          y: (row - 1) * NPC_SPACING_Y
        });
      }
    }
  } else {
    const cols = count <= 9 ? 3 : (count <= 16 ? 4 : 5);
    const rows = Math.max(1, Math.ceil(count / cols));
    for (let row = 0; row < rows; row += 1) {
      const rowCount = Math.min(cols, count - row * cols);
      const y = (row - (rows - 1) / 2) * NPC_SPACING_Y;
      for (let col = 0; col < rowCount; col += 1) {
        offsets.push({
          x: (col - (rowCount - 1) / 2) * NPC_SPACING_X,
          y
        });
      }
    }
  }
  offsets.length = count;
  const cornerFlags = new Array(count).fill(false);
  if (count > 1) {
    let minXi = 0;
    let maxXi = 0;
    let minYi = 0;
    let maxYi = 0;
    for (let index = 1; index < count; index += 1) {
      const offset = offsets[index];
      if (offset.x < offsets[minXi].x) minXi = index;
      if (offset.x > offsets[maxXi].x) maxXi = index;
      if (offset.y < offsets[minYi].y) minYi = index;
      if (offset.y > offsets[maxYi].y) maxYi = index;
    }
    cornerFlags[minXi] = true;
    cornerFlags[maxXi] = true;
    cornerFlags[minYi] = true;
    cornerFlags[maxYi] = true;
  }
  // 旗手 C 位：离阵心最近的槽位（5×5 = 正中 (2,2)；小阵/残队取最居中槽位）
  let flagBearerSlot = 0;
  let bestDistance = Infinity;
  for (let index = 0; index < count; index += 1) {
    const offset = offsets[index];
    const distance = offset.x * offset.x + offset.y * offset.y;
    if (distance < bestDistance) {
      bestDistance = distance;
      flagBearerSlot = index;
    }
  }
  return { offsets, cornerFlags, count, flagBearerSlot };
}

const SQUAD_LAYOUTS = new Array(NPC_SQUAD_SIZE + 1);
for (let count = 1; count <= NPC_SQUAD_SIZE; count += 1) {
  SQUAD_LAYOUTS[count] = buildSquadLayout(count);
}

function clearEntitySquadProps(entity) {
  if (!entity) return;
  entity.npcSquad = null;
  entity.npcSquadBig = null;
  entity.npcSquadId = null;
  entity.npcBigSquadId = null;
  entity.npcSquadLeader = false;
  entity.npcSquadEdge = false;
  entity.npcSquadCorner = false;
  entity.isFlagBearer = false;
  entity.npcSlotOffset = null;
  entity.npcSquadSlot = 0;
}

const BEAST_TEMPLATE_PATTERN = /(wild_wolf|wild_dog|small_game|rabbit|hare|beast|wolf)/i;

function isBeastTemplate(value) {
  return BEAST_TEMPLATE_PATTERN.test(String(value || ''));
}

/**
 * 是否非军队个体（野兽/小怪）：不进入队伍编制，不分配旗手/队伍血条。
 * 依据内容库 npcType（EntityFactory 透传）：
 * - monster：明确小怪（野兔、野狼等）→ 单独个体；
 * - monster_boss：野兽类 BOSS（如狼王，template 为野兽模板）→ 单独个体；人形 BOSS 仍按军队将领编组；
 * - 无 npcType 的旧数据：按野兽模板 / 怪物标签兜底。
 */
function isSolitaryNonArmyNpc(entity) {
  const npcType = String(entity?.npcType || '').trim().toLowerCase();
  if (npcType === 'monster') return true;
  const templateId = entity?.templateId;
  const definitionId = entity?.definitionId || entity?.contentId;
  const tags = Array.isArray(entity?.tags) ? entity.tags : [];
  if (tags.includes('monster') || tags.includes('beast') || tags.includes('wildlife')) return true;
  if (npcType === 'monster_boss') {
    return isBeastTemplate(templateId) || isBeastTemplate(definitionId);
  }
  if (!npcType) {
    return isBeastTemplate(templateId) || isBeastTemplate(definitionId);
  }
  return false;
}

/** 是否战斗 NPC（仅军队/军队将领编组；玩家本体、纯平民杂项、野兽小怪不入队）。 */
function isCombatNpc(entity) {
  if (!entity || entity.isDead || entity.isDying) return false;
  if (entity.type === 'player') return false;
  // 主将大旗虽由军团姿态机牵引（挂 commandState），但不占队伍编制/人数，不入 NpcSquad 编制池
  if (entity.isMainBanner === true) return false;
  // 已挂军团/小队编制的单位必属军队（玩家信众、将领亲卫等）
  if (entity.getComponent?.('squadMember') || entity.getComponent?.('commandState')) return true;
  if (entity.type !== 'enemy' && entity.isBoss !== true) return false;
  // 只有军队才有旗帜分组：野兽/小怪单独个体，不编队、不设旗手
  if (isSolitaryNonArmyNpc(entity)) return false;
  // 会战参战单位（battleParticipant / battleIntervenor）按军队编组
  const tags = Array.isArray(entity.tags) ? entity.tags : [];
  if (tags.includes('battleParticipant') || tags.includes('battleIntervenor')) return true;
  // 友好/中立剧情 NPC（饥民/乞讨孩童/友方故事人物等）不是军队方阵，不编组
  const faction = String(entity.faction || '').trim().toLowerCase();
  if (faction === 'friendly' || faction === 'ally' || faction === 'neutral') return false;
  return true;
}

/** Boss/将领判定（与 FormationCombatSystem.isCommanderLike / HUD 将领标记同口径，不含玩家）。 */
export function isCommanderEntity(entity) {
  if (!entity) return false;
  if (entity.isBoss === true || entity.isGeneral === true) return true;
  return Array.isArray(entity.tags) && entity.tags.includes('boss');
}

export class NpcSquadSystem {
  constructor() {
    /** @type {Map<string, Object>} squadId → squad */
    this._squads = new Map();
    /** @type {Map<string, Object>} bigId → big squad */
    this._bigSquads = new Map();
    /** @type {Map<string, Object>} entityId → entity（上一帧入队实体，用于清理离队属性） */
    this._tracked = new Map();
    /** @type {Map<string, Object>} quId → 曲（5 个百人大队 / 500 人） */
    this._quGroups = new Map();
    /** @type {Map<string, Object>} buId → 部（2 曲 / 1000 人，最高编制） */
    this._buGroups = new Map();
    this._squadSeq = 0;
    this._bigSeq = 0;
    this._quSeq = 0;
    this._buSeq = 0;
    this._memberSeq = 0;
    /** 阵营侧阵破有效期（模块 17）：factionKey → 到期时间戳（后排目标解锁用） */
    this._sideBrokenUntil = new Map();
    /** 阵营侧仍在场的前排（近战/骑兵）人数缓存：factionKey → 人数（逐帧 sync 重建） */
    this._sideScreenCounts = new Map();
  }

  /** 该阵营侧是否仍存在前排护屏（近战/骑兵存活）；无护屏时后排目标可直接攻击。 */
  hasSideScreen(factionKey) {
    if (!factionKey) return false;
    return (Number(this._sideScreenCounts.get(String(factionKey))) || 0) > 0;
  }

  /** 标记该阵营侧有军阵阵破（后排目标解锁，持续 until 时间戳）。 */
  markSideBroken(factionKey, until = Date.now() + 8000) {
    if (!factionKey) return;
    const key = String(factionKey);
    const expiry = Number(until) || (Date.now() + 8000);
    const current = Number(this._sideBrokenUntil.get(key)) || 0;
    if (expiry > current) this._sideBrokenUntil.set(key, expiry);
  }

  /** 该阵营侧当前是否处于阵破解锁期（到期惰性清理）。 */
  isSideBroken(factionKey, now = Date.now()) {
    if (!factionKey) return false;
    const key = String(factionKey);
    const until = Number(this._sideBrokenUntil.get(key)) || 0;
    if (until <= 0) return false;
    if (until > now) return true;
    this._sideBrokenUntil.delete(key);
    return false;
  }

  /** 全部队伍（包含空队，读取方用 squad.aliveCount 过滤）。 */
  squads() {
    return [...this._squads.values()];
  }

  /** 全部大队。 */
  bigSquads() {
    return [...this._bigSquads.values()];
  }

  /** 全部曲。 */
  quGroups() {
    return [...this._quGroups.values()];
  }

  /** 全部部。 */
  buGroups() {
    return [...this._buGroups.values()];
  }

  getSquad(entity) {
    return entity?.npcSquad || null;
  }

  /**
   * 逐帧同步编制：老实体保留原队（阵亡/离场剔除），新实体按阵营+模板补入未满队伍或新建队。
   * @param {Array<Object>} entities
   */
  sync(entities) {
    const list = Array.isArray(entities) ? entities : [];
    const current = new Map();
    for (let index = 0; index < list.length; index += 1) {
      const entity = list[index];
      if (isCombatNpc(entity) && entity.id != null) current.set(String(entity.id), entity);
    }
    // 离场/阵亡实体：清属性，并从原队移除
    for (const [id, entity] of this._tracked) {
      if (current.get(id) === entity) continue;
      const squad = entity.npcSquad;
      if (squad) {
        const memberIndex = squad.members.indexOf(entity);
        if (memberIndex !== -1) squad.members.splice(memberIndex, 1);
        const big = squad.big;
        if (big) {
          big.memberCount = Math.max(0, (big.memberCount || 0) - 1);
          const qu = big.qu;
          if (qu) {
            qu.memberCount = Math.max(0, (qu.memberCount || 0) - 1);
            const bu = qu.bu;
            if (bu) bu.memberCount = Math.max(0, (bu.memberCount || 0) - 1);
          }
        }
      }
      clearEntitySquadProps(entity);
      this._tracked.delete(id);
    }
    // 新实体入队：Boss/将领优先编组（先立其成员池），其余实体优先补入同阵营将领成员池，
    // 再按原有「同军/同阵营/同模板」补入未满队伍（单队≤25 人、大队≤100 人）。
    const pending = [];
    for (const [id, entity] of current) {
      this._tracked.set(id, entity);
      if (entity.npcSquad && this._squads.get(entity.npcSquad.id) === entity.npcSquad) continue;
      pending.push(entity);
    }
    for (let index = 0; index < pending.length; index += 1) {
      if (isCommanderEntity(pending[index])) this._assignNewEntity(pending[index]);
    }
    for (let index = 0; index < pending.length; index += 1) {
      if (!isCommanderEntity(pending[index])) this._assignNewEntity(pending[index]);
    }
    // 刷新每队/每大队/曲/部中心、槽位与边缘标记
    this._sideScreenCounts.clear();
    for (const squad of this._squads.values()) {
      this._refreshSquad(squad);
    }
    for (const big of this._bigSquads.values()) {
      this._refreshBigSquad(big);
    }
    this._refreshEchelons();
  }

  /** 清空全部编制运行态（场景切换/清场）。 */
  clear() {
    for (const entity of this._tracked.values()) clearEntitySquadProps(entity);
    this._tracked.clear();
    this._squads.clear();
    this._bigSquads.clear();
    this._quGroups.clear();
    this._buGroups.clear();
    this._sideBrokenUntil.clear();
    this._sideScreenCounts.clear();
    this._squadSeq = 0;
    this._bigSeq = 0;
    this._quSeq = 0;
    this._buSeq = 0;
    this._memberSeq = 0;
  }

  _factionKey(entity) {
    const member = entity?.getComponent?.('squadMember');
    return member?.armyId || entity?.factionId || entity?.faction || 'neutral';
  }

  /** 实体归属场景：世界流式会同时加载相邻 chunk，编制池必须按场景隔离，避免误伤其他场景同阵营单位。 */
  _sceneKey(entity) {
    return entity?.sceneId || entity?.vehicleSceneId || '';
  }

  _groupKey(entity) {
    const template = entity.templateId || entity.contentId || entity.placementId || entity.type || '';
    // 段位约定：faction|scene|template；sideKey 仍取 split('|')[0]（纯阵营）。
    return `${this._factionKey(entity)}|${this._sceneKey(entity)}|${template}`;
  }

  /** 新实体编组：Boss/将领专属成池；普通成员优先补入同阵营将领的开放成员池。 */
  _assignNewEntity(entity) {
    const groupKey = this._groupKey(entity);
    let squad = null;
    if (isCommanderEntity(entity)) {
      // Boss/将领优先独立成池，其成员池由后续同阵营成员优先填充
      squad = this._createSquad(groupKey, entity);
    } else {
      // 先补同阵营将领成员池（跨模板），保证 Boss/将领有可平摊伤害的成员池
      squad = this._findOpenCommanderSquad(entity);
      if (!squad) {
        for (const candidate of this._squads.values()) {
          if (this._hasActiveCommander(candidate)) continue;
          if (candidate.groupKey !== groupKey) continue;
          if (candidate.members.length >= NPC_SQUAD_SIZE) continue;
          if ((candidate.big?.memberCount || 0) >= NPC_BIG_SQUAD_SIZE) continue;
          squad = candidate;
          break;
        }
      }
      if (!squad) squad = this._createSquad(groupKey);
    }
    entity.npcSquad = squad;
    entity.npcSquadId = squad.id;
    entity.npcSquadBig = squad.big;
    entity.npcBigSquadId = squad.big.id;
    entity.npcSquadSlot = 0;
    entity.npcSlotOffset = null;
    squad.members.push(entity);
    squad.big.memberCount = (squad.big.memberCount || 0) + 1;
    const qu = squad.big.qu;
    if (qu) {
      qu.memberCount = (qu.memberCount || 0) + 1;
      const bu = qu.bu;
      if (bu) bu.memberCount = (bu.memberCount || 0) + 1;
    }
  }

  _hasActiveCommander(squad) {
    const commander = squad?.commander;
    return Boolean(commander) && commander.npcSquad === squad && isCombatNpc(commander);
  }

  _findOpenCommanderSquad(entity) {
    const factionKey = this._factionKey(entity);
    const factionId = entity?.factionId || entity?.faction || null;
    const sceneKey = this._sceneKey(entity);
    for (const candidate of this._squads.values()) {
      const commanderFaction = candidate.commanderFaction;
      if (commanderFaction !== factionKey && (!factionId || commanderFaction !== factionId)) continue;
      if (this._sceneKey(candidate.commander) !== sceneKey) continue;
      if (!this._hasActiveCommander(candidate)) continue;
      if (candidate.members.length >= NPC_SQUAD_SIZE) continue;
      if ((candidate.big?.memberCount || 0) >= NPC_BIG_SQUAD_SIZE) continue;
      return candidate;
    }
    return null;
  }

  _createSquad(groupKey, commander = null) {
    this._squadSeq += 1;
    const id = `npc-squad-${this._squadSeq}`;
    const big = this._findOrCreateBig(groupKey);
    const squad = {
      id,
      groupKey,
      commander: commander || null,
      commanderFaction: commander ? this._factionKey(commander) : null,
      // 旗手（模块 17）：每队 1 名（含残队），占 25 人容量、站 C 位、不可点杀
      flagBearer: null,
      flagBearerKilled: false,
      commandLocked: false,
      routMode: null,
      lockPosition: null,
      lastCommand: null,
      members: [],
      alive: [],
      center: { x: 0, y: 0 },
      radius: 0,
      edge: true,
      ranged: false,
      offset: { x: 0, y: 0 },
      big,
      order: this._squadSeq
    };
    big.squads.push(squad);
    big._edgeDirty = true;
    this._squads.set(id, squad);
    return squad;
  }

  _findOrCreateBig(groupKey) {
    for (const big of this._bigSquads.values()) {
      if (big.groupKey !== groupKey) continue;
      if (big.squads.length >= NPC_BIG_SQUAD_MAX_SQUADS) continue;
      if ((big.memberCount || 0) >= NPC_BIG_SQUAD_SIZE) continue;
      return big;
    }
    this._bigSeq += 1;
    const id = `npc-bigsquad-${this._bigSeq}`;
    const qu = this._findOrCreateQu(groupKey);
    const big = {
      id,
      groupKey,
      qu,
      bu: qu.bu,
      squads: [],
      alive: [],
      center: { x: 0, y: 0 },
      halfWidth: 0,
      halfHeight: 0,
      memberCount: 0,
      order: this._bigSeq,
      // 边缘队判定/探针偏移复用容器（逐帧零分配；成员变化或每 30 帧重算一次）
      _squadCenterObjs: [],
      _edgeIndices: null,
      _edgeOffsets: [],
      _edgeDirty: true,
      _edgeCounter: 0,
      _lastAliveCount: -1
    };
    qu.bigs.push(big);
    this._bigSquads.set(id, big);
    return big;
  }

  /** 曲（500 人 = 5 个百人大队）：新大队满编时才创建下一曲，挂到所在部。 */
  _findOrCreateQu(groupKey) {
    for (const qu of this._quGroups.values()) {
      if (qu.groupKey !== groupKey) continue;
      if (qu.bigs.length >= NPC_QU_MAX_BIGS) continue;
      if ((qu.memberCount || 0) >= NPC_QU_SIZE) continue;
      return qu;
    }
    this._quSeq += 1;
    const qu = {
      id: `npc-qu-${this._quSeq}`,
      groupKey,
      bigs: [],
      memberCount: 0,
      center: { x: 0, y: 0 },
      bu: null,
      order: this._quSeq
    };
    const bu = this._findOrCreateBu(groupKey);
    qu.bu = bu;
    bu.qus.push(qu);
    this._quGroups.set(qu.id, qu);
    return qu;
  }

  /** 部（1000 人 = 2 曲 = 10 个百人大队，最高编制上限）。 */
  _findOrCreateBu(groupKey) {
    for (const bu of this._buGroups.values()) {
      if (bu.groupKey !== groupKey) continue;
      if (bu.qus.length >= NPC_BU_MAX_QUS) continue;
      if ((bu.memberCount || 0) >= NPC_BU_SIZE) continue;
      return bu;
    }
    this._buSeq += 1;
    const bu = {
      id: `npc-bu-${this._buSeq}`,
      groupKey,
      qus: [],
      memberCount: 0,
      center: { x: 0, y: 0 },
      order: this._buSeq
    };
    this._buGroups.set(bu.id, bu);
    return bu;
  }

  /** 刷新曲/部层级的存活人数与中心（供 FormationPool 满编判定/拆池使用）。 */
  _refreshEchelons() {
    for (const qu of this._quGroups.values()) {
      let members = 0;
      let sumX = 0;
      let sumY = 0;
      let samples = 0;
      for (let index = 0; index < qu.bigs.length; index += 1) {
        const big = qu.bigs[index];
        members += big.memberCount || 0;
        if (big.memberCount > 0) {
          sumX += big.center.x;
          sumY += big.center.y;
          samples += 1;
        }
      }
      qu.memberCount = members;
      if (samples > 0) {
        qu.center.x = sumX / samples;
        qu.center.y = sumY / samples;
      }
    }
    for (const bu of this._buGroups.values()) {
      let members = 0;
      let sumX = 0;
      let sumY = 0;
      let samples = 0;
      for (let index = 0; index < bu.qus.length; index += 1) {
        const qu = bu.qus[index];
        members += qu.memberCount || 0;
        if (qu.memberCount > 0) {
          sumX += qu.center.x;
          sumY += qu.center.y;
          samples += 1;
        }
      }
      bu.memberCount = members;
      if (samples > 0) {
        bu.center.x = sumX / samples;
        bu.center.y = sumY / samples;
      }
    }
  }

  _refreshSquad(squad) {
    const alive = squad.alive;
    alive.length = 0;
    let sumX = 0;
    let sumY = 0;
    let rangedCount = 0;
    const members = squad.members;
    for (let index = 0; index < members.length; index += 1) {
      const entity = members[index];
      if (!isCombatNpc(entity)) continue;
      const position = entity.getComponent?.('transform')?.position;
      if (!position) continue;
      alive.push(entity);
      sumX += position.x;
      sumY += position.y;
      const attackRange = Number(entity.getComponent?.('combat')?.attackRange) || 0;
      const unitClass = String(
        entity.getComponent?.('squadMember')?.unitClass || entity.unitClass || ''
      ).trim().toLowerCase();
      if (unitClass === 'ranged' || attackRange >= 100) rangedCount += 1;
    }
    const count = alive.length;
    squad.aliveCount = count;
    squad.ranged = count > 0 && rangedCount * 2 >= count;
    if (count > 0) {
      const meleeCount = Math.max(0, count - rangedCount);
      if (meleeCount > 0) {
        const sideKey = String(squad.groupKey || '').split('|')[0] || 'neutral';
        this._sideScreenCounts.set(sideKey, (Number(this._sideScreenCounts.get(sideKey)) || 0) + meleeCount);
      }
    }
    squad.center.x = count ? sumX / count : squad.center.x;
    squad.center.y = count ? sumY / count : squad.center.y;
    // 军职阶梯自适应方阵：按存活人数取预计算静态槽位模板（零分配，满员方阵、残员居中）
    const layout = count > 0 ? SQUAD_LAYOUTS[Math.min(count, NPC_SQUAD_SIZE)] : null;
    let maxDist = 0;
    // 旗手标记：阵亡后不再补旗（队伍进入 lock 状态）；否则绑定到当前 C 位存活成员
    for (let index = 0; index < members.length; index += 1) {
      if (members[index]) members[index].isFlagBearer = false;
    }
    let flagBearer = null;
    if (layout) {
      const offsets = layout.offsets;
      const cornerFlags = layout.cornerFlags;
      const flagSlot = squad.commandLocked || squad.flagBearerKilled
        ? -1
        : Math.min(count - 1, Math.max(0, Number(layout.flagBearerSlot) || 0));
      for (let index = 0; index < count; index += 1) {
        const entity = alive[index];
        const position = entity.getComponent?.('transform')?.position;
        entity.npcSquadSlot = index;
        entity.npcSlotOffset = offsets[index] || offsets[offsets.length - 1];
        entity.npcSquadLeader = index === 0;
        entity.npcSquadCorner = cornerFlags[index] === true;
        entity.npcSquadEdge = squad.edge;
        entity.isFlagBearer = index === flagSlot;
        if (index === flagSlot) flagBearer = entity;
        if (position) {
          const distance = Math.hypot(position.x - squad.center.x, position.y - squad.center.y);
          if (distance > maxDist) maxDist = distance;
        }
      }
    }
    squad.flagBearer = flagBearer;
    squad.radius = maxDist;
  }

  _refreshBigSquad(big) {
    const alive = big.alive;
    alive.length = 0;
    let sumX = 0;
    let sumY = 0;
    let totalMembers = 0;
    const squads = big.squads;
    const centerObjs = big._squadCenterObjs;
    // 队中心显著偏离大队中心的（如追击目标/分兵）不参与大队质心
    for (let index = 0; index < squads.length; index += 1) {
      const squad = squads[index];
      if (!squad.aliveCount) continue;
      alive.push(squad);
      sumX += squad.center.x;
      sumY += squad.center.y;
      totalMembers += squad.aliveCount;
      let centerObj = centerObjs[alive.length - 1];
      if (!centerObj) centerObj = centerObjs[alive.length - 1] = { x: 0, y: 0 };
      centerObj.x = squad.center.x;
      centerObj.y = squad.center.y;
    }
    const count = alive.length;
    big.aliveCount = count;
    big.memberCount = totalMembers;
    if (big._lastAliveCount !== count) {
      big._lastAliveCount = count;
      big._edgeDirty = true;
    }
    big.center.x = count ? sumX / count : big.center.x;
    big.center.y = count ? sumY / count : big.center.y;
    // 边缘队（凸包边界）只在成员数变化或每 30 帧重算，避免逐帧排序/集合分配
    if (big._edgeDirty || !big._edgeIndices || (big._edgeCounter % 30) === 0) {
      centerObjs.length = count;
      big._edgeIndices = resolveEdgeBlockIndices(centerObjs);
      big._edgeDirty = false;
    }
    big._edgeCounter += 1;
    const edgeIndices = big._edgeIndices;
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, count))));
    const rows = Math.max(1, Math.ceil(count / cols));
    let maxX = 0;
    let maxY = 0;
    const edgeOffsets = big._edgeOffsets;
    edgeOffsets.length = 0;
    for (let index = 0; index < count; index += 1) {
      const squad = alive[index];
      const col = index % cols;
      const row = Math.floor(index / cols);
      const offsetX = (col - (cols - 1) / 2) * SQUAD_BLOCK_SPACING_X;
      const offsetY = (row - (rows - 1) / 2) * SQUAD_BLOCK_SPACING_Y;
      squad.offset.x = offsetX;
      squad.offset.y = offsetY;
      squad.edge = edgeIndices.has(index);
      if (squad.edge) edgeOffsets.push(squad.offset);
      // 同步该队所有存活成员的边缘标记（寻路探针只取边缘队）
      for (let m = 0; m < squad.aliveCount; m += 1) {
        squad.alive[m].npcSquadEdge = squad.edge;
      }
      maxX = Math.max(maxX, Math.abs(offsetX) + squad.radius);
      maxY = Math.max(maxY, Math.abs(offsetY) + squad.radius);
    }
    big.halfWidth = maxX;
    big.halfHeight = maxY;
  }

  /** 大队边缘队的中心偏移（寻路阻挡探针：只检测最外圈队伍，内部队不检测；复用缓存数组零分配）。 */
  edgeSquadOffsets(big) {
    return big?._edgeOffsets || [];
  }
}

export default NpcSquadSystem;
