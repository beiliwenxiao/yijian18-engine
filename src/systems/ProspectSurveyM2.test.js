import { describe, it, expect, vi } from 'vitest';
import {
  ARMY_ORDER_TYPES,
  ARMY_UTILITY_COMMANDS,
  buildArmyOrderDefinitions,
  getArmyCommandLabel,
  resolveArmyCommandHint,
  listMapRingStrategicCommands
} from './ArmyCommandCatalog.js';
import { resolveCommandRoute } from './CommandIntentRouter.js';
import { VeinLedgerService } from './VeinLedgerService.js';
import { ProspectSurveyService } from './ProspectSurveyService.js';
import { TutorialSystem } from './TutorialSystem.js';
import { buildWorldMapRingTabs, resolveRingHitAction } from '../ui/WorldMapCommandController.js';
import { CampSitePanel } from '../ui/CampSitePanel.js';
import { ResourceSurveyFlow } from '../../example/sanguo_zhangjiao/systems/ResourceSurveyFlow.js';

const NODES = {
  'node.iron_vein_poor': { id: 'node.iron_vein_poor', itemId: 'resource.iron', remaining: 45, yieldPerGather: 4 },
  'node.iron_vein_rich': { id: 'node.iron_vein_rich', itemId: 'resource.iron', remaining: 180, yieldPerGather: 6 }
};

const S03_OFFSET = { x: 7680, y: 3600 };

function makeDeposit(overrides = {}) {
  return {
    id: 'd1',
    name: '贫铁矿脉',
    sceneId: 'S03',
    placementId: 'dep-d1',
    nodeRef: 'node.iron_vein_poor',
    kind: 'mine',
    resourceType: 'iron',
    resourceKey: 'iron',
    itemId: 'resource.iron',
    tier: 'poor',
    x: 100,
    y: 100,
    factPath: 'S03.d1',
    mode: 'direct',
    siteId: null,
    guardUnitIds: [],
    hintSector: 'NW',
    hintText: '西北山麓似有铁脉。',
    ...overrides
  };
}

function createWorld(deposits, extraOptions = {}) {
  let story = JSON.parse(JSON.stringify(extraOptions.story || {}));
  const blackboardListeners = [];
  const veinLedger = new VeinLedgerService({
    catalog: { prospecting: extraOptions.prospecting || { surveyRadius: 900, surveySeconds: 10, surveyFoodCost: 5, interruptRadiusFactor: 1.5 }, deposits },
    getStoryState: () => story,
    commitStoryState: next => { story = next; blackboardListeners.forEach(fn => fn(next)); },
    getNodeBase: ref => NODES[ref] || null,
    getSceneOffset: sceneId => (sceneId === 'S03' ? S03_OFFSET : { x: 0, y: 0 }),
    getCurrentDay: () => Number(story.day) || 6
  });

  const events = [];
  let food = extraOptions.food ?? 50;
  const consumeFoodSpy = vi.fn(({ foodCost, operationId }) => {
    if (extraOptions.failFood) return { ok: false, code: 'insufficientFood' };
    if (food < foodCost) return { ok: false, code: 'insufficientFood' };
    food -= foodCost;
    return { ok: true, operationId };
  });

  const publish = extraOptions.publishApplicationEvent || ((type, payload, meta) => {
    events.push({ type, payload, meta });
    return { ok: true };
  });

  const service = new ProspectSurveyService({
    veinLedger,
    getStoryState: () => story,
    commitStoryState: next => { story = next; },
    publishApplicationEvent: publish,
    notifyTutorial: extraOptions.notifyTutorial || null,
    getCurrentDay: () => Number(story.day) || 6,
    hinterlandSites: extraOptions.hinterlandSites || [],
    isExecutorValid: extraOptions.isExecutorValid || (() => ({ ok: true })),
    isExecutorInCombat: extraOptions.isExecutorInCombat || (() => false),
    consumeSurveyFood: extraOptions.consumeSurveyFood || consumeFoodSpy,
    moveExecutorTo: extraOptions.moveExecutorTo || (() => ({ ok: true })),
    holdExecutor: extraOptions.holdExecutor || vi.fn(),
    releaseExecutorHold: extraOptions.releaseExecutorHold || vi.fn(),
    resolveSceneIdAtWorld: extraOptions.resolveSceneIdAtWorld || (() => 'S03'),
    onFeedback: extraOptions.onFeedback || null
  });

  return {
    service,
    veinLedger,
    events,
    consumeFoodSpy,
    getFood: () => food,
    setFood: next => { food = next; },
    getStory: () => story,
    setStory: next => { story = next; }
  };
}

describe('M2 远勘目录与意图路由', () => {
  it('1. ARMY_ORDER_TYPES 九键顺序与 buildArmyOrderDefinitions 完全不变；survey 只进查表', () => {
    expect(ARMY_ORDER_TYPES).toEqual(['move', 'attack', 'ambush', 'assault', 'siege', 'raid', 'defend', 'transport', 'camp']);
    expect(buildArmyOrderDefinitions().map(d => d.key)).toEqual([...ARMY_ORDER_TYPES]);
    expect(ARMY_UTILITY_COMMANDS[0].key).toBe('survey');
    expect(getArmyCommandLabel('survey')).toBe('勘探');
    expect(resolveArmyCommandHint('survey')).toContain('勘探');
    expect(listMapRingStrategicCommands().map(i => i.key)).toEqual(['expedition', 'defend']);

    const tabs = buildWorldMapRingTabs();
    expect(tabs[0].items.at(-1)).toEqual({ key: 'survey', label: '勘探', disabled: false });
    expect(resolveRingHitAction({ kind: 'item', key: 'survey' }, { activeTab: 'orders', hasSelected: true }))
      .toEqual({ type: 'crosshairOrder', key: 'survey' });
  });

  it('2. CommandIntentRouter army.survey 接受 scenePoint/mapPoint 返回 surveyOrder；拒绝跨域与 order.survey 九键回退', () => {
    const r1 = resolveCommandRoute({
      intent: 'army.survey', unitId: 'army-1', target: { domain: 'scenePoint', x: '120', y: 240 }
    });
    expect(r1).toMatchObject({ ok: true, executor: 'surveyOrder', uiKey: 'order:survey' });
    expect(r1.payload).toEqual({ targetDomain: 'scenePoint', x: 120, y: 240, unitId: 'army-1' });

    const r2 = resolveCommandRoute({
      intent: 'army.survey', target: { domain: 'mapPoint', x: 1780, y: 3600 }
    });
    expect(r2).toMatchObject({ ok: true, executor: 'surveyOrder' });
    expect(r2.payload).toEqual({ targetDomain: 'mapPoint', x: 1780, y: 3600, unitId: null });

    expect(resolveCommandRoute({ intent: 'army.survey', target: { domain: 'mapNode', x: 1, y: 2 } }).code).toBe('targetDomainMismatch');
    expect(resolveCommandRoute({ intent: 'army.survey', target: { domain: 'mapPoint', x: NaN, y: 2 } }).code).toBe('invalidPoint');
    expect(resolveCommandRoute({ intent: 'order.survey', target: { domain: 'mapPoint', x: 1, y: 2 } }).code).toBe('unknownOrder');

    const normalMove = resolveCommandRoute({ intent: 'order.move', target: { domain: 'mapPoint', x: 10, y: 20 } });
    expect(normalMove.executor).toBe('strategicOrder');
  });
});

describe('M2 初勘预览、坐标换算与落营初勘', () => {
  it('3. 初勘预览含 direct/city；无铁必含「近圈未见铁矿脉」；远方线索最多 2 条且不含坐标；落营初勘二次幂等', () => {
    const deposits = [
      makeDeposit({ id: 'iron1', x: 100, y: 100, factPath: 'S03.iron1' }),
      makeDeposit({ id: 'iron2', x: 450, y: 250, tier: 'rich', nodeRef: 'node.iron_vein_rich', placementId: 'dep-iron2', factPath: 'S03.iron2' }),
      makeDeposit({ id: 'flora1', x: 250, y: 350, kind: 'flora', resourceType: 'wood', resourceKey: 'wood', itemId: 'resource.wood', nodeRef: null, tier: 'common', placementId: 'dep-f1', factPath: 'S03.flora1' }),
      makeDeposit({
        id: 'city1', x: 400, y: 200, mode: 'city', siteId: 'site-1', placementId: null, nodeRef: null,
        factPath: 'citySites.site1', tier: 'rich'
      }),
      makeDeposit({ id: 'far1', x: 1550, y: 320, factPath: 'S03.far1', hintSector: 'E', hintText: '东方远山有铁矿气息。' })
    ];
    const w = createWorld(deposits);
    const preview = w.service.getSiteSurveyPreview({ sceneId: 'S03', localX: 300, localY: 300 });
    const nearIds = preview.nearbyDeposits.map(d => d.depositId);
    expect(nearIds).toEqual(expect.arrayContaining(['iron1', 'iron2', 'flora1', 'city1']));
    expect(nearIds).not.toContain('far1');
    expect(preview.nearbyDeposits[0]).toHaveProperty('sectorFromCamp');
    expect(preview.nearbyDeposits[0]).toHaveProperty('guardCount');
    expect(preview.summaryText).toContain('近圈（1000px）有铁矿脉');
    expect(preview.summaryText).toContain('远方线索：东方远山有铁矿气息');
    expect(preview.distantHints.length).toBeLessThanOrEqual(2);
    expect(preview.distantHints.join('')).not.toContain('1550');

    // 未揭示：distantHints 不给精确坐标也不显形（prospected 仍为空）
    expect(w.getStory().prospected).toBeUndefined();

    // 落营初勘首次成功并只写一次 campInitialProspect，第二次完全幂等（prospected 引用不变、无 surveyCompleted 事件）
    const first = w.service.commitCampInitialProspect('camp-1', { sceneId: 'S03', localX: 300, localY: 300 });
    expect(first.ok).toBe(true);
    expect(first.idempotent).toBe(false);
    expect(w.getStory().prospected.S03.iron1).toBe(true);
    expect(w.getStory().prospected.citySites.site1).toBe(true);
    // 远方 far1 不在近圈 1000px 内，初勘不揭示（不透视远方）
    expect(w.getStory().prospected.S03.far1).toBeUndefined();
    expect(w.getStory().campInitialProspect['camp-1']).toMatchObject({ hasIronNearby: true, day: 6 });

    const prospectedRef = w.getStory().prospected;
    const second = w.service.commitCampInitialProspect('camp-1', { sceneId: 'S03', localX: 300, localY: 300 });
    expect(second).toMatchObject({ ok: true, idempotent: true });
    expect(w.getStory().prospected).toBe(prospectedRef);
    expect(w.events.filter(e => e.type === 'resource.surveyCompleted')).toHaveLength(0);
  });

  it('近圈没有铁类矿时 summaryText 明确写「近圈未见铁矿脉」', () => {
    const w = createWorld([
      makeDeposit({ id: 'cityOnly', mode: 'city', siteId: 's1', placementId: null, nodeRef: null, factPath: 'citySites.s1' })
    ], { hinterlandSites: [{ id: 's1', name: '测试矿场' }] });
    const preview = w.service.getSiteSurveyPreview({ sceneId: 'S03', localX: 100, localY: 100 });
    expect(preview.hasIronNearby).toBe(false);
    expect(preview.summaryText).toContain('近圈未见铁矿脉');
    expect(preview.summaryText).toContain('测试矿场');
  });

  it('4. 坐标换算：S03 offset(7680,3600) 下局部坐标预览与世界坐标圈选命中同一组矿点', () => {
    const d = makeDeposit({ id: 'c1', x: 100, y: 120 });
    const w = createWorld([d]);
    const localPreview = w.service.getSiteSurveyPreview({ sceneId: 'S03', localX: 150, localY: 150 });
    const worldPreview = w.service.getSiteSurveyPreview({ sceneId: 'S03', worldX: 150 + S03_OFFSET.x, worldY: 150 + S03_OFFSET.y });
    expect(localPreview.nearbyDeposits.map(n => n.depositId)).toEqual(worldPreview.nearbyDeposits.map(n => n.depositId));
    expect(localPreview.nearbyDeposits[0].distance).toBe(worldPreview.nearbyDeposits[0].distance);
  });
});

describe('M2 远勘状态机：开始 / 推进 / 完成 / 中断 / 存读恢复', () => {
  it('5. 开始校验：已探明拒绝且粮不变；粮不足拒绝；同单位重复派单拒绝；正常创建只扣一次 5 粮并发 surveyStarted', () => {
    const d = makeDeposit({ id: 'd1', x: 100, y: 100 });
    // 已探明
    const w1 = createWorld([d]);
    w1.veinLedger.revealDeposits(['d1'], { operationId: 'pre-rev' });
    const r1 = w1.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: S03_OFFSET.x + 100, worldY: S03_OFFSET.y + 100, sceneId: 'S03' }, unitId: 'army-1' });
    expect(r1).toMatchObject({ ok: false, code: 'areaAlreadySurveyed', hint: '该区域已探明，无新矿脉' });
    expect(w1.consumeFoodSpy).not.toHaveBeenCalled();
    expect(w1.getFood()).toBe(50);

    // 粮不足
    const w2 = createWorld([d], { food: 3 });
    const r2 = w2.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: S03_OFFSET.x + 100, worldY: S03_OFFSET.y + 100, sceneId: 'S03' }, unitId: 'army-1' });
    expect(r2).toMatchObject({ ok: false, code: 'insufficientFood' });
    expect(w2.getFood()).toBe(3);
    expect(w2.getStory().surveyOrders).toBeUndefined();
    expect(w2.getStory().surveySeq).toBeUndefined();

    // 正常创建一次 + 重复派同单位拒绝
    const w3 = createWorld([d]);
    const r3 = w3.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: S03_OFFSET.x + 100, worldY: S03_OFFSET.y + 100, sceneId: 'S03' }, unitId: 'army-1' });
    expect(r3.ok).toBe(true);
    expect(r3.surveyId).toBe('sv-1');
    expect(w3.getFood()).toBe(45);
    expect(w3.getStory().surveyOrders['sv-1']).toMatchObject({
      unitId: 'army-1', phase: 'marching', foodCost: 5, foodOperationId: 'survey:food:sv-1'
    });
    expect(w3.events.find(e => e.type === 'resource.surveyStarted')?.meta.operationId).toBe('application:resource.surveyStarted:sv-1');

    const dup = w3.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: S03_OFFSET.x + 100, worldY: S03_OFFSET.y + 100, sceneId: 'S03' }, unitId: 'army-1' });
    expect(dup).toMatchObject({ ok: false, code: 'unitAlreadySurveying' });
    expect(w3.getFood()).toBe(45);
  });

  it('6. 推进与中断：进圈累计 10s 完成；1~1.5 倍半径进度冻结；>1.5 倍 leftArea 粮不退；玩家改令 orderReplaced', () => {
    const holdSpy = vi.fn();
    const w = createWorld([makeDeposit({ id: 'd1', x: 100, y: 100, factPath: 'S03.iron01' })], { holdExecutor: holdSpy });
    const wx = S03_OFFSET.x + 100;
    const wy = S03_OFFSET.y + 100;
    w.service.setExecutorPositionOverride('army-1', wx + 2000, wy);
    const start = w.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-1' });
    expect(start.ok).toBe(true);

    // 行军途中（2000px 外）不累计
    w.service.update(2);
    expect(w.service.activeSurveys.get(start.surveyId).phase).toBe('marching');

    // 进入半径 → surveying + 驻留锁写一次黑板
    w.service.setExecutorPositionOverride('army-1', wx, wy);
    w.service.update(1);
    const rt = w.service.activeSurveys.get(start.surveyId);
    expect(rt.phase).toBe('surveying');
    expect(holdSpy).toHaveBeenCalledTimes(1);
    expect(w.getStory().surveyOrders[start.surveyId].phase).toBe('surveying');

    // 正常累计 4s：只写内存，黑板 progressSec 仍为 0（每帧零黑板写入）
    w.service.update(4);
    expect(rt.elapsedSec).toBe(4);
    expect(w.getStory().surveyOrders[start.surveyId].progressSec).toBe(0);

    // 宽限带 900~1350 之间冻结不清零
    w.service.setExecutorPositionOverride('army-1', wx + 1080, wy);
    w.service.update(3);
    expect(rt.elapsedSec).toBe(4);

    // 超 1350 → leftArea 中断、粮不退
    w.service.setExecutorPositionOverride('army-1', wx + 1400, wy);
    w.service.update(0.1);
    expect(w.service.activeSurveys.size).toBe(0);
    expect(w.getStory().surveyOrders[start.surveyId]).toBeUndefined();
    expect(w.getFood()).toBe(45);
    const failed = w.events.find(e => e.type === 'resource.surveyFailed');
    expect(failed.payload).toMatchObject({ surveyId: start.surveyId, reason: 'leftArea' });

    // 玩家改令 orderReplaced
    const start2 = w.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-1' });
    w.service.handleExternalOrderForUnit('army-1');
    expect(w.service.activeSurveys.has(start2.surveyId)).toBe(false);
    expect(w.events.at(-1)).toMatchObject({ type: 'resource.surveyFailed', payload: { reason: 'orderReplaced' } });
  });

  it('7. 完成原子性：prospected 先于事件可读、operationId 确定、四种 resultTag 准确、教程仅匹配 conditions 时完成', () => {
    const makeRunner = deposits => {
      const tutorial = new TutorialSystem({
        enabled: true,
        definitions: [{
          id: 'tut.survey.iron',
          completionPolicy: 'signal',
          signalRules: [{ signal: 'surveyCompleted', threshold: 1, conditions: [{ field: 'resultTag', value: 'ironFound' }] }]
        }]
      });
      const completeSpy = vi.spyOn(tutorial, 'completeTutorial').mockReturnValue(true);
      const seenAtPublish = [];
      const events = [];
      const w = createWorld(deposits, {
        notifyTutorial: (signal, payload) => tutorial.notify(signal, payload),
        publishApplicationEvent: (type, payload, meta) => {
          events.push({ type, payload, meta });
          if (type === 'resource.surveyCompleted') {
            // 事件发布瞬间黑板 prospected 必须已经可读
            seenAtPublish.push({ type, meta, allRevealed: payload.depositIds.every(id => {
              const dep = deposits.find(d => d.id === id);
              return dep ? w.veinLedger.isProspected(id) : true;
            }) });
          }
          return { ok: true };
        }
      });
      return { w, events, tutorial, completeSpy, seenAtPublish };
    };

    // (a) ironFound + 教程 conditions resultTag=ironFound 匹配 → 完成教程
    const a = makeRunner([
      makeDeposit({ id: 'i1', x: 100, y: 100, factPath: 'S03.i1' }),
      makeDeposit({ id: 'i2', x: 200, y: 100, factPath: 'S03.i2', placementId: 'dep-i2' })
    ]);
    a.tutorial.currentTutorial = 'tut.survey.iron';
    const wx = S03_OFFSET.x + 100;
    const wy = S03_OFFSET.y + 100;
    const ra = a.w.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-a' });
    a.w.service.setExecutorPositionOverride('army-a', wx, wy);
    a.w.service.update(1);
    a.w.service.update(10);
    expect(a.events.find(e => e.type === 'resource.surveyCompleted')?.payload).toMatchObject({
      resultTag: 'ironFound', ironCount: 2, siteCount: 0, otherCount: 0, revealedCount: 2
    });
    expect(a.seenAtPublish[0]).toMatchObject({ allRevealed: true, meta: { operationId: `application:resource.surveyCompleted:${ra.surveyId}` } });
    expect(a.completeSpy).toHaveBeenCalledTimes(1);
    expect(a.completeSpy).toHaveBeenCalledWith('tut.survey.iron');

    // (b) siteIntel（只有 city 产业点未揭示）+ 教程条件为 ironFound 时不完成教程
    const b = makeRunner([
      makeDeposit({ id: 's1', mode: 'city', siteId: 'site-1', placementId: null, nodeRef: null, factPath: 'citySites.s1' })
    ]);
    b.tutorial.currentTutorial = 'tut.survey.iron';
    b.w.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-b' });
    b.w.service.setExecutorPositionOverride('army-b', wx, wy);
    b.w.service.update(1);
    b.w.service.update(10);
    expect(b.events.find(e => e.type === 'resource.surveyCompleted')?.payload.resultTag).toBe('siteIntel');
    expect(b.completeSpy).not.toHaveBeenCalled();

    // (c) floraFound（仅木草 flora）→ resultTag floraFound；无显示教程时 completeTutorial 不触发
    const c = makeRunner([
      makeDeposit({ id: 'f1', kind: 'flora', resourceType: 'wood', resourceKey: 'wood', itemId: 'resource.wood', nodeRef: null, tier: 'common', factPath: 'S03.f1' })
    ]);
    c.w.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-c' });
    c.w.service.setExecutorPositionOverride('army-c', wx, wy);
    c.w.service.update(1);
    c.w.service.update(10);
    expect(c.events.find(e => e.type === 'resource.surveyCompleted')?.payload).toMatchObject({ resultTag: 'floraFound', otherCount: 1 });
    expect(c.completeSpy).not.toHaveBeenCalled();

    // (d) 行军途中矿被别的队先探完 → alreadyExplored 且不报错，surveyAreas 记录覆盖完成
    const d = makeRunner([makeDeposit({ id: 'd1', x: 100, y: 100, factPath: 'S03.d1' })]);
    const rd = d.w.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-d' });
    d.w.veinLedger.revealDeposits(['d1'], { operationId: 'other-team-first' });
    d.w.service.setExecutorPositionOverride('army-d', wx, wy);
    d.w.service.update(1);
    d.w.service.update(10);
    expect(d.events.find(e => e.type === 'resource.surveyCompleted')?.payload).toMatchObject({ resultTag: 'alreadyExplored', revealedCount: 0 });
    expect(d.w.getStory().surveyOrders[rd.surveyId]).toBeUndefined();
    const areaRecords = Object.values(d.w.getStory().surveyAreas || {});
    expect(areaRecords).toHaveLength(1);
    expect(areaRecords[0]).toMatchObject({ regionId: 'S03', totalDepositsInArea: 1, revealedCountAtCompletion: 1 });
  });

  it('8. 存读恢复：推进到 4s → flush → 重建服务恢复 → 续推 6s 正常完成且不重复扣粮', () => {
    const w1 = createWorld([makeDeposit({ id: 'd1', x: 100, y: 100, factPath: 'S03.d1' })], { food: 50 });
    const wx = S03_OFFSET.x + 100;
    const wy = S03_OFFSET.y + 100;
    const start = w1.service.startSurvey({ intentTarget: { targetDomain: 'mapPoint', worldX: wx, worldY: wy, sceneId: 'S03' }, unitId: 'army-r' });
    w1.service.setExecutorPositionOverride('army-r', wx, wy);
    w1.service.update(1);
    w1.service.update(4);
    expect(w1.service.activeSurveys.get(start.surveyId).elapsedSec).toBeCloseTo(4);
    expect(w1.getStory().surveyOrders[start.surveyId].progressSec).toBe(0);

    w1.service.flushProgressToBlackboard();
    expect(w1.getStory().surveyOrders[start.surveyId].progressSec).toBeCloseTo(4);

    // 模拟读档重建（共享同一持久 story 快照；食物账已扣 5，不因恢复再扣）
    const persistedStory = JSON.parse(JSON.stringify(w1.getStory()));
    const w2 = createWorld([makeDeposit({ id: 'd1', x: 100, y: 100, factPath: 'S03.d1' })], { story: persistedStory, food: 45 });
    expect(w2.service.activeSurveys.has(start.surveyId)).toBe(true);
    expect(w2.consumeFoodSpy).not.toHaveBeenCalled();
    w2.service.setExecutorPositionOverride('army-r', wx, wy);
    w2.service.update(6.1);
    expect(w2.service.activeSurveys.has(start.surveyId)).toBe(false);
    expect(w2.getFood()).toBe(45);
    expect(w2.events.filter(e => e.type === 'resource.surveyCompleted')).toHaveLength(1);
    expect(w2.getStory().prospected.S03.d1).toBe(true);
  });

  it('9. 地图标记过滤：未探明不出现；揭示后出现；缓存引用稳定；采空标记 depleted:true', () => {
    const d = makeDeposit({ id: 'm1', name: '贫铁矿脉', tier: 'poor', x: 50, y: 60, placementId: 'dep-m1', factPath: 'S03.m1' });
    const city = makeDeposit({
      id: 'mc', name: '矿场名', mode: 'city', siteId: 'site-mine', placementId: null, nodeRef: null,
      resourceType: 'iron', tier: 'rich', x: 120, y: 140, factPath: 'citySites.site-mine'
    });
    const w = createWorld([d, city], {
      hinterlandSites: [{ id: 'site-mine', name: '宛城铁矿场', initialOwnerFactionId: 'han_government' }],
      story: { resourceSites: { 'site-mine': { ownerFactionId: 'han_government', damageRatio: 0, appliedOps: [] } } }
    });
    expect(w.service.getResourceMapMarkers()).toHaveLength(0);

    w.veinLedger.revealDeposits(['m1', 'mc'], { operationId: 'rev-markers' });
    const markers = w.service.getResourceMapMarkers();
    expect(markers).toHaveLength(2);
    const mIron = markers.find(m => m.id === 'm1');
    expect(mIron).toMatchObject({
      x: 50 + S03_OFFSET.x, y: 60 + S03_OFFSET.y, mode: 'direct', tier: 'poor', label: '铁矿脉', depleted: false, remaining: 45
    });
    const mCity = markers.find(m => m.id === 'mc');
    expect(mCity).toMatchObject({ label: '宛城铁矿场', mode: 'city', ownerFactionId: 'han_government' });

    // 无状态变化 → 复用同一数组引用（零逐帧分配）
    expect(w.service.getResourceMapMarkers()).toBe(markers);

    // 采空 → depleted true + 标签带（已枯竭）
    w.veinLedger.consumeVein('dep-m1', 45, { operationId: 'drain-m1' });
    const after = w.service.getResourceMapMarkers();
    expect(after).not.toBe(markers);
    expect(after.find(m => m.id === 'm1')).toMatchObject({ depleted: true, label: '铁矿脉（已枯竭）', remaining: 0 });
  });
});

describe('M2 Flow 坐标适配与 CampSitePanel 初勘节流缓存', () => {
  it('ResourceSurveyFlow.startSurveyFromRoute：scenePoint 加场景偏移、mapPoint 原样世界坐标', () => {
    const d = makeDeposit({ id: 'd1', x: 100, y: 120, factPath: 'S03.d1' });
    let story = {};
    const veinLedger = new VeinLedgerService({
      catalog: { deposits: [d] },
      getStoryState: () => story,
      commitStoryState: next => { story = next; },
      getNodeBase: ref => NODES[ref] || null,
      getSceneOffset: id => (id === 'S03' ? S03_OFFSET : { x: 0, y: 0 })
    });
    const orderSystem = {
      issued: [],
      getUnit: () => ({ id: 'army-1', position: { x: S03_OFFSET.x + 100, y: S03_OFFSET.y + 120 } }),
      issueOrder(input) { this.issued.push(input); return { ok: true }; }
    };
    const scene = {
      currentSceneId: 'S03',
      _worldLoadResult: { worldIndex: { getOffset: id => (id === 'S03' ? S03_OFFSET : { x: 0, y: 0 }) } },
      gameLoader: {
        project: { resourceDeposits: { deposits: [d] } },
        blackboard: { get: k => (k === 'storyState' ? story : undefined), set: (k, v) => { if (k === 'storyState') story = v; } }
      },
      armyOrderSystem: orderSystem,
      foodLedgerSystem: { getArmy: () => ({ id: 'army-1', supply: { food: 50 } }), consume: () => ({ ok: true }) },
      playerArmyId: 'army-1',
      _showScreenTip: () => {},
      publishApplicationEvent: () => ({ ok: true })
    };
    const flow = new ResourceSurveyFlow(scene, { veinLedger });
    const r1 = flow.startSurveyFromRoute({ targetDomain: 'scenePoint', x: 100, y: 120, unitId: 'army-1' });
    expect(r1.ok).toBe(true);
    const rt1 = flow.service.activeSurveys.get(r1.surveyId);
    expect({ x: rt1.worldX, y: rt1.worldY }).toEqual({ x: 100 + S03_OFFSET.x, y: 120 + S03_OFFSET.y });

    flow.cancelSceneSurveyPickMode();
    // 取消第一单后再派 mapPoint（同世界坐标已在圈内 unprospected 还没揭示所以可探）
    flow.service.cancelSurvey(r1.surveyId);
    const r2 = flow.startSurveyFromRoute({ targetDomain: 'mapPoint', x: 100 + S03_OFFSET.x, y: 120 + S03_OFFSET.y, unitId: 'army-1' });
    expect(r2.ok).toBe(true);
    const rt2 = flow.service.activeSurveys.get(r2.surveyId);
    expect({ x: rt2.worldX, y: rt2.worldY }).toEqual({ x: 100 + S03_OFFSET.x, y: 120 + S03_OFFSET.y });
    expect(orderSystem.issued[0]).toMatchObject({ order: 'move' });
    flow.dispose?.();
  });

  it('CampSitePanel：params 步骤节流缓存（≤32px 且 <150ms 不重算），离开 params 或 close 清缓存', () => {
    let nowMs = 1000;
    const previewSpy = vi.fn(() => ({
      hasIronNearby: false, richIronCount: 0, summaryText: '近圈未见铁矿脉\n远方线索：西北似有铁脉'
    }));
    const snapshot = {
      step: 'params', templates: [], radius: 540,
      surveyPoint: { sceneId: 'S03', localX: 100, localY: 100, worldX: 7780, worldY: 3700 }
    };
    const panel = new CampSitePanel({
      getSnapshot: () => snapshot,
      getSiteSurveyPreview: previewSpy,
      now: () => nowMs
    });
    panel.open();
    const texts = [];
    const ctx = new Proxy({ fillText: t => texts.push(String(t)) }, {
      get: (target, key) => (key in target ? target[key] : () => ({ width: 40, addColorStop: () => {} })),
      set: (target, key, value) => { target[key] = value; return true; }
    });
    panel.render(ctx);
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(texts.some(t => t.includes('近圈未见铁矿脉'))).toBe(true);

    // 同点同刻再 render → 不重算
    texts.length = 0;
    panel.render(ctx);
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(texts.some(t => t.includes('近圈未见铁矿脉'))).toBe(true);

    // 超过 150ms → 重算一次
    nowMs += 160;
    panel.render(ctx);
    expect(previewSpy).toHaveBeenCalledTimes(2);

    // 离开 params 清缓存
    snapshot.step = 'gate';
    panel.render(ctx);
    expect(panel._siteSurveyCache).toBeNull();
    snapshot.step = 'params';
    panel.close();
    expect(panel._siteSurveyCache).toBeNull();
  });
});
