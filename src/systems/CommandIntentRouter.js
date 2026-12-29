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

/**
 * CommandIntentRouter - 玩家命令意图纯路由（无场景、无实体、无副作用）
 *
 * v1 显式路由规则：
 * - 场景目标（scenePoint）只走战术执行器，绝不隐式转战略行军；
 * - 地图目标（mapPoint / mapNode）只走战略 `unit.order`；
 * - 跨域传错目标直接拒绝（code='targetDomainMismatch'），为未来方案 2 的 auto 策略保留接口位置。
 */

import {
  TACTICAL_STANCE_KEYS,
  getArmyCommandDefinition
} from './ArmyCommandCatalog.js';

const TACTICAL_STANCE_SET = new Set(TACTICAL_STANCE_KEYS);
const MAP_TARGET_DOMAINS = new Set(['mapPoint', 'mapNode']);

function fail(code, message = '') {
  return Object.freeze(message ? { ok: false, code, message } : { ok: false, code });
}

function okRoute(executor, payload = {}, uiKey = '') {
  return Object.freeze({
    ok: true,
    executor,
    payload: Object.freeze({ ...payload }),
    uiKey: String(uiKey || '')
  });
}

/**
 * 解析命令意图 → 执行边界动作。
 * @param {{
 *   intent: string,
 *   stance?: string|null,
 *   orderKey?: string|null,
 *   unitId?: string|null,
 *   target?: { domain?: string, x?: number, y?: number, nodeId?: string|number }|null
 * }} input
 */
export function resolveCommandRoute(input = {}) {
  const intent = String(input.intent || '');
  const target = input.target || null;
  const targetDomain = target && target.domain ? String(target.domain) : 'none';

  switch (intent) {
    case 'tactical.move': {
      if (targetDomain !== 'scenePoint') {
        return fail('targetDomainMismatch', '场景战术移动只接受场景内坐标点');
      }
      const x = Number(target?.x);
      const y = Number(target?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return fail('invalidPoint', '移动目标点无效');
      }
      return okRoute('tacticalMove', { x, y }, 'move');
    }
    case 'tactical.stance': {
      const stance = String(input.stance || '');
      if (!TACTICAL_STANCE_SET.has(stance)) return fail('invalidStance', '未知的战术姿态');
      return okRoute('tacticalStance', { stance }, `stance:${stance}`);
    }
    case 'tactical.ambush':
      return okRoute('tacticalAmbush', {}, 'action:ambush');
    case 'army.mapRing':
      return okRoute('openMapRing', { unitId: input.unitId ? String(input.unitId) : null }, 'mapArmyRing');
    case 'army.campSite':
      return okRoute('campSite', {}, 'campSite');
    case 'army.transportTab':
      return okRoute('campTransportTab', { tab: 'camps' }, 'campTransport');
    case 'army.cancelOrder':
      return okRoute('strategicCancel', { unitId: input.unitId ? String(input.unitId) : null }, 'cancelArmyOrder');
    case 'army.survey': {
      if (targetDomain !== 'scenePoint' && targetDomain !== 'mapPoint') {
        return fail('targetDomainMismatch', '勘探目标需要指定地面点或地图坐标点');
      }
      const x = Number(target?.x);
      const y = Number(target?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return fail('invalidPoint', '勘探目标点无效');
      }
      return okRoute('surveyOrder', {
        targetDomain,
        x,
        y,
        unitId: input.unitId ? String(input.unitId) : null,
        ...(input.personal === true ? { personal: true } : {})
      }, 'order:survey');
    }
    default:
      break;
  }

  // 战略令路由：'strategicOrder'（显式传 orderKey）或 'order.<key>' 简写
  const orderKey = intent === 'strategicOrder'
    ? String(input.orderKey || '')
    : (intent.startsWith('order.') ? intent.slice(6) : '');
  if (orderKey) {
    const definition = getArmyCommandDefinition(orderKey);
    if (!definition || definition.group === 'tactical' || definition.group === 'utility') return fail('unknownOrder', '未知的战略军令');
    if (!MAP_TARGET_DOMAINS.has(targetDomain)) {
      return fail('targetDomainMismatch', '战略军令需要在大地图上选择目标');
    }
    if (definition.requiresTarget && !target) return fail('targetRequired', '请先选择目标');
    const payload = {
      orderKey,
      target: Object.freeze({ ...target })
    };
    if (input.unitId) payload.unitId = String(input.unitId);
    return okRoute('strategicOrder', payload, `order:${orderKey}`);
  }

  return fail('unknownIntent', `未知命令意图：${intent}`);
}
