/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { MilitaryMeritSystem, formatMeritSettlementText } from '../../../systems/MilitaryMeritSystem.js';
import { BattleEntryService } from '../../../systems/BattleEntryService.js';

/**
 * configureBattleEntryAndMerit - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：战斗入场与军功系统及场景服务挂载（对应原函数顶层语句 S57–S67，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureBattleEntryAndMerit(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.battleEntryConfig = config.battleEntry || null;
  ctx.battleEntryService = ctx.battleEntryConfig
      ? new BattleEntryService({
        config: ctx.battleEntryConfig.config || ctx.battleEntryConfig,
        now: ctx.battleEntryConfig.now || ctx.clockNow,
        onEvent: ctx.battleEntryConfig.onEvent
      })
      : null;
  ctx.militaryMeritConfig = config.militaryMerit
      || config.logistics?.militaryMerit
      || config.logistics?.config?.militaryMerit
      || {};
  ctx.militaryMeritSystem = new MilitaryMeritSystem({
      config: ctx.militaryMeritConfig.config || ctx.militaryMeritConfig,
      now: ctx.militaryMeritConfig.now || ctx.clockNow,
      getDay: ctx.militaryMeritConfig.getDay || ctx.defaultGetDay,
      getCampLevel: campId => Number(ctx.foodLedgerSystem?.getCamp?.(campId)?.level) || 1,
      onEvent: ctx.militaryMeritConfig.onEvent
    });
  if (ctx.militaryMeritSystem) scene.militaryMeritSystem = ctx.militaryMeritSystem;
  if (scene.battleReportSystem?.setFinalizedListener) {
      scene.battleReportSystem.setFinalizedListener(report => {
        if (!report || !ctx.militaryMeritSystem) return;
        const playerArmyId = scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || null;
        const playerFactionIds = ['player', 'player_faction', 'yellow_turban', 'ally'];
        const result = ctx.militaryMeritSystem.settleBattleFromReport(report, {
          playerArmyId,
          playerFactionIds
        });
        if (result?.ok !== true || !result.settlement) return;
        const settlement = result.settlement;
        report.merit = settlement;
        const pushMeritEntry = (text, metrics) => {
          report.entries.push({
            order: report.entries.length,
            kind: 'merit',
            tSec: 0,
            text,
            metrics
          });
        };
        const breakdown = Array.isArray(settlement.breakdown) ? settlement.breakdown : [];
        if (breakdown.length === 0) {
          pushMeritEntry('本场无可结算战功', { meritTotal: 0 });
        } else {
          for (const item of breakdown) {
            pushMeritEntry(
              `${item.label} ×${item.count}（单次 ${item.unitMerit}）：军功 +${item.subtotal}`,
              { meritKey: item.key, count: item.count, unitMerit: item.unitMerit, subtotal: item.subtotal }
            );
          }
          const modifierParts = [];
          if (Math.abs(Number(settlement.scale) - 1) > 1e-6) modifierParts.push(`规模×${settlement.scale}`);
          if (Number(settlement.defeatScale) > 0 && Number(settlement.defeatScale) < 1) {
            modifierParts.push(`败退×${settlement.defeatScale}`);
          }
          const modifierText = modifierParts.length > 0 ? `（${modifierParts.join('，')}）` : '';
          pushMeritEntry(`军功结算合计 +${settlement.total}${modifierText}`, { meritTotal: settlement.total });
        }
        const sides = Array.isArray(report.sides) ? report.sides : [];
        const involvesPlayer = report.type === 'realtime.battle' || sides.some(side => side && (
          String(side.id) === 'ally'
          || (playerArmyId && (String(side.armyId || '') === String(playerArmyId)
            || String(side.id || '') === String(playerArmyId)))
          || (side.factionId != null && playerFactionIds.includes(String(side.factionId)))
        ));
        if (involvesPlayer && settlement.total > 0 && typeof scene._showScreenTip === 'function') {
          scene._showScreenTip(formatMeritSettlementText(settlement), { title: '军功结算' });
        }
        scene.syncWarLogisticsState?.();
      });
    }
  if (ctx.foodLedgerSystem) scene.foodLedgerSystem = ctx.foodLedgerSystem;
  if (ctx.cityAdministrationService) scene.cityAdministrationService = ctx.cityAdministrationService;
  if (ctx.reputationSystem) scene.reputationSystem = ctx.reputationSystem;
  if (ctx.battleSettlementService) scene.battleSettlementService = ctx.battleSettlementService;
  if (ctx.prisonerSystem) scene.prisonerSystem = ctx.prisonerSystem;
}
