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

import { SquadMemberComponent } from '../ecs/components/SquadMemberComponent.js';

/**
 * 通用武将切控服务：所有场景共用。
 *
 * 剧情专属限制（如张角自立门户/病逝、主角卧病）通过 canSwitch 钩子拒绝；
 * 原操控者的剧情姿态清理由 onBeforeSwitch/onAfterSwitch 处理。本服务只负责
 * 玩家绑定、AI/军团状态、队伍背包与 controlledGeneralId 持久化事实。
 */
export class HeroControlService {
  /**
   * @param {Object} options
   * @param {Object} options.scene - 场景门面（消费 playerEntity/aiSystem/UI 绑定等）
   * @param {Function} [options.getArmyId] - () => 当前玩家军团 ID
   * @param {Function} [options.canSwitch] - ({entity,current}) => {ok:false,code}|null
   * @param {Function} [options.onBeforeSwitch] - ({entity,current}) => void
   * @param {Function} [options.onAfterSwitch] - ({entity,current}) => void
   * @param {Function} [options.onPersistControlled] - (entity|null) => void
   */
  constructor(options = {}) {
    this.scene = options.scene || null;
    this.getArmyId = typeof options.getArmyId === 'function' ? options.getArmyId : null;
    this.canSwitch = typeof options.canSwitch === 'function' ? options.canSwitch : null;
    this.onBeforeSwitch = typeof options.onBeforeSwitch === 'function' ? options.onBeforeSwitch : null;
    this.onAfterSwitch = typeof options.onAfterSwitch === 'function' ? options.onAfterSwitch : null;
    this.onPersistControlled = typeof options.onPersistControlled === 'function'
      ? options.onPersistControlled
      : null;
    this.controlledGeneralId = null;
    this._restoredForScene = null;
  }

  /** 当前主角本体（context.player.entity 不随 bindPlayer 改变，是稳定锚点）。 */
  getProtagonist() {
    const scene = this.scene;
    return scene?._protagonistBody
      || scene?.context?.player?.entity
      || (scene?.playerEntity?.isProtagonistBody === true ? scene.playerEntity : null)
      || null;
  }

  _persist(entity) {
    this.controlledGeneralId = entity?.isProtagonistBody === true ? null : (entity?.id || null);
    if (this.onPersistControlled) {
      this.onPersistControlled(this.controlledGeneralId, entity);
      return;
    }
    const blackboard = this.scene?.gameLoader?.blackboard;
    const storyState = blackboard?.get?.('storyState');
    if (!storyState) return;
    storyState.controlledGeneralId = this.controlledGeneralId;
    blackboard.set?.('storyState', storyState);
  }

  /**
   * 切换操控实体。
   * @param {Object} entity - 存活、可操控的武将/主角实体
   * @returns {{ok:boolean,code?:string,controlledGeneralId?:string}}
   */
  switchTo(entity) {
    const scene = this.scene;
    if (!entity?.id) return { ok: false, code: 'generalMissing' };
    const current = scene?.playerEntity || scene?.context?.player?.entity || null;
    if (entity === current) {
      this._persist(entity);
      return { ok: true, idempotent: true, controlledGeneralId: entity.id };
    }
    if (entity.isDead === true || entity.isDying === true) return { ok: false, code: 'generalDead' };
    if (entity.isDowned === true) return { ok: false, code: 'generalDowned' };
    const gate = this.canSwitch?.({ entity, current });
    if (gate && gate.ok === false) return gate;
    if (!scene?.context?.ui?.layout?.bindPlayer && !scene?.panelLayout?.bindPlayer) {
      return { ok: false, code: 'panelLayoutUnavailable' };
    }

    this.onBeforeSwitch?.({ entity, current });
    const armyId = this.getArmyId?.() || scene?.companionSquadSystem?.getArmyId?.() || '';
    if (current && current.isDead !== true && current.isDying !== true) {
      current.plotDowned = false;
      if (armyId) {
        const member = current.getComponent?.('squadMember');
        if (member) member.armyId = armyId;
        else current.addComponent?.(new SquadMemberComponent({ armyId, formationIndex: 90 }));
        scene.armyCommandFlow?.system?.registerUnit?.(current, {
          armyId, formationIndex: 90, unitClass: current.unitClass || ''
        });
      }
      scene.aiSystem?.activateAI?.(current, current.aiType || 'aggressive');
    }

    entity.plotDowned = false;
    entity.faction = 'ally';
    entity.getComponent?.('sprite')?.playAnimation?.('idle', true);
    scene.aiSystem?.deactivateAI?.(entity);
    const layout = scene.context?.ui?.layout || scene.panelLayout;
    layout.bindPlayer(entity, { syncCameraPosition: true, log: false });
    // bindPlayer 后 commanderProvider 已指向新玩家：旧操控者此刻恢复军团当前档位，
    // 清掉玩家接管前残留的 goal/post，避免切回 AI 后仍奔向旧军令点或脱离当前阵型。
    if (current && current !== entity) {
      scene.armyCommandFlow?.system?.resumeUnitCommand?.(current);
    }
    scene.meleeAttackSystem?.setPlayerEntity?.(entity);
    scene.teamBagFlow?.syncHolders?.();
    this._persist(entity);
    this.onAfterSwitch?.({ entity, current });
    scene._showScreenTip?.(
      `你接管了 ${entity.name || '将领'}；${current?.name || '原先的将领'} 转为自动作战。`,
      { title: '将领' }
    );
    return { ok: true, controlledGeneralId: entity.id };
  }

  /** 读档/回场后恢复操控；目标不存在时保持现状，由调用方决定是否回退主角。 */
  restoreControlled(entityStore) {
    const sceneId = this.scene?.currentSceneId || null;
    if (sceneId && this._restoredForScene === sceneId) return { ok: true, skipped: true };
    const id = this.controlledGeneralId
      || this.scene?.gameLoader?.blackboard?.get?.('storyState')?.controlledGeneralId
      || null;
    if (!id) {
      this._restoredForScene = sceneId;
      return { ok: true, skipped: true };
    }
    const target = (entityStore?.all || []).find(entity => entity?.id === id
      && entity?.isDead !== true && entity?.isDying !== true && entity?.isDowned !== true) || null;
    // 流式/延迟生成可能晚于首个 AFTER_SCENE 帧：目标缺失时不标记完成，后续帧继续重试。
    if (!target) return { ok: false, code: 'controlledGeneralUnavailable', controlledGeneralId: id };
    this._restoredForScene = sceneId;
    return this.switchTo(target);
  }

  /** 操控者倒下时回退主角；返回是否已切换。 */
  fallbackToProtagonistIfDowned() {
    const controlled = this.scene?.playerEntity || null;
    if (!controlled || controlled.isProtagonistBody === true) return { ok: true, skipped: true };
    if (controlled.isDead !== true && controlled.isDying !== true && controlled.isDowned !== true) {
      return { ok: true, skipped: true };
    }
    const body = this.getProtagonist();
    if (!body || body.isDead === true || body.isDying === true) {
      return { ok: false, code: 'protagonistUnavailable' };
    }
    const result = this.switchTo(body);
    if (result.ok === true) {
      const reason = controlled.isDowned === true || controlled.battleWounded === true
        ? ' 重伤退出战斗' : ' 已倒下';
      this.scene._showScreenTip?.(
        `${controlled.name || '将领'}${reason}，你接管了 ${body.name || '自己'}。`,
        { title: '将领' }
      );
    }
    return result;
  }
}

export default HeroControlService;
