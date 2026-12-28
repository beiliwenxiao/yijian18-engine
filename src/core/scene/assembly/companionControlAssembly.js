/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { FramePhase } from '../GameSceneRuntime.js';
import { CompanionSquadSystem } from '../../../systems/CompanionSquadSystem.js';
import { SceneCompanionSquadFlow } from '../SceneCompanionSquadFlow.js';
import { HeroControlService } from '../../../systems/HeroControlService.js';

/**
 * configureCompanionAndHeroControl - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：亲卫同伴系统与主将操控装配（对应原函数顶层语句 S24–S32，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureCompanionAndHeroControl(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.companionConfig = config.companion || null;
  ctx.companionSystem = null;
  ctx.companionFlow = null;
  if (ctx.companionConfig) {
      ctx.companionSystem = new CompanionSquadSystem({
        rule: ctx.companionConfig.rule || {},
        now: ctx.companionConfig.now,
        getCommand: ctx.companionConfig.getCommand,
        getRankValue: ctx.companionConfig.getRankValue,
        getRankLabel: ctx.companionConfig.getRankLabel,
        onEvent: ctx.companionConfig.onEvent
      });
      ctx.companionFlow = new SceneCompanionSquadFlow(scene, { system: ctx.companionSystem });
      ctx.companionFlow.attach();
      scene.companionSquadSystem = ctx.companionSystem;
      scene.companionSquadFlow = ctx.companionFlow;
      // 军团 id（companionRule.armyId）：玩家士兵 armyId / 粮草账本 / 大地图军团的唯一键
      scene.playerArmyId = ctx.companionSystem.getArmyId();
      if (!scene.playerArmyId) {
        console.warn('[SceneGameplaySystemAssembler] companionRule.armyId 未配置：军团名册无法建立');
      }
      // 亲卫队面板补挂：UI 面板组装（composeHud）先于本装配流时，attachHud 的可选调用
      // 会静默跳过（此时 scene.companionSquadFlow 尚未赋值）——面板已存在则在此补上，
      // 恢复可见性驱动/滚轮/定位同步（正常时序下面板创建晚于此，仍由 composeHud 挂）。
      if (scene.companionListPanel) ctx.companionFlow.attachHud(scene.companionListPanel);
      // 3A 补位实体重生成：同名实体已被清理时按蓝图重建（EntityFactory 友军管线）
      scene.spawnCompanionMember = request => ctx.assembler._spawnCompanionMember(request);
      // P4：招降武将按需生成可操控将领实体（S02 将领层/读档补生共用）
      scene.spawnRecruitedHero = request => ctx.assembler._spawnRecruitedHero(request);
    }
  ctx.heroControl = new HeroControlService({
      scene,
      getArmyId: () => scene.playerArmyId || ctx.companionSystem?.getArmyId?.() || ''
    });
  scene.heroControl = ctx.heroControl;
  scene.switchControlledGeneral = entity => ctx.heroControl.switchTo(entity);
  scene.getLegionGenerals = () => {
      const generals = [];
      const seen = new Set();
      for (const entity of scene.entityStore?.all || []) {
        if (!entity || seen.has(entity)) continue;
        const heroId = entity.heroId || entity.recruitedHeroId || null;
        if (!heroId || entity.isDead === true || entity.isDying === true) continue;
        // 只列我方已入队/已招降的武将；战场上的敌方同名 heroId 不得进入将领层。
        if (entity.faction !== 'ally' && entity.recruitedHeroId !== heroId
          && !entity.getComponent?.('squadMember')) continue;
        seen.add(entity);
        generals.push(entity);
      }
      const protagonist = scene.context?.player?.entity || null;
      if (protagonist?.isDead !== true && !seen.has(protagonist)) {
        generals.push(protagonist);
      }
      return generals;
    };
  scene.sceneRuntime?.onFramePhase?.(
      FramePhase.AFTER_SCENE,
      () => {
        const states = scene.prisonerSystem?.heroStates;
        if (states && typeof scene.spawnRecruitedHero === 'function') {
          for (const [heroId, state] of states.entries()) {
            if (state?.status !== 'recruited' || ctx.assembler._spawnedRecruitedHeroes.has(heroId)) continue;
            if (state.armyId && state.armyId !== scene.playerArmyId) continue;
            const spawned = scene.spawnRecruitedHero({ heroId });
            if (spawned?.ok === true) ctx.assembler._spawnedRecruitedHeroes.add(heroId);
          }
        }
        ctx.heroControl.restoreControlled(scene.entityStore);
        ctx.heroControl.fallbackToProtagonistIfDowned();
      },
      'heroControlFallback'
    );
}
