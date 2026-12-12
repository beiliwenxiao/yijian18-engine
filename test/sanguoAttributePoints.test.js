/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 ************************************************************/

/**
 * 第 3 批：升级发属性点、玩家自选加点、读档幂等恢复。
 * 只覆盖 SanguoExperienceFlow 的账本语义；不依赖真实 GameLoader / Canvas。
 */
import { describe, it, beforeEach } from 'vitest';
import assert from 'node:assert/strict';
import { SanguoExperienceFlow } from '../example/sanguo_zhangjiao/systems/SanguoExperienceFlow.js';

function makeScene() {
  const storyState = {};
  const player = {
    id: 'player-1',
    _attributePointsApplied: false,
    _stats: {
      strength: 10, agility: 10, constitution: 10,
      leadership: 20, intelligence: 10, politics: 10
    },
    getComponent(type) {
      return type === 'stats' ? this._stats : null;
    }
  };
  const scene = {
    playerEntity: player,
    gameLoader: {
      blackboard: {
        get(key) { return key === 'storyState' ? storyState : null; },
        set(key, value) { if (key === 'storyState') Object.assign(storyState, value); }
      },
      project: { progression: { levelUpPoints: { pool: 'skill', amount: 1 } } },
      progressionSystem: null
    },
    _showScreenTip: () => {}
  };
  return { scene, storyState, player };
}

describe('SanguoExperienceFlow - 属性点账本', () => {
  let scene, player, flow;
  beforeEach(() => {
    ({ scene, player } = makeScene());
    flow = new SanguoExperienceFlow(scene);
  });

  it('旧存档没有 playerAttributePoints 时余额与已分配均为 0', () => {
    assert.equal(flow.getAvailableAttributePoints(), 0);
    assert.equal(flow.getAllocatedAttribute('leadership'), 0);
  });

  it('allocateAttributePoint：无余额时拒绝且不改属性', () => {
    const result = flow.allocateAttributePoint('leadership');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'noPoints');
    assert.equal(player._stats.leadership, 20);
  });

  it('加点：扣 1 点余额、记入账本并立即加到 stats（统御）——Lv2 折算 3 点', () => {
    player._stats.level = 2; // 等级折算：(2−1)×3 = 3 点可投
    flow.restoreAllocatedAttributes();
    const before = player._stats.leadership;
    const result = flow.allocateAttributePoint('leadership');
    assert.equal(result.ok, true);
    assert.equal(flow.getAvailableAttributePoints(), 2);
    assert.equal(flow.getAllocatedAttribute('leadership'), 1);
    assert.equal(player._stats.leadership, before + 1);
  });

  it('非法属性名拒绝', () => {
    flow._writeAttributePointsState({ available: 1, allocated: {} });
    const result = flow.allocateAttributePoint('luck');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalidAttribute');
    assert.equal(flow.getAvailableAttributePoints(), 1);
  });

  it('可加点数按等级折算：(等级−1)×3 − 已分配，升级事件不累计', () => {
    player._stats.level = 3; // 折算 6 点
    assert.equal(flow.getAvailableAttributePoints(), 6);
    flow.allocateAttributePoint('strength');
    flow.allocateAttributePoint('strength');
    assert.equal(flow.getAvailableAttributePoints(), 4); // 6 − 已分配 2
    // 旧档 saved.available 不再参与（弃用累计模型）
    storyState.playerAttributePoints.available = 999;
    assert.equal(flow.getAvailableAttributePoints(), 4);
  });

  it('restoreAllocatedAttributes：按实体幂等，不重复累加', () => {
    flow._writeAttributePointsState({ available: 0, allocated: { leadership: 3, strength: 2 } });
    flow.restoreAllocatedAttributes();
    assert.equal(player._stats.leadership, 23);
    assert.equal(player._stats.strength, 12);
    flow.restoreAllocatedAttributes();
    flow.restoreAllocatedAttributes();
    assert.equal(player._stats.leadership, 23);
    assert.equal(player._stats.strength, 12);
  });

  it('旧档折算（D1）：allocated 旧八键并入新六键且幂等（力量+武力→力量）', () => {
    // 旧档 allocated 直接写黑板（含旧键 might/endurance），未经新键写回
    storyState.playerAttributePoints = { available: 0, allocated: { leadership: 3, might: 2, endurance: 1 } };
    flow.restoreAllocatedAttributes();
    assert.equal(player._stats.leadership, 23);
    assert.equal(player._stats.strength, 12); // strength 10 + might 2
    assert.equal(player._stats.constitution, 11); // constitution 10 + endurance 1
    // 再次读档（模拟重复进场）：折算幂等，不重复累加
    flow.restoreAllocatedAttributes();
    assert.equal(player._stats.strength, 12);
    assert.equal(player._stats.constitution, 11);
  });

  it('新玩家实体（切场景重建）会重新应用一次账本增量', () => {
    flow._writeAttributePointsState({ available: 0, allocated: { leadership: 3 } });
    flow.restoreAllocatedAttributes();
    const newPlayer = {
      id: 'player-1',
      _attributePointsApplied: false,
      _stats: { leadership: 20 },
      getComponent(type) { return type === 'stats' ? this._stats : null; }
    };
    scene.playerEntity = newPlayer;
    flow.restoreAllocatedAttributes();
    assert.equal(newPlayer._stats.leadership, 23);
  });
});
