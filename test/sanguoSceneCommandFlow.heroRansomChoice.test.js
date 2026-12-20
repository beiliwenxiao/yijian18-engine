/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-20
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { describe, it, expect, vi } from 'vitest';
import { SanguoSceneCommandCoordinator } from '../example/sanguo_zhangjiao/systems/SanguoSceneCommandFlow.js';

const OFFER = { heroId: 'hero.player', amount: 5240, cityId: 'city.4' };

function makeScene({ offer = OFFER, executeResult = { ok: true } } = {}) {
  const view = {
    visible: true,
    snapshot: offer ? { heroRansomOffer: offer } : {},
    setBusy: vi.fn(),
    close: vi.fn()
  };
  const scene = {
    sanguoSceneStateFlow: null,
    playerSoulRespawn: null,
    playerDeathCountdown: null,
    irreversibleChoiceView: view,
    prisonerSystem: { clearHeroRansomOffer: vi.fn(() => true) },
    executePrisonerAction: vi.fn(() => executeResult),
    _showScreenTip: vi.fn(),
    currentSceneId: 'S04',
    s03s08Coordinator: { _handleS04RouteChoiceCommand: vi.fn(() => 'routed-s04') }
  };
  return { coordinator: new SanguoSceneCommandCoordinator(scene), scene, view };
}

describe('SanguoSceneCommandFlow.handleIrreversibleChoice 武将赎金分支（D15）', () => {
  it('later：清本月报价、关弹窗、返回 true，不触发赎回事务', () => {
    const { coordinator, scene, view } = makeScene();

    expect(coordinator.handleIrreversibleChoice({ type: 'selectChoice', choiceId: 'later' })).toBe(true);
    expect(scene.prisonerSystem.clearHeroRansomOffer).toHaveBeenCalledWith('hero.player');
    expect(view.close).toHaveBeenCalledTimes(1);
    expect(view.setBusy).not.toHaveBeenCalled();
    expect(scene.executePrisonerAction).not.toHaveBeenCalled();
  });

  it('cancel 命令与 later 同语义：清报价并关闭弹窗', () => {
    const { coordinator, scene, view } = makeScene();

    expect(coordinator.handleIrreversibleChoice({ type: 'cancel' })).toBe(true);
    expect(scene.prisonerSystem.clearHeroRansomOffer).toHaveBeenCalledWith('hero.player');
    expect(view.close).toHaveBeenCalledTimes(1);
  });

  it('ransom 且赎回成功：走 prisoner.heroRansom 事务、清报价、关弹窗', async () => {
    const { coordinator, scene, view } = makeScene({ executeResult: { ok: true } });

    await expect(coordinator.handleIrreversibleChoice({ type: 'selectChoice', choiceId: 'ransom' }))
      .resolves.toBe(true);
    expect(scene.executePrisonerAction).toHaveBeenCalledWith('prisoner.heroRansom', { heroId: 'hero.player' });
    expect(scene.prisonerSystem.clearHeroRansomOffer).toHaveBeenCalledWith('hero.player');
    expect(view.setBusy).toHaveBeenCalledWith(true);
    expect(view.close).toHaveBeenCalledTimes(1);
    expect(scene._showScreenTip).not.toHaveBeenCalled();
  });

  it('ransom 赎回失败：解除忙碌并提示，保留弹窗与报价（可在俘虏页重试）', async () => {
    const { coordinator, scene, view } = makeScene({ executeResult: { ok: false, code: 'insufficientFunds' } });

    await expect(coordinator.handleIrreversibleChoice({ type: 'selectChoice', choiceId: 'ransom' }))
      .resolves.toBe(false);
    expect(view.setBusy).toHaveBeenLastCalledWith(false);
    expect(scene._showScreenTip).toHaveBeenCalledWith(
      '赎回未完成：铜钱不足或武将状态已变化，可稍后在俘虏页重试。',
      { title: '武将赎金' }
    );
    expect(scene.prisonerSystem.clearHeroRansomOffer).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
  });

  it('ransom 时武将已在押送途中：提示抵达后才能赎回，保留弹窗与报价', async () => {
    const { coordinator, scene, view } = makeScene({
      executeResult: { ok: false, code: 'heroInTransit', heroId: 'hero.player' }
    });

    await expect(coordinator.handleIrreversibleChoice({ type: 'selectChoice', choiceId: 'ransom' }))
      .resolves.toBe(false);
    expect(scene._showScreenTip).toHaveBeenCalledWith(
      '武将正在押送途中，抵达城市监狱后才能支付赎金。',
      { title: '武将赎金' }
    );
    expect(view.setBusy).toHaveBeenLastCalledWith(false);
    expect(scene.prisonerSystem.clearHeroRansomOffer).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
  });

  it('弹窗期间其他选择命令被吞掉：不执行赎回、不清报价、不关弹窗', () => {
    const { coordinator, scene, view } = makeScene();

    expect(coordinator.handleIrreversibleChoice({ type: 'selectChoice', choiceId: 'revive' })).toBe(true);
    expect(scene.executePrisonerAction).not.toHaveBeenCalled();
    expect(scene.prisonerSystem.clearHeroRansomOffer).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
  });

  it('快照无 heroRansomOffer 时落到场景路由分支，赎金逻辑不介入', () => {
    const { coordinator, scene } = makeScene({ offer: null });
    const command = { type: 'selectChoice', choiceId: 'ransom' };

    expect(coordinator.handleIrreversibleChoice(command)).toBe('routed-s04');
    expect(scene.s03s08Coordinator._handleS04RouteChoiceCommand).toHaveBeenCalledWith(command);
    expect(scene.executePrisonerAction).not.toHaveBeenCalled();
    expect(scene.prisonerSystem.clearHeroRansomOffer).not.toHaveBeenCalled();
  });
});
