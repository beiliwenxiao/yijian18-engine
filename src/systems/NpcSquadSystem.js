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
 * NpcSquadSystem - NPC 队伍编制（2026-12-31 新军制：伍5×1 / 什5×2 / 队两块5×5 / 屯100 / 曲500 / 部1000）与站位槽位
 *
 * 覆盖所有战斗 NPC：敌人、己方小兵、队内非操控将领、Boss（凡带 squadMember /
 * commandState / isBoss 或 type==='enemy' 的实体）。
 * 方阵规格与人数壳层级（P42，2026-12-31 拍板）：
 * - 玩家可见编制壳只有 6 级：伍 5(5×1) → 什 10(5×2) → 队 50 → 屯 100(big) → 曲 500(qu) → 部 1000(bu)；
 * - 5×5 = 25 仅是程序内部寻路/站位用的「内部块/最小方块」（capacity 25、_internalBlock=true），永不作为对外「队」显示：
 *   如 40 人小队对外显示「队 40/50」，内部为两个内部块（25 人 + 15 人，即内部 25 + 15/25）；
 * - 初始编组（单个分组封箱内）：>10 人切 1 个队壳（11~50 人，分母恒 50）→ 6~10 人切 1 个什壳（分母 10）→ 5 人伍壳（分母 5）→ 余 1~4 人按单个算；
 * - 掉人不换壳（伍 4/5、什 6/10、队 11/50 保持原分母）；「阵破」才下钻：部/曲/屯破只散本层壳由下级未破壳接棒；
 *   队(50)破重切 什(10)→伍(5)（余 1~4 单兵）；什(10)破重切 伍(5)（余 1~4 单兵）；
 * - 伍是最小玩家可见壳：破阵值满值只标阵破状态、不拆伍编制；只有当伍减员到 1 人（2/5→1/5）时伍壳才崩解，剩 1 人转为无壳单兵（单人血条/单体伤害）。
 * - 间距 2 个身位左右（64×44px），槽位偏移静态模板预计算（逐帧赋值引用，零分配）。
 */
import { resolveEdgeBlockIndices, SQUAD_BLOCK_SIZE } from './CollisionPolygonProbe.js';

/** 伍：5 人（5×1 一排五列，最小编制单位） */
export const NPC_WU_SIZE = 5;
/** 什：2 伍共 10 人（5×2 五列两排） */
export const NPC_SHI_SIZE = 10;
/** 方阵块/最小寻路单位上限：25 人（5×5 方阵块） */
export const NPC_SQUAD_SIZE = SQUAD_BLOCK_SIZE;
/** 队：5 什共 50 人（2 组 5×5 方队） */
export const NPC_TEAM_SIZE = 50;
/** 屯：2 队共 100 人（内部池沿用 big=100，HUD 称屯） */
export const NPC_BIG_SQUAD_SIZE = 100;
/** 屯内最多方阵块数（兜底：5×5/5×2/5×1 小块混合时也不无限拼块） */
export const NPC_BIG_SQUAD_MAX_SQUADS = 12;
/** 曲：5 屯共 500 人（5 个百人屯池） */
export const NPC_QU_SIZE = 500;
export const NPC_QU_MAX_BIGS = 5;
/** 部：2 曲共 1000 人（10 个百人屯池，最高编制） */
export const NPC_BU_SIZE = 1000;
export const NPC_BU_MAX_QUS = 2;
/** NPC 站位间距（≈2 个身位；比旧阵型 44×28 更疏） */
export const NPC_SPACING_X = 64;
export const NPC_SPACING_Y = 44;
/** 大队内队伍中心间距（5×5 队占地 4×64=256 宽 / 4×44=176 高 + 2 身位间隔） */
export const SQUAD_BLOCK_SPACING_X = 320;
export const SQUAD_BLOCK_SPACING_Y = 224;

/**
 * 预计算静态方阵布局（0..25）：
 * 标准块严格采用 5×1（5人伍）、5×2（10人什）、5×5（25人寻路块）；非标准 count 仅作过渡兜底按 5 列网格排布。
 */
function buildSquadLayout(count) {
  const offsets = [];
  const cols = count === 5 ? 5 : (count === 10 ? 5 : (count === 25 ? 5 : 5));
  const rows = count <= 0 ? 0 : Math.max(1, Math.ceil(count / cols));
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
  offsets.length = Math.max(0, count);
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
    /** 少于 5 人余数按单个算（散兵）的实体 id 集合（npcSquad=null，但仍视为已处理避免每帧重编） */
    this._individualIds = new Set();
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
    // 离场/阵亡实体：只从原块摘除，不重排幸存块（保持队伍壳子稳定，分母恒为编制容量）
    for (const [id, entity] of this._tracked) {
      if (current.get(id) === entity) continue;
      const sq = entity.npcSquad;
      if (sq && Array.isArray(sq.members)) {
        const mi = sq.members.indexOf(entity);
        if (mi !== -1) {
          sq.members.splice(mi, 1);
          const big = sq.big;
          if (big) {
            big.memberCount = Math.max(0, (big.memberCount || 0) - 1);
            const qu = big.qu;
            if (qu) {
              qu.memberCount = Math.max(0, (qu.memberCount || 0) - 1);
              if (qu.bu) qu.bu.memberCount = Math.max(0, (qu.bu.memberCount || 0) - 1);
            }
          }
        }
      }
      clearEntitySquadProps(entity);
      this._tracked.delete(id);
      this._individualIds.delete(id);
    }
    const pending = [];
    for (const [id, entity] of current) {
      this._tracked.set(id, entity);
      if (entity.npcSquad && this._squads.get(entity.npcSquad.id) === entity.npcSquad) continue;
      if (this._individualIds.has(id)) continue;
      pending.push(entity);
    }
    if (pending.length > 0) {
      if (this._squads.size === 0) this._rebuildStandardBlocks();
      else this._assignNewcomersIncremental(pending);
    }
    // 孤员崩解（2/5→1/5 等）：任何可见壳只剩 1 人时不撑编制，最后 1 人转为无壳单兵（出单人血条）
    this._collapseSingleSurvivorShells();
    // 刷新每队/每大队/曲/部中心、槽位与边缘标记
    this._sideScreenCounts.clear();
    for (const squad of this._squads.values()) {
      this._refreshSquad(squad);
    }
    for (const big of this._bigSquads.values()) {
      this._refreshBigSquad(big);
    }
    this._refreshEchelons();
    // 清理彻底空壳（成员全阵亡或孤员释放的原块），幸存成员所在块壳保持不动
    for (const [id, sq] of [...this._squads.entries()]) {
      if ((sq.members?.length || 0) > 0) continue;
      this._squads.delete(id);
      const bi = sq.big?.squads?.indexOf(sq);
      if (bi != null && bi >= 0) sq.big.squads.splice(bi, 1);
      if (sq.team) {
        const ti = sq.team.squads?.indexOf(sq);
        if (ti != null && ti >= 0) sq.team.squads.splice(ti, 1);
        sq.team = null;
      }
    }
  }

  /** 清空全部编制运行态（场景切换/清场）。 */
  clear() {
    for (const entity of this._tracked.values()) clearEntitySquadProps(entity);
    this._tracked.clear();
    this._individualIds.clear();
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

  /**
   * 标准编制重编（首次编组时调用，日常阵亡不触发）：
   * 1. 将领/Boss 先立亲卫池（每将领池上限 25 人），同阵营普通兵优先补入将领池；
   * 2. 余下普通兵按 faction|scene|template 分组；
   * 3. 每组按玩家可见壳切分（队50 / 什10 / 伍5，余1~4人单兵），队壳内部再由 25 人 5×5 内部块承载寻路与站位。
   */
  _rebuildStandardBlocks() {
    const trackedList = [...this._tracked.values()];
    this._squads.clear();
    this._bigSquads.clear();
    this._quGroups.clear();
    this._buGroups.clear();
    this._individualIds.clear();
    for (const entity of trackedList) clearEntitySquadProps(entity);

    const commanderPools = [];
    const regularByGroup = new Map();
    for (const entity of trackedList) {
      if (!isCombatNpc(entity)) continue;
      if (isCommanderEntity(entity)) {
        commanderPools.push({ commander: entity, list: [entity], cap: NPC_SQUAD_SIZE });
      }
    }
    for (const entity of trackedList) {
      if (!isCombatNpc(entity) || isCommanderEntity(entity)) continue;
      const factionKey = this._factionKey(entity);
      const factionId = entity?.factionId || entity?.faction || null;
      const sceneKey = this._sceneKey(entity);
      let joined = false;
      for (const pool of commanderPools) {
        const cf = this._factionKey(pool.commander);
        const cid = pool.commander?.factionId || pool.commander?.faction || null;
        const factionMatch = cf === factionKey || (factionId && (cf === factionId || cid === factionId));
        if (factionMatch && this._sceneKey(pool.commander) === sceneKey && pool.list.length < pool.cap) {
          pool.list.push(entity);
          joined = true;
          break;
        }
      }
      if (joined) continue;
      const gk = this._groupKey(entity);
      if (!regularByGroup.has(gk)) regularByGroup.set(gk, []);
      regularByGroup.get(gk).push(entity);
    }

    for (const pool of commanderPools) this._packGroupIntoShells(pool.list, this._groupKey(pool.commander));
    for (const [gk, list] of regularByGroup.entries()) this._packGroupIntoShells(list, gk);
    this._evaluateInitialShells();
  }

  /** 满编立壳：满1000立部壳、满500立曲壳、满100立屯壳（未满的仅作封箱分组，不当人数壳分母） */
  _evaluateInitialShells() {
    for (const bu of this._buGroups.values()) bu.shellCapacity = bu.memberCount === NPC_BU_SIZE ? NPC_BU_SIZE : null;
    for (const qu of this._quGroups.values()) qu.shellCapacity = qu.memberCount === NPC_QU_SIZE ? NPC_QU_SIZE : null;
    for (const big of this._bigSquads.values()) big.shellCapacity = big.memberCount === NPC_BIG_SQUAD_SIZE ? NPC_BIG_SQUAD_SIZE : null;
  }

  _attachToSquad(squad, entity) {
    entity.npcSquad = squad;
    entity.npcSquadId = squad.id;
    entity.npcSquadBig = squad.big;
    entity.npcBigSquadId = squad.big.id;
    entity.npcSquadSlot = 0;
    entity.npcSlotOffset = null;
    squad.members.push(entity);
    // 同步存活快照，保证阵破拆层当帧即可被伤害池/血条正确解析
    squad.alive = squad.members.filter(m => isCombatNpc(m));
    squad.aliveCount = squad.alive.length;
    // 同步累加封箱容器计数，供同批次 _findOrCreateBig/Qu/Bu 正确切分 100屯/500曲/1000部（sync 末尾再精确重算）
    const big = squad.big;
    if (big) {
      big.memberCount = (big.memberCount || 0) + 1;
      const qu = big.qu;
      if (qu) {
        qu.memberCount = (qu.memberCount || 0) + 1;
        if (qu.bu) qu.bu.memberCount = (qu.bu.memberCount || 0) + 1;
      }
    }
  }

  /**
   * 新建小队块：对外可见壳为什(capacity=10)/伍(capacity=5)，内部块为 25 容量 5×5（internalBlock=true，不直接对外成池）。
   */
  _spawnBlockChunk(chunk, groupKey, options = {}) {
    if (!chunk.length) return null;
    const independent = options.independent === true;
    const capacity = Number(options.capacity) > 0 ? Number(options.capacity) : (chunk.length <= NPC_WU_SIZE ? NPC_WU_SIZE : NPC_SHI_SIZE);
    const commander = chunk.find(e => isCommanderEntity(e)) || null;
    const squad = this._createSquad(groupKey, commander, options.targetBig || null);
    squad.capacity = capacity;
    squad._independent = independent;
    squad._internalBlock = options.internalBlock === true;
    squad.team = options.team || null;
    for (const entity of chunk) this._attachToSquad(squad, entity);
    return squad;
  }

  /** 新建玩家可见的 50 人「队」壳：对外分母恒 50；内部由 25 人容量的 5×5 内部块装载（如 40 人 = 25 + 15/25）。 */
  _spawnTeamShell(members, groupKey, targetBig) {
    if (!members.length) return null;
    const tNode = {
      id: `team-shell-${++this._memberSeq}`,
      groupKey,
      kind: 'team',
      capacity: NPC_TEAM_SIZE,
      shellCapacity: NPC_TEAM_SIZE,
      squads: [],
      memberCount: 0,
      center: { x: 0, y: 0 },
      _sys: this,
      _dissolved: false,
      _formationBreakValue: 0,
      _formationBreakUntil: 0
    };
    for (let i = 0; i < members.length; i += NPC_SQUAD_SIZE) {
      const chunk = members.slice(i, i + NPC_SQUAD_SIZE);
      const sq = this._spawnBlockChunk(chunk, groupKey, {
        capacity: NPC_SQUAD_SIZE, // 内部块容量 25（5×5），仅内部计算用
        independent: false,
        internalBlock: true,
        team: tNode,
        targetBig
      });
      if (sq) tNode.squads.push(sq);
    }
    const big = targetBig || tNode.squads[0]?.big || null;
    if (big) {
      if (!Array.isArray(big.teams)) big.teams = [];
      big.teams.push(tNode);
    }
    this._refreshTeamShellStats(tNode);
    return tNode;
  }

  _refreshTeamShellStats(tNode) {
    const aliveSquads = (tNode.squads || []).filter(s => s.team === tNode && (s.aliveCount || 0) > 0);
    let total = 0;
    let sx = 0;
    let sy = 0;
    for (const s of aliveSquads) {
      total += s.aliveCount || 0;
      sx += s.center.x || 0;
      sy += s.center.y || 0;
    }
    tNode.memberCount = total;
    tNode.shellCapacity = NPC_TEAM_SIZE;
    if (aliveSquads.length > 0) {
      tNode.center.x = sx / aliveSquads.length;
      tNode.center.y = sy / aliveSquads.length;
    }
  }

  /**
   * 按玩家可见编制把一组同阵营同模板士兵切为壳：
   * - 11~50 人 → 1 个队壳（队 X/50；内部块按 25 切，如 40 人内部是 25 + 15/25）；
   * - 6~10 人 → 1 个什壳（什 X/10）；5 人 → 伍壳（伍 5/5）；1~4 人 → 按单个算（散兵）。
   * 所有块限制在同一个 100 封箱容器内，不跨 big 切散同一队壳。
   */
  _packGroupIntoShells(list, groupKey) {
    const queue = [...list];
    while (queue.length > 0) {
      const big = this._findOrCreateBig(groupKey);
      const memberRoom = NPC_BIG_SQUAD_SIZE - (big.memberCount || 0);
      const slotRoom = (NPC_BIG_SQUAD_MAX_SQUADS - (big.squads?.length || 0)) * NPC_SQUAD_SIZE;
      const room = Math.max(0, Math.min(queue.length, memberRoom, slotRoom));
      if (room <= 0) {
        // 理论上 _findOrCreateBig 已跳过满 big 不会到此；兜底防死循环
        const e = queue.shift();
        clearEntitySquadProps(e);
        this._individualIds.add(String(e.id));
        continue;
      }
      if (room >= 11) {
        const count = Math.min(NPC_TEAM_SIZE, room);
        this._spawnTeamShell(queue.splice(0, count), groupKey, big);
      } else if (room >= 6) {
        const count = Math.min(NPC_SHI_SIZE, room);
        this._spawnBlockChunk(queue.splice(0, count), groupKey, { capacity: NPC_SHI_SIZE, independent: false, targetBig: big });
      } else if (room === 5) {
        this._spawnBlockChunk(queue.splice(0, 5), groupKey, { capacity: NPC_WU_SIZE, independent: false, targetBig: big });
      } else {
        const singles = queue.splice(0, room);
        for (const e of singles) {
          clearEntitySquadProps(e);
          this._individualIds.add(String(e.id));
        }
      }
    }
  }

  _packWithSizes(list, groupKey, sizes, independent = false) {
    const pool = [...list];
    for (const sz of sizes) {
      while (pool.length >= sz) {
        this._spawnBlockChunk(pool.splice(0, sz), groupKey, { capacity: sz, independent });
      }
    }
    for (const rest of pool) {
      clearEntitySquadProps(rest);
      this._individualIds.add(String(rest.id));
    }
  }

  /** 孤员崩解：可见壳（队/什/伍）只剩 1 个存活成员时不再撑壳，释放为无壳单兵。 */
  _collapseSingleSurvivorShells() {
    const release = member => {
      if (!member) return;
      const sq = member.npcSquad;
      if (sq && Array.isArray(sq.members)) {
        const i = sq.members.indexOf(member);
        if (i !== -1) sq.members.splice(i, 1);
      }
      clearEntitySquadProps(member);
      this._individualIds.add(String(member.id));
    };
    for (const s of this._squads.values()) {
      if (s._internalBlock || !Array.isArray(s.members)) continue;
      const aliveMembers = s.members.filter(e => isCombatNpc(e));
      if (aliveMembers.length === 1) release(aliveMembers[0]);
    }
    const seenTeams = new Set();
    for (const s of this._squads.values()) {
      const tNode = s.team || null;
      if (!tNode || seenTeams.has(tNode) || tNode._dissolved) continue;
      seenTeams.add(tNode);
      const members = [];
      for (const sq of (tNode.squads || [])) {
        if (sq.team !== tNode) continue;
        for (const m of (sq.members || [])) if (isCombatNpc(m)) members.push(m);
      }
      if (members.length === 1) release(members[0]);
    }
  }

  /** 新兵/增援增量补位：优先补入同组未满且未破的非独立壳（伍/什/队内部块），余下按可见壳规则成新壳 */
  _assignNewcomersIncremental(pending) {
    const ordered = [...pending].sort((a, b) => Number(isCommanderEntity(b)) - Number(isCommanderEntity(a)));
    const leftovers = new Map();
    for (const entity of ordered) {
      const gk = this._groupKey(entity);
      let placed = false;
      for (const s of this._squads.values()) {
        if (s.groupKey !== gk || s._independent) continue;
        if (s._internalBlock) {
          const tNode = s.team || null;
          if (!tNode || tNode._dissolved) continue;
          if (s.members.length >= (s.capacity || NPC_SQUAD_SIZE)) continue;
          if ((tNode.memberCount || 0) >= NPC_TEAM_SIZE) continue;
          this._attachToSquad(s, entity);
          this._refreshTeamShellStats(tNode);
          placed = true;
          break;
        }
        if (s.members.length >= (s.capacity || NPC_SHI_SIZE)) continue;
        this._attachToSquad(s, entity);
        placed = true;
        break;
      }
      if (!placed) {
        if (!leftovers.has(gk)) leftovers.set(gk, []);
        leftovers.get(gk).push(entity);
      }
    }
    for (const [gk, list] of leftovers.entries()) this._packGroupIntoShells(list, gk);
  }

  /**
   * 阵破拆层（壳子单向降编，本场不再自动合并回上层）：
   * - 部/曲/屯层破：仅解散本层合并壳（_dissolved=true），下层未破壳（队/什/伍）原地接棒；
   * - 队(team,50)破：剩余存活成员重切为独立「什(10)/伍(5)」块（不产出 25 人可见队），余 1~4 人按单兵算；
   *   如剩 11 人 → 什 10/10 + 1 名散兵；
   * - 什(10)破：剩余成员切 5 人伍块（capacity 5），余 1~4 人按单兵算（6 人 → 伍 5/5 + 1 散兵）；
   * - 伍(5)块：不因破阵值满值调用本方法拆壳（破阵由 FormationPool 只记阵破状态）；只有减员到 1 人时由孤员崩解转为 1 名无壳单兵。
   */
  dissolvePoolNode(node) {
    if (!node || node._dissolved) return;
    node._dissolved = true;
    node._formationBreakValue = 0;
    node._formationBreakUntil = 0;

    const isSquadNode = Array.isArray(node.members) && !Array.isArray(node.squads) && !Array.isArray(node.bigs) && !Array.isArray(node.qus);
    if (isSquadNode) {
      const survivors = (node.members || []).filter(e => isCombatNpc(e));
      node.members = (node.members || []).filter(e => !survivors.includes(e));
      node.alive = node.members.filter(e => isCombatNpc(e));
      node.aliveCount = node.alive.length;
      for (const e of survivors) {
        this._individualIds.delete(String(e.id));
        clearEntitySquadProps(e);
      }
      if (survivors.length === 0) return;
      const gk = node.groupKey || this._groupKey(survivors[0]);
      const cap = Number(node.capacity) || NPC_WU_SIZE;
      if (cap <= NPC_WU_SIZE) {
        for (const e of survivors) this._individualIds.add(String(e.id));
        return;
      }
      // 什块破：只切 5 人伍块，余 1~4 人按单兵算
      this._packWithSizes(survivors, gk, [NPC_WU_SIZE], true);
      return;
    }

    // 仅 50 人 team 壳破才重切下属块；big(100屯) 也有 squads 数组，但带 alive 数组且 kind='big'，屯破只解散本层壳
    if (node.kind === 'team' || (Array.isArray(node.squads) && !Array.isArray(node.alive))) {
      const survivors = [];
      const seen = new Set();
      const oldSquads = node.squads || [];
      for (const s of oldSquads) {
        const list = s.members || [];
        const remain = [];
        for (const e of list) {
          if (isCombatNpc(e)) {
            const id = String(e.id);
            if (!seen.has(id)) { seen.add(id); survivors.push(e); }
            this._individualIds.delete(id);
            clearEntitySquadProps(e);
          } else remain.push(e);
        }
        s.members = remain;
        s.alive = s.members.filter(m => isCombatNpc(m));
        s.aliveCount = s.alive.length;
        s.team = null;
      }
      node.squads = [];
      for (const big of this._bigSquads.values()) {
        if (Array.isArray(big.teams)) {
          const ti = big.teams.indexOf(node);
          if (ti !== -1) big.teams.splice(ti, 1);
        }
      }
      if (survivors.length > 0) {
        // 队(50)破重切下级可见编制：什(10) → 伍(5)，余 1~4 人单兵；不切出 25 人对外块
        this._packWithSizes(survivors, node.groupKey || this._groupKey(survivors[0]), [NPC_SHI_SIZE, NPC_WU_SIZE], true);
      }
    }
    // 部/曲/屯（big/qu/bu）破：上方已标 _dissolved=true 并清零破阵计时，下层未破壳（队/什/伍）自然接棒，不改动成员归属
  }

  _createSquad(groupKey, commander = null, targetBig = null) {
    this._squadSeq += 1;
    const id = `npc-squad-${this._squadSeq}`;
    const big = targetBig || this._findOrCreateBig(groupKey);
    const squad = {
      id,
      groupKey,
      capacity: NPC_SQUAD_SIZE,
      _internalBlock: false,
      _independent: false,
      _dissolved: false,
      _sys: this,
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
      _sys: this,
      _dissolved: false,
      qu,
      bu: qu.bu,
      kind: 'big',
      shellCapacity: null,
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
      kind: 'qu',
      shellCapacity: null,
      _sys: this,
      _dissolved: false,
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
      kind: 'bu',
      shellCapacity: null,
      _sys: this,
      _dissolved: false,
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
      if (qu.shellCapacity == null && qu._dissolved !== true && members >= NPC_QU_SIZE) qu.shellCapacity = NPC_QU_SIZE;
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
      if (bu.shellCapacity == null && bu._dissolved !== true && members >= NPC_BU_SIZE) bu.shellCapacity = NPC_BU_SIZE;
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
    const nonIndependentMembers = squads.reduce((sum, s) => sum + (!s._independent ? (s.aliveCount || 0) : 0), 0);
    if (big.shellCapacity == null && big._dissolved !== true && nonIndependentMembers >= NPC_BIG_SQUAD_SIZE) big.shellCapacity = NPC_BIG_SQUAD_SIZE;
    if (big._lastAliveCount !== count) {
      big._lastAliveCount = count;
      big._edgeDirty = true;
    }
    big.center.x = count ? sumX / count : big.center.x;
    big.center.y = count ? sumY / count : big.center.y;

    // 50 人「队」壳由 _spawnTeamShell 显式创建与维护（不再靠内部块两两自动配对，避免把破阵残部或内部块重新拼成假壳）
    big.teams = Array.isArray(big.teams) ? big.teams.filter(t => !t._dissolved) : [];
    for (const s of squads) {
      if (s.team && (s.team._dissolved || !big.teams.includes(s.team) || s._independent)) s.team = null;
    }
    for (let i = big.teams.length - 1; i >= 0; i -= 1) {
      const tNode = big.teams[i];
      tNode.squads = (tNode.squads || []).filter(s => s.team === tNode && (s.aliveCount || 0) > 0 && !s._independent);
      if (tNode.squads.length === 0) {
        big.teams.splice(i, 1);
        continue;
      }
      this._refreshTeamShellStats(tNode);
    }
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
