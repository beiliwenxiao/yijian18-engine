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
import {
  ALLOCATABLE_ATTRIBUTE_KEYS,
  MIGHT_RATIO_OPTIONS,
  foldLegacyAttributeValues,
  deriveBackpackSlots
} from '../../../src/systems/resolvers/AttributeMath.js';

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

/** 可加点五键（M4.5 武力合并）：力量/敏捷并入武力，实际力敏经比例拆分。 */
const ATTRIBUTE_KEYS = ALLOCATABLE_ATTRIBUTE_KEYS;

const ATTRIBUTE_LABELS = Object.freeze({
  might: '武力', constitution: '体质',
  leadership: '统御', intelligence: '谋略', politics: '政治'
});

/** 武力比例选项（力份额 → 力:敏）。 */
const MIGHT_RATIO_CHOICES = MIGHT_RATIO_OPTIONS;

/** 每升 1 级的属性点速率（可加点数按等级折算的基数）。 */
const ATTRIBUTE_POINTS_PER_LEVEL = 3;

/**
 * 可加点数按等级折算（2026-12-12 用户裁定）：(等级−1)×每级点数。
 * 不靠升级事件累计——available 恒等于折算值 − 已分配，读档/换实体/旧档自洽
 * （旧档账本膨胀的超额分配在折算下自然归零，不再可投）。
 */
function earnedAttributePoints(level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return (lv - 1) * ATTRIBUTE_POINTS_PER_LEVEL;
}

const methods = {
  /**
   * 读取主角的加点账本（不存在则按基础属性初始化）。
   * 等级经验仍在 stats 组件里；这里只存「升级获得但未分配的点数」与「已加到各项的点数」，
   * 随 GameLoader 存档的 storyState.playerAttributePoints 持久化（旧存档缺省 = 0）。
   * 旧档折算（D1）：allocated 旧八键按折算表求和并入新六键（力量+武力→力量、
   * 耐力→体质、智力+精神→谋略……）——foldLegacyAttributeValues 的映射表已含新六键
   * 1:1 落位，折算结果即完整合计，直接采用（不得叠加 saved 原值，会双计）。
   * 重复读档幂等；下次记账写回即固化新键。
   */
  getAttributePointsState() {
    const story = this.gameLoader?.blackboard?.get?.('storyState') || {};
    const saved = story.playerAttributePoints;
    const folded = foldLegacyAttributeValues(saved?.allocated);
    const allocated = {};
    let allocatedTotal = 0;
    for (const key of ATTRIBUTE_KEYS) {
      allocated[key] = Math.max(0, Math.floor(Number(folded[key]) || 0));
      allocatedTotal += allocated[key];
    }
    // available 按等级折算：不读 saved.available（旧档累计值弃用）
    const level = Math.max(1, Math.floor(
      Number(this.playerEntity?.getComponent?.('stats')?.level) || 1
    ));
    return {
      available: Math.max(0, earnedAttributePoints(level) - allocatedTotal),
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

  /** @private 属性变化后的派生刷新：基线重算（攻/血/甲/体力/移速）+ 主背包格子总量（D14）。 */
  _refreshDerivedBaselines(stats) {
    if (!stats) return;
    stats.recomputeDerivedBaselines?.();
    const inventory = this.playerEntity?.getComponent?.('inventory');
    inventory?.setCapacitySlots?.(deriveBackpackSlots(stats.constitution));
  },

  /**
   * 调整武力比例（M4.5 2026-12-13 用户裁定）：面板「力量/敏捷」行点击弹窗选择
   * 2:8/3:7/4:6/5:5——实际力量/敏捷 = 武力×2 按比例重分，总量守恒。
   * @param {number} share - 力量份额（2~5）
   * @returns {boolean} 是否生效
   */
  setMightRatio(share) {
    const stats = this.playerEntity?.getComponent?.('stats');
    if (!stats || typeof stats.applyMightRatio !== 'function') return false;
    const shareClamped = MIGHT_RATIO_CHOICES.includes(Math.floor(Number(share)))
      ? Math.floor(Number(share))
      : 5;
    stats.mightRatio = shareClamped;
    this._refreshDerivedBaselines(stats);
    this._showScreenTip?.(
      `武力分配调整为 力量 ${shareClamped} : 敏捷 ${10 - shareClamped}`,
      { title: '武力分配' }
    );
    return true;
  },

  /** 当前武力比例（力量份额 2~5），面板「力量/敏捷」行显示用。 */
  getMightRatio() {
    const stats = this.playerEntity?.getComponent?.('stats');
    const share = Math.floor(Number(stats?.mightRatio) || 5);
    return Math.min(5, Math.max(2, share));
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
   * 可用点数按等级折算（earnedAttributePoints − 已分配），这里只记 allocated。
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
    state.allocated[attribute] = (state.allocated[attribute] || 0) + 1;
    state.available = Math.max(0, state.available - 1);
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
   * 重置属性（洗点）：清空加点账本并返还全部可分配点数，按比例项回到默认 5:5。
   * 已应用到当前实体 stats 的增量先精确扣回再走派生重算；未应用过的实体只清账本，不误扣基础资质。
   * @returns {{ok:boolean, code?:string, available?:number}}
   */
  resetAttributePoints() {
    const stats = this.playerEntity?.getComponent?.('stats');
    if (!stats || !this.playerEntity) return { ok: false, code: 'playerStatsUnavailable' };
    const prev = this.getAttributePointsState();
    const hadAllocated = ATTRIBUTE_KEYS.some(key => (prev.allocated[key] || 0) > 0);
    if (!hadAllocated) {
      this._showScreenTip?.('当前没有已分配的属性点。', { title: '重置属性' });
      return { ok: true, available: prev.available };
    }
    if (this.playerEntity._attributePointsApplied === true) {
      for (const key of ATTRIBUTE_KEYS) {
        const points = prev.allocated[key] || 0;
        if (points > 0) stats[key] = Math.max(1, Math.floor(Number(stats[key]) || 0) - points);
      }
    }
    stats.mightRatio = 5;
    const level = Math.max(1, Math.floor(Number(stats.level) || 1));
    const next = { available: earnedAttributePoints(level), allocated: {} };
    for (const key of ATTRIBUTE_KEYS) next.allocated[key] = 0;
    this._writeAttributePointsState(next);
    this.playerEntity._attributePointsApplied = true;
    this._refreshDerivedBaselines(stats);
    this._showScreenTip?.(`属性已重置，共有 ${next.available} 点属性点可重新分配。`, { title: '重置属性' });
    return { ok: true, available: next.available };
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
    const isBoss = entity.isBoss === true || (Array.isArray(entity.tags) && entity.tags.includes('boss')) === true
      || definition?.isBoss === true;
    if (result?.levelsGained > 0) this._onCharacterLevelUp(result, player, { suppressAutoPopup: isBoss });
    return true;
  },

  /**
   * 升级结算：发成长点、通知、触发器事件、技能与属性重投影。
   * @param {{gained:number, levelsGained:number, level:number}} result - gainExperience 结算结果
   * @param {Object} [recipient] - 经验归属实体（缺省当前玩家实体；附身期间为主角）
   * @private
   */
  _onCharacterLevelUp(result, recipient = this.playerEntity, options = {}) {
    const progression = this.gameLoader?.progressionSystem;
    const playerId = recipient?.id ?? this.playerEntity?.id;
    const config = this.gameLoader?.project?.progression?.levelUpPoints;
    const pool = config?.pool || 'skill';
    const perLevel = Math.max(1, Math.floor(Number(config?.amount) || 1));
    const gainedPoints = perLevel * result.levelsGained;

    if (progression && playerId) {
      progression.grantPoints(playerId, pool, gainedPoints);
    }
    // 可分配属性点不再随升级事件累计——按等级折算现算（getAttributePointsState），
    // 升级自动提高可投点数上限（(等级−1)×3 − 已分配）。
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
    const attrPointsGained = result.levelsGained * ATTRIBUTE_POINTS_PER_LEVEL;
    const dialogueActive = this.dialogueSystem?.isDialogueActive?.() === true;
    // 战斗中、首领击杀升级（如 S01 狼王，击杀同帧随后即触发 waveCleared 讨后对话）不自动弹出背包：
    // 否则背包先于 dialogueActive 判定打开，与紧随其后的剧情对话叠层，破坏输入与角色居中站位。
    const inCombat = this.combatSystem?.isInCombat?.() === true
      || this.context?.systems?.combat?.isInCombat?.() === true;
    const deferAutoPopup = dialogueActive || inCombat || options.suppressAutoPopup === true;
    this.notificationSystem?.addNotification?.(
      deferAutoPopup
        ? `升到 ${result.level} 级，获得 ${gainedPoints} 成长点、${attrPointsGained} 属性点（按 B 打开面板加点）`
        : `升到 ${result.level} 级，获得 ${gainedPoints} 成长点、${attrPointsGained} 属性点`,
      'success'
    );
    // 升级弹出加点选项（2026-12-29 需求 25）：非战斗且非对话、非首领击杀时复用组合背包面板；
    // 对话/战斗/首领击杀期间不压战斗与对话，改为通知提示按 B 打开。
    const panel = this.backpackPanel;
    if (deferAutoPopup) {
      if (!dialogueActive) {
        this._showScreenTip?.('升级获得属性点：战斗结束后按 B 打开面板加点。', { title: '升级加点' });
      }
    } else if (panel && !this.endingFlowCoordinator?.isActive?.()) {
      panel.selectedCompanionEntity = null;
      panel.selectedFormerGeneral = null;
      if (typeof panel.show === 'function') panel.show();
      else panel.visible = true;
      this._showScreenTip?.('升级获得属性点：点击属性右侧「+」加点，或点「重置属性」洗点（B 关闭面板）。', {
        title: '升级加点'
      });
    }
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
