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

const asResult = value => value === false || value == null ? { ok: false, code: 'facadeRejected' } : value;

/**
 * 《三国张角传》历史编排 Facade。
 * Trigger 只提交 canonical descriptor；此 Facade 只按通用 command type 和稳定
 * definition ID 转发到既有 Transaction Service/coordinator，不保存业务状态、
 * 不生成 operationId，也不以 SXX/content operation 名称选择处理器。
 */
export class SanguoDomainCommandFacade {
  constructor(scene) {
    if (!scene) throw new TypeError('SanguoDomainCommandFacade requires scene');
    this.scene = scene;
    const routes = [
      ['scenario.command', 'campfire.ignite', () => scene._campfireService.ignite({ runtime: { particleSystem: scene.particleSystem } })],
      ['scenario.command', 'class.confirm', p => scene._showClassConfirmation(p)],
      ['scenario.command', 'class.select', (p, context) => scene.s09ClassSelectionCoordinator.selectClass({
        ...p, operationId: context.operationId
      })],
      ['scenario.command', 's09.enlistment.open', () => scene.s09ClassSelectionCoordinator.openEnlistmentDialogue()],
      ['scenario.command', 'yuzhou.travel', () => scene.s03s08Coordinator.travelToS03()],
      ['scenario.command', 'route.choose', () => scene.s03s08Coordinator.openS04RouteChoice()],
      ['scenario.command', 'mine.prepare', () => scene.s05SceneCoordinator.prepareS05Mine()],
      ['scenario.command', 'mine.status', () => scene.s05SceneCoordinator.showS05MineStatus()],
      ['scenario.command', 'mine.retreat', () => scene.s05SceneCoordinator.completeS05MineRetreat()],
      ['scenario.command', 'defense.choose', () => scene.s06SceneCoordinator.openS06DefenseChoice()],
      ['scenario.command', 'recall.s06', () => scene.s06SceneCoordinator.completeS06Recall()],
      ['scenario.command', 'delay.commit', p => scene.s07s08Coordinator.commitS07DelayPoint(p)],
      ['scenario.command', 'retreat.choose', () => scene.s07s08Coordinator.openS08RetreatChoice()],
      ['scenario.command', 'recall.s08', () => scene.s07s08Coordinator.completeS08Recall()],
      ['scenario.command', 'story.death', () => scene.s10StoryCoordinator.commitS10ZhangJiaoDeath()],
      ['scenario.command', 'camp.inspect', () => scene.s10StoryCoordinator.acknowledgeS10TemporaryCamp()],
      ['scenario.command', 'camp.relocate', () => scene.s10StoryCoordinator.completeS10CampRelocation()],
      ['scenario.command', 'exit.s03', () => scene.s03s08Coordinator.checkS03Exit()],
      ['scenario.command', 'exit.s05', () => scene.s05SceneCoordinator.checkS05Exit()],
      ['scenario.command', 'exit.s07', p => scene.s07s08Coordinator.checkS07Exit(p)],
      ['scenario.command', 'exit.s10', () => scene.s10ConstructionCoordinator.checkS10Exit()],
      ['scenario.command', 'exit.s11', () => scene.s11s14SceneCoordinator.checkS11Exit()],
      ['scenario.command', 'exit.s12', () => scene.s11s14SceneCoordinator.advancePostRescueRoute()],
      ['scenario.command', 'exit.s13', () => scene.s11s14SceneCoordinator.checkS13Exit()],
      ['battle.command', 'battle.open.s03', () => scene.s03s14BattleCoordinator.open('S03')],
      ['battle.command', 'battle.open.s04', () => scene.s03s14BattleCoordinator.open('S04')],
      ['battle.command', 'battle.open.s05', () => scene.s03s14BattleCoordinator.open('S05')],
      ['battle.command', 'battle.open.s07', () => scene.s03s14BattleCoordinator.open('S07')],
      ['battle.command', 'battle.open.s11', () => scene.s03s14BattleCoordinator.open('S11')],
      ['battle.command', 'battle.open.s12', () => scene.s03s14BattleCoordinator.open('S12')],
      ['battle.command', 'battle.open.s13', () => scene.s03s14BattleCoordinator.open('S13')],
      // P1：战果结算命令化（update 只挂起，领域提交由此命令触发）
      ['battle.command', 'battle.settle', p => scene.s03s14BattleCoordinator.settle(p)],
      ['rescue.command', 'rescue.start.s04', () => scene.s03s08Coordinator.startS04BocaiRescue()],
      ['rescue.command', 'rescue.advance.s04', () => scene.s03s08Coordinator.completeS04BocaiEvacuation()],
      ['rescue.command', 'rescue.start.s05', () => scene.s05SceneCoordinator.startS05ZhangManchengRescue()],
      ['scenario.command', 'army.rescue.faint', () => scene.s02ArmyRescueCoordinator.faint()],
      ['scenario.command', 'army.rescue.begin', p => scene.s02ArmyRescueCoordinator.beginArmyRescue(p)],
      ['scenario.command', 'army.rescue.awaken', () => scene.s02ArmyRescueCoordinator.awakenFromRescue()],
      ['scenario.command', 'army.march', p => scene.s02ArmyRescueCoordinator.marchArmy(p)],
      ['scenario.command', 'army.camp', p => scene.s02ArmyRescueCoordinator.campArmy(p)],
      // 营地选址（2026-12-11）：令旗交互入口——外形/尺寸 + 虚线 ghost + 水源约束 + 面板确认
      ['scenario.command', 's02.camp.select', p => scene.s02ArmyRescueCoordinator.enterCampSiteSelection(p || {})],
      // 军营粮草面板入口（M9 9B）：剧本/交互可打开「军团 ↔ 军营」存粮面板
      ['scenario.command', 'camp.openTransfer', p => scene.s02ArmyRescueCoordinator.openCampSupply(p)],
      // 烧掠（粮道二期 A2）：剧情触发器可烧毁军营/粮仓/城池仓；与 scene 命令 'army.raze' 同一领域入口。
      // targetId 未命中军营/粮仓时查地点状态——locationStates 是城库正式事实源（cloneData 整表写回）。
      ['scenario.command', 'army.raze', p => {
        const ledger = scene.foodLedgerSystem;
        if (!ledger) return { ok: false, code: 'logisticsUnavailable' };
        let target = p?.target
          || (p?.targetId != null ? ledger.camps.get(String(p.targetId)) : null);
        let locationStates = null;
        let cityState = null;
        if (!target && p?.targetId != null) {
          locationStates = scene.gameLoader?.blackboard?.get?.('locationStates');
          cityState = Array.isArray(locationStates)
            ? locationStates.find(entry => entry && String(entry?.id) === String(p.targetId))
            : null;
          if (cityState) {
            target = { kind: 'city', id: cityState.id, stock: { food: Math.max(0, Number(cityState.resources?.food) || 0) } };
          }
        }
        const result = ledger.raze({
          target,
          night: p?.night === true,
          defended: p?.defended === true,
          defenderWins: p?.defenderWins === true,
          hasFireSource: p?.hasFireSource === true,
          operationId: p?.operationId ?? null
        });
        if (result?.ok && cityState) {
          cityState.resources = { ...(cityState.resources || {}), food: Math.max(0, Number(target.stock.food) || 0) };
          scene.gameLoader?.blackboard?.set?.('locationStates', locationStates);
        }
        if (result?.ok) scene.syncFoodLedgerArmies?.();
        return result;
      }],
      // 毁田（粮道二期 A3）：割青苗封锁产出（默认 field.razeDays=10 天），与 scene 命令 'army.razeField' 同一领域入口
      ['scenario.command', 'army.razeField', p => {
        const ledger = scene.foodLedgerSystem;
        if (!ledger) return { ok: false, code: 'logisticsUnavailable' };
        const result = ledger.razeField({
          fieldId: p?.fieldId,
          day: p?.day ?? null,
          durationDays: p?.durationDays ?? null,
          operationId: p?.operationId ?? null
        });
        if (result?.ok) scene.syncFoodLedgerArmies?.();
        return result;
      }],
      // 张角举事：破旧村落升级为军营（粮草容器升级 + 铁匠铺/军械工坊完工态结构播种）
      ['scenario.command', 's02.uprising', () => {
        const result = scene.s02ArmyRescueCoordinator.upgradeCamp();
        // 成军必有主将大旗：s02.uprising 在两条招兵路线均执行
        const playerArmyId = scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || '';
        scene.mainBannerSystem?.ensureArmyBanner?.(playerArmyId);
        return result;
      }],
      // 征召处：打开军团指挥 HUD（征兵/编组/命令）
      ['scenario.command', 's02.openArmyOrders', () => scene.s02ArmyRescueCoordinator.openArmyOrders()],
      ['scenario.command', 'army.possess', () => scene.s02ArmyRescueCoordinator.possessCommander()],
      ['scenario.command', 'army.possess.release', () => scene.s02ArmyRescueCoordinator.releaseCommander()],
      ['scenario.command', 'army.raid.defeat', p => scene.s02ArmyRescueCoordinator.handleRaidDefeat(p)],
      // v3 任务链：符水六步交互 / ⑨ 起事 / 分叉招兵 / 围剿补员
      ['scenario.command', 's02.ritual.step', () => scene.s02ArmyRescueCoordinator.ritualStep()],
      ['scenario.command', 's02.accusation.start', () => scene.s02ArmyRescueCoordinator.startAccusation()],
      ['scenario.command', 's02.revolt.start', () => scene.s02ArmyRescueCoordinator.startRevolt()],
      ['scenario.command', 's02.revolt.finish', () => scene.s02ArmyRescueCoordinator.finishRevolt()],
      ['scenario.command', 's02.recruit.yellow', () => scene.s02ArmyRescueCoordinator.recruitYellow()],
      ['scenario.command', 's02.recruit.guard', () => scene.s02ArmyRescueCoordinator.recruitGuard()],
      ['scenario.command', 's02.recruit.allFollowers', () => scene.s02ArmyRescueCoordinator.recruitAllFollowers()],
      ['scenario.command', 's02.banner.closeHints', () => scene.s02ArmyRescueCoordinator.ritual.closeBannerHints()],
      ['scenario.command', 's02.warehouse.deposit', () => scene.s02ArmyRescueCoordinator.depositToWarehouse()],
      ['scenario.command', 's02.raid.start', p => scene.s02ArmyRescueCoordinator.startRaid(p)],
      ['scenario.command', 's02.raid.resume', () => scene.s02ArmyRescueCoordinator.resumeRaid()],
      ['scenario.command', 's02.raid.defeat', () => scene.s02ArmyRescueCoordinator.defeatRaid()],
      ['scenario.command', 's02.steward.craft', () => scene.s02ArmyRescueCoordinator.markSteward('story.s02.steward.craft')],
      ['scenario.command', 's02.steward.depart', () => scene.s02ArmyRescueCoordinator.departNow()],
      // 建筑前 NPC：场景交互与大地图点选共用同一入口/业务
      ['scenario.command', 'bnp.interact', p => scene.buildingNpcFlow.interact({ ...p, source: p?.source || 'scene' })],
      ['scenario.command', 'bnp.execute', p => scene.buildingNpcFlow.execute(p)],
      ['scenario.command', 'player.wound.apply', () => scene.s02ArmyRescueCoordinator.applyWoundModifiers()],
      ['scenario.command', 'player.wound.treat', () => scene.s02ArmyRescueCoordinator.treatWound()],
      // 营建面板（M2：军营营帐交互入口 → 锚点选址/栅栏环）
      ['scenario.command', 'camp.openBuild', () => scene.s02ArmyRescueCoordinator.toggleCampBuildPanel()],
      // 建筑蓝图营地升级（跨场景可按 campId 操作；升级/一键调度运输/紧急远程调拨/自动循环路线）
      ['scenario.command', 'camp.upgrade', p => scene.campFoundation?.requestCampUpgrade(p?.campId ? { campId: p.campId } : {})],
      ['scenario.command', 'camp.upgrade.dispatch', p => scene.campFoundation?.requestCampUpgradeTransport(p?.campId ? { campId: p.campId } : {})],
      ['scenario.command', 'camp.upgrade.emergency', p => scene.campFoundation?.requestCampUpgradeEmergencyRemote(p?.campId ? { campId: p.campId } : {})],
      ['scenario.command', 'camp.upgrade.autoRoute', p => scene.campFoundation?.setupCampUpgradeAutoRoute(p || {})],
      ['scenario.command', 'camp.transport.route', p => scene.campFoundation?.registerAutoTransportRoute(p || {})],
      ['scenario.command', 'camp.transport.manual', p => scene.campFoundation?.requestCampManualTransport(p || {})],
      ['scenario.command', 'camp.transport.manualUpgrade', p => scene.campFoundation?.requestCampManualTransportForUpgrade(p || {})],
      // M4 / D4-A：紧急军粮调拨、城池调运、向城采购与辖区产业抢修
      ['scenario.command', 'camp.transport.emergencyFood', p => scene.campFoundation?.requestEmergencyFoodRelief(p || {})],
      ['scenario.command', 'camp.transport.city', p => scene.campFoundation?.requestCityToCampTransport(p || {})],
      ['scenario.command', 'camp.transport.purchase', p => scene.campFoundation?.requestCityPurchaseForCamp(p || {})],
      ['scenario.command', 'city.hinterland.repair', p => scene.campFoundation?.requestHinterlandSiteRepair(p || {})],
      ['scenario.command', 'city.hinterland.damage', p => scene.cityAdministrationService?.applySiteDamage?.(p || {})],
      // 勘探经济 M1：矿脉情报直揭与范围揭示（供任务奖励/触发器调用，带稳定 operationId）
      ['scenario.command', 'resource.revealVeins', (p, ctx) => scene._getVeinLedgerService?.()?.executeCommand('resource.revealVeins', { ...(p || {}), operationId: p?.operationId || ctx?.operationId }) || { ok: false, code: 'veinLedgerUnavailable' }],
      ['scenario.command', 'resource.grantVeinReport', (p, ctx) => scene._getVeinLedgerService?.()?.executeCommand('resource.grantVeinReport', { ...(p || {}), operationId: p?.operationId || ctx?.operationId }) || { ok: false, code: 'veinLedgerUnavailable' }],
      // 勘探经济 M2：远勘开始 / 取消命令（任务系统、触发器、调试与 UI 共用）
      ['scenario.command', 'resource.survey.start', (p, ctx) => (scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.())?.executeCommand('resource.survey.start', p || {}, ctx) || { ok: false, code: 'surveyUnavailable' }],
      ['scenario.command', 'resource.survey.cancel', (p, ctx) => (scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.())?.executeCommand('resource.survey.cancel', p || {}, ctx) || { ok: false, code: 'surveyUnavailable' }],
      // 勘探经济 M3：民夫外勤采矿人数调整/召回（camp.veinPorter.adjust）
      ['scenario.command', 'camp.veinPorter.adjust', (p, ctx) => {
        const foundation = scene.campFoundation || scene.s02ArmyRescueCoordinator?.campFoundation || null;
        return foundation?.adjustCampVeinPorter?.({ ...(p || {}), operationId: p?.operationId || ctx?.operationId })
          || { ok: false, code: 'veinPorterUnavailable', hint: '民夫外勤模块尚未就绪' };
      }],
      // §2.2 运行时建筑蓝图实例化（营地/城池/要塞/关隘/桥等通用入口）
      ['scenario.command', 'blueprint.instantiate', p => (scene.sanguoWorldRuntimeCoordinator?.blueprintRuntimeService || scene.blueprintRuntimeService)?.instantiate(p || {})],
      ['scenario.command', 'blueprint.upgrade', p => (scene.sanguoWorldRuntimeCoordinator?.blueprintRuntimeService || scene.blueprintRuntimeService)?.upgradeInstance(p || {})],
      ['scenario.command', 'blueprint.remove', p => (scene.sanguoWorldRuntimeCoordinator?.blueprintRuntimeService || scene.blueprintRuntimeService)?.removeInstance(p || {})],
      // 营地工位配方选择（M4：制皮架/铁匠铺交互 → openRecipeSelection）
      ['scenario.command', 's02.openStation', p => scene._s01s02Coordinator.openRecipeSelection(p?.stationId)],
      // 粮仓存取（M5：军团粮草↔军营存粮转运 UI）
      ['scenario.command', 's02.openCampStorage', () => scene.s02ArmyRescueCoordinator.openCampStorage()],
      ['scenario.command', 's02.defense.prepSupplies', () => scene.s02ArmyRescueCoordinator.prepareDefenseSupplies()],
      ['scenario.command', 's02.archers.form', p => scene.s02ArmyRescueCoordinator.formArchersFromWarehouse(p || {})],
      ['scenario.command', 's02.defense.openDecree', () => scene.s02ArmyRescueCoordinator.openCampDecreePanel()],
      ['construction.command', 'construction.start.s01', p => scene._s01s02Coordinator.startShelterConstruction(p)],
      ['construction.command', 'construction.start.s02', p => scene.s02ArmyRescueCoordinator.startBarracksTentUpgrade(p)],
      ['construction.command', 'construction.start.s06', p => scene.s06SceneCoordinator.startS06FieldConstruction(p)],
      ['construction.command', 'construction.start.s10', p => scene.s10ConstructionCoordinator.startS10Construction(p)],
      // S10 工位交互（营建面板化后的工位入口）：已建成 → 维修 / 操作；未开工 → 打开营建面板
      ['scenario.command', 'camp.site.s10', p => scene.s10ConstructionCoordinator.interactS10Site(p)]
    ];
    this.routes = new Map(routes.map(([commandType, operation, handler]) => [`${commandType}:${operation}`, handler]));
  }

  execute({ commandType, payload = {}, operationId = null } = {}) {
    const context = { operationId };
    // scenario.command 的 ActionDescriptor 仅强制 scenarioId（形如 scenario.command.<operation>）、operation 可选；
    // 任务/触发器只写标准 scenarioId 时在此回退解析出 operation，显式 payload.operation 仍优先。
    let effectivePayload = payload;
    if (commandType === 'scenario.command' && payload && typeof payload === 'object'
      && (typeof payload.operation !== 'string' || !payload.operation.trim())
      && typeof payload.scenarioId === 'string'
      && payload.scenarioId.startsWith('scenario.command.')
      && payload.scenarioId.length > 'scenario.command.'.length) {
      effectivePayload = {
        ...payload,
        operation: payload.scenarioId.slice('scenario.command.'.length)
      };
    }
    payload = effectivePayload;
    const coordinator = this.scene.s11s14SceneCoordinator;
    if (commandType === 'rescue.command' && coordinator?.executeRescueCommand
      && !this.routes.has(`${commandType}:${payload.operation}`)) {
      return Promise.resolve(coordinator.executeRescueCommand(payload)).then(asResult);
    }
    if (commandType === 'vehicle.command' && coordinator?.executeVehicleCommand) {
      return Promise.resolve(coordinator.executeVehicleCommand(payload)).then(asResult);
    }
    if (commandType === 'ending.command' && coordinator?.executeEndingCommand) {
      return Promise.resolve(coordinator.executeEndingCommand(payload)).then(asResult);
    }
    const route = this.routes.get(`${commandType}:${payload.operation}`);
    if (!route) return { ok: false, code: 'unknownCanonicalOperation', operation: payload.operation };
    return Promise.resolve(route(payload, context)).then(asResult);
  }
}

export default SanguoDomainCommandFacade;