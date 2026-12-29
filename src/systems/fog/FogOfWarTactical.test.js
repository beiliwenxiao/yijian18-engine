/**
 * FogOfWarTactical.test.js
 * M2 模块 B 战术规则层测试（编写落盘，遵守用户规则不自动执行）：
 * - D9 伏兵暴露：tactical 下树林 0.3R、空地 0.55R，即使在 visible 格内超出暴露半径也潜伏；
 * - visual / off 下伏兵与普通敌人一样按 isVisible 显形（D5 向后兼容）；
 * - releaseAmbush 真实原型方法 + onAmbushReleased 链式包裹（原回调不丢、this 保留）+ 当帧刷新 +
 *   6 逻辑秒「已被惊动」防闪烁窗口（暂停不消耗、到期恢复、重进埋伏不吃窗口）；
 * - D8 isEnemyUnitPerceivable：暗处远目标 false、≤meleeSenseRadius 内 true、被照亮即恢复，非战术档恒 true；
 * - AISystem / CombatSystem 索敌守卫真实挂载（新目标搜寻被拦，不破坏非战术档）。
 */

import { describe, it, expect, vi } from 'vitest';
import { FogOfWarSystem, isAmbushEntity, FOG_AMBUSH_ALERT_SECONDS } from './FogOfWarSystem.js';
import { ArmyCommandSystem } from '../ArmyCommandSystem.js';
import { AISystem } from '../AISystem.js';
import { CombatSystem } from '../CombatSystem.js';
import {
  ensureSceneFogOfWarAssembly,
  updateSceneFogOfWar,
  createSceneForestAtQuery
} from '../../core/scene/SceneFogOfWarAssembly.js';

const BOUNDS = { left: -512, top: -512, right: 2048, bottom: 2048 };
const WIDE_VIEW_BOUNDS = { left: -2000, top: -2000, right: 4000, bottom: 4000 };

function makeEntity(type, x, y, extra = {}) {
  const position = { x, y };
  const components = {
    transform: { position },
    ...(extra.components || {})
  };
  const entity = {
    x,
    y,
    type,
    getComponent: name => components[name] || null,
    setPosition(nx, ny) {
      position.x = nx;
      position.y = ny;
      entity.x = nx;
      entity.y = ny;
    },
    ...extra
  };
  return entity;
}

function createAmbushEntity(id, x, y, extra = {}) {
  const commandState = { stance: 'ambush', goal: null, post: { x, y } };
  return makeEntity('enemy', x, y, {
    id,
    faction: 'enemy',
    ...extra,
    components: { ...(extra.components || {}), commandState }
  });
}

function createTacticalFog({ mode = 'tactical', forestAt = () => false, meleeSenseRadius = 140 } = {}) {
  const state = { vx: 0, vy: 0, vr: 400 };
  let playerRef = null;
  const fog = new FogOfWarSystem({
    projectConfig: {
      enabled: true,
      mode,
      cellSize: 64,
      updateHz: 10,
      local: {
        playerRadius: 400,
        ambushRevealFactorOpen: 0.55,
        ambushRevealFactorForest: 0.3,
        meleeSenseRadius
      }
    },
    getPlayerEntity: () => playerRef,
    isForestAt: forestAt
  });
  fog.activateRegion('R1', BOUNDS);
  fog.registerViewerProvider(() => [{ x: state.vx, y: state.vy, radius: state.vr }]);
  fog.viewBounds = WIDE_VIEW_BOUNDS;
  fog.recomputeNow({ snap: true, emitEvents: false });

  const player = makeEntity('player', 0, 0, { faction: 'player', factionId: 'player_faction' });
  playerRef = player;
  return {
    fog,
    player,
    setViewer(x, y, r = 400) {
      state.vx = x;
      state.vy = y;
      state.vr = r;
      fog.requestImmediateRefresh();
    }
  };
}

describe('M2 D9 伏兵暴露显形', () => {
  it('isAmbushEntity 兼容组件 commandState、entity.command、entity.commandState 三种形态', () => {
    expect(isAmbushEntity({ getComponent: () => ({ stance: 'ambush' }) })).toBe(true);
    expect(isAmbushEntity({ command: { stance: 'ambush' } })).toBe(true);
    expect(isAmbushEntity({ commandState: { stance: 'ambush' } })).toBe(true);
    expect(isAmbushEntity({ command: { stance: 'assault' } })).toBe(false);
    expect(isAmbushEntity(null)).toBe(false);
  });

  it('tactical 下树林伏兵按 0.3R、空地按 0.55R 判定，超出暴露圈即使在 visible 格也隐藏', () => {
    let inForest = true;
    const { fog } = createTacticalFog({ forestAt: () => inForest });

    // (180, 0) 距离主角 (0,0) 仅 180px，远在 playerRadius=400 的 visible 内
    const point = createAmbushEntity('a1', 180, 0);
    expect(fog.isVisible(180, 0)).toBe(true);

    // 树林系数 0.3 → 暴露半径 120：180 > 120 保持潜伏（哪怕 visible 格为 1）
    expect(fog.isEnemyEntityRenderable(point)).toBe(false);
    // 移到 (110, 0) ≤ 120 → 显形；移到 (121, 0) > 120 → 潜伏
    const inner = createAmbushEntity('a-in', 110, 0);
    const edgeOut = createAmbushEntity('a-out', 121, 0);
    expect(fog.isEnemyEntityRenderable(inner)).toBe(true);
    expect(fog.isEnemyEntityRenderable(edgeOut)).toBe(false);

    // 同一位置 (180, 0) 换空地系数 0.55 → 暴露半径 220：180 ≤ 220 显形
    inForest = false;
    expect(fog.isEnemyEntityRenderable(point)).toBe(true);
    const openOut = createAmbushEntity('a-open-out', 230, 0); // 230 > 220，但仍在 visible(400) 内
    expect(fog.isVisible(230, 0)).toBe(true);
    expect(fog.isEnemyEntityRenderable(openOut)).toBe(false);

    // 多视野源取并集：大旗/第二视野源靠近伏兵时也可照出伏兵
    const offSecond = fog.registerViewerProvider(() => [{ x: 700, y: 0, radius: 300 }]);
    inForest = true;
    const nearSecondViewer = createAmbushEntity('a-second', 800, 0); // 距第二源 100 ≤ 300*0.3? 90 不满足 → 再调近
    expect(fog.isEnemyEntityRenderable(nearSecondViewer)).toBe(false);
    const insideSecondForest = createAmbushEntity('a-second-in', 780, 0); // 距第二源 80 ≤ 90 → 显形
    expect(fog.isEnemyEntityRenderable(insideSecondForest)).toBe(true);
    offSecond();
  });

  it('visual / off 模式下伏兵与普通敌人一样按 isVisible 显形（向后兼容 D5）', () => {
    const { fog } = createTacticalFog({ mode: 'visual', forestAt: () => true });
    const nearAmbush = createAmbushEntity('va1', 180, 0);  // 在 visible 内、超树林 0.3R 暴露圈
    const farAmbush = createAmbushEntity('va2', 1200, 0);  // 不在 visible 内
    expect(fog.isVisible(180, 0)).toBe(true);
    expect(fog.isVisible(1200, 0)).toBe(false);
    expect(fog.isEnemyEntityRenderable(nearAmbush)).toBe(true);
    expect(fog.isEnemyEntityRenderable(farAmbush)).toBe(false);

    fog.setModeOverride('off');
    expect(fog.isEnemyEntityRenderable(nearAmbush)).toBe(true);
    expect(fog.isEnemyEntityRenderable(farAmbush)).toBe(true);
  });
});

describe('M2 releaseAmbush 链式刷新与「已被惊动」防闪烁', () => {
  it('链式包裹不吞原回调（计数 +1、this 保留）；releaseAmbush 当帧亮出且 6 逻辑秒内不闪烁', () => {
    let prevCallCount = 0;
    let capturedThis = null;
    const capturedPayloads = [];
    const prevHook = function onPrev(payload) {
      prevCallCount += 1;
      capturedThis = this;
      capturedPayloads.push(payload);
    };

    const amb1 = createAmbushEntity('amb-1', 600, 0);
    const amb2 = createAmbushEntity('amb-2', 630, 20);
    const commandUnits = new Map([
      ['amb-1', { entity: amb1, armyId: 'EA' }],
      ['amb-2', { entity: amb2, armyId: 'EA' }]
    ]);
    const armyCommandSystem = {
      units: commandUnits,
      onAmbushReleased: prevHook
    };

    const player = makeEntity('player', 0, 0, { faction: 'player', factionId: 'player_faction' });
    const scene = {
      currentSceneId: 'S1',
      isPaused: false,
      gameLoader: {
        runtimeConfigSnapshot: {
          system: {
            fogOfWar: { enabled: true, mode: 'tactical', cellSize: 64, local: { playerRadius: 400 } }
          }
        }
      },
      context: {
        player: { entity: player },
        systems: {},
        camera: { instance: { getViewBounds: () => WIDE_VIEW_BOUNDS } }
      },
      armyCommandFlow: { system: armyCommandSystem },
      mainBannerSystem: { getPlayerBanner: () => null },
      _worldRegion: { id: 'R1', bounds: BOUNDS },
      sceneRuntime: { registerSnapshotProvider: vi.fn(), addDisposer: vi.fn() }
    };

    const fog = ensureSceneFogOfWarAssembly(scene);
    expect(fog).toBeTruthy();
    expect(armyCommandSystem.onAmbushReleased).not.toBe(prevHook);

    // 释放前：伏兵在 (600,0)，不在 visible(400) 内 → 不可渲染
    expect(fog.isVisible(600, 0)).toBe(false);
    expect(fog.isEnemyEntityRenderable(amb1)).toBe(false);

    // 走真实 releaseAmbush 原型触发 onAmbushReleased → 链式回调 → notifyAmbushReleased 当帧重算
    const result = ArmyCommandSystem.prototype.releaseAmbush.call(armyCommandSystem, { entity: amb1, reason: 'engaged' });
    expect(result).toEqual({ ok: true, released: 1 });
    expect(amb1.getComponent('commandState').stance).toBe('assault');

    // 原回调未丢且 this 指向原 system
    expect(prevCallCount).toBe(1);
    expect(capturedThis).toBe(armyCommandSystem);
    expect(capturedPayloads[0].reason).toBe('engaged');

    // 立即显形（即便 visible 格仍为 0）：受 6s「已被惊动」窗口保护
    expect(fog.isEntityAlerted(amb1)).toBe(true);
    expect(fog.isEnemyEntityRenderable(amb1)).toBe(true);

    // 模拟玩家小步移动 + 暂停（暂停 20 逻辑秒不消耗窗口）
    scene.isPaused = true;
    updateSceneFogOfWar(scene, 20);
    expect(fog.isEntityAlerted(amb1)).toBe(true);
    scene.isPaused = false;
    updateSceneFogOfWar(scene, 0.2);
    expect(fog.isEnemyEntityRenderable(amb1)).toBe(true);

    // 整军解除（entity=null 按 armyId 过滤）：resolveAmbushUnits 解析刚解除的单位并打标记
    const armyResult = ArmyCommandSystem.prototype.releaseAmbush.call(armyCommandSystem, { armyId: 'EA', reason: 'damaged' });
    expect(armyResult.released).toBe(1); // amb-1 已非 ambush，只有 amb-2 被释放
    expect(prevCallCount).toBe(2);
    expect(amb2.getComponent('commandState').stance).toBe('assault');
    expect(fog.isEntityAlerted(amb2)).toBe(true);
    expect(fog.isEnemyEntityRenderable(amb2)).toBe(true);

    // 窗口未到期再推进一点点仍在；到期后回到普通 isVisible 规则（不可见）
    updateSceneFogOfWar(scene, FOG_AMBUSH_ALERT_SECONDS + 0.5);
    expect(fog.isEntityAlerted(amb1)).toBe(false);
    expect(fog.isEntityAlerted(amb2)).toBe(false);
    expect(fog.isEnemyEntityRenderable(amb1)).toBe(false);
    expect(fog.isEnemyEntityRenderable(amb2)).toBe(false);

    // 若重新进入埋伏姿态：不吃旧的「已被惊动」标记，按伏兵系数重新藏好
    fog.markEntityAlerted(amb1, 6);
    amb1.getComponent('commandState').stance = 'ambush';
    expect(fog.isEnemyEntityRenderable(amb1)).toBe(false);
  });

  it('visual 模式下 notifyAmbushReleased 不写惊动窗口标记（D5 零战术规则）', () => {
    const { fog } = createTacticalFog({ mode: 'visual', forestAt: () => false });
    const e = makeEntity('enemy', 600, 0, { faction: 'enemy' });
    fog.notifyAmbushReleased({ entity: e, reason: 'damaged', count: 1 });
    expect(fog.isEntityAlerted(e)).toBe(false);
    expect(fog.isEnemyEntityRenderable(e)).toBe(fog.isVisible(600, 0));
  });
});

describe('M2 D8 isEnemyUnitPerceivable 敌方索敌视野守卫', () => {
  it('tactical 下暗处攻击者对远处目标 false、近身 ≤140px true、被照亮即恢复；visual/off 恒 true', () => {
    const { fog, player } = createTacticalFog();
    // 把视野源缩到小圈，使 (900,900) 处攻击者不在 visible 内
    fog.setModeOverride(null);
    const darkAttacker = makeEntity('enemy', 900, 900, { faction: 'enemy', id: 'atk' });
    player.setPosition(1200, 900);

    // 重设唯一视野源半径为 80（原注册半径 400 闭包内固定，重新 configure 后重注册不便，直接用独立小半径系统）
    const { fog: smallFog, player: p } = createTacticalFog();
    smallFog._viewerProviders.clear();
    smallFog.registerViewerProvider(() => [{ x: 0, y: 0, radius: 80 }]);
    smallFog.recomputeNow({ snap: true, emitEvents: false });

    const enemy = makeEntity('enemy', 900, 900, { faction: 'enemy' });
    p.setPosition(1200, 900);
    expect(smallFog.isVisible(900, 900)).toBe(false);
    expect(smallFog.isEnemyUnitPerceivable(enemy, p)).toBe(false);

    // 边界 140px：≤140 true，>140 false
    p.setPosition(1040, 900); // dist = 140
    expect(smallFog.isEnemyUnitPerceivable(enemy, p)).toBe(true);
    p.setPosition(1040.5, 900); // dist = 140.5 > 140
    expect(smallFog.isEnemyUnitPerceivable(enemy, p)).toBe(false);

    // 攻击者被照亮（站在 visible 格内）：远处目标也恢复可感知（对称无白嫖）
    enemy.setPosition(0, 0);
    expect(smallFog.isVisible(0, 0)).toBe(true);
    expect(smallFog.isEnemyUnitPerceivable(enemy, p)).toBe(true);

    // 非敌方发起索敌（玩家主动索敌）不受守卫拦截
    p.setPosition(1200, 900);
    const farEnemy = makeEntity('enemy', 1500, 900, { faction: 'enemy' });
    expect(smallFog.isEnemyUnitPerceivable(p, farEnemy)).toBe(true);

    // visual / off 恒 true
    smallFog.setModeOverride('visual');
    expect(smallFog.isEnemyUnitPerceivable(darkAttacker, p)).toBe(true);
    smallFog.setModeOverride('off');
    expect(smallFog.isEnemyUnitPerceivable(darkAttacker, p)).toBe(true);

    // meleeSenseRadius 配置覆盖
    const { fog: customSense } = createTacticalFog({ meleeSenseRadius: 200 });
    customSense._viewerProviders.clear();
    customSense.registerViewerProvider(() => [{ x: 0, y: 0, radius: 40 }]);
    customSense.recomputeNow({ snap: true, emitEvents: false });
    const darkE2 = makeEntity('enemy', 500, 500, { faction: 'enemy' });
    const targetE2 = makeEntity('player', 680, 500, { faction: 'player' }); // dist=180 ≤ 200，但 >140
    expect(customSense.isVisible(500, 500)).toBe(false);
    expect(customSense.isEnemyUnitPerceivable(darkE2, targetE2)).toBe(true);
  });
});

describe('M2 AI 索敌守卫真实接入（AISystem / CombatSystem）', () => {
  it('AISystem.setPerceiveTargetProvider 对已有与后续新建控制器均生效，仅拦截暗处新目标搜索', () => {
    const { fog } = createTacticalFog();
    fog._viewerProviders.clear();
    fog.registerViewerProvider(() => [{ x: 0, y: 0, radius: 80 }]);
    fog.recomputeNow({ snap: true, emitEvents: false });

    const aiSystem = new AISystem();
    const darkEnemy = makeEntity('enemy', 900, 900, { faction: 'enemy', id: 'e-dark', name: 'dark' });
    aiSystem.registerAI(darkEnemy, 'aggressive'); // 先注册（测既有控制器热更新）
    aiSystem.setPerceiveTargetProvider((attacker, target) => fog.isEnemyUnitPerceivable(attacker, target));

    const controller = aiSystem.aiControllers.get(darkEnemy.id);
    expect(typeof controller.perceiveTarget).toBe('function');

    const farTarget = makeEntity('player', 1200, 900, { faction: 'player', id: 'p1', stats: null });
    farTarget.getComponent = name => (name === 'transform'
      ? { position: { x: farTarget.x, y: farTarget.y } }
      : name === 'stats' ? { hp: 20, maxHp: 100 } : null);

    // 暗处 dist=300：普通索敌找不到；残血优先索敌（SupportAI.findWeakestEnemy）同样被守卫拦截
    expect(controller.findNearestEnemy(darkEnemy, [farTarget], 5000, [farTarget])).toBe(null);
    const supportEnemy = makeEntity('enemy', 900, 900, { faction: 'enemy', id: 'e-support', aiProfile: null });
    aiSystem.registerAI(supportEnemy, 'support');
    const supportController = aiSystem.aiControllers.get(supportEnemy.id);
    expect(supportController.findWeakestEnemy(supportEnemy, [farTarget], 5000, [farTarget])).toBe(null);

    // 进入 140px 近身圈后可索敌（farTarget hp 20/100 < 50% 符合 SupportAI 残血偏好）
    farTarget.setPosition(1020, 900);
    expect(controller.findNearestEnemy(darkEnemy, [farTarget], 5000, [farTarget])).toBe(farTarget);
    expect(supportController.findWeakestEnemy(supportEnemy, [farTarget], 5000, [farTarget])).toBe(farTarget);

    // 后续新建的第二个控制器同样带守卫
    const secondEnemy = makeEntity('enemy', 900, 900, { faction: 'enemy', id: 'e-dark-2' });
    aiSystem.registerAI(secondEnemy, 'defensive');
    const secondController = aiSystem.aiControllers.get(secondEnemy.id);
    farTarget.setPosition(1200, 900);
    expect(secondController.findNearestEnemy(secondEnemy, [farTarget], 5000, [farTarget])).toBe(null);

    // 切换 visual：控制器索敌立刻恢复原行为，不隔雾锁敌的问题在 visual 档按规格不启用
    fog.setModeOverride('visual');
    expect(controller.findNearestEnemy(darkEnemy, [farTarget], 5000, [farTarget])).toBe(farTarget);

    // 撤销守卫后 perceiveTarget 全部置空
    aiSystem.setPerceiveTargetProvider(null);
    expect(controller.perceiveTarget).toBe(null);
    expect(secondController.perceiveTarget).toBe(null);
  });

  it('CombatSystem.findNearestEnemy 仅在设置 canPerceiveTarget 时过滤候选，不打断未传钩子原行为', () => {
    const { fog } = createTacticalFog();
    fog._viewerProviders.clear();
    fog.registerViewerProvider(() => [{ x: 0, y: 0, radius: 80 }]);
    fog.recomputeNow({ snap: true, emitEvents: false });

    const combatStub = Object.create(CombatSystem.prototype);
    combatStub.targetSelector = { findNearestEnemy: (_u, list) => list[0] || null };
    combatStub.canPerceiveTarget = (attacker, target) => fog.isEnemyUnitPerceivable(attacker, target);

    const unit = makeEntity('enemy', 900, 900, { faction: 'enemy' });
    const farPlayer = makeEntity('player', 1500, 900, { faction: 'player' });
    expect(combatStub.findNearestEnemy(unit, [farPlayer])).toBe(null);

    // 照明攻击者后可选到远目标
    unit.setPosition(0, 0);
    expect(combatStub.findNearestEnemy(unit, [farPlayer])).toBe(farPlayer);

    combatStub.canPerceiveTarget = null;
    expect(combatStub.findNearestEnemy(unit, [farPlayer])).toBe(farPlayer);
  });
});

describe('M2 场景树木隐蔽数据源', () => {
  it('createSceneForestAtQuery 与带 swayTree/树木名的装饰物同源，支持 scene.isForestAt 覆盖', () => {
    const scene = {
      _terrains: [{
        decorations: [
          { x: 100, y: 200, w: 120, sway: { preset: 'swayTree' } },
          { x: 600, y: 500, w: 100, key: 'pine_tree_03' },
          { x: 900, y: 500, w: 200, key: 'rock_big' }
        ]
      }]
    };
    const isForestAt = createSceneForestAtQuery(scene);
    expect(isForestAt(100, 182)).toBe(true);   // 树根中心 y-18 处
    expect(isForestAt(170, 182)).toBe(false);  // 距树根中心 70px > 半径 54px
    expect(isForestAt(600, 482)).toBe(true);   // 树木命名命中
    expect(isForestAt(900, 482)).toBe(false);  // 岩石不算树林

    scene.isForestAt = (x) => x === 7;
    expect(isForestAt(7, 999)).toBe(true);
    expect(isForestAt(100, 182)).toBe(false);
  });
});
