/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-13
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * BuildingNpcFlow - 建筑前 NPC 交互骨架（场景交互 + 大地图点选共用）
 *
 * 形态：
 *   placement(NPC) + layer_logic interact 绑定 → trigger → scenario.command bnp.interact
 *   → 本 Flow 改写同一份对话数据并 startDialogue（不新造面板）。
 *   对话框返回 dialogueChoice → trigger → scenario.command bnp.execute
 *   → 本 Flow 调用同一 role.execute（结算/幂等/拒绝话术唯一实现）。
 *
 * 大地图：
 *   - 首次在场景内交互成功后写 storyState.buildingNpcUnlocked[npcId]（持久事实）。
 *   - 大地图标记只读该事实：未解锁置灰，点击给出「先到实地找人」提示；
 *     已解锁点选走同一个 interact({npcId, source:'map'})。
 */

import { resolveCommandCap, resolveCommandHeroId } from '../../../src/systems/CompanionSquadSystem.js';
import { resolveConscriptionDiscount } from '../../../src/systems/resolvers/AttributeMath.js';
import { createBuildingNpcRoles } from './BuildingNpcRoles.js';

const DEFAULT_COST = Object.freeze({
  recruit: Object.freeze({ foodPerHead: 1 }),
  muster: Object.freeze({ foodPerHead: 1 }),
  rank: Object.freeze({ foodPerRank: 8 })
});

const CAMP_BY_SCENE = Object.freeze({
  S02: 'camp.s02.field',
  S10: 'camp.s10.creek'
});

/** 一张名册前的玩家军旧键（S02-army-guard placement 展开后的 armyId / 随行小队键）：
 *  仅老存档回退识别；现行玩家士兵一律军团 id（companionRule.armyId）。 */
const LEGACY_PLAYER_ARMY_IDS = new Set(['army.player.escort', 'companion']);
/** 粮草账本里的玩家军旧键（旧存档；现行键 = 军团 id）。 */
const PLAYER_ARMY_ID = 'army.player.escort';

const toInt = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
};

/**
 * 玩家军府晋升正式序列（P40 拍板）：严格按 伍长→什长→都伯→屯长→军侯→校尉 逐级晋升。
 * 跳过数据表中的曲长(value 30)与将军(value 32)：后两者保留在 ranks 数据中供 NPC 军衔身份引用（22 项计数不变），
 * 不进入主簿常规晋升链；剧情特授亦已改用本序列内的校尉(value 35)；校尉之后序列待用户审核。
 */
export const PLAYER_RANK_LADDER_IDS = Object.freeze([
  'rank.wusheng',        // 白身（初始，value 0）
  'rank.wuzhang',        // 伍长（value 5）
  'rank.shizhang',       // 什长（value 10）
  'rank.dubo',           // 都伯（value 15）
  'rank.tunzhang',       // 屯长（value 20）
  'rank.junhou',         // 军侯（value 25）
  'rank.xiaowei',        // 校尉（value 35）
  'rank.zhonglangjiang', // 中郎将（value 40）
  'rank.yamenjiang',     // 牙门将（value 45）
  'rank.pianjiangjun',   // 偏将军（value 50）
  'rank.pijiangjun',     // 裨将军（value 55）
  'rank.zaohao',         // 杂号将军（value 60）
  'rank.sian',           // 四安将军（value 65）
  'rank.sizhen',         // 四镇将军（value 70）
  'rank.sizheng',        // 四征将军（value 75）
  'rank.sifang',         // 四方将军（value 80）
  'rank.weijiangjun',    // 卫将军（value 85）
  'rank.cheqi',          // 车骑将军（value 90）
  'rank.piaoqi',         // 骠骑将军（value 95）
  'rank.dajiangjun'      // 大将军（value 100）
]);

/**
 * 纯函数：计算玩家下一晋升官职（序列内取紧后一阶；非序列特授官职顺接到高于当前官职值的最近正式阶）。
 * @param {Array<Object>} ladder - 已按正式顺序排列的官职对象数组
 */
export function resolveNextPlayerRank(ladder, currentRankId, currentRankValue = 0) {
  const list = Array.isArray(ladder) ? ladder : [];
  const curId = currentRankId ? String(currentRankId) : null;
  const idx = curId ? list.findIndex(entry => entry.id === curId) : -1;
  if (idx >= 0) return list[idx + 1] || null;
  const curVal = Number(currentRankValue) || 0;
  return list.find(entry => (Number(entry?.value) || 0) > curVal) || null;
}

export class BuildingNpcFlow {
  constructor(scene, { roles = null } = {}) {
    if (!scene) throw new TypeError('BuildingNpcFlow requires scene');
    this.scene = scene;
    /** @type {Map<string, Object>} npcId → role */
    this.roles = new Map();
    this._seq = 0;
    this._active = null;
    for (const role of (Array.isArray(roles) ? roles : createBuildingNpcRoles())) this.registerRole(role);
  }

  registerRole(role) {
    if (!role?.id || !role.dialogueId) return false;
    this.roles.set(String(role.id), role);
    return true;
  }

  // ─── 持久解锁事实 ───────────────────────────────────────

  _blackboard() {
    return this.scene.gameLoader?.blackboard || null;
  }

  storyState() {
    return this._blackboard()?.get?.('storyState') || {};
  }

  isUnlocked(npcId) {
    return Boolean(this.storyState()?.buildingNpcUnlocked?.[String(npcId)]);
  }

  /** 首次实地交互后写持久标记（按 NPC 唯一 id，不按建筑类型）。 */
  unlock(npcId, sceneId = null) {
    const board = this._blackboard();
    const id = String(npcId || '');
    if (!board?.get || !board?.set || !id) return false;
    const story = board.get('storyState') || {};
    if (story?.buildingNpcUnlocked?.[id]) return true;
    board.set('storyState', {
      ...story,
      buildingNpcUnlocked: {
        ...(story.buildingNpcUnlocked || {}),
        [id]: { sceneId: sceneId || this.scene.currentSceneId || null }
      }
    });
    return true;
  }

  // ─── 大地图标记 ─────────────────────────────────────────

  _worldIndex() {
    return this.scene._worldIndex
      || this.scene.context?.world?.worldIndex
      || this.scene._worldLoadResult?.worldIndex
      || null;
  }

  /** 大地图 NPC 标记（全部返回，未解锁由面板置灰）。 */
  getMapMarkers() {
    const index = this._worldIndex();
    const story = this.storyState();
    const markers = [];
    const visitedPrison = roleId => (roleId === 'prison'
      ? (this.scene.resolveVisitedPrisonCity?.({ maxDistance: 320 }) || null)
      : null);
    for (const role of this.roles.values()) {
      if (role.id === 'prison') {
        // 监狱官不是固定场景 NPC：玩家抵达哪座城，就显示该城的可交互监狱标记。
        const visited = visitedPrison(role.id);
        if (visited?.ok === true) {
          const node = this.scene.worldRouteLayer?.getNode?.(visited.nodeId) || null;
          if (node?.position) {
            markers.push({
              id: `npc:prison:${visited.cityId}`,
              npcId: role.id,
              cityId: visited.cityId,
              nodeId: visited.nodeId,
              kind: 'npc',
              name: role.name || '监狱官',
              title: `${role.title || '城市监狱'} · 亲自抵达`,
              sceneId: this.scene.currentSceneId || null,
              unlocked: true,
              x: Number(node.position.x) || 0,
              y: Number(node.position.y) || 0
            });
          }
        }
        continue;
      }
      if (!role.mapPosition && !role.mapPositions) continue;
      const unlockedInfo = story?.buildingNpcUnlocked?.[role.id];
      const unlocked = Boolean(unlockedInfo);
      const sceneId = (unlockedInfo && typeof unlockedInfo === 'object' && unlockedInfo.sceneId)
        || role.sceneId;
      if (!sceneId) continue;
      const anchor = index?.findScene?.(sceneId) || null;
      const offset = anchor?.offset || { x: 0, y: 0 };
      const local = role.mapPositions?.[sceneId] || role.mapPosition || { x: 0, y: 0 };
      markers.push({
        id: `npc:${role.id}`,
        npcId: role.id,
        kind: 'npc',
        name: role.name || role.id,
        title: role.title || '',
        sceneId,
        unlocked,
        x: Number(offset.x || 0) + Number(local.x || 0),
        y: Number(offset.y || 0) + Number(local.y || 0)
      });
    }
    return markers;
  }

  // ─── 交互入口（场景 / 大地图） ──────────────────────────

  /**
   * 打开某个建筑 NPC 的对话。
   * @param {{npcId?:string, source?:'scene'|'map'}} params
   */
  interact({ npcId = null, source = 'scene' } = {}) {
    const scene = this.scene;
    const role = this.roles.get(String(npcId || ''));
    if (!role) {
      scene._showScreenTip?.('这里没有可交谈的人。', { title: '交互' });
      return { ok: false, code: 'unknownBuildingNpc', npcId };
    }
    if (source === 'map' && role.id !== 'prison' && !this.isUnlocked(role.id)) {
      scene._showScreenTip?.(
        `${role.name || role.id}还没在大地图上露面。先到 ${role.sceneId || '实地'} 找到本人，谈过一次后这里才能直接点选。`,
        { title: '尚未结识' }
      );
      return { ok: false, code: 'npcNotUnlocked', npcId: role.id };
    }
    const system = scene.dialogueSystem || null;
    let dialogue = system?.dialogues?.get?.(role.dialogueId) || null;
    if ((!dialogue?.nodes?.get) && role.fallbackDialogue && system?.registerDialogue) {
      system.registerDialogue(role.dialogueId, role.fallbackDialogue);
      dialogue = system.dialogues?.get?.(role.dialogueId) || null;
    }
    if (!dialogue?.nodes?.get) {
      scene._showScreenTip?.(`${role.name || role.id}的对话数据缺失，暂时无法交谈。`, { title: '对话' });
      return { ok: false, code: 'buildingNpcDialogueMissing', dialogueId: role.dialogueId };
    }

    const ctx = this._buildContext(role);
    const view = role.buildView(ctx);
    ctx.view = view;

    // 注册表里的对话节点来自项目数据，加载期已深冻结；先拷贝节点表与节点本体再改写，
    // 然后按同一 dialogueId 覆盖注册，避免对只读节点赋值抛 TypeError。
    const nodes = {};
    for (const [nodeId, nodeData] of dialogue.nodes.entries()) {
      nodes[nodeId] = JSON.parse(JSON.stringify(nodeData));
    }
    const startNode = nodes.start;
    const doneNode = nodes.done;
    const cancelNode = nodes.cancel;
    if (startNode) {
      startNode.text = view.intro;
      startNode.choices = view.canConfirm === false
        ? [{ id: 'cancel', text: '知道了', nextNode: 'cancel' }]
        : [
          { id: 'confirm', text: view.confirmText, nextNode: 'done' },
          { id: 'cancel', text: '再说', nextNode: 'cancel' }
        ];
    }
    if (doneNode) doneNode.text = view.donePlaceholder || '';
    if (cancelNode && !cancelNode.text) cancelNode.text = '那人见你无意，便不再多言。';
    system.registerDialogue(role.dialogueId, {
      title: dialogue.title,
      startNode: dialogue.startNode,
      nodes,
      variables: dialogue.variables,
      metadata: dialogue.metadata,
      presentation: dialogue.presentation,
      flowGroupId: dialogue.flowGroupId
    });

    const started = system.startDialogue(role.dialogueId) !== false;
    if (!started) {
      scene._showScreenTip?.('现在无法开始对话。', { title: '对话' });
      return { ok: false, code: 'buildingNpcDialogueStartFailed', dialogueId: role.dialogueId };
    }
    this._active = { npcId: role.id, role, dialogueId: role.dialogueId, ctx, view };
    if (source === 'scene') this.unlock(role.id, this.scene.currentSceneId || role.sceneId);
    return { ok: true, npcId: role.id, dialogueId: role.dialogueId };
  }

  /**
   * 对话选项确认后的唯一执行业务入口。
   * 无论成功/拒绝都返回 ok:true 并改写 done 节点，让对话推进显示可读结果；
   * 失败只写话术，不扣资源、不写事实。
   */
  async execute({ npcId = null } = {}) {
    const active = this._active;
    const role = this.roles.get(String(npcId || ''));
    if (!role || !active || active.npcId !== role.id) {
      return { ok: false, code: 'buildingNpcSessionMissing' };
    }
    const ctx = { ...active.ctx, view: active.view };
    const result = await role.execute(ctx);
    const dialogue = this.scene.dialogueSystem?.dialogues?.get?.(active.dialogueId) || null;
    const doneNode = dialogue?.nodes?.get?.('done');
    if (doneNode) doneNode.text = result?.message || '事情没有办成。';
    if (result?.ok !== true) {
      this.scene._showScreenTip?.(result?.message || '事情没有办成。', { title: role.title || role.name || '交互' });
    }
    return { ok: true, accepted: result?.ok === true, message: result?.message || '' };
  }

  // ─── 视图上下文 ─────────────────────────────────────────

  _project() {
    return this.scene.gameLoader?.project || {};
  }

  _costConfig() {
    const config = this._project()?.buildingNpc || {};
    return {
      recruit: { ...DEFAULT_COST.recruit, ...(config.recruit || {}) },
      muster: { ...DEFAULT_COST.muster, ...(config.muster || {}) },
      rank: { ...DEFAULT_COST.rank, ...(config.rank || {}) }
    };
  }

  _ranks() {
    const list = this.scene.gameLoader?.getRegistry?.('ranks')?.all?.() || [];
    return [...list].sort((a, b) => toInt(a?.value) - toInt(b?.value));
  }

  /** 玩家正式晋升阶梯（固定白名单顺序，不依赖 value 夹序） */
  _ladderRanks() {
    const byId = new Map(this._ranks().map(r => [String(r?.id || ''), r]));
    return PLAYER_RANK_LADDER_IDS.map(id => byId.get(id)).filter(Boolean);
  }

  _heroCommand() {
    const rule = this._project()?.companionRule || {};
    const hero = this.scene.gameLoader?.getRegistry?.('heroes')
      ?.get?.(resolveCommandHeroId(rule, this.storyState())) || null;
    // 与 CompanionSquadSystem.getCommand 同口径：英雄统御资质（D3 改键，旧 command 退役）+ 玩家统御加点
    const allocatedLeadership = Number(
      this.scene.sanguoExperienceFlow?.getAllocatedAttribute?.('leadership')
    ) || 0;
    return toInt(hero?.stats?.leadership) + allocatedLeadership;
  }

  rankValue(story = this.storyState()) {
    const rank = story?.playerRank;
    if (rank && Number.isFinite(Number(rank.value))) return Number(rank.value);
    const rankId = rank?.rankId || this._project()?.companionRule?.initialRankId;
    return toInt(this._ranks().find(entry => entry.id === rankId)?.value);
  }

  /**
   * 招募/收编的目标人数（可补到的场上人数）：同屏上限与可统兵余量取小——
   * 总兵力 = 场上 + 后备，1 名士兵 = 1 兵力。名册系统缺席时回退按统率与官职估算可统兵。
   */
  resolveCapacity() {
    const squad = this.scene.companionSquadSystem || null;
    const onScreen = this.liveCompanionCount();
    const screenCap = Math.max(0, Number(squad?.getCapacity?.()) || 0);
    const commandCap = Math.max(0, Number(squad?.getCommandCap?.()) || 0);
    if (screenCap > 0 && commandCap > 0) {
      const troops = Number(squad.getTroops?.()) || onScreen;
      const room = Math.max(0, Math.min(screenCap - onScreen, commandCap - troops));
      return onScreen + room;
    }
    return resolveCommandCap({ command: this._heroCommand(), rankValue: this.rankValue() });
  }

  /** 可统兵（总兵力上限）：官职未变取名册系统现值，晋升预览按新官职值重算。 */
  resolveCommandCap(rankValue = this.rankValue()) {
    const squadCap = Number(this.scene.companionSquadSystem?.getCommandCap?.());
    if (Math.abs(this.rankValue() - Number(rankValue)) < 1e-6
      && Number.isFinite(squadCap) && squadCap > 0) {
      return squadCap;
    }
    return resolveCommandCap({
      command: this._heroCommand(),
      rankValue: Number(rankValue) || 0
    });
  }

  _campIdFor(sceneId) {
    const key = String(sceneId || this.scene.currentSceneId || '').replace(/-C\d{2}$/, '');
    const preferred = CAMP_BY_SCENE[key] || null;
    const ledger = this.scene.foodLedgerSystem;
    if (preferred && ledger?.getCamp?.(preferred)) return preferred;
    if (ledger?.getCamp?.('camp.s02.field')) return 'camp.s02.field';
    return preferred || 'camp.s02.field';
  }

  /**
   * 军团实兵数：companion 编组 + 玩家军团（S02-army-guard）合并计数，同一实体只算一次。
   * 老档回退：无 squadMember 标记时按「同阵营 + 归属 player 军团」判定并入，避免又算成 0。
   */
  liveCompanionCount() {
    const entities = this.scene.entityStore?.all || [];
    let count = 0;
    for (const entity of entities) {
      if (!entity || entity.isDead === true) continue;
      if (this._isPlayerGuard(entity)) count += 1;
    }
    return count;
  }

  _isPlayerGuard(entity) {
    // 一张名册：玩家士兵 armyId = 军团 id（companionRule.armyId）；旧键仅老存档回退识别
    const legionId = this.scene.playerArmyId || this.scene.companionSquadSystem?.getArmyId?.() || '';
    const isPlayerArmyId = armyId => Boolean(armyId)
      && (armyId === legionId || LEGACY_PLAYER_ARMY_IDS.has(armyId));
    const member = entity.getComponent?.('squadMember');
    const memberArmyId = member?.armyId ? String(member.armyId) : '';
    if (isPlayerArmyId(memberArmyId)) return true;
    // 归属判定：军团命令系统登记过的单位以登记 armyId 为准
    const registered = this.scene.armyCommandFlow?.system?.units?.get?.(entity.id);
    if (registered && isPlayerArmyId(registered.armyId ? String(registered.armyId) : '')) return true;
    // 老存档回退：无标记的守兵按阵营 + 玩家军团归属并入
    if (entity.faction !== 'ally' && entity.faction !== 'player') return false;
    return LEGACY_PLAYER_ARMY_IDS.has(entity.ownerArmyId) || LEGACY_PLAYER_ARMY_IDS.has(entity.armyId);
  }

  _spawnAnchor() {
    const player = this.scene.playerEntity;
    const playerPosition = player?.getComponent?.('transform')?.position || player?.position || null;
    if (playerPosition) return { x: Number(playerPosition.x) || 0, y: (Number(playerPosition.y) || 0) + 48 };
    const entry = this.scene.companionEntryPoint;
    if (entry && Number.isFinite(Number(entry.x)) && Number.isFinite(Number(entry.y))) {
      return { x: Number(entry.x), y: Number(entry.y) };
    }
    return { x: 0, y: 0 };
  }

  /**
   * 按缺口生成可战斗士兵实体（EntityFactory 友军管线 + squadMember）。
   * 稳定 id：companion.bnp.<持久序号>；重试时跳过已存在实体，避免翻倍。
   * 任一实体生成失败 → 回滚本次已生成实体，返回失败（不扣资源）。
   * @returns {{ok:boolean, code?:string, created?:Object[], seq?:number, liveCount?:number}}
   */
  spawnCompanionBatch(count = 0) {
    const total = Math.max(0, toInt(count));
    if (total <= 0) return { ok: true, created: [], seq: toInt(this.storyState()?.bnpSpawnSeq), liveCount: this.liveCompanionCount() };
    const spawn = this.scene.spawnCompanionMember;
    if (typeof spawn !== 'function') return { ok: false, code: 'companionSpawnUnavailable' };
    const store = this.scene.entityStore;
    const anchor = this._spawnAnchor();
    const created = [];
    let seq = toInt(this.storyState()?.bnpSpawnSeq);
    for (let index = 0; index < total; index += 1) {
      let unitId = '';
      do {
        seq += 1;
        unitId = `companion.bnp.${seq}`;
      } while (store?.getById?.(unitId));
      const entity = spawn.call(this.scene, {
        unitId,
        blueprint: {
          definitionId: 'enemy.s02_militia',
          faction: 'ally',
          name: '黄巾兵',
          // 一张名册：入列即军团成员（armyId = companionRule.armyId）
          squadMember: { armyId: this.scene.playerArmyId || 'army.player.escort', formationIndex: index }
        },
        position: { x: anchor.x + ((index % 5) - 2) * 22, y: anchor.y + Math.floor(index / 5) * 22 }
      });
      if (!entity) {
        this.rollbackCompanionBatch({ created });
        return { ok: false, code: 'companionSpawnFailed', spawned: created.length };
      }
      created.push(entity);
    }
    this.scene.companionSquadFlow?.syncRoster?.();
    return { ok: true, created, seq, liveCount: this.liveCompanionCount() };
  }

  /** 回滚一次生成（事务/资源失败时调用），保证不残留半截实体。 */
  rollbackCompanionBatch(spawned = null) {
    const created = Array.isArray(spawned?.created) ? spawned.created : [];
    for (const entity of created) this.scene.entityStore?.remove?.(entity);
    if (created.length > 0) this.scene.companionSquadFlow?.syncRoster?.();
    return { ok: true, removed: created.length };
  }

  _buildContext(role) {
    const story = this.storyState();
    const ledger = this.scene.foodLedgerSystem;
    const sceneId = this.scene.currentSceneId || role.sceneId;
    const campId = this._campIdFor(sceneId);
    const camp = ledger?.getCamp?.(campId) || null;
    // 玩家军团 = 粮草账本军团 id（companionRule.armyId）；营地仍指旧键（老存档）或未配置时回退
    const legionId = this.scene.playerArmyId || '';
    const campOwnerId = camp?.ownerArmyId || '';
    const armyId = campOwnerId === PLAYER_ARMY_ID && legionId
      ? legionId
      : (campOwnerId || legionId || PLAYER_ARMY_ID);
    const army = ledger?.getArmy?.(armyId) || null;
    const ranks = this._ranks();
    const ladder = this._ladderRanks();
    const curId = story?.playerRank?.rankId || null;
    const curVal = this.rankValue(story);
    const idxInLadder = curId ? ladder.findIndex(entry => entry.id === curId) : -1;
    const currentRank = (curId
      ? (ranks.find(entry => entry.id === curId) || (story.playerRank ? { id: curId, title: story.playerRank.title, value: curVal } : null))
      : null) || ladder[idxInLadder >= 0 ? idxInLadder : 0] || null;
    const nextRank = resolveNextPlayerRank(ladder, curId, curVal);
    const scattered = (ledger?.listScattered?.({ armyId }) || [])
      .reduce((sum, entry) => sum + Math.max(0, toInt(entry?.count)), 0);
    // 编制人数以实兵为准（story 计数只做镜像；读档/重进不翻倍）
    const count = this.liveCompanionCount();
    const visitedPrison = role.id === 'prison'
      ? (this.scene.resolveVisitedPrisonCity?.({ maxDistance: 320 }) || null)
      : null;
    const prisonRefs = visitedPrison?.ok === true
      ? [visitedPrison.cityId, ...(Array.isArray(visitedPrison.refs) ? visitedPrison.refs : [])]
        .filter(Boolean).map(String)
      : [];
    let prison = null;
    if (prisonRefs.length > 0) {
      if (typeof this.scene.prisonerSystem?.consolidateCityPrisons === 'function') {
        prison = this.scene.prisonerSystem.consolidateCityPrisons({
          cityIds: prisonRefs,
          canonicalCityId: visitedPrison.cityId || prisonRefs[0]
        });
      } else {
        prison = this.scene.prisonerSystem?.listCityPrisons?.()
          .find(entry => prisonRefs.includes(String(entry.cityId))) || null;
      }
    }
    const resolvedPrisonCityId = prison?.cityId || prisonRefs[0] || null;
    const fieldPool = role.id === 'prison'
      ? (this.scene.prisonerSystem?.getPool?.(armyId) || null)
      : null;
    const npcId = role.id;
    const seq = () => ++this._seq;
    const operationId = kind => `bnp:${npcId}:${kind}:${seq()}`;
    return {
      story,
      sceneId,
      campId,
      armyId,
      camp,
      campFood: toInt(camp?.stock?.food),
      armyFood: toInt(army?.supply?.food),
      command: this._heroCommand(),
      rankValue: this.rankValue(story),
      // 征兵政治折扣（M3 §3.3）：军粮成本 × (1 − 0.45·L(政治))，BuildingNpcRoles 消费
      politics: toInt(this.scene.playerEntity?.getComponent?.('stats')?.politics),
      recruitDiscount: resolveConscriptionDiscount(
        toInt(this.scene.playerEntity?.getComponent?.('stats')?.politics)
      ),
      ranks,
      currentRank,
      nextRank,
      count,
      cap: this.resolveCapacity(),
      commandCap: this.resolveCommandCap(),
      scattered,
      prisonCityId: resolvedPrisonCityId,
      // 营地监狱官（S02）无城市可提领时，允许打开随军俘虏页处理在押俘虏。
      prisonFieldCount: fieldPool?.count || 0,
      prisonFieldHeroCount: fieldPool?.heroes?.length || 0,
      prisonCount: prison?.count || 0,
      prisonHeroCount: prison?.heroes?.length || 0,
      openPrisonPanel: () => {
        const panel = this.scene.context?.ui?.legionPanel || null;
        if (!panel) return false;
        panel._tab = 'prisoners';
        panel.visible = true;
        panel._applyOpenPosition?.();
        return true;
      },
      config: this._costConfig(),
      liveCount: () => this.liveCompanionCount(),
      resolveCommandCap: rankValue => this.resolveCommandCap(rankValue),
      spawn: countToSpawn => this.spawnCompanionBatch(countToSpawn),
      rollbackSpawn: spawned => this.rollbackCompanionBatch(spawned),
      takeScattered: amount => ledger?.takeScattered?.({ armyId, count: amount }) || { ok: false, taken: 0, entries: [] },
      returnScattered: entries => ledger?.returnScattered?.(entries) || { ok: false },
      refund: entries => {
        try {
          return ledger?.deposit?.({ campId, armyId, entries, operationId: operationId('refund') }) || { ok: false };
        } catch {
          return { ok: false };
        }
      },
      preview: entries => ledger?.previewConsume?.({ campId, armyId, entries }) || { ok: false, code: 'logisticsUnavailable' },
      consume: entries => ledger?.consume?.({ campId, armyId, entries, operationId: operationId('consume') }) || { ok: false, code: 'logisticsUnavailable' },
      submit: (definitionId, payload = {}) => this._submit(definitionId, payload, operationId(`fact:${definitionId}`))
    };
  }

  _submit(definitionId, payload, operationId) {
    const gateway = this.scene.sceneRuntime?.commandGateway;
    const actorRef = this.scene.playerEntity?.id;
    if (!gateway?.execute || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    return gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId,
      payload: { definitionId, ...payload }
    }).then(result => result === false || result?.ok === false
      ? { ok: false, code: result?.code || 'transactionRejected', result }
      : { ok: true, result })
      .catch(error => ({ ok: false, code: error?.code || 'transactionError', error }));
  }
}

export default BuildingNpcFlow;
