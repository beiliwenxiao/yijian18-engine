/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-26
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * WorldMapCommandController - 大地图指令环 / 多选条的命令定义与动作解析（B3-12 分层）
 *
 * 展示定义（Renderer 输入）：指令环页签、出征二级页签、多选条按钮清单，
 * 全部从军令目录 `ArmyCommandCatalog` 派生（运输是否列出由目录 `mapRing` 标记决定）。
 * 动作解析（Controller 纯逻辑）：把命中项翻译成动作描述，面板只执行副作用
 * （打开/收起指令环、进入选点、调 `onCommand` 走权威网关）。
 * 本模块不依赖 canvas、不读写面板状态，便于单测覆盖。
 */

import {
  getArmyCommandDefinition,
  getArmyCommandLabel,
  isArmyCommandOpen,
  listMapRingStrategicCommands,
  listMapRingExpeditionCommands
} from '../systems/ArmyCommandCatalog.js';

/** 指令环一级页签：军令（按目录 mapRing 过滤，运输不在大地图环列出）/ 部署。 */
export function buildWorldMapRingTabs() {
  return [
    {
      key: 'orders',
      label: '军令',
      items: [
        ...listMapRingStrategicCommands().map(command => ({
          key: command.key,
          label: command.label,
          disabled: command.disabled === true
        })),
        // 勘探经济 M2：在战略军令投影之外单独追加 utility「勘探」（不改 listMapRingStrategicCommands 输出与九键顺序）
        {
          key: 'survey',
          label: getArmyCommandLabel('survey'),
          disabled: !isArmyCommandOpen('survey')
        }
      ]
    },
    {
      key: 'deploy',
      label: '部署',
      items: [
        { key: 'front', label: '前' },
        { key: 'mid', label: '中' },
        { key: 'rear', label: '后' }
      ]
    }
  ];
}

/** 出征二级环页签（默认项 = 行军，列首位）。 */
export function buildWorldMapExpeditionTabs() {
  return [
    {
      key: 'expedition',
      label: '出征',
      items: listMapRingExpeditionCommands().map(command => ({
        key: command.key,
        label: command.label,
        disabled: command.disabled === true
      }))
    },
    ...buildWorldMapRingTabs()
  ];
}

/**
 * 指令环命中 → 动作描述（纯函数）：
 * - `{ type:'tab', key }`：切换页签；
 * - `{ type:'close', defaultExpedition }`：关闭（出征页不选子项关闭 = 默认行军，由面板判定是否可执行）；
 * - `{ type:'expeditionTab' }`：一级「出征」→ 切入二级军令环（行军/攻击/攻城/围城/劫掠）；
 * - `{ type:'crosshairOrder', key }`：十字选点军令（行军）；
 * - `{ type:'markerTarget', key }`：待选标记目标的军令（攻击/攻城/围城/劫掠，由目录 `targeting:'marker'` 决定）；
 * - `{ type:'command', tab, key }`：直接下发（tab 为 'orders' 或 'deploy'）。
 * 非 item、置灰项返回 null。
 */
export function resolveRingHitAction(hit, { activeTab = 'orders', hasSelected = false } = {}) {
  if (!hit) return null;
  if (hit.kind === 'tab') return { type: 'tab', key: hit.key };
  if (hit.kind === 'close') {
    return { type: 'close', defaultExpedition: activeTab === 'expedition' };
  }
  if (hit.kind !== 'item' || hit.disabled) return null;
  const tab = String(activeTab || 'orders');
  const key = String(hit.key || '');
  if (tab === 'orders' && key === 'expedition') return { type: 'expeditionTab' };
  if (tab === 'expedition') {
    const definition = getArmyCommandDefinition(key);
    if (definition?.targeting === 'crosshair' && hasSelected) {
      return { type: 'crosshairOrder', key };
    }
    if (definition?.targeting === 'marker' && hasSelected) {
      return { type: 'markerTarget', key };
    }
    return { type: 'command', tab: 'orders', key };
  }
  if (tab !== 'orders') return { type: 'command', tab, key };
  // 勘探（utility）：选中军团后进入十字选点圈区域；未选军团回退普通 command 给出提示
  if (key === 'survey') {
    return hasSelected ? { type: 'crosshairOrder', key: 'survey' } : { type: 'command', tab: 'orders', key: 'survey' };
  }
  return { type: 'command', tab: 'orders', key };
}

/** 多选条动作按钮定义（右对齐绘制，宽高由面板统一兜底）。 */
export function buildSelectionBarButtons(expanded, actionable) {
  return [
    { action: 'toggleExpand', label: expanded ? '收起 ▾' : '详情 ▴', w: 54 },
    { action: 'clear', label: '清空', w: 42 },
    { action: 'deployToggle', label: '部署 ▾', w: 54, disabled: !actionable },
    { action: 'order', key: 'retreat', label: getArmyCommandLabel('retreat'), w: 42, disabled: !actionable },
    { action: 'order', key: 'defend', label: getArmyCommandLabel('defend'), w: 42, disabled: !actionable },
    { action: 'order', key: 'move', label: getArmyCommandLabel('move'), w: 42, disabled: !actionable }
  ];
}

/** 批量军令载荷整形（仍走 onCommand / onCancelOrder 权威网关；部署走 deploy 页签）。 */
export function buildBatchOrderPayload(army, key, {
  target = null,
  targetMarker = null,
  deploySlot = null
} = {}) {
  const payload = {
    marker: army,
    tab: deploySlot ? 'deploy' : 'orders',
    key: deploySlot || key
  };
  if (target) payload.target = { ...target };
  if (targetMarker) payload.targetMarker = targetMarker;
  return payload;
}
