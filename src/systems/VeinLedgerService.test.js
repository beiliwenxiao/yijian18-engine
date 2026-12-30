import { describe, it, expect, vi } from 'vitest';
import {
  VeinLedgerService,
  validateResourceDeposits,
  validateFactPath,
  writeFactByPathImmutable,
  retireLegacyS02MineProp,
  LEGACY_S02_MINE_PLACEMENT_ID
} from './VeinLedgerService.js';
import { ScenePlacementRuntime } from '../core/scene/ScenePlacementRuntime.js';

const RICH_NODE = { id: 'node.iron_vein_rich', name: '富铁矿脉', itemId: 'resource.iron', remaining: 180, yieldPerGather: 6 };
const POOR_NODE = { id: 'node.iron_vein_poor', name: '贫铁矿脉', itemId: 'resource.iron', remaining: 45, yieldPerGather: 4 };

const DIRECT_DEPOSIT = {
  id: 'vein-S03-iron01',
  name: '贫铁矿脉',
  sceneId: 'S03',
  placementId: 'dep-S03-iron-01',
  nodeRef: 'node.iron_vein_poor',
  kind: 'mine',
  resourceType: 'iron',
  resourceKey: 'iron',
  itemId: 'resource.iron',
  tier: 'poor',
  x: 1420,
  y: 980,
  factPath: 'S03.iron01',
  mode: 'direct',
  siteId: null,
  guardUnitIds: []
};

const CITY_DEPOSIT = {
  id: 'intel-S05-wancheng-mine',
  name: '宛城铁矿场',
  sceneId: 'S05',
  placementId: null,
  nodeRef: null,
  kind: 'mine',
  resourceType: 'iron',
  resourceKey: 'iron',
  itemId: 'resource.iron',
  tier: 'rich',
  x: 1050,
  y: 210,
  factPath: 'citySites.site-S05-wancheng-mine',
  mode: 'city',
  siteId: 'site-S05-wancheng-mine',
  guardUnitIds: []
};

function makeHarness({ story = {}, deposits = [DIRECT_DEPOSIT, CITY_DEPOSIT], placements = [], getSceneOffset, onVeinDepleted, onTombstonePlacement } = {}) {
  let storyState = JSON.parse(JSON.stringify(story));
  const commitSpy = vi.fn(next => { storyState = next; });
  const nodeMap = new Map([[RICH_NODE.id, RICH_NODE], [POOR_NODE.id, POOR_NODE]]);
  const placementMap = new Map(placements.map(p => [p.id, p]));
  const service = new VeinLedgerService({
    catalog: { schemaVersion: 1, deposits },
    getStoryState: () => storyState,
    commitStoryState: commitSpy,
    getNodeBase: ref => nodeMap.get(ref) || null,
    getPlacementById: pid => placementMap.get(pid) || null,
    getSceneOffset,
    getCurrentDay: () => 4,
    onVeinDepleted,
    onTombstonePlacement
  });
  return { service, commitSpy, getStory: () => storyState, setStory: next => { storyState = next; } };
}

describe('VeinLedgerService 储量账本与揭示（M1）', () => {
  it('1. 懒初始化：未写黑板时 getRemaining 返回库默认且不写黑板；首次扣减写 veins 并持久化 operationId', () => {
    const { service, commitSpy, getStory } = makeHarness();
    expect(service.getRemaining('dep-S03-iron-01')).toBe(45);
    expect(service.getInitialRemaining('dep-S03-iron-01')).toBe(45);
    expect(commitSpy).not.toHaveBeenCalled();

    const res = service.consumeVein('dep-S03-iron-01', 8, { operationId: 'vein:consume:dep-S03-iron-01:1' });
    expect(res).toMatchObject({ ok: true, accepted: 8, remaining: 37, depleted: false });
    expect(getStory().veins['dep-S03-iron-01']).toMatchObject({
      depositId: 'vein-S03-iron01',
      remaining: 37,
      initialRemaining: 45,
      depleted: false,
      mode: 'direct',
      updatedDay: 4
    });
    expect(getStory().veinOperations).toContain('vein:consume:dep-S03-iron-01:1');
  });

  it('placement overrides.remaining 优先作为静态初始储量', () => {
    const { service } = makeHarness({
      placements: [{ id: 'dep-S03-iron-01', x: 1420, y: 980, overrides: { remaining: 30 } }]
    });
    expect(service.getInitialRemaining('dep-S03-iron-01')).toBe(30);
    expect(service.getRemaining('dep-S03-iron-01')).toBe(30);
  });

  it('2. 幂等防重放：同 operationId 第二次不双扣、不写黑板，且跨读档（JSON 深拷贝重建）仍幂等', () => {
    const { service, commitSpy, getStory } = makeHarness();
    const first = service.consumeVein('dep-S03-iron-01', 5, { operationId: 'op-fixed-1' });
    expect(first.accepted).toBe(5);
    expect(commitSpy).toHaveBeenCalledTimes(1);

    const second = service.consumeVein('dep-S03-iron-01', 5, { operationId: 'op-fixed-1' });
    expect(second).toMatchObject({ ok: true, idempotent: true, accepted: 0, remaining: 40 });
    expect(commitSpy).toHaveBeenCalledTimes(1);

    // 模拟读档：黑板 JSON 序列化后注入全新服务实例
    const reloadedStory = JSON.parse(JSON.stringify(getStory()));
    const reloaded = makeHarness({ story: reloadedStory });
    const replay = reloaded.service.consumeVein('dep-S03-iron-01', 5, { operationId: 'op-fixed-1' });
    expect(replay).toMatchObject({ ok: true, idempotent: true, accepted: 0, remaining: 40 });
    expect(reloaded.getStory().veins['dep-S03-iron-01'].remaining).toBe(40);
  });

  it('3. 余量夹紧与采空：请求 10 只剩 4 → accepted=4/remaining=0/depleted，触发采空回调；枯竭后再采返回 veinDepleted 不写黑板', () => {
    const onVeinDepleted = vi.fn();
    const onTombstonePlacement = vi.fn(() => ({ ok: true }));
    const { service, commitSpy } = makeHarness({
      story: { veins: { 'dep-S03-iron-01': { remaining: 4, initialRemaining: 45, depleted: false } } },
      onVeinDepleted,
      onTombstonePlacement
    });
    const res = service.consumeVein('dep-S03-iron-01', 10, { operationId: 'op-last' });
    expect(res).toMatchObject({ ok: true, accepted: 4, remaining: 0, depleted: true });
    expect(onVeinDepleted).toHaveBeenCalledWith('dep-S03-iron-01');
    expect(onTombstonePlacement).toHaveBeenCalledWith('dep-S03-iron-01', { reason: 'resourceNodeDepleted' });
    expect(service.isDepleted('dep-S03-iron-01')).toBe(true);

    const commitsBefore = commitSpy.mock.calls.length;
    const again = service.consumeVein('dep-S03-iron-01', 1, { operationId: 'op-after-empty' });
    expect(again).toMatchObject({ ok: false, code: 'veinDepleted', accepted: 0, remaining: 0, depleted: true });
    expect(commitSpy.mock.calls.length).toBe(commitsBefore);
  });

  it('autoOperationKeyPrefix：同事务自增 veinAutoSeq 并返回 nextSeq，读档后序号不复用', () => {
    const { service, getStory } = makeHarness();
    const r1 = service.consumeVein('dep-S03-iron-01', 4, { autoOperationKeyPrefix: 'porter-mine:camp-1' });
    const r2 = service.consumeVein('dep-S03-iron-01', 4, { autoOperationKeyPrefix: 'porter-mine:camp-1' });
    expect(r1).toMatchObject({ ok: true, accepted: 4, nextSeq: 1, operationId: 'porter-mine:camp-1:1' });
    expect(r2).toMatchObject({ ok: true, accepted: 4, nextSeq: 2, operationId: 'porter-mine:camp-1:2' });
    expect(getStory().veinAutoSeq).toBe(2);
    expect(getStory().veins['dep-S03-iron-01'].remaining).toBe(37);
  });

  it('4. 揭示原子性与路径安全：一次写嵌套 prospected 与初始 veins、保留 M4 resourceSites 字段、重复揭示幂等、拒绝非法空段与原型键', () => {
    const { service, getStory } = makeHarness({
      story: { resourceSites: { 'site-S05-wancheng-mine': { damageRatio: 0.5, appliedStoryTags: ['mineCollapse'], appliedOps: ['op-a'] } } }
    });
    const first = service.revealDeposits(['vein-S03-iron01', 'intel-S05-wancheng-mine'], { operationId: 'rev-1' });
    expect(first).toMatchObject({ ok: true, changed: true });
    expect(first.newlyRevealedIds.sort()).toEqual(['intel-S05-wancheng-mine', 'vein-S03-iron01'].sort());
    expect(getStory().prospected.S03.iron01).toBe(true);
    expect(getStory().prospected.citySites['site-S05-wancheng-mine']).toBe(true);
    expect(getStory().veins['dep-S03-iron-01'].remaining).toBe(45);
    expect(getStory().veins['intel-S05-wancheng-mine']).toBeUndefined();
    // M4 已有 resourceSites 标记未被整键覆盖
    expect(getStory().resourceSites['site-S05-wancheng-mine']).toMatchObject({ appliedStoryTags: ['mineCollapse'], appliedOps: ['op-a'] });

    expect(service.isProspected('vein-S03-iron01')).toBe(true);
    expect(service.isProspected('intel-S05-wancheng-mine')).toBe(true);

    const second = service.revealDeposits(['vein-S03-iron01'], { operationId: 'rev-2' });
    expect(second).toMatchObject({ ok: true, changed: false, newlyRevealedIds: [] });
    const replay = service.revealDeposits(['vein-S03-iron01'], { operationId: 'rev-1' });
    expect(replay).toMatchObject({ ok: true, idempotent: true });

    expect(validateFactPath('S03..iron').ok).toBe(false);
    expect(validateFactPath('S03.').ok).toBe(false);
    expect(validateFactPath('__proto__.polluted').ok).toBe(false);
    writeFactByPathImmutable({}, ['__proto__', 'polluted'], true);
    expect({}.polluted).toBeUndefined();
  });

  it('5. 目录契约校验：拦截 direct/city 互斥字段、itemId 不一致、story spawnMode、spawnWhen/count/坐标错位，consumeVein 拒绝非 direct', () => {
    const basePlacement = {
      id: 'dep-S03-iron-01', sceneId: 'S03', type: 'ref', kind: 'resourceNode', ref: 'node.iron_vein_poor',
      x: 1420, y: 980, spawnWhen: { blackboardKey: 'storyState', path: 'prospected.S03.iron01', equals: true }
    };
    const items = [{ id: 'resource.iron' }];
    const nodes = [POOR_NODE, RICH_NODE];
    const hinterlandSites = [{ id: 'site-S05-wancheng-mine', depositId: 'intel-S05-wancheng-mine' }];
    const validResult = validateResourceDeposits({
      catalog: { deposits: [DIRECT_DEPOSIT, CITY_DEPOSIT] },
      resourceNodes: nodes, items, hinterlandSites,
      placementsByScene: { S03: [basePlacement] }
    });
    expect(validResult.ok).toBe(true);

    expect(validateResourceDeposits({
      deposits: [{ ...DIRECT_DEPOSIT, placementId: null }], resourceNodes: nodes, items
    }).errors.map(e => e.code)).toContain('directPlacementIdRequired');

    expect(validateResourceDeposits({
      deposits: [{ ...CITY_DEPOSIT, placementId: 'dep-x' }], resourceNodes: nodes, items
    }).errors.map(e => e.code)).toContain('cityPlacementIdForbidden');

    expect(validateResourceDeposits({
      deposits: [{ ...DIRECT_DEPOSIT, itemId: 'resource.wood' }], resourceNodes: nodes, items: [{ id: 'resource.iron' }, { id: 'resource.wood' }]
    }).errors.map(e => e.code)).toContain('itemIdNodeMismatch');

    expect(validateResourceDeposits({
      deposits: [DIRECT_DEPOSIT], resourceNodes: nodes, items,
      placementsByScene: { S03: [{ ...basePlacement, spawnMode: 'story' }] }
    }).errors.map(e => e.code)).toContain('storySpawnModeForbidden');

    expect(validateResourceDeposits({
      deposits: [DIRECT_DEPOSIT], resourceNodes: nodes, items,
      placementsByScene: { S03: [{ ...basePlacement, spawnWhen: { blackboardKey: 'storyState', path: 'other', equals: true } }] }
    }).errors.map(e => e.code)).toContain('spawnWhenMismatch');

    expect(validateResourceDeposits({
      deposits: [DIRECT_DEPOSIT], resourceNodes: nodes, items,
      placementsByScene: { S03: [{ ...basePlacement, count: 2 }] }
    }).errors.map(e => e.code)).toContain('veinCountForbidden');

    expect(validateResourceDeposits({
      deposits: [{ ...DIRECT_DEPOSIT, x: 1400 }], resourceNodes: nodes, items,
      placementsByScene: { S03: [basePlacement] }
    }).errors.map(e => e.code)).toContain('placementCoordMismatch');

    expect(validateResourceDeposits({
      deposits: [DIRECT_DEPOSIT, CITY_DEPOSIT], resourceNodes: nodes, items,
      hinterlandSites: [{ id: 'site-S05-wancheng-mine', depositId: 'wrong-id' }]
    }).errors.map(e => e.code)).toContain('invalidHinterlandDepositRef');

    const { service } = makeHarness();
    expect(service.consumeVein('anything', 4, { operationId: 'x' }).code).toBe('veinNotDirectMine');
  });

  it('6. alignEntityNode：高于账本向下对齐、账本为 0 置采空并墓碑、实体低于账本回写账本差额、非目录节点不动', () => {
    const onTombstonePlacement = vi.fn(() => ({ ok: true }));
    const { service, getStory } = makeHarness({
      story: {
        veins: { 'dep-S03-iron-01': { depositId: 'vein-S03-iron01', remaining: 32, initialRemaining: 45, depleted: false } }
      },
      onTombstonePlacement
    });
    const nodeHigh = { remaining: 45, depleted: false };
    const entityHigh = { placementId: 'dep-S03-iron-01', getComponent: key => (key === 'resourceNode' ? nodeHigh : null) };
    expect(service.alignEntityNode(entityHigh, 'dep-S03-iron-01')).toMatchObject({ action: 'entityClamped', remaining: 32 });
    expect(nodeHigh).toEqual({ remaining: 32, depleted: false });

    const nodeLow = { remaining: 20, depleted: false };
    service.alignEntityNode({ placementId: 'dep-S03-iron-01', getComponent: () => nodeLow }, 'dep-S03-iron-01');
    expect(nodeLow.remaining).toBe(20);
    expect(getStory().veins['dep-S03-iron-01'].remaining).toBe(20);

    // 采空后 live 恢复
    service.consumeVein('dep-S03-iron-01', 20, { operationId: 'drain-1' });
    onTombstonePlacement.mockClear();
    const nodeZero = { remaining: 45, depleted: false };
    service.alignEntityNode({ placementId: 'dep-S03-iron-01', getComponent: () => nodeZero }, 'dep-S03-iron-01');
    expect(nodeZero).toEqual({ remaining: 0, depleted: true });
    expect(onTombstonePlacement).toHaveBeenCalledTimes(1);

    // 非目录枯木节点完全不受影响
    const woodNode = { remaining: 12, depleted: false };
    expect(service.alignEntityNode({ placementId: 'S01-node-wood-1', getComponent: () => woodNode })).toMatchObject({ skipped: true });
    expect(woodNode.remaining).toBe(12);
    expect(onTombstonePlacement).toHaveBeenCalledTimes(1);
  });

  it('7. 旧假矿清理 + 真 ScenePlacementRuntime：未勘探不刷出、揭示后立即刷出且余量对齐、采空墓碑后即使 prospected=true 也不复活', async () => {
    const placementDef = {
      id: 'dep-S03-iron-01', sceneId: 'S03', type: 'ref', kind: 'resourceNode', ref: 'node.iron_vein_poor',
      group: 'prospect-veins', x: 1420, y: 980,
      spawnWhen: { blackboardKey: 'storyState', path: 'prospected.S03.iron01', equals: true }
    };
    const mineProp = {
      id: LEGACY_S02_MINE_PLACEMENT_ID, sceneId: 'S02', type: 'ref', kind: 'item', ref: 'prop.s02.camp_mine',
      x: 10, y: 10, spawnWhen: { blackboardKey: 'storyState', path: 'retiredProps.s02CampMinePoint', equals: true }
    };
    let storyState = { prospected: {} };
    const liveMap = new Map();
    const entityStore = {
      all: [], pickups: [], equipmentItems: [],
      add(entity) { this.all.push(entity); liveMap.set(entity.id, entity); },
      removeMany(values) {
        // 真实 EntityStore.removeMany 接收 Set（ScenePlacementRuntime._destroyValues 传 unique Set）
        const set = values instanceof Set ? values : new Set(values);
        this.all = this.all.filter(item => !set.has(item));
        for (const item of set) liveMap.delete(item.id);
      }
    };
    const nodeMap = new Map([[POOR_NODE.id, POOR_NODE], [RICH_NODE.id, RICH_NODE]]);
    const ledger = new VeinLedgerService({
      catalog: { deposits: [DIRECT_DEPOSIT] },
      getStoryState: () => storyState,
      commitStoryState: next => { storyState = next; },
      getNodeBase: ref => nodeMap.get(ref) || null,
      getPlacementById: id => runtime._findPlacement(id)
    });
    const runtime = new ScenePlacementRuntime({
      entityStore,
      entityFactory: {
        createResourceNode: data => ({
          id: data.id,
          placementId: data.id,
          isDead: false,
          node: { remaining: data.remaining, depleted: false, getComponent: undefined },
          getComponent(key) { return key === 'resourceNode' ? this.node : { position: { x: data.position.x, y: data.position.y } }; },
          destroy() {}
        }),
        createItem: data => ({ id: data.id, placementId: data.id, getComponent: () => ({ position: { x: data.position?.x || 10, y: data.position?.y || 10 } }), destroy() {} })
      },
      getRegistries: () => ({ resourceNodes: nodeMap, items: new Map([['prop.s02.camp_mine', { id: 'prop.s02.camp_mine' }]]) }),
      getConditionRoot: key => (key === 'storyState' ? storyState : undefined),
      getWorldPromise: () => Promise.resolve({ ok: true }),
      onResourceNodeAttached: (entity, pid) => ledger.alignEntityNode(entity, pid),
      logger: { log() {}, warn() {}, error() {} }
    });
    ledger._getPlacementsRuntime = () => runtime;
    runtime.setProjection([placementDef, mineProp]);

    // 未勘探 → shouldSpawn false 且不生成
    expect(runtime.shouldSpawn(placementDef)).toBe(false);
    await runtime.spawn({ placementIds: ['dep-S03-iron-01'] });
    expect(runtime.findLivePlacementValue('dep-S03-iron-01')).toBeNull();

    // 揭示后 revealAndRefresh 立即刷出实体
    const reveal = ledger.revealAndRefresh(['vein-S03-iron01'], { operationId: 'rev-live-1', source: 'initial' });
    expect(reveal.ok).toBe(true);
    expect(reveal.newlyRevealedIds).toEqual(['vein-S03-iron01']);
    await new Promise(resolve => setTimeout(resolve, 10));
    const live = runtime.findLivePlacementValue('dep-S03-iron-01');
    expect(live).not.toBeNull();
    expect(live.getComponent('resourceNode').remaining).toBe(45);

    // 离屏账本扣走一部分后再次 spawn 已存在节点不会回满
    ledger.consumeVein('dep-S03-iron-01', 13, { operationId: 'offscreen-1' });
    expect(live.getComponent('resourceNode').remaining).toBe(45); // consumeVein 纯账本不碰实体
    ledger.alignEntityNode(live, 'dep-S03-iron-01');
    expect(live.getComponent('resourceNode').remaining).toBe(32);

    // 采空 → tombstone → prospected 仍为 true 但 shouldSpawn=false 不复活
    ledger.consumeVein('dep-S03-iron-01', 100, { operationId: 'drain-all' });
    expect(storyState.veins['dep-S03-iron-01'].depleted).toBe(true);
    expect(storyState.prospected.S03.iron01).toBe(true);
    expect(runtime.shouldSpawn(placementDef)).toBe(false);
    expect(runtime.findLivePlacementValue('dep-S03-iron-01')).toBeNull();

    // 旧档假矿存在 live 实体 → 幂等墓碑清理一次后 removed:true 且再次执行无副作用
    const liveProp = { id: 'S02-camp-mine-point', placementId: 'S02-camp-mine-point', getComponent: () => ({ position: { x: 10, y: 10 } }), destroy() {} };
    entityStore.add(liveProp);
    const r1 = retireLegacyS02MineProp(runtime);
    expect(r1.ok).toBe(true);
    expect(runtime.pendingPlacementStates.get('S02-camp-mine-point')).toMatchObject({ removed: true, reason: 'retiredPlaceholderMine' });
    expect(runtime.findLivePlacementValue('S02-camp-mine-point')).toBeNull();
    const tombstoneAfterFirst = runtime.pendingPlacementStates.get('S02-camp-mine-point');
    const r2 = retireLegacyS02MineProp(runtime);
    expect(r2).toMatchObject({ ok: true, alreadyRetired: true });
    expect(runtime.pendingPlacementStates.get('S02-camp-mine-point')).toBe(tombstoneAfterFirst);

    // canonical 缺失时不冒 placementNotFound
    const emptyRuntime = { _findPlacement: () => null, pendingPlacementStates: new Map() };
    expect(retireLegacyS02MineProp(emptyRuntime).ok).toBe(true);
  });

  it('世界坐标换算与分桶过滤：局部 + offset = world，初勘/远勘统一按世界圆圈选', () => {
    const localDeposit = { ...DIRECT_DEPOSIT, x: 100, y: 120 };
    const { service } = makeHarness({
      deposits: [localDeposit],
      getSceneOffset: sceneId => (sceneId === 'S03' ? { x: 7680, y: 3600 } : { x: 0, y: 0 })
    });
    const pos = service.getWorldPosition(localDeposit);
    expect(pos).toEqual({ x: 7780, y: 3720 });
    expect(service.getDepositsInCircle('S03', 7780, 3720, 100)).toHaveLength(1);
    expect(service.getDepositsInCircle('S03', 100, 120, 100)).toHaveLength(0);
    expect(service.getDepositsInCircle('S04', 7780, 3720, 100)).toHaveLength(0);
  });
});
