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
import { resolveCommandRoute } from './CommandIntentRouter.js';

describe('CommandIntentRouter · 战术意图', () => {
  it('场景点移动路由到战术移动并整形坐标', () => {
    const route = resolveCommandRoute({
      intent: 'tactical.move',
      target: { domain: 'scenePoint', x: '120', y: 240 }
    });
    expect(route).toMatchObject({ ok: true, executor: 'tacticalMove', uiKey: 'move' });
    expect(route.payload).toEqual({ x: 120, y: 240 });
  });

  it('战术移动拒绝地图节点目标，不跨域转战略行军', () => {
    expect(resolveCommandRoute({
      intent: 'tactical.move',
      target: { domain: 'mapNode', nodeId: 'c1', x: 1, y: 2 }
    })).toEqual({ ok: false, code: 'targetDomainMismatch', message: '场景战术移动只接受场景内坐标点' });
  });

  it('战术移动拒绝非法坐标', () => {
    expect(resolveCommandRoute({
      intent: 'tactical.move',
      target: { domain: 'scenePoint', x: NaN, y: 10 }
    }).code).toBe('invalidPoint');
  });

  it('五档战术姿态合法放行，未知姿态拒绝', () => {
    for (const stance of ['escort', 'assault', 'hold', 'retreat', 'charge']) {
      expect(resolveCommandRoute({ intent: 'tactical.stance', stance }))
        .toMatchObject({ ok: true, executor: 'tacticalStance', payload: { stance } });
    }
    expect(resolveCommandRoute({ intent: 'tactical.stance', stance: 'ambush' }).code)
      .toBe('invalidStance');
  });

  it('伏兵走独立战术动作路由', () => {
    expect(resolveCommandRoute({ intent: 'tactical.ambush' }))
      .toMatchObject({ ok: true, executor: 'tacticalAmbush', uiKey: 'action:ambush' });
  });
});

describe('CommandIntentRouter · 军团与大旗事务路由', () => {
  it('地图军令携带玩家军团 id', () => {
    expect(resolveCommandRoute({ intent: 'army.mapRing', unitId: 'army.player' }))
      .toEqual({
        ok: true,
        executor: 'openMapRing',
        payload: { unitId: 'army.player' },
        uiKey: 'mapArmyRing'
      });
  });

  it('扎营 / 运输调度 / 取消军令直达对应执行边界', () => {
    expect(resolveCommandRoute({ intent: 'army.campSite' }).executor).toBe('campSite');
    expect(resolveCommandRoute({ intent: 'army.transportTab' }))
      .toMatchObject({ executor: 'campTransportTab', payload: { tab: 'camps' } });
    expect(resolveCommandRoute({ intent: 'army.cancelOrder', unitId: 'army.player' }))
      .toMatchObject({ executor: 'strategicCancel', payload: { unitId: 'army.player' } });
  });
});

describe('CommandIntentRouter · 战略军令路由', () => {
  it('地图标记目标生成战略令载荷', () => {
    const route = resolveCommandRoute({
      intent: 'order.assault',
      unitId: 'army.player',
      target: { domain: 'mapNode', nodeId: 'city.1', x: 10, y: 20 }
    });
    expect(route.ok).toBe(true);
    expect(route.executor).toBe('strategicOrder');
    expect(route.payload).toEqual({
      unitId: 'army.player',
      orderKey: 'assault',
      target: { domain: 'mapNode', nodeId: 'city.1', x: 10, y: 20 }
    });
  });

  it('显式 strategicOrder + orderKey 同样受理', () => {
    expect(resolveCommandRoute({
      intent: 'strategicOrder',
      orderKey: 'siege',
      target: { domain: 'mapPoint', x: 1, y: 2 }
    }).payload.orderKey).toBe('siege');
  });

  it('战略军令拒绝场景坐标点', () => {
    expect(resolveCommandRoute({
      intent: 'order.attack',
      target: { domain: 'scenePoint', x: 10, y: 20 }
    }).code).toBe('targetDomainMismatch');
  });

  it('未知战略令与未知意图拒绝', () => {
    expect(resolveCommandRoute({
      intent: 'order.nope',
      target: { domain: 'mapNode', nodeId: 'n1' }
    }).code).toBe('unknownOrder');
    expect(resolveCommandRoute({ intent: 'nope' }).code).toBe('unknownIntent');
  });
});
