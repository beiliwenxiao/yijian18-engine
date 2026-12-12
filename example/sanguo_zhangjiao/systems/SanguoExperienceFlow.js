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
import { SIX_ATTRIBUTE_KEYS, foldLegacyAttributeValues, deriveBackpackSlots }
  from '../../../src/systems/resolvers/AttributeMath.js';

/**
 * ARPG 击杀经验流。
 *
 * 链路：CombatSystem handleDeath → scene.onEnemyKilled → 本流
 *   → enemy 库定义 experience → StatsComponent.gainExperience（阈值自动升级）
 *   → 升级时：发成长点（progression.levelUpPoints）+ 通知 + character.levelUp 触发器事件
 *   + 技能与属性重投影（等级变化改变 attributeGrowth 与节点解锁面）。
 *
 * 经验归属不区分击杀者：军团/傀儡击杀同样滋养主角成长。
 */

/** 六项核心属性（2026-12-12 六项合并裁定）：加点可投键序。 */
const ATTRIBUTE_KEYS = SIX_ATTRIBUTE_KEYS;

const ATTRIBUTE_LABELS = Object.freeze({
  strength: '力量', agility: '敏捷', constitution: '体质',
  leadership: '统御', intelligence: '谋略', politics: '政治'
});

/** 每升 1 级获得的可分配属性点（与成长点并存：成长点走技能树，属性点走六项属性）。 */
const ATTRIBUTE_POINTS_PER_LEVEL = 3;

const methods = {
  /**
   * 读取主角的加点账本（不存在则按基础属性初始化）。
   * 等级经验仍在 stats 组件里；这里只存「升级获得但未分配的点数」与「已加到各项的点数」，
   * 随 GameLoader 存档的 storyState.playerAttributePoints 持久化（旧存档缺省 = 0）。
   * 旧档折算（D1）：allocated 旧八键按折算表求和并入新六键（力量+武力→力量、
   * 耐力→体质、智力+精神→谋略……），重复读档幂等；下次记账写回即固化新键。
   */
  getAttributePointsState() {
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const saved = story.playerAttributePoints;
    const folded = foldLegacyAttributeValues(saved?.allocated);
    const allocated = {};
    for (const key of ATTRIBUTE_KEYS) {
      allocated[key] = Math.max(0, Math.floor(Number(saved?.allocated?.[key]) || 0))
        + Math.max(0, Math.floor(Number(folded[key]) || 0));
    }
    return {
      available: Math.max(0, Math.floor(Number(saved?.available) || 0)),
      allocated
    };
  },

  /** @private 写回加点账本（只改这一个键，不动其它剧情事实）。 */
  _writeAttributePointsState(state) {
    const blackboard = this.gameLoader?.blackboard;
    if (!blackboard) return false;
    const story = blackboard.get?.('storyState') || {};
    blackboard.set('storyState', {
      ...story,
      playerAttributePoints: {
        available: Math.max(0, Math.floor(Number(state.available) || 0)),
        allocated: { ...state.allocated }
      }
    });
    return true;
  },

  /** 可分配属性点余额（面板「可用 N 点」与加点按钮门控）。 */
  getAvailableAttributePoints() {
    return this.getAttributePointsState().available;
  },

  /** 已加到某项上的点数（统兵上限等读取）。 */
  getAllocatedAttribute(attribute) {
    return this.getAttributePointsState().allocated[attribute] || 0;
  },

  /** @private 属性变化后的派生刷新：基线重算（攻/血/甲/体力）+ 主背包格子总量（D14）。 */
  _refreshDerivedBaselines(stats) {
    if (!stats) return;
    stats.recomputeDerivedBaselines?.();
    const inventory = this.playerEntity?.getComponent?.('inventory');
    inventory?.setCapacitySlots?.(deriveBackpackSlots(stats.constitution));
  },

  /**
   * 读档 / 进场后把账本里已分配的点数写回主角 stats（幂等：按玩家实体上的标记只应用一次）。
   * 新游戏账本为空 → 不改任何属性。切场景后玩家实体可能重建，按实体重新应用。
   */
  restoreAllocatedAttributes() {
    const stats = this.playerEntity?.getComponent?.('stats');
    if (!stats || !this.playerEntity) return false;
    if (this.playerEntity._attributePointsApplied === true) return true;
    const state = this.getAttributePointsState();
    let changed = false;
    for (const key of ATTRIBUTE_KEYS) {
      const points = state.allocated[key] || 0;
      if (points > 0) {
        stats[key] = Math.max(0, Math.floor(Number(stats[key]) || 0)) + points;
        changed = true;
      }
    }
    this.playerEntity._attributePointsApplied = true;
    if (changed) this._refreshDerivedBaselines(stats);
    return true;
  },

  /**
   * 玩家主动加点：升级时由玩家自己选择加到哪一项（2026-12-08 用户裁定）。
   * 账本是唯一事实源，stats 上的已分配增量统一由 restoreAllocatedAttributes 按实体幂等应用；
   * 这里在记账后立刻补 1 点（已应用过的实体），面板属性行与战斗读取即时生效。
   * @returns {{ok:boolean, code?:string, attribute?:string}}
   */
  allocateAttributePoint(attribute) {
    if (!ATTRIBUTE_KEYS.includes(attribute)) return { ok: false, code: 'invalidAttribute' };
    const state = this.getAttributePointsState();
    if (state.available <= 0) {
      this._showScreenTip?.('没有可分配的属性点。升级可获得属性点。', { title: '属性加点' });
      return { ok: false, code: 'noPoints' };
    }
    const stats = this.playerEntity?.getComponent?.('stats');
    if (!stats) return { ok: false, code: 'playerStatsUnavailable' };
    state.available -= 1;
    state.allocated[attribute] = (state.allocated[attribute] || 0) + 1;
    this._writeAttributePointsState(state);
    if (this.playerEntity._attributePointsApplied === true) {
      stats[attribute] = Math.max(0, Math.floor(Number(stats[attribute]) || 0)) + 1;
    } else {
      this.restoreAllocatedAttributes();
    }
    this._refreshDerivedBaselines(stats);
    this._showScreenTip?.(`${ATTRIBUTE_LABELS[attribute] || attribute} +1`, { title: '属性加点' });
    return { ok: true, attribute };
  },

  /**
   * 敌人死亡结算经验；由 DataDrivenPrologueScene.onEnemyKilled 转发。
   * @param {Object} entity - 死亡的敌人实体（definitionId 反查 enemies 注册表）
   * @returns {boolean} 是否结算了经验
   */
  handleEnemyKilled(entity) {
    // 附身期间经验仍归主角成长（张角是临时附身体）：灌给 playerEntity 会让
    // 'zhangjiao-possessed' 在进度系统里升级，触发 onChange → 技能重投影剥掉
    // 张角固有技能（2026-12-01 用户裁定：技能要持续存在）。
    const possession = this.s02ArmyRescueCoordinator?._possession || null;
    const player = possession?.protagonist || this.playerEntity;
    const stats = player?.getComponent?.('stats');
    if (!player || !stats || !entity || entity.type === 'player') return false;
    if (entity._expGranted) return false;

    const definitionId = entity.definitionId;
    if (!definitionId) return false;
    const definition = this.gameLoader?.getRegistry?.('enemies')?.get?.(definitionId);
    const experience = Math.max(0, Math.floor(Number(definition?.experience) || 0));
    if (experience <= 0) return false;

    entity._expGranted = true;
    const result = stats.gainExperience(experience);
    if (result?.levelsGained > 0) this._onCharacterLevelUp(result, player);
    return true;
  },

  /**
   * 升级结算：发成长点、通知、触发器事件、技能与属性重投影。
   * @param {{gained:number, levelsGained:number, level:number}} result - gainExperience 结算结果
   * @param {Object} [recipient] - 经验归属实体（缺省当前玩家实体；附身期间为主角）
   * @private
   */
  _onCharacterLevelUp(result, recipient = this.playerEntity) {
    const progression = this.gameLoader?.progressionSystem;
    const playerId = recipient?.id ?? this.playerEntity?.id;
    const config = this.gameLoader?.project?.progression?.levelUpPoints;
    const pool = config?.pool || 'skill';
    const perLevel = Math.max(1, Math.floor(Number(config?.amount) || 1));
    const gainedPoints = perLevel * result.levelsGained;

    if (progression && playerId) {
      progression.grantPoints(playerId, pool, gainedPoints);
    }
    // 升级同时发可分配属性点（玩家自己决定加到哪一项，见 allocateAttributePoint）
    const attributeState = this.getAttributePointsState();
    attributeState.available += ATTRIBUTE_POINTS_PER_LEVEL * result.levelsGained;
    this._writeAttributePointsState(attributeState);
    // 升级视觉反馈：玩家位置双层金色粒子环爆发 + 头顶飘字
    const transform = this.playerEntity?.getComponent?.('transform');
    const particles = this.particleSystem;
    if (transform?.position && typeof particles?.emit === 'function') {
      const rings = [
        { count: 16, speed: 90, size: 3, color: '#ffd479' },
        { count: 10, speed: 50, size: 4.5, color: '#fff3c4' }
      ];
      for (const ring of rings) {
        for (let i = 0; i < ring.count; i++) {
          const angle = (Math.PI * 2 * i) / ring.count;
          particles.emit({
            position: { x: transform.position.x, y: transform.position.y },
            velocity: { x: Math.cos(angle) * ring.speed, y: Math.sin(angle) * ring.speed },
            life: 0.6,
            size: ring.size + Math.random() * 2,
            color: ring.color,
            alpha: 0.9
          });
        }
      }
    }
    this.floatingTextManager?.addText?.(
      transform?.position?.x ?? 0,
      (transform?.position?.y ?? 0) - 60,
      `升级！Lv.${result.level}`,
      '#ffd479'
    );
    this.notificationSystem?.addNotification?.(
      `升到 ${result.level} 级，获得 ${gainedPoints} 成长点、${ATTRIBUTE_POINTS_PER_LEVEL * result.levelsGained} 属性点`,
      'success'
    );
    this.gameLoader?.triggerSystem?.fire?.('character.levelUp', {
      level: result.level,
      levelsGained: result.levelsGained,
      gainedPoints,
      pool
    });
    // 等级变化 → attributeGrowth 生效 + 新等级可能解锁技能节点：走统一重投影出口
    this._syncUnlockedClassSkills?.();
  }
};

export class SanguoExperienceFlow extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, methods, { name: 'SanguoExperienceFlow' });
  }
}

export default SanguoExperienceFlow;
