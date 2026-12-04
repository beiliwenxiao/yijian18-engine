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

import { describe, expect, it, vi } from 'vitest';
import SceneArmyCommandFlow from '../src/core/scene/SceneArmyCommandFlow.js';
import { SquadMemberComponent } from '../src/ecs/components/SquadMemberComponent.js';
import { CommandStateComponent } from '../src/ecs/components/CommandStateComponent.js';

/** 最小编组实体：仅需 squadMember/commandState/transform。 */
function makeSoldier(id, { armyId = 'army.s02.guard' } = {}) {
  const components = new Map([
    ['transform', { position: { x: 0, y: 0 } }],
    ['squadMember', new SquadMemberComponent({ armyId })],
    ['commandState', new CommandStateComponent({ stance: 'escort' })]
  ]);
  return {
    id,
    isDead: false,
    getComponent: type => components.get(type) || null,
    addComponent: component => components.set(component.type, component)
  };
}

/** 构造只提供「实体仓库 + armies 注册表」的最小场景。 */
function makeScene(entities, armyDefinitions) {
  return {
    entityStore: { all: entities },
    gameLoader: {
      registries: {
        armies: { get: ref => armyDefinitions[ref] || null }
      }
    }
  };
}

/** 走一次编组同步（等价 flow.update 里的 syncUnits 调用）。 */
function sync(flow) {
  flow.syncUnits();
}

describe('军团指挥：内容库 defaultStance → 战前整军预设', () => {
  it('内容库 defaultStance 套用到该军的战前预设（按 armyId 键控）', () => {
    const soldiers = [makeSoldier('u1'), makeSoldier('u2')];
    const flow = new SceneArmyCommandFlow(makeScene(soldiers, {
      'army.s02.guard': { id: 'army.s02.guard', defaultStance: 'hold' }
    }));
    sync(flow);
    expect(flow.system.getArmyPreset('army.s02.guard')).toBe('hold');
  });

  it('未配置 defaultStance 的军队走引擎缺省 hold 原地驻守（2026-12-04：剧情军不再缺省跟随）', () => {
    const soldiers = [makeSoldier('u1')];
    const flow = new SceneArmyCommandFlow(makeScene(soldiers, {
      'army.s02.guard': { id: 'army.s02.guard' }
    }));
    sync(flow);
    expect(flow.system.getArmyPreset('army.s02.guard')).toBe('hold');
  });

  it('玩家已改过整军预设时不被内容默认覆盖', () => {
    const soldiers = [makeSoldier('u1')];
    const flow = new SceneArmyCommandFlow(makeScene(soldiers, {
      'army.s02.guard': { id: 'army.s02.guard', defaultStance: 'hold' }
    }));
    expect(flow.system.setArmyPreset('army.s02.guard', 'assault')).toMatchObject({ ok: true });
    sync(flow);
    expect(flow.system.getArmyPreset('army.s02.guard')).toBe('assault');
  });

  it('非法 defaultStance 不套用并告警（不静默吞错；未套用即引擎缺省 hold）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const soldiers = [makeSoldier('u1')];
    const flow = new SceneArmyCommandFlow(makeScene(soldiers, {
      'army.s02.guard': { id: 'army.s02.guard', defaultStance: 'fly' }
    }));
    sync(flow);
    expect(flow.system.getArmyPreset('army.s02.guard')).toBe('hold');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('重复同步不重复套用（每军只应用一次，玩家后续改动不被回滚）', () => {
    const soldiers = [makeSoldier('u1')];
    const flow = new SceneArmyCommandFlow(makeScene(soldiers, {
      'army.s02.guard': { id: 'army.s02.guard', defaultStance: 'hold' }
    }));
    sync(flow);
    expect(flow.system.setArmyPreset('army.s02.guard', 'advance')).toMatchObject({ ok: true });
    sync(flow);
    expect(flow.system.getArmyPreset('army.s02.guard')).toBe('advance');
  });
});
