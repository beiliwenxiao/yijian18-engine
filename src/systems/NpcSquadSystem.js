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
 * NpcSquadSystem - NPC 队伍编制（10 人一队 / 10 队一大队）与站位槽位
 *
 * 覆盖所有战斗 NPC：敌人、己方小兵、队内非操控将领、Boss（凡带 squadMember /
 * commandState / isBoss 或 type==='enemy' 的实体）。
 * - 10 人一队（NPC_SQUAD_SIZE），每 10 队一大队（NPC_BIG_SQUAD_SIZE）：
 *   寻路按大队共享（1 次/大队），碰撞按队/大队聚合（见 CollisionSystem / SceneTerrainCollision）。
 * - 每队固定站位槽位（5 列 × 2 行），间距 2 个身位左右（64×44px）；远程同样 10 人一队
 *   网格展开，不挤成一堆。
 * - 大队内 10 队按行列展开（SQUAD_BLOCK_SPACING），凸包边界上的队为「边缘队」（寻路探针）。
 * - 成员/队伍/大队对象与槽位偏移全部复用，逐帧同步不重建对象（热路径零分配）。
 */
import { resolveEdgeBlockIndices, SQUAD_BLOCK_SIZE } from './CollisionPolygonProbe.js';

/** 10 人一队 */
export const NPC_SQUAD_SIZE = SQUAD_BLOCK_SIZE;
/** 10 队一大队（100 人） */
export const NPC_BIG_SQUAD_SIZE = 10;
/** NPC 站位间距（≈2 个身位；比旧阵型 44×28 更疏） */
export const NPC_SPACING_X = 64;
export const NPC_SPACING_Y = 44;
/** 队内网格列数（5×2 覆盖 10 人；远程同规格） */
export const NPC_SQUAD_COLS = 5;
/** 大队内队伍中心间距（队占地 4×64=256 宽 + 2 身位间隔） */
export const SQUAD_BLOCK_SPACING_X = 320;
export const SQUAD_BLOCK_SPACING_Y = 144;

function createSlotOffsets(count, cols) {
  const offsets = [];
  for (let index = 0; index < count; index += 1) {
    const row = Math.floor(index / cols);
    const col = index % cols;
    offsets.push({
      x: (col - (cols - 1) / 2) * NPC_SPACING_X,
      y: (row - 0.5) * NPC_SPACING_Y
    });
  }
  return offsets;
}

function clearEntitySquadProps(entity) {
  if (!entity) return;
  entity.npcSquad = null;
  entity.npcSquadBig = null;
  entity.npcSquadId = null;
  entity.npcBigSquadId = null;
  entity.npcSquadLeader = false;
  entity.npcSquadEdge = false;
  entity.npcSlotOffset = null;
  entity.npcSquadSlot = 0;
}

/** 是否战斗 NPC（敌人/小兵/将领/Boss；玩家本体与纯平民杂项不入队）。 */
function isCombatNpc(entity) {
  if (!entity || entity.isDead || entity.isDying) return false;
  if (entity.type === 'player') return false;
  if (entity.type === 'enemy' || entity.isBoss === true) return true;
  if (entity.getComponent?.('squadMember') || entity.getComponent?.('commandState')) return true;
  return false;
}

export class NpcSquadSystem {
  constructor() {
    /** @type {Map<string, Object>} squadId → squad */
    this._squads = new Map();
    /** @type {Map<string, Object>} bigId → big squad */
    this._bigSquads = new Map();
    /** @type {Map<string, Object>} entityId → entity（上一帧入队实体，用于清理离队属性） */
    this._tracked = new Map();
    this._squadSeq = 0;
    this._bigSeq = 0;
    this._memberSeq = 0;
  }

  /** 全部队伍（包含空队，读取方用 squad.aliveCount 过滤）。 */
  squads() {
    return [...this._squads.values()];
  }

  /** 全部大队。 */
  bigSquads() {
    return [...this._bigSquads.values()];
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
        if (Number.isFinite(entity.npcSquadSlot)) {
          squad.slotUsed &= ~(1 << entity.npcSquadSlot);
        }
      }
      clearEntitySquadProps(entity);
      this._tracked.delete(id);
    }
    // 新实体入队：同军/同阵营/同模板优先补入未满队伍（槽位复用得最小编号）
    for (const [id, entity] of current) {
      this._tracked.set(id, entity);
      if (entity.npcSquad && this._squads.get(entity.npcSquad.id) === entity.npcSquad) continue;
      const groupKey = this._groupKey(entity);
      let squad = null;
      for (const candidate of this._squads.values()) {
        if (candidate.groupKey !== groupKey) continue;
        if (candidate.slotUsed !== (1 << NPC_SQUAD_SIZE) - 1) {
          squad = candidate;
          break;
        }
      }
      if (!squad) {
        squad = this._createSquad(groupKey, entity);
      }
      let slot = 0;
      while (slot < NPC_SQUAD_SIZE && (squad.slotUsed & (1 << slot))) slot += 1;
      squad.slotUsed |= 1 << slot;
      entity.npcSquad = squad;
      entity.npcSquadId = squad.id;
      entity.npcSquadBig = squad.big;
      entity.npcBigSquadId = squad.big.id;
      entity.npcSquadSlot = slot;
      entity.npcSlotOffset = null;
      squad.members.push(entity);
    }
    // 刷新每队/每大队中心、槽位与边缘标记
    for (const squad of this._squads.values()) {
      this._refreshSquad(squad);
    }
    for (const big of this._bigSquads.values()) {
      this._refreshBigSquad(big);
    }
  }

  /** 清空全部编制运行态（场景切换/清场）。 */
  clear() {
    for (const entity of this._tracked.values()) clearEntitySquadProps(entity);
    this._tracked.clear();
    this._squads.clear();
    this._bigSquads.clear();
    this._squadSeq = 0;
    this._bigSeq = 0;
    this._memberSeq = 0;
  }

  _groupKey(entity) {
    const member = entity.getComponent?.('squadMember');
    const faction = member?.armyId || entity.factionId || entity.faction || 'neutral';
    const template = entity.templateId || entity.contentId || entity.placementId || entity.type || '';
    return `${faction}|${template}`;
  }

  _createSquad(groupKey, founder) {
    this._squadSeq += 1;
    const id = `npc-squad-${this._squadSeq}`;
    const big = this._findOrCreateBig(groupKey, id);
    const squad = {
      id,
      groupKey,
      members: [],
      alive: [],
      center: { x: 0, y: 0 },
      radius: 0,
      edge: true,
      ranged: false,
      offset: { x: 0, y: 0 },
      big,
      slotUsed: 0,
      slots: createSlotOffsets(NPC_SQUAD_SIZE, NPC_SQUAD_COLS),
      order: this._squadSeq
    };
    big.squads.push(squad);
    this._squads.set(id, squad);
    return squad;
  }

  _findOrCreateBig(groupKey, squadId) {
    for (const big of this._bigSquads.values()) {
      if (big.groupKey === groupKey && big.squads.length < NPC_BIG_SQUAD_SIZE) return big;
    }
    this._bigSeq += 1;
    const id = `npc-bigsquad-${this._bigSeq}`;
    const big = {
      id,
      groupKey,
      squads: [],
      alive: [],
      center: { x: 0, y: 0 },
      halfWidth: 0,
      halfHeight: 0,
      offsets: createSlotOffsets(NPC_BIG_SQUAD_SIZE, 5),
      order: this._bigSeq,
      // 边缘队判定/探针偏移复用容器（逐帧零分配；成员变化或每 30 帧重算一次）
      _squadCenterObjs: [],
      _squadCenterRefs: [],
      _edgeIndices: null,
      _edgeOffsets: [],
      _edgeDirty: true,
      _edgeCounter: 0,
      _lastAliveCount: -1
    };
    this._bigSquads.set(id, big);
    return big;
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
    squad.center.x = count ? sumX / count : squad.center.x;
    squad.center.y = count ? sumY / count : squad.center.y;
    // 存活成员槽位中心化：单人/残队偏移的均值归零（1 人时偏移恰为 0，保持直线追击语义不变）
    let meanSlotX = 0;
    let meanSlotY = 0;
    for (let index = 0; index < count; index += 1) {
      const slot = Math.max(0, Math.min(NPC_SQUAD_SIZE - 1,
        Number(alive[index].npcSquadSlot) || 0));
      const base = squad.slots[slot] || squad.slots[0];
      meanSlotX += base.x;
      meanSlotY += base.y;
    }
    if (count > 0) {
      meanSlotX /= count;
      meanSlotY /= count;
    }
    let maxDist = 0;
    for (let index = 0; index < count; index += 1) {
      const entity = alive[index];
      const position = entity.getComponent?.('transform')?.position;
      // 稳定槽位：入队时分配槽位编号，阵亡者不改变存活成员槽位；偏移对象按实体复用
      const slot = Math.max(0, Math.min(NPC_SQUAD_SIZE - 1, Number(entity.npcSquadSlot) || 0));
      const base = squad.slots[slot] || squad.slots[0];
      const offset = entity._npcSlotOffset || (entity._npcSlotOffset = { x: 0, y: 0 });
      offset.x = base.x - meanSlotX;
      offset.y = base.y - meanSlotY;
      entity.npcSlotOffset = offset;
      entity.npcSquadLeader = index === 0;
      entity.npcSquadEdge = squad.edge;
      if (position) {
        const distance = Math.hypot(position.x - squad.center.x, position.y - squad.center.y);
        if (distance > maxDist) maxDist = distance;
      }
    }
    squad.radius = maxDist;
  }

  _refreshBigSquad(big) {
    const alive = big.alive;
    alive.length = 0;
    let sumX = 0;
    let sumY = 0;
    const squads = big.squads;
    const centerObjs = big._squadCenterObjs;
    // 队中心显著偏离大队中心的（如追击目标/分兵）不参与大队质心
    for (let index = 0; index < squads.length; index += 1) {
      const squad = squads[index];
      if (!squad.aliveCount) continue;
      alive.push(squad);
      sumX += squad.center.x;
      sumY += squad.center.y;
      let centerObj = centerObjs[alive.length - 1];
      if (!centerObj) centerObj = centerObjs[alive.length - 1] = { x: 0, y: 0 };
      centerObj.x = squad.center.x;
      centerObj.y = squad.center.y;
    }
    const count = alive.length;
    big.aliveCount = count;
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
