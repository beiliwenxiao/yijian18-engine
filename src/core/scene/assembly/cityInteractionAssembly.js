/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/



/**
 * configureCityInteractionCallbacks - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：城池阵营同步/监狱城探访交互回调与战后勤命令装配（对应原函数顶层语句 S68–S72，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configureCityInteractionCallbacks(ctx) {
  const { scene, config, effectResolver } = ctx;
  scene.syncCityFaction = ({
      cityId, factionId, byUnitId = null,
      applyCaptureEffects = false, winnerCityId = null
    } = {}) => {
      if (cityId == null || factionId == null) {
        return { ok: false, code: 'cityOrFactionRequired' };
      }
      const nextFaction = String(factionId);
      const city = ctx.cityAdministrationService?.getCity?.(cityId) || null;
      if (!city) return { ok: false, code: 'unknownCity', cityId };
      const changed = String(city.factionId ?? '') !== nextFaction;
      let capture = null;
      // 占领惩罚/资源转移只在阵营实际变化时执行：若城市已换旗但监狱移交失败，
      // 调用方重试只补移交，不能再次扣民心/加损毁。
      if (applyCaptureEffects && changed) {
        capture = ctx.cityAdministrationService.captureCity({
          cityId, factionId: nextFaction, winnerCityId
        });
        if (capture?.ok === false) return capture;
      } else if (changed) {
        ctx.cityAdministrationService.setCity({ ...city, factionId: nextFaction });
      }
      let siteSync = null;
      if (changed) {
        siteSync = ctx.cityAdministrationService?.syncHinterlandOwnersForCity?.({ cityId, factionId: nextFaction }) || null;
        if (typeof config.cityAdmin?.commitCities === 'function') {
          config.cityAdmin.commitCities(ctx.cityAdministrationService.listCities());
        } else {
          ctx.cityAdministrationService?.commitCities?.();
        }
      }
      // 监狱移交必须与行政换旗同一入口，否则旧主 recruitArmyId/归属会残留。
      const transferred = ctx.prisonerSystem?.transferCityPrisons?.({
        cityId, toFactionId: nextFaction
      });
      if (transferred?.ok === false) return transferred;
      scene.syncWarLogisticsState?.();
      const changedSiteIds = siteSync?.changedSiteIds || [];
      if (changed || (transferred?.changed?.length || 0) > 0) {
        scene.publishApplicationEvent?.('city.factionSynced', {
          cityId, factionId: nextFaction, byUnitId,
          liberatedHeroIds: transferred?.liberatedHeroIds || [],
          changedSiteIds
        });
      }
      return {
        ok: true, cityId, factionId: nextFaction, unchanged: !changed,
        transferred: transferred?.changed || [], liberatedHeroIds: transferred?.liberatedHeroIds || [],
        changedSiteIds,
        capture: capture || null
      };
    };
  scene.resolveVisitedPrisonCity = ({ cityId = null, maxDistance = 320, requireOwned = true } = {}) => {
      const layer = scene.worldRouteLayer || null;
      const playerFactionId = String(
        ctx.prisonerSystem?.config?.playerFactionId
          || (config?.prisoners || ctx.battleSettlementConfig?.prisoners)?.playerFactionId
          || 'yellow_turban'
      );
      const cityList = () => ctx.cityAdministrationService?.listCities?.() || [];
      const resolveCityState = refs => cityList().find(city => refs.includes(String(city.id))) || null;
      const buildVisited = (node, nodeId, { distance = 0, source = 'worldPosition' } = {}) => {
        const refs = [nodeId, node?.ref?.id, node?.ref?.cityId].filter(Boolean).map(String);
        const cityState = resolveCityState(refs);
        // Q5：监狱随城易主；只有己方城市允许提回/释放/处决，敌城不能当作自己的监狱使用。
        const ownerFactionId = cityState?.factionId ?? node?.ownerFactionId ?? null;
        if (requireOwned && ownerFactionId != null && String(ownerFactionId) !== playerFactionId) {
          return {
            ok: false, code: 'prisonCityNotOwned',
            cityId: cityState?.id || refs[1] || refs[0] || null,
            factionId: ownerFactionId
          };
        }
        return {
          ok: true,
          cityId: cityState?.id || refs[1] || refs[0],
          nodeId: refs[0],
          refs,
          distance,
          source
        };
      };
      // ① 场景绑定优先：城市场景内实体用局部坐标（如 S10 的 0~1135），
      // 与世界节点坐标（16000+）不是同一坐标系，不能用 findNearestNode 距离判定。
      // 绑定来源：worldLogic.nodes[].sceneId（或 ref.sceneId），
      // 以及 cityStates[].sceneId（无世界节点的城池，如 S11/S12）。
      const currentSceneId = String(scene.currentSceneId || '').replace(/-C\d{2}$/, '');
      if (currentSceneId) {
        for (const city of cityList()) {
          if (city?.sceneId == null || String(city.sceneId) !== currentSceneId) continue;
          if (cityId != null && String(city.id) !== String(cityId)) continue;
          return buildVisited(null, String(city.id), { source: 'cityStateSceneBinding' });
        }
        if (layer?.nodes) {
          for (const node of layer.nodes.values()) {
            if (!['city', 'pass', 'fortress'].includes(String(node.kind))) continue;
            const boundSceneId = node.sceneId ?? node.ref?.sceneId ?? null;
            if (boundSceneId == null || String(boundSceneId) !== currentSceneId) continue;
            const refs = [node.id, node.ref?.id, node.ref?.cityId].filter(Boolean).map(String);
            if (cityId != null && !refs.includes(String(cityId))) continue;
            return buildVisited(node, String(node.id), { source: 'sceneBinding' });
          }
        }
      }
      // ② 无场景绑定的野外/大地图：沿用世界坐标吸附（玩家与节点同坐标系时才成立）。
      const position = scene.playerEntity?.getComponent?.('transform')?.position
        || ctx.armyOrderSystem?.getUnit?.(scene.playerArmyId)?.position
        || null;
      if (!layer?.findNearestNode || !position) {
        return { ok: false, code: 'playerPositionUnavailable' };
      }
      const nearest = layer.findNearestNode(position, {
        maxDistance: Math.max(0, Number(maxDistance) || 320),
        kinds: ['city', 'pass', 'fortress']
      });
      if (!nearest) return { ok: false, code: 'mustVisitPrisonCity' };
      const node = nearest.node || {};
      const refs = [nearest.nodeId, node.ref?.id, node.ref?.cityId]
        .filter(Boolean).map(String);
      if (cityId != null && !refs.includes(String(cityId))) {
        return { ok: false, code: 'mustVisitPrisonCity', nearestCityId: refs[0] || null };
      }
      return buildVisited(node, nearest.nodeId, { distance: nearest.distance });
    };
  if (ctx.battleEntryService) scene.battleEntryService = ctx.battleEntryService;
  ctx.assembler._registerWarLogisticsCommands({
      foodLedgerSystem: ctx.foodLedgerSystem,
      militaryMeritSystem: ctx.militaryMeritSystem,
      cityAdministrationService: ctx.cityAdministrationService,
      battleSettlementService: ctx.battleSettlementService,
      battleEntryService: ctx.battleEntryService,
      reputationSystem: ctx.reputationSystem,
      prisonerSystem: ctx.prisonerSystem,
      convoySystem: ctx.convoySystem
    });
  if ((ctx.foodLedgerSystem || ctx.militaryMeritSystem) && typeof scene.sceneRuntime?.registerSnapshotProvider === 'function') {
      ctx.assembler._registerWarLogisticsSnapshot(ctx.foodLedgerSystem, {
        militaryMeritSystem: ctx.militaryMeritSystem,
        cityAdministrationService: ctx.cityAdministrationService,
        battleSettlementService: ctx.battleSettlementService,
        reputationSystem: ctx.reputationSystem,
        prisonerSystem: ctx.prisonerSystem
      });
    }
}
