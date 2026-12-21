/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 ************************************************************/

/**
 * 第 5 批：缠斗兵力分界纯函数（1.3 退 / 0.8 追 / 之间稳住）。
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import {
  resolveSkirmishMode,
  SKIRMISH_RETREAT_RATIO,
  SKIRMISH_PURSUE_RATIO,
  ARMY_STRATEGIC_COMMANDS
} from '../src/systems/ArmyProject.js';

describe('resolveSkirmishMode', () => {
  it('分界常量为 1.3 / 0.8', () => {
    assert.equal(SKIRMISH_RETREAT_RATIO, 1.3);
    assert.equal(SKIRMISH_PURSUE_RATIO, 0.8);
  });

  it('敌方 ≥ 我方 1.3 倍：边打边退', () => {
    const decision = resolveSkirmishMode({ friendly: 100, enemy: 130 });
    assert.equal(decision.mode, 'retreat');
    assert.equal(decision.stance, 'retreat');
    assert.ok(decision.ratio >= 1.3);
  });

  it('敌方 ≤ 我方 0.8 倍：边打边追', () => {
    const decision = resolveSkirmishMode({ friendly: 100, enemy: 80 });
    assert.equal(decision.mode, 'pursue');
    assert.equal(decision.stance, 'assault');
  });

  it('1.3 与 0.8 之间：保持当前阵线（hold）', () => {
    assert.equal(resolveSkirmishMode({ friendly: 100, enemy: 100 }).mode, 'hold');
    assert.equal(resolveSkirmishMode({ friendly: 100, enemy: 129 }).mode, 'hold');
    assert.equal(resolveSkirmishMode({ friendly: 100, enemy: 81 }).mode, 'hold');
  });

  it('兵力未知（0）时不做进退决策', () => {
    assert.equal(resolveSkirmishMode({ friendly: 0, enemy: 100 }).mode, 'hold');
    assert.equal(resolveSkirmishMode({ friendly: 100, enemy: 0 }).mode, 'hold');
    assert.equal(resolveSkirmishMode().ratio, null);
  });

  it('军团军令一级 4 项：驻守接 hold；缠斗保留为 AI 自动决策（不进玩家军令清单）', () => {
    const byKey = Object.fromEntries(ARMY_STRATEGIC_COMMANDS.map(command => [command.key, command]));
    assert.deepEqual(Object.keys(byKey), ['expedition', 'defend', 'transport', 'camp']);
    assert.equal(byKey.defend.stance, 'hold');
    assert.equal(byKey.skirmish, undefined);
    assert.equal(byKey.retreat, undefined);
    assert.ok(Array.isArray(byKey.expedition.children));
  });
});
