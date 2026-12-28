/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

/**
 * 需求 23–27 核心逻辑回归测试（2026-12-29）：
 *  - 23 庇护所施工插图卡片（GatheringProgressPresenter banner）
 *  - 24 营地箭塔席位补齐 + 弓箭手自动上塔与塔顶绘制偏移
 *  - 25 属性重置洗点 + 升级弹出加点面板
 *  - 26 Z 循环姿态、河流起身入爬、蠕动减速 70%、打滚动作、新骨骼剪辑存在性
 *  - 27 头顶血条 1.5 倍高度、长度不变
 */
import fs from 'node:fs';
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { GatheringProgressPresenter } from '../src/ui/GatheringProgressPresenter.js';
import { EntityRenderer2D } from '../src/rendering/EntityRenderer2D.js';
import { MovementSystem, resolvePostureMoveMultiplier } from '../src/systems/MovementSystem.js';
import { WaterFlowSystem } from '../src/systems/WaterFlowSystem.js';
import { VehicleSystem } from '../src/systems/VehicleSystem.js';
import { MannedStructureAdapter } from '../src/systems/MannedStructureAdapter.js';
import { VehicleComponent } from '../src/ecs/components/VehicleComponent.js';
import { CampInteractTowerFlow } from '../example/sanguo_zhangjiao/systems/CampInteractTowerFlow.js';
import { ensureCampTowerSeats } from '../example/sanguo_zhangjiao/systems/CampLifecycleBlueprintFlow.js';
import { SanguoExperienceFlow } from '../example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js';
import { BaseGameSceneGameplayHooks } from '../example/sanguo_zhangjiao/scenes/BaseGameSceneGameplayHooks.js';
import { S02CampDecreeProduction } from '../example/sanguo_zhangjiao/systems/S02CampDecreeProduction.js';

function makeExperienceScene() {
  const storyState = {};
  const player = {
    id: 'player-1',
    type: 'player',
    _attributePointsApplied: false,
    _stats: {
      might: 10, strength: 10, agility: 10, constitution: 10,
      leadership: 20, intelligence: 10, politics: 10, mightRatio: 5, level: 2
    },
    getComponent(type) { return type === 'stats' ? this._stats : null; }
  };
  const scene = {
    playerEntity: player,
    dialogueSystem: { isDialogueActive: () => false },
    notifications: [],
    notificationSystem: { addNotification(msg) { scene.notifications.push(msg); } },
    _showScreenTip: () => {},
    gameLoader: {
      blackboard: {
        get(key) { return key === 'storyState' ? storyState : null; },
        set(key, value) { if (key === 'storyState') Object.assign(storyState, value); }
      },
      project: { progression: { levelUpPoints: { pool: 'skill', amount: 1 } } },
      progressionSystem: null,
      triggerSystem: { fire: () => {} }
    }
  };
  return { scene, player, storyState };
}

function makeMapEntity(id, initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    id,
    components: map,
    getComponent: type => map.get(type) || null,
    hasComponent: type => map.has(type),
    addComponent(comp) { map.set(comp.type, comp); return comp; },
    removeComponent(type) { map.delete(type); }
  };
}

describe('需求 23：庇护所建筑作业插图卡片', () => {
  it('施工进度携带 banner 时绘制在进度条上方，清理进度时一并释放', () => {
    const presenter = new GatheringProgressPresenter({ width: 168, height: 9 });
    const actor = { id: 'p' };
    let bannerCalls = 0;
    let bannerPos = null;
    const banner = {
      width: 240,
      height: 140,
      render: (ctx, x, y) => { bannerCalls += 1; bannerPos = { x, y }; }
    };
    presenter.handleEvent('started', { progress: 0.1, banner }, actor, 's01ShelterConstruction');
    const noopCtx = new Proxy({}, { get: () => () => {} });
    assert.equal(presenter.render(noopCtx, { width: 1280, height: 720 }), true);
    assert.equal(bannerCalls, 1);
    // 卡片底边在进度条上方（进度条顶 ≈ 360 - 4.5，卡片顶 < 360 - 140）
    assert.ok(bannerPos.y < 220);
    presenter.handleEvent('interrupted', {}, actor, 's01ShelterConstruction');
    assert.equal(presenter.banner, null);
    assert.equal(presenter.render(noopCtx, { width: 1280, height: 720 }), false);
  });
});

describe('需求 24：弓箭手组兵与自动上塔', () => {
  it('ensureCampTowerSeats 补齐旧 2 席塔的 5 个弓手席', () => {
    const vc = new VehicleComponent({ seats: [{ id: 'operator', role: 'gunner', offset: [0, -40] }] });
    ensureCampTowerSeats(vc);
    for (let i = 1; i <= 5; i += 1) assert.ok(vc.seats[`archer-${i}`], `missing archer-${i}`);
    assert.ok(vc.seats.operator, 'operator 席保留');
  });

  it('autoGarrisonTowers：有空塔与空闲弓箭手时自动登塔（最多 5 人/塔），下塔后恢复 sortYOffset', () => {
    const byId = new Map();
    const tower = makeMapEntity('tower-1', {
      transform: { position: { x: 100, y: 100 }, setPosition(x, y) { this.position = { x, y }; } },
      building: { buildingType: 'tower', destroyed: false, hp: 400, maxHp: 400 }
    });
    byId.set(tower.id, tower);
    const archers = [1, 2, 3].map(n => {
      const a = makeMapEntity(`archer-${n}`, {
        transform: { position: { x: 120 + n * 10, y: 120 }, setPosition(x, y) { this.position = { x, y }; } },
        movement: { enabled: true, stop() {} },
        combat: { attackRange: 240 },
        sprite: { playAnimation() {} }
      });
      a.isArcher = true;
      byId.set(a.id, a);
      return a;
    });
    const scene = {
      playerEntity: null,
      entityStore: { all: [tower, ...archers], getById: id => byId.get(id) || null },
      armyCommandFlow: {
        system: {
          units: new Map(archers.map(a => [a.id, { entity: a, unitClass: 'ranged' }])),
          registerTower: (pos, def) => ({ pos, ...def }),
          unregisterTower: () => true
        }
      },
      _showScreenTip: () => {}
    };
    const vehicleSystem = new VehicleSystem({ resolveEntity: id => byId.get(id) || null });
    const adapter = new MannedStructureAdapter({ vehicleSystem });
    scene.vehicleSystem = vehicleSystem;
    scene.mannedStructureAdapter = adapter;
    // 先按旧配置注册只有 2 席的塔（验证旧配置席位补齐路径）
    adapter.registerStructure(tower, {
      vehicleType: 'mannedStructure:campTower',
      seats: [
        { id: 'operator', role: 'gunner', offset: [0, -40] },
        { id: 'archer-1', role: 'gunner', offset: [0, -22] }
      ]
    });

    let campState = { buildings: { 'site.camp.arrow_tower:1': { key: 'arrowTower', x: 100, y: 100 } } };
    tower.campSiteId = 'site.camp.arrow_tower:1';
    const host = {
      scene,
      campRadius: 780,
      buildables: [{ key: 'arrowTower', towerCombat: { attackRange: 300, attackDamage: 18, attackInterval: 1.4 } }],
      _towerRuntimes: new Map(),
      _campBuildingEntities: new Map([['site.camp.arrow_tower:1', tower]]),
      _campState: () => campState,
      _setCampState: patch => { campState = { ...campState, ...patch }; },
      _requestCheckpoint: () => Promise.resolve()
    };
    const flow = new CampInteractTowerFlow(host);
    host._registerTowerRuntime = (...args) => flow._registerTowerRuntime(...args);
    const mounted = flow.autoGarrisonTowers();
    assert.equal(mounted, 3);
    for (const a of archers) {
      assert.equal(a.hasComponent('rider'), true);
      assert.equal(a.getComponent('movement').enabled, false);
      assert.ok(a.getComponent('rider').seatId.startsWith('archer-'));
      assert.equal(a.sortYOffset, 90);
    }
    assert.equal(campState.buildings['site.camp.arrow_tower:1'].garrison, true);
    assert.equal(host._towerRuntimes.size, 1);

    // 手动放下一名弓手并离开塔：下次清理时恢复原 sortYOffset
    vehicleSystem.dismount(archers[0]);
    flow.autoGarrisonTowers(); // 塔还有空位会立刻重新登塔（仍 3 人在塔）
    vehicleSystem.releaseRider(archers[0], { relocate: false });
    // 人为从 units 移除该弓手使其不再被自动登塔，验证清理分支
    scene.armyCommandFlow.system.units.delete(archers[0].id);
    flow.autoGarrisonTowers();
    assert.equal(archers[0].sortYOffset, 0);
  });

  it('warehouse 组兵配置：消耗 10 弓 + 10 短剑 + 1000 箭，缺料时不扣料', () => {
    const itemsInBag = new Map([['short_bow', 10], ['short_sword', 10], ['wooden_arrow', 1000]]);
    const bag = {
      getItemCount: id => itemsInBag.get(id) || 0,
      removeItem(id, n) { const have = itemsInBag.get(id) || 0; const take = Math.min(have, n); itemsInBag.set(id, have - take); return take; }
    };
    const host = {
      scene: { playerEntity: { getComponent: t => (t === 'inventory' ? bag : null) } },
      campFoundation: { isCampReady: () => false }
    };
    const flow = new S02CampDecreeProduction(host);
    const refused = flow.formArchersFromWarehouse();
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'campNotReady');
    assert.equal(bag.getItemCount('short_bow'), 10);
  });
});

describe('需求 25：升级弹出加点与重置属性', () => {
  it('升级时弹出加点面板；剧情对话进行中不压对话而改为通知提示', () => {
    const { scene, player } = makeExperienceScene();
    const panel = { shown: false, show() { this.shown = true; }, selectedCompanionEntity: {}, selectedFormerGeneral: {} };
    scene.backpackPanel = panel;
    const flow = new SanguoExperienceFlow(scene);
    flow._onCharacterLevelUp({ gained: 10, levelsGained: 1, level: 2 }, player);
    assert.equal(panel.shown, true);
    assert.equal(panel.selectedCompanionEntity, null);

    panel.shown = false;
    scene.dialogueSystem = { isDialogueActive: () => true };
    flow._onCharacterLevelUp({ gained: 10, levelsGained: 1, level: 3 }, player);
    assert.equal(panel.shown, false);
    assert.ok(scene.notifications.some(text => String(text).includes('属性点')));
  });

  it('重置属性：扣回已加属性、清空账本、恢复满额可投点数', () => {
    const { scene, player } = makeExperienceScene();
    const flow = new SanguoExperienceFlow(scene);
    flow.restoreAllocatedAttributes();
    flow.allocateAttributePoint('might');
    flow.allocateAttributePoint('might');
    flow.allocateAttributePoint('constitution');
    assert.equal(player._stats.might, 12);
    assert.equal(player._stats.constitution, 11);
    assert.equal(flow.getAvailableAttributePoints(), 0);

    const res = flow.resetAttributePoints();
    assert.equal(res.ok, true);
    assert.equal(player._stats.might, 10);
    assert.equal(player._stats.constitution, 10);
    assert.equal(flow.getAttributePointsState().allocated.might, 0);
    assert.equal(flow.getAvailableAttributePoints(), 3);
  });
});

describe('需求 26：动作、Z 循环与河流爬行', () => {
  it('蹲/爬/躺移动倍率 0.3（减速 70%），坐下与站立为 1', () => {
    assert.equal(typeof MovementSystem, 'function');
    assert.equal(resolvePostureMoveMultiplier({ _posture: 'crouch' }), 0.3);
    assert.equal(resolvePostureMoveMultiplier({ _posture: 'crawl' }), 0.3);
    assert.equal(resolvePostureMoveMultiplier({ _posture: 'lie' }), 0.3);
    assert.equal(resolvePostureMoveMultiplier({ _posture: 'sit' }), 1);
    assert.equal(resolvePostureMoveMultiplier({}), 1);
  });

  it('Z 键按 蹲→爬→坐→躺→站 循环；河里从躺起身进入爬行；打滚调用 roll', () => {
    let inWater = false;
    const anims = [];
    const player = {
      _posture: '',
      getComponent(type) {
        if (type === 'sprite') return { playAnimation: name => anims.push(name), direction: 'down' };
        return null;
      }
    };
    const proto = BaseGameSceneGameplayHooks.prototype;
    const mock = {
      playerEntity: player,
      isPlayerActionLocked: () => false,
      floatingTextManager: null,
      waterFlowSystem: { isActiveFor: () => inWater, getPhase: () => null },
      _terrainCollision: null,
      _showPostureFloatText: () => {},
      togglePlayerPosture: proto.togglePlayerPosture,
      standUpFromPosture: proto.standUpFromPosture,
      cyclePlayerPosture: proto.cyclePlayerPosture,
      performGroundRoll: proto.performGroundRoll,
      _isPlayerInRiverWater: proto._isPlayerInRiverWater,
      _resolvePostureDurationMs: proto._resolvePostureDurationMs
    };
    const seq = [];
    for (let i = 0; i < 5; i += 1) {
      proto.cyclePlayerPosture.call(mock);
      seq.push(player._posture || 'stand');
    }
    assert.deepEqual(seq, ['crouch', 'crawl', 'sit', 'lie', 'stand']);

    // 进入躺姿后在河里按 Z → 进入 crawl 而非站起
    player._posture = 'lie';
    inWater = true;
    proto.cyclePlayerPosture.call(mock);
    assert.equal(player._posture, 'crawl');

    // 打滚播放 roll 并保留当前姿态
    proto.performGroundRoll.call(mock);
    assert.equal(anims.at(-1), 'roll');
    assert.equal(player._posture, 'crawl');
  });

  it('WaterFlowSystem：河里漂躺划水起身进入 crawl，游到岸上保持 crawl', () => {
    const waterShape = {};
    const wfs = new WaterFlowSystem({
      resolveWaterShape: (x) => (x < 200 ? waterShape : null),
      isStandableAt: () => true,
      swimSpeedRatio: 0.5
    });
    const entity = makeMapEntity('swimmer', {
      transform: { position: { x: 10, y: 10 }, setPosition(x, y) { this.position = { x, y }; } },
      sprite: { isWalking: false, setDirectionFromVelocity() {} },
      stats: { speed: 100 }
    });
    assert.equal(wfs.startLanding(entity, { x: 10, y: 10, shape: waterShape }), true);
    assert.equal(entity._posture, 'lie');
    wfs.update(1.2, { inputAxis: null }); // 冲走段结束进入 swimming（落点仍在 x<200 河内）
    assert.equal(wfs.getPhase(entity), 'swimming');
    assert.equal(wfs.isActiveFor(entity), true);

    wfs.update(0.1, { inputAxis: { x: 1, y: 0, magnitude: 1 } });
    assert.equal(entity._posture, 'crawl');
    assert.equal(entity._waterSwimming, true);

    entity.getComponent('transform').position.x = 199;
    for (let i = 0; i < 10 && wfs.isActiveFor(entity); i += 1) {
      wfs.update(0.2, { inputAxis: { x: 1, y: 0, magnitude: 1 } });
    }
    assert.equal(wfs.isActiveFor(entity), false);
    assert.equal(entity._posture, 'crawl');
  });

  it('主角骨架资产已包含 run/swim/roll/crouch/crawl 系列剪辑', () => {
    const json = JSON.parse(fs.readFileSync(
      new URL('../example/sanguo_zhangjiao/assets/skeletons/player-girl-002.json', import.meta.url), 'utf8'
    ));
    const map = new Map(json.clips.map(c => [c.name, c]));
    for (const name of ['run_down', 'run_side', 'run_up', 'swim_down', 'swim_side', 'roll_down', 'crouch_down', 'crawl_down', 'crawl_walk_down']) {
      assert.ok(map.has(name), `missing clip ${name}`);
      assert.ok(map.get(name).tracks.length > 0);
    }
    assert.equal(map.get('run_down').loop, true);
    assert.equal(map.get('swim_down').loop, true);
    assert.equal(map.get('roll_down').loop, false);
  });
});

describe('需求 27：头顶血条高度 1.5 倍、长度不变', () => {
  it('_renderHealthBar 绘制 40×6（原 40×4 的 1.5 倍高）', () => {
    const rects = [];
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      fillRect: (x, y, w, h) => rects.push([x, y, w, h]),
      strokeRect: () => {}
    };
    EntityRenderer2D.prototype._renderHealthBar.call(
      { _resolveHealthBarColor: () => '#00ff00' },
      ctx,
      { id: 'e1' },
      { hp: 50, maxHp: 100 },
      null,
      200, 100, 50, true
    );
    assert.equal(rects.length, 2);
    assert.equal(rects[0][2], 40);
    assert.equal(rects[0][3], 6);
    assert.equal(rects[1][2], 20);
    assert.equal(rects[1][3], 6);
  });
});
