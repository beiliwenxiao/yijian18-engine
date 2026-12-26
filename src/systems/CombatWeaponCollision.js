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

/**
 * CombatWeaponCollision - 近战武器挥砍碰撞检测与碰撞击退（B3-11 从 CombatSystem 抽出的武器碰撞层）。
 *
 * 覆盖：逐帧扫描近战武器挥砍轨迹命中目标、刀尖位置计算、碰撞击退与武器击中反馈（火花/音效/木桩打击感）。
 * 宿主状态仍归 CombatSystem：本类通过注入的 `combat` 引用读写其字段与既有方法，
 * CombatSystem 保留同名方法薄委托以兼容既有调用方。
 */
export class CombatWeaponCollision {
  /** @param {CombatSystem} combat 战斗系统宿主 */
  constructor(combat) {
    this.combat = combat;
  }

  /**
   * 检测武器碰撞并应用反作用力
   * @param {Array<Entity>} entities - 实体列表
   */
  checkWeaponCollisions(entities) {
    const combat = this.combat;
    if (!combat.weaponRenderer || !combat.enemyWeaponRenderer || !combat.playerEntity) return;
    
    const playerTransform = combat.playerEntity.getComponent('transform');
    if (!playerTransform) return;
    
    const currentTime = combat.now();
    
    // 检查玩家武器是否被禁用
    if (combat.weaponRenderer.disabled && combat.weaponRenderer.disabled.active) {
      if (currentTime < combat.weaponRenderer.disabled.endTime) {
        return;
      } else {
        combat.weaponRenderer.disabled.active = false;
      }
    }
    
    // 获取玩家武器速度
    const playerSpeed = combat.weaponRenderer.mouseMovement.speedKmh || 0;
    
    // 确定武器方向
    const weaponDirection = combat.weaponRenderer.currentMouseAngle;
    
    // 计算玩家武器的位置和范围
    const playerWeaponPos = combat.getWeaponTipPosition(
      playerTransform.position,
      weaponDirection,
      60
    );
    const playerWeaponRadius = 35;
    
    // 检查与所有敌人的碰撞
    for (const enemy of entities) {
      if (enemy.type !== 'enemy' || enemy.isDead || enemy.isDying) continue;
      
      const enemyTransform = enemy.getComponent('transform');
      if (!enemyTransform) continue;
      
      // 检查敌人武器是否被禁用
      const enemyDisabled = combat.enemyWeaponDisabled?.get(enemy.id);
      if (enemyDisabled && enemyDisabled.active && currentTime < enemyDisabled.endTime) {
        continue;
      } else if (enemyDisabled && enemyDisabled.active) {
        enemyDisabled.active = false;
      }
      
      // 检测敌人是否在攻击
      const enemyWeaponAnimation = combat.enemyWeaponRenderer.attackAnimations.get(enemy.id);
      const enemyIsAttacking = enemyWeaponAnimation && enemyWeaponAnimation.active;
      
      // 只有敌人在攻击时才检测武器碰撞
      if (!enemyIsAttacking) {
        continue;
      }
      
      // 检查碰撞冷却
      const lastCollisionTime = combat.weaponCollisionCooldowns.get(enemy.id) || 0;
      if (currentTime - lastCollisionTime < 500) {
        continue;
      }
      
      // 计算敌人武器位置
      const enemyWeaponAngle = enemyWeaponAnimation.angle;
      const enemyWeaponPos = combat.getWeaponTipPosition(
        enemyTransform.position,
        enemyWeaponAngle,
        50
      );
      const enemyWeaponRadius = 30;
      
      // 检测武器之间的碰撞
      const weaponDx = playerWeaponPos.x - enemyWeaponPos.x;
      const weaponDy = playerWeaponPos.y - enemyWeaponPos.y;
      const weaponDistance = Math.sqrt(weaponDx * weaponDx + weaponDy * weaponDy);
      
      if (weaponDistance < playerWeaponRadius + enemyWeaponRadius) {
        // 武器碰撞发生！
        combat.weaponCollisionCooldowns.set(enemy.id, currentTime);
        
        // 获取敌人武器速度
        let enemySpeed = 30;
        const templateId = enemy.templateId || '';
        if (templateId === 'wild_dog') {
          enemySpeed = 40;
        } else if (templateId === 'soldier' || templateId === 'bandit') {
          enemySpeed = 35;
        } else if (templateId === 'starving') {
          enemySpeed = 25;
        }
        
        // 计算伤害倍率：速度<3为随机0-5，速度3-100为50%-200%递进
        const calcDamageMultiplier = (speed) => {
          if (speed < 3) {
            return null; // 返回null表示使用随机0-5伤害
          }
          // 速度3-100，倍率50%-200%
          // 线性插值：3km/h -> 0.5, 100km/h -> 2.0
          const ratio = Math.min((speed - 3) / (100 - 3), 1);
          return 0.5 + ratio * 1.5;
        };
        
        const playerMultiplier = calcDamageMultiplier(playerSpeed);
        const enemyMultiplier = calcDamageMultiplier(enemySpeed);
        
        const knockbackDir = {
          x: weaponDx / weaponDistance,
          y: weaponDy / weaponDistance
        };
        
        // 比较速度，决定胜负
        if (playerSpeed > enemySpeed) {
          // 玩家胜出
          const stats = combat.playerEntity.getComponent('stats');
          const baseDamage = stats?.attack || 15;
          let finalDamage;
          let damageText;
          
          if (playerMultiplier === null) {
            finalDamage = combat._rngInt(0, 5);
            damageText = `${finalDamage}`;
          } else {
            finalDamage = Math.floor(baseDamage * playerMultiplier);
            damageText = `${Math.floor(playerMultiplier * 100)}%`;
          }
          
          combat.applyDamage(enemy, finalDamage, knockbackDir, `武器碰撞${damageText}`);
          
          // 禁用敌人武器3秒
          if (!combat.enemyWeaponDisabled) {
            combat.enemyWeaponDisabled = new Map();
          }
          combat.enemyWeaponDisabled.set(enemy.id, {
            active: true,
            endTime: currentTime + 3000
          });
          
          if (enemyWeaponAnimation) {
            enemyWeaponAnimation.active = false;
          }
          
          if (combat.floatingTextManager) {
            combat.floatingTextManager.addText(
              playerTransform.position.x,
              playerTransform.position.y - 80,
              `${playerSpeed.toFixed(1)}km/h 胜出！`,
              '#00ff00'
            );
            combat.floatingTextManager.addText(
              enemyTransform.position.x,
              enemyTransform.position.y - 80,
              `武器失效3秒`,
              '#ff4444'
            );
          }
          
        } else if (playerSpeed < enemySpeed) {
          // 敌人胜出
          const enemyStats = enemy.getComponent('stats');
          const baseDamage = enemyStats?.attack || 10;
          let finalDamage;
          let damageText;
          
          if (enemyMultiplier === null) {
            finalDamage = combat._rngInt(0, 5);
            damageText = `${finalDamage}`;
          } else {
            finalDamage = Math.floor(baseDamage * enemyMultiplier);
            damageText = `${Math.floor(enemyMultiplier * 100)}%`;
          }
          
          combat.applyDamage(combat.playerEntity, finalDamage, { x: -knockbackDir.x, y: -knockbackDir.y }, `武器碰撞${damageText}`);
          
          // 禁用玩家武器3秒
          combat.weaponRenderer.disabled = {
            active: true,
            endTime: currentTime + 3000
          };
          
          if (combat.floatingTextManager) {
            combat.floatingTextManager.addText(
              enemyTransform.position.x,
              enemyTransform.position.y - 80,
              `${enemySpeed}km/h 胜出！`,
              '#00ff00'
            );
            combat.floatingTextManager.addText(
              playerTransform.position.x,
              playerTransform.position.y - 80,
              `武器失效3秒`,
              '#ff4444'
            );
          }
          
        } else {
          // 速度相等：双方弹开，无伤害，但显示碰撞提示
          if (combat.floatingTextManager) {
            combat.floatingTextManager.addText(
              (playerTransform.position.x + enemyTransform.position.x) / 2,
              (playerTransform.position.y + enemyTransform.position.y) / 2 - 50,
              '势均力敌！',
              '#ffff00'
            );
          }
          
          // 显示碰撞提示（即使没有伤害）
          combat.showDamageNumber(playerTransform.position, 0, '武器碰撞[格挡]');
          combat.showDamageNumber(enemyTransform.position, 0, '武器碰撞[格挡]');
        }
        
        // 弹开双方
        combat.applyKnockbackToEntity(enemy, knockbackDir, 25);
        combat.applyKnockbackToEntity(combat.playerEntity, { x: -knockbackDir.x, y: -knockbackDir.y }, 15);
        
        // 创建碰撞火花特效
        combat.createWeaponClashEffect(
          (playerWeaponPos.x + enemyWeaponPos.x) / 2,
          (playerWeaponPos.y + enemyWeaponPos.y) / 2
        );
      }
    }
  }

  /**
   * 获取武器尖端位置
   * @param {Object} entityPos - 实体位置 {x, y}
   * @param {number} weaponAngle - 武器角度（弧度）
   * @param {number} weaponLength - 武器长度
   * @returns {Object} 武器尖端位置 {x, y}
   */
  getWeaponTipPosition(entityPos, weaponAngle, weaponLength) {
    const combat = this.combat;
    return {
      x: entityPos.x + Math.cos(weaponAngle) * weaponLength,
      y: entityPos.y + Math.sin(weaponAngle) * weaponLength
    };
  }

  /**
   * 应用击退效果到实体
   * @param {Entity} entity - 实体
   * @param {Object} direction - 击退方向 {x, y}（已归一化）
   * @param {number} strength - 击退强度
   */
  applyKnockbackToEntity(entity, direction, strength) {
    const combat = this.combat;
    const transform = entity.getComponent('transform');
    if (!transform) return;
    
    // 应用击退
    transform.position.x += direction.x * strength;
    transform.position.y += direction.y * strength;
  }
}
