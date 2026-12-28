/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-29
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect } from 'vitest';
import { ArmyCommandSystem } from './ArmyCommandSystem.js';

function unitAt(x, y) {
  const command = { stance: 'escort', post: null, goal: { x: 999, y: 999 } };
  const entity = {
    isDead: false,
    isDying: false,
    getComponent(name) {
      if (name === 'commandState') return command;
      if (name === 'transform') return { position: { x, y } };
      return null;
    }
  };
  return { entity, command };
}

describe('ArmyCommandSystem.applyAmbush 伏兵姿态分配', () => {
  it('就近 capacity 内单位藏兵，超出容量的保持可见进攻并清空 goal', () => {
    const near = unitAt(10, 0);
    const mid = unitAt(30, 0);
    const far = unitAt(80, 0);
    const fake = { _marchUnits: () => [far.entity, near.entity, mid.entity] };
    const result = ArmyCommandSystem.prototype.applyAmbush.call(fake, {
      armyId: 'army.player', capacity: 2
    });
    expect(result).toMatchObject({ ok: true, hidden: 2, count: 3 });
    expect(near.command).toMatchObject({ stance: 'ambush', goal: null, post: { x: 10, y: 0 } });
    expect(mid.command).toMatchObject({ stance: 'ambush', goal: null, post: { x: 30, y: 0 } });
    expect(far.command).toMatchObject({ stance: 'assault', goal: null, post: null });
  });

  it('无兵或容量不足时拒绝且不写姿态', () => {
    const a = unitAt(0, 0);
    const fake = { _marchUnits: () => [a.entity] };
    expect(ArmyCommandSystem.prototype.applyAmbush.call(fake, { capacity: 0 }).code)
      .toBe('ambushCapacityZero');
    expect(a.command.stance).toBe('escort');
    expect(ArmyCommandSystem.prototype.applyAmbush.call(
      { _marchUnits: () => [] }, { capacity: 10 }
    ).code).toBe('noUnits');
  });
});
