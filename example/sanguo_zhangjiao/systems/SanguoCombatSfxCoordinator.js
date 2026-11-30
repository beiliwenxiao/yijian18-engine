/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-01
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

/**
 * SanguoCombatSfxCoordinator - 战斗/技能/移动音效反馈协调器。
 *
 * 不注册、不加载音频资源，只消费场景唯一 AudioManager 中已登记的 cue
 * （audio.sfx.*，Asset Manifest audio.kind='sfx'，Web Audio 音效池播放）。
 * cue 未登记时 hasSound 为 false，playSound 安全降级 no-op。
 *
 * 订阅挂点：
 * - CombatSystem.addDamageListener   → 命中 / 玩家受击 / 死亡
 * - CombatSystem.addSkillCastListener → 玩家技能施放（按 audio.events.skill.rules 关键字规则映射）
 * - JumpSystem.addJumpListener       → 玩家起跳
 * - JumpSystem.addLandListener       → 玩家落地
 * - MeleeAttackSystem.onAttackPerformed → 玩家挥砍（单槽回调，链式保留既有订阅）
 *
 * 语义：敌我互殴不发声（只发玩家相关的三层），避免大规模战场嘈杂。
 */

/**
 * 事件音效默认映射。项目级覆盖：game.project.json 顶层 `audio.events`
 * （编辑器：场景编辑器 → 资源库「音频」页 → 事件音效映射），键缺省回退本表。
 */
const DEFAULT_EVENT_CUES = Object.freeze({
  swing: { id: 'audio.sfx.swing', volume: 0.7, pitchJitter: 0.12 },
  hit: { id: 'audio.sfx.hit', volume: 0.9, pitchJitter: 0.12 },
  hurt: { id: 'audio.sfx.hurt', volume: 0.8, pitchJitter: 0.08 },
  death: { id: 'audio.sfx.death', volume: 0.85, pitchJitter: 0.08 },
  jump: { id: 'audio.sfx.jump', volume: 0.5, pitchJitter: 0.1 },
  land: { id: 'audio.sfx.land', volume: 0.6, pitchJitter: 0.08 },
  skill: {
    rules: Object.freeze([
      { match: '寒冰|ice', id: 'audio.sfx.skill.ice', volume: 0.8 },
      { match: '烈焰|flame', id: 'audio.sfx.skill.flame', volume: 0.9 },
      { match: '火焰|火|fire', id: 'audio.sfx.skill.fire', volume: 0.9 }
    ]),
    default: { id: 'audio.sfx.skill.fire', volume: 0.9 }
  }
});

export class SanguoCombatSfxCoordinator {
  constructor({ scene = null, audioManager = null } = {}) {
    this.scene = scene;
    this.audioManager = audioManager;
    this.disposers = [];
    this._install();
  }

  /**
   * 事件 → cue 映射（懒读）：game.project.json `audio.events` 逐键覆盖默认表；
   * 相对路径与资产 ID 均可（playSound 双形态解析）。
   */
  _events() {
    const configured = this.scene?.gameLoader?.project?.audio?.events;
    return configured && typeof configured === 'object' && !Array.isArray(configured)
      ? { ...DEFAULT_EVENT_CUES, ...configured }
      : DEFAULT_EVENT_CUES;
  }

  _install() {
    const combat = this.scene?.combatSystem;
    const jump = this.scene?.jumpSystem;
    const melee = this.scene?.meleeAttackSystem;

    if (combat?.addDamageListener) {
      this.disposers.push(combat.addDamageListener(event => this._onDamage(event)));
    }
    if (combat?.addSkillCastListener) {
      this.disposers.push(combat.addSkillCastListener(({ caster, skill }) => this._onSkillCast(caster, skill)));
    }
    if (jump?.addJumpListener) {
      this.disposers.push(jump.addJumpListener(entity => this._onJump(entity)));
    }
    if (jump?.addLandListener) {
      this.disposers.push(jump.addLandListener(entity => this._onLand(entity)));
    }
    // 挥砍：单槽回调，链式保留既有订阅（当前无其他消费者，防御式处理）
    if (melee) {
      const previous = typeof melee.onAttackPerformed === 'function' ? melee.onAttackPerformed : null;
      melee.onAttackPerformed = (info) => {
        if (previous) {
          try { previous(info); }
          catch (error) { console.warn('SanguoCombatSfx: 既有挥砍回调执行失败', error); }
        }
        this._onSwing();
      };
      this.disposers.push(() => { melee.onAttackPerformed = previous; });
    }
  }

  _player() {
    return this.scene?.playerEntity || null;
  }

  _play(cue, options) {
    this.audioManager?.playSound?.(cue, options);
  }

  _onSwing() {
    const cue = this._events().swing || DEFAULT_EVENT_CUES.swing;
    this._play(cue.id, { volume: cue.volume ?? 0.7, pitchJitter: cue.pitchJitter ?? 0.12 });
  }

  _onDamage(event) {
    const player = this._player();
    const cues = this._events();
    if (event?.isDead) {
      const cue = cues.death || DEFAULT_EVENT_CUES.death;
      this._play(cue.id, { volume: cue.volume ?? 0.85, pitchJitter: cue.pitchJitter ?? 0.08 });
      return;
    }
    if (event?.target === player) {
      const cue = cues.hurt || DEFAULT_EVENT_CUES.hurt;
      this._play(cue.id, { volume: cue.volume ?? 0.8, pitchJitter: cue.pitchJitter ?? 0.08 });
      return;
    }
    // 玩家造成伤害才发声；敌我互殴静默
    if (event?.sourceEntity === player) {
      const cue = cues.hit || DEFAULT_EVENT_CUES.hit;
      this._play(cue.id, { volume: cue.volume ?? 0.9, pitchJitter: cue.pitchJitter ?? 0.12 });
    }
  }

  _onSkillCast(caster, skill) {
    if (caster?.type !== 'player') return;
    const text = `${skill?.id || ''}${skill?.name || ''}`;
    const config = this._events().skill || DEFAULT_EVENT_CUES.skill;
    const rules = Array.isArray(config?.rules) ? config.rules : [];
    const matched = rules.find(rule => rule?.match && new RegExp(rule.match, 'i').test(text))
      || config?.default
      || DEFAULT_EVENT_CUES.skill.default;
    this._play(matched.id, { volume: matched.volume ?? 0.9 });
  }

  _onJump(entity) {
    if (entity !== this._player()) return;
    const cue = this._events().jump || DEFAULT_EVENT_CUES.jump;
    this._play(cue.id, { volume: cue.volume ?? 0.5, pitchJitter: cue.pitchJitter ?? 0.1 });
  }

  _onLand(entity) {
    if (entity !== this._player()) return;
    const cue = this._events().land || DEFAULT_EVENT_CUES.land;
    this._play(cue.id, { volume: cue.volume ?? 0.6, pitchJitter: cue.pitchJitter ?? 0.08 });
  }

  dispose() {
    for (const disposer of this.disposers) {
      try { disposer(); } catch { /* ignore */ }
    }
    this.disposers = [];
    this.audioManager = null;
    this.scene = null;
  }
}

export default SanguoCombatSfxCoordinator;
