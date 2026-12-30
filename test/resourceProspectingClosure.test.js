import { describe, it, expect, vi } from 'vitest';
import { SanguoDomainCommandFacade } from '../example/sanguo_zhangjiao/systems/SanguoDomainCommandFacade.js';
import { VeinLedgerService } from '../src/systems/VeinLedgerService.js';
import { ProspectSurveyService } from '../src/systems/ProspectSurveyService.js';
import { ResourceSurveyFlow } from '../example/sanguo_zhangjiao/systems/ResourceSurveyFlow.js';
import { LegionPanel } from '../src/ui/LegionPanel.js';

const DEPOSIT = {
  id: 'vein-x', name: '贫铁矿脉', sceneId: 'S03', placementId: 'dep-x', nodeRef: 'node.iron_vein_poor',
  kind: 'mine', resourceType: 'iron', resourceKey: 'iron', itemId: 'resource.iron', tier: 'poor',
  x: 200, y: 100, factPath: 'S03.x', mode: 'direct', siteId: null, guardUnitIds: []
};

function makeStoryBag(initial = {}) {
  let story = JSON.parse(JSON.stringify(initial));
  return {
    get: () => story,
    set: next => { story = next; }
  };
}

describe('M1~M3 闭环补强：触发器 scenarioId 直达命令与状态边界', () => {
  it('1. SanguoDomainCommandFacade 对 scenario.command 支持仅传标准 scenarioId 解析 operation，显式 operation 优先', async () => {
    let story = {};
    const ledger = new VeinLedgerService({
      catalog: { deposits: [DEPOSIT] },
      getStoryState: () => story,
      commitStoryState: next => { story = next; },
      getNodeBase: () => ({ remaining: 45, itemId: 'resource.iron' })
    });
    const surveyCalls = [];
    const scene = {
      _getVeinLedgerService: () => ledger,
      resourceSurveyFlow: {
        executeCommand(command, params, ctx) {
          surveyCalls.push({ command, params, ctx });
          return { ok: true, echoed: command, unitId: params.unitId || null };
        }
      }
    };
    const facade = new SanguoDomainCommandFacade(scene);

    // 只写 scenarioId（triggers.json 中 scenario.command 的标准必填键），operation 省略
    const r1 = await facade.execute({
      commandType: 'scenario.command',
      payload: { scenarioId: 'scenario.command.resource.survey.cancel', surveyId: 'sv-9' },
      operationId: 'ctx-op-1'
    });
    expect(r1).toMatchObject({ ok: true, echoed: 'resource.survey.cancel' });
    expect(surveyCalls[0].ctx.operationId).toBe('ctx-op-1');

    // 任务系统调资源揭示命令（ActionDescriptor 风格 params 透传），写黑板 prospected 并带稳定幂等键
    const r2 = await facade.execute({
      commandType: 'scenario.command',
      payload: {
        scenarioId: 'scenario.command.resource.revealVeins',
        depositIds: [DEPOSIT.id],
        operationId: 'task-reward:reveal-x'
      },
      operationId: 'ctx-op-fallback'
    });
    expect(r2.ok).toBe(true);
    expect(story.prospected.S03.x).toBe(true);
    expect(story.veinOperations).toContain('task-reward:reveal-x');

    // 显式 operation 与 scenarioId 后缀不一致时，显式 operation 优先
    const r3 = await facade.execute({
      commandType: 'scenario.command',
      payload: { operation: 'resource.survey.start', scenarioId: 'scenario.command.resource.survey.cancel', unitId: 'army-3', x: 100, y: 200, targetDomain: 'mapPoint' },
      operationId: 'ctx-op-2'
    });
    expect(r3).toMatchObject({ ok: true, echoed: 'resource.survey.start' });

    // 非 scenario.command commandType 不受 scenarioId 回退干扰（未知 operation 仍走原 unknownCanonicalOperation）
    const r4 = await facade.execute({
      commandType: 'city.command',
      payload: { scenarioId: 'scenario.command.resource.survey.cancel' }
    });
    expect(r4.ok).toBe(false);
    expect(r4.code).toBe('unknownCanonicalOperation');
  });

  it('2. 远勘半路取消军令（order 置空且距目标 > 半径）判 orderReplaced；圈内自然停下不误判改令', () => {
    const makeFlowLike = orderValue => ({
      scene: {
        armyOrderSystem: {
          getUnit: () => ({ id: 'army-1', order: orderValue })
        }
      }
    });

    const check = ResourceSurveyFlow.prototype._isExecutorOrderReplaced;

    // 圈内自然到达：order 清空但 lastDistance <= radius → 不判改令，正常进入 surveying
    expect(check.call(makeFlowLike(null), { unitId: 'army-1', personal: false, phase: 'marching', radius: 900, lastDistance: 500, worldX: 0, worldY: 0 })).toBe(false);

    // 半路取消军令：order 清空且 lastDistance > radius → 判改令中止
    expect(check.call(makeFlowLike(null), { unitId: 'army-1', personal: false, phase: 'marching', radius: 900, lastDistance: 1500, worldX: 0, worldY: 0 })).toBe(true);

    // surveying 驻留阶段 order 被清空 → 原地驻守待命不中断（释放锁交由正常完成处理）
    expect(check.call(makeFlowLike(null), { unitId: 'army-1', personal: false, phase: 'surveying', radius: 900, lastDistance: 200, worldX: 0, worldY: 0 })).toBe(false);

    // 外部改令为 attack → 立刻判改令
    expect(check.call(makeFlowLike({ type: 'attack' }), { unitId: 'army-1', personal: false, phase: 'surveying', radius: 900, lastDistance: 200, worldX: 0, worldY: 0 })).toBe(true);

    // 集成：通过 ProspectSurveyService.update 把 lastDistance 传给适配器并触发 orderReplaced 中断事件
    const bag = makeStoryBag();
    const veinLedger = new VeinLedgerService({
      catalog: { prospecting: { surveyRadius: 900, surveySeconds: 10, surveyFoodCost: 5, interruptRadiusFactor: 1.5 }, deposits: [DEPOSIT] },
      getStoryState: bag.get,
      commitStoryState: bag.set,
      getNodeBase: () => ({ remaining: 45, itemId: 'resource.iron' }),
      getSceneOffset: () => ({ x: 0, y: 0 })
    });
    const failedEvents = [];
    const service = new ProspectSurveyService({
      veinLedger,
      getStoryState: bag.get,
      commitStoryState: bag.set,
      consumeSurveyFood: () => ({ ok: true }),
      isExecutorOrderReplaced: rt => {
        const order = makeFlowLike(null).scene.armyOrderSystem.getUnit().order;
        return check.call(makeFlowLike(order), rt);
      },
      publishApplicationEvent: (type, payload, meta) => { failedEvents.push({ type, payload, meta }); return { ok: true }; }
    });
    // 远勘圈需圈住至少一个未揭示矿点（DEPOSIT 在 (200,100)，offset 0）才能创建勘探单
    const start = service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: 200, worldY: 100, sceneId: 'S03' }, unitId: 'army-1' });
    expect(start.ok).toBe(true);
    service.setExecutorPositionOverride('army-1', 2000, 100); // 距目标 1800px > 900 半径（半路尚未进圈）
    service.update(0.5);
    expect(service.activeSurveys.has(start.surveyId)).toBe(false);
    expect(failedEvents.some(e => e.type === 'resource.surveyFailed' && e.payload.reason === 'orderReplaced')).toBe(true);
    expect(bag.get().surveyOrders?.[start.surveyId]).toBeUndefined();
  });

  it('3. 未注入可写 commitStoryState 时 startSurvey 在扣粮前直接拒绝，不扣粮也不发开始事件', () => {
    let story = {};
    const foodSpy = vi.fn(() => ({ ok: true }));
    const publishSpy = vi.fn(() => ({ ok: true }));
    // veinLedger 无 _commitStoryState，且未传 options.commitStoryState → _canCommitStory 为 false
    const veinLedger = new VeinLedgerService({
      catalog: { prospecting: { surveyRadius: 900, surveySeconds: 10, surveyFoodCost: 5 }, deposits: [DEPOSIT] },
      getStoryState: () => story,
      getNodeBase: () => ({ remaining: 45 })
    });
    const service = new ProspectSurveyService({
      veinLedger,
      getStoryState: () => story,
      commitStoryState: undefined,
      consumeSurveyFood: foodSpy,
      publishApplicationEvent: publishSpy
    });
    // 强制模拟不可提交：覆盖内部提交委托为返回 false 的只读路径（同时 _canCommitStory 若为 true 检查提交返回 false 保护仍在）
    service._canCommitStory = false;
    const res = service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: 200, worldY: 100, sceneId: 'S03' }, unitId: 'army-1' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('storyStateCommitUnavailable');
    expect(foodSpy).not.toHaveBeenCalled();
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('4. LegionPanel 营地页「区域远勘」标题行渲染 CAMP_TRANSPORT_LABELS.viewProspectedSites 同源按钮并回调 viewProspectedSites', () => {
    const onCampAction = vi.fn();
    const panel = new LegionPanel({
      getCampInfo: () => ({
        camps: [{ campId: 'camp-1', level: 2, label: '主营地', current: true, upgradeState: { label: '可升级' } }],
        purchaseCities: [],
        // 真实 S02ArmyRescueFlow.getCampManagementSnapshot 在有勘探流时会注入 survey 快照；LegionPanel 据此渲染远勘区块
        survey: {
          initialDone: false, initialButtonLabel: '勘察周边', surveyLabel: '勘探', foodCost: 5, personalMode: false, active: []
        }
      }),
      onCampAction
    });
    panel.open?.();
    panel._tab = 'camps';
    const ctx = new Proxy({}, {
      get: (target, key) => (key in target ? target[key] : () => ({ width: 40 })),
      set: (target, key, value) => { target[key] = value; return true; }
    });
    panel.render(ctx);
    const found = panel._campButtons.find(b => b.action === 'viewProspectedSites');
    expect(found).toBeTruthy();
    expect(panel.handleMouseClick(found.x + found.width / 2, found.y + found.height / 2)).toBe(true);
    expect(onCampAction).toHaveBeenCalledWith('viewProspectedSites', {});
  });
});
