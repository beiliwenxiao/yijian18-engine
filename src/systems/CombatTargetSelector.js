/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { Logger } from '../core/Logger.js';

/**
 * CombatTargetSelector - 目标选择与查询（B3-11 从 CombatSystem 抽出的目标选择层）。
 *
 * 覆盖：点选目标、位置敌搜索与最近敌自动锁定、目标清理与查询、距离/射程判定、存活状态查询。
 * 目标选中状态（selectedTarget 等）仍归 CombatSystem：本类通过注入的 `combat` 引用读写其字段与既有方法，
 * 方法间互调经 `combat` 走回 CombatSystem（保留外部 spy 语义），
 * CombatSystem 保留同名方法薄委托以兼容既有调用方与测试。
 */
export class CombatTargetSelector {
  /** @param {CombatSystem} combat 战斗系统宿主 */
  constructor(combat) {
    this.combat = combat;
  }

  /**
   * 处理目标选择
   * @param {Array<Entity>} entities - 实体列表
   */
  handleTargetSelection(entities) {
    const combat = this.combat;
    if (!combat.inputManager || !combat.playerEntity) return;
    
    // 检测鼠标点击（左键）
    if (combat.inputManager.isMouseClicked() && combat.inputManager.getMouseButton() === 0) {
      const clickPos = combat.inputManager.getMouseWorldPosition();
      
      // 查找点击位置的敌人
      const clickedEnemy = combat.findEnemyAtPosition(clickPos, entities);
      
      if (clickedEnemy) {
        // 选中敌人
        combat.selectTarget(clickedEnemy);
        Logger.log(`CombatSystem: Selected target: ${clickedEnemy.name || clickedEnemy.id}`);
      } else {
        // 点击空白处，取消选中
        // 注意：这里不取消选中，因为点击空白处可能是移动指令
        // 只有在点击到其他敌人或按ESC时才取消选中
      }
    }
    
    // 按ESC取消选中
    if (combat.inputManager.isKeyPressed('escape')) {
      combat.clearTarget();
    }
    
    // 检查当前目标是否仍然有效
    if (combat.selectedTarget) {
      const stats = combat.selectedTarget.getComponent('stats');
      if (!stats || stats.hp <= 0) {
        // 目标已死亡，清除选中
        combat.clearTarget();
      }
    }
  }

  /**
   * 查找指定位置的敌人
   * 命中判定：脚点 30px 容差，或点击落在精灵盒内（脚点向上一个身高、水平 ±半宽，
   * 外扩 30px 容差）——大体型敌人（狼王等）点身体也能命中。用于左键攻击门控、
   * 目标选择与武器投掷的统一"点中敌人"语义。
   * @param {Object} position - 位置 {x, y}
   * @param {Array<Entity>} entities - 实体列表
   * @returns {Entity|null}
   */
  findEnemyAtPosition(position, entities) {
    const combat = this.combat;
    // 点击检测半径
    const clickRadius = 30;

    // 查找所有敌人
    const enemies = entities.filter(e => e.type === 'enemy'
      && e.faction !== 'friendly' && e.faction !== 'ally');

    // 查找最近的敌人
    let closestEnemy = null;
    let closestDistance = Infinity;

    for (const enemy of enemies) {
      const transform = enemy.getComponent('transform');
      if (!transform) {
        console.warn(`Enemy ${enemy.id} has no transform component`);
        continue;
      }

      // 计算距离（transform.position 为脚点）
      const dx = transform.position.x - position.x;
      const dy = transform.position.y - position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);

      let hit = distance <= clickRadius;
      if (!hit) {
        const sprite = enemy.getComponent?.('sprite');
        const halfWidth = (Number(sprite?.width) || 0) / 2;
        const height = Number(sprite?.height) || 0;
        if (halfWidth > 0 && height > 0) {
          hit = Math.abs(dx) <= halfWidth + clickRadius
            && dy >= -clickRadius
            && dy <= height + clickRadius;
        }
      }

      // 如果命中且更近
      if (hit && distance < closestDistance) {
        closestDistance = distance;
        closestEnemy = enemy;
      }
    }

    return closestEnemy;
  }

  /**
   * 选中目标
   * @param {Entity} target - 目标实体
   */
  selectTarget(target) {
    const __combat = this.combat;
    // 清除之前的目标
    if (__combat.selectedTarget) {
      const oldCombat = __combat.playerEntity.getComponent('combat');
      if (oldCombat) {
        oldCombat.clearTarget();
      }
    }
    
    // 设置新目标
    __combat.selectedTarget = target;
    
    // 更新玩家的战斗组件
    const combat = __combat.playerEntity.getComponent('combat');
    if (combat) {
      combat.setTarget(target);
    }
  }

  /**
   * 清除目标
   */
  clearTarget() {
    const __combat = this.combat;
    if (__combat.selectedTarget) {
      Logger.log('CombatSystem: Target cleared');
    }
    
    __combat.selectedTarget = null;
    
    // 清除玩家的战斗组件目标
    if (__combat.playerEntity) {
      const combat = __combat.playerEntity.getComponent('combat');
      if (combat) {
        combat.clearTarget();
      }
    }
  }

  /**
   * 获取当前选中的目标
   * @returns {Entity|null}
   */
  getSelectedTarget() {
    const combat = this.combat;
    return combat.selectedTarget;
  }

  /**
   * 自动选中最近的敌人
   * @param {Array<Entity>} entities - 实体列表
   */
  autoSelectNearestEnemy(entities) {
    const combat = this.combat;
    if (!combat.playerEntity) return;
    
    // 如果已经有目标
    if (combat.selectedTarget) {
      const stats = combat.selectedTarget.getComponent('stats');
      // 只有当目标死亡时才清除选中
      if (!stats || stats.hp <= 0 || combat.selectedTarget.isDead) {
        combat.clearTarget();
      } else {
        // 目标还活着，保持选中状态
        return;
      }
    }
    
    // 没有目标时，自动选中最近的敌人
    const playerTransform = combat.playerEntity.getComponent('transform');
    if (!playerTransform) return;
    
    // 查找最近的敌人
    const enemies = entities.filter(e => e.type === 'enemy' && !e.isDead
      && e.faction !== 'friendly' && e.faction !== 'ally');
    if (enemies.length === 0) return;
    
    let nearestEnemy = null;
    let nearestDistance = 200; // 自动选中范围：200像素
    
    for (const enemy of enemies) {
      const enemyTransform = enemy.getComponent('transform');
      const enemyStats = enemy.getComponent('stats');
      
      if (!enemyTransform || !enemyStats || enemyStats.hp <= 0) continue;
      
      const dx = enemyTransform.position.x - playerTransform.position.x;
      const dy = enemyTransform.position.y - playerTransform.position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestEnemy = enemy;
      }
    }
    
    // 如果找到了最近的敌人，自动选中
    if (nearestEnemy) {
      combat.selectTarget(nearestEnemy);
    }
  }

  /**
   * 检查是否在攻击范围内
   * @param {Entity} attacker - 攻击者
   * @param {Entity} target - 目标
   * @param {number} range - 攻击范围
   * @returns {boolean}
   */
  isInRange(attacker, target, range) {
    const combat = this.combat;
    const attackerTransform = attacker.getComponent('transform');
    const targetTransform = target.getComponent('transform');
    
    if (!attackerTransform || !targetTransform) return false;
    
    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dy = targetTransform.position.y - attackerTransform.position.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    
    return distance <= range;
  }

  /**
   * 检查目标是否死亡
   * @param {Entity} target - 目标实体
   * @returns {boolean}
   */
  isTargetDead(target) {
    const combat = this.combat;
    if (!target) return true;
    const stats = target.getComponent('stats');
    return !stats || stats.hp <= 0 || target.isDead;
  }

  /**
   * 查找最近的敌人
   * @param {Entity} unit - 单位
   * @param {Array<Entity>} enemies - 敌军列表
   * @returns {Entity|null}
   */
  findNearestEnemy(unit, enemies) {
    const combat = this.combat;
    const unitTransform = unit.getComponent('transform');
    if (!unitTransform) return null;

    let nearestEnemy = null;
    let nearestDistance = Infinity;

    for (const enemy of enemies) {
      // 跳过死亡敌人
      if (enemy.isDead || enemy.isDying) continue;
      // 伏兵不进入新目标池（伤害合法性仍由 isHostileTarget 处理）
      if (enemy.getComponent?.('commandState')?.stance === 'ambush') continue;

      const enemyStats = enemy.getComponent('stats');
      if (!enemyStats || enemyStats.hp <= 0) continue;

      const enemyTransform = enemy.getComponent('transform');
      if (!enemyTransform) continue;

      const dx = enemyTransform.position.x - unitTransform.position.x;
      const dy = enemyTransform.position.y - unitTransform.position.y;
      const distance = Math.sqrt(dx * dx + dy * dy);

      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestEnemy = enemy;
      }
    }

    return nearestEnemy;
  }
}
