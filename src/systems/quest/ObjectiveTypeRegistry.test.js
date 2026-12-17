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

import { describe, it, expect } from 'vitest';
import {
  buildEventMatcher,
  getObjectiveTypeDescriptor,
  matchObjectiveType
} from './ObjectiveTypeRegistry.js';
import { compileObjectiveEventMatcher } from './QuestRuntime.js';

describe('hero.state 任务目标类型', () => {
  it('登记武将身份来源，并编译 heroId + status 事件匹配器', () => {
    const descriptor = getObjectiveTypeDescriptor('hero.state');
    expect(descriptor).toMatchObject({
      matcherType: 'prisoner.heroStateChanged',
      defaultCount: 1
    });
    expect(descriptor.identityFields[0]).toMatchObject({
      name: 'heroId', source: 'heroes', required: true
    });
    const matcher = compileObjectiveEventMatcher({
      type: 'objective',
      objectiveType: 'hero.state',
      target: 'hero.zhang_liang',
      extraPayload: { status: 'captured' }
    });
    expect(matcher).toEqual({
      type: 'prisoner.heroStateChanged',
      payload: { heroId: 'hero.zhang_liang', status: 'captured' }
    });
  });

  it('可由现有 eventMatcher 反推目标类型；status 保留为额外条件', () => {
    const matcher = buildEventMatcher(
      getObjectiveTypeDescriptor('hero.state'),
      { heroId: 'hero.liaohua' },
      { status: 'recruited' }
    );
    const matched = matchObjectiveType(matcher);
    expect(matched.type).toBe('hero.state');
    expect(matched.identityValues.heroId).toBe('hero.liaohua');
    expect(matched.extraPayload).toEqual({ status: 'recruited' });
  });

  it('未填 heroId 时不生成身份限制（仅适合明确的全武将事件）', () => {
    const matcher = compileObjectiveEventMatcher({
      type: 'objective', objectiveType: 'hero.state'
    });
    expect(matcher.payload).toEqual({});
  });
});
