/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { Component } from '../Component.js';

/**
 * SquadMemberComponent - 军团成员组件
 *
 * 标记一个实体属于某支军队（Army，2026-11-25 摊平裁定：不分分队，整队一编制）。
 * 由 ArmyCommandSystem 消费：阵型移动下令、命令达成判定、按兵种自动站位。
 * 生成来源：场景 placement（kind:'soldier' / 'army'，见 PlacementSpawner）。
 * 玩家士兵的 armyId 统一为军团 id（companionRule.armyId，一张名册合并裁定）。
 */
export class SquadMemberComponent extends Component {
  /**
   * @param {Object} [options]
   * @param {string} [options.armyId] - 所属军队定义 ID（如 army.s02.column）
   * @param {number} [options.formationIndex] - 队内阵型序号（同队相邻排序用）
   * @param {string} [options.unitClass] - 兵种声明：'melee' 近战 / 'ranged' 远程；
   *        缺省（空串）= 运行时按敌人定义/攻击距离推断（见 ArmyCommandSystem.registerUnit）
   */
  constructor({ armyId = '', formationIndex = 0, unitClass = '' } = {}) {
    super('squadMember');
    this.armyId = armyId;
    this.formationIndex = Math.max(0, Math.floor(Number(formationIndex) || 0));
    this.unitClass = typeof unitClass === 'string' ? unitClass : '';
  }
}

export default SquadMemberComponent;
