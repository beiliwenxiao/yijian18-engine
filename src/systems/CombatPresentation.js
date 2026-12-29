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

import { Logger } from '../core/Logger.js';
import { RNG } from '../core/RNG.js';
import { setTimeoutFn } from '../core/Timers.js';

// 表现层随机：爆炸/碎片/飘血粒子（非玩法结算，非权威；结算随机走 CombatSystem.combatRng）
const fxRng = new RNG();

/**
 * CombatPresentation - 战斗表现层（B3-11 从 CombatSystem 抽出的渲染与视觉反馈）。
 *
 * 只负责绘制与视觉反馈：世界/屏幕渲染（技能指示器、Boss 预警、伤害数字、目标框、
 * 战场态势）、飘字生成与推进、粒子特效（爆炸/切割/武器碰撞/受击闪烁/受击动作）。
 * 玩法状态仍归 CombatSystem：本类通过构造注入的 `combat` 引用读写其既有字段
 * （camera / damageNumbers / skillRangeIndicators / attackTelegraphs / skillColorMap /
 * highlightConfig / largeBattle / skillEffects），CombatSystem 保留同名方法转发以兼容外部调用。
 */
export class CombatPresentation {
  /** @param {CombatSystem} combat */
  constructor(combat) {
    this.combat = combat;
  }

  /**
   * 渲染战斗系统UI
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  render(ctx) {
    const combat = this.combat;
    // 渲染大规模战斗态势UI
    if (combat.largeBattle && combat.largeBattle.active) {
      this.renderBattleSituation(ctx);
    }

    // 渲染目标高亮/目标框架UI - 已禁用（不再需要选中敌人）

    // 渲染伤害数字
    this.renderDamageNumbers(ctx);

    // Boss 攻击预警（telegraph）不在本 HUD 通道渲染：
    // 预警框是世界坐标图形，必须在已应用相机变换的世界通道绘制
    //（SceneRenderPipeline._renderWorldEffects），否则会画到屏幕外不可见。
  }

  /**
   * Boss 攻击预警渲染：windup 进行中的敌人脚下画攻击范围 2.5D 虚线框，
   * 框内泛红色（随前摇进度加深，逼近时红得刺眼）——直观传达「快打了，快出圈」。
   * 框体尺寸全程固定不收缩：玩家看到多大危险区，结算就是多大危险区。
   * @param {CanvasRenderingContext2D} ctx
   */
  renderAttackTelegraphs(ctx) {
    const combat = this.combat;
    if (combat.attackTelegraphs.size === 0) return;
    const now = combat.now();
    for (const [attackerId, telegraph] of combat.attackTelegraphs) {
      const elapsed = now - telegraph.startedAt;
      // 兜底清理：脱战/AI 停止驱动后残留的过期条目（正常结算由 performAttack 消费，
      // AI 驱动间隔远小于 2 倍前摇，超时未消费即视为孤儿）
      if (elapsed >= telegraph.windupMs * 2) {
        combat.attackTelegraphs.delete(attackerId);
        continue;
      }
      if (elapsed >= telegraph.windupMs) continue;
      const attackerTransform = telegraph.attackerRef?.getComponent?.('transform');
      const targetTransform = telegraph.targetRef?.getComponent?.('transform');
      if (!attackerTransform) continue;
      const remaining = 1 - elapsed / telegraph.windupMs;
      // 泛红填充：前摇越深红越浓（0.18 → 0.52，含 globalAlpha 合成后约 0.11~0.31），
      // 逼近结算时红得刺眼，边界与玩家技能指示器区分明显
      const indicator = {
        color: '#ff5555',
        skillName: `${telegraph.name || '攻击'}预警`,
        dashOffset: -now * 0.06,
        life: 1,
        fillColor: `rgba(255, 48, 48, ${(0.18 + 0.34 * (1 - remaining)).toFixed(3)})`
      };
      if (telegraph.shape === 'path' && targetTransform) {
        // 路径形（扑击/冲刺）：从攻击者朝目标方向展开矩形虚线框（全程固定长度）
        const dx = targetTransform.position.x - attackerTransform.position.x;
        const dy = targetTransform.position.y - attackerTransform.position.y;
        const distance = Math.hypot(dx, dy) || 1;
        const length = Math.max(telegraph.radius, telegraph.pathLength);
        this.renderPathIndicator(ctx, {
          type: 'path',
          startX: attackerTransform.position.x,
          startY: attackerTransform.position.y,
          endX: attackerTransform.position.x + (dx / distance) * length,
          endY: attackerTransform.position.y + (dy / distance) * length,
          pathWidth: telegraph.pathWidth,
          ...indicator
        }, Math.min(1, remaining + 0.3));
        continue;
      }
      if ((telegraph.shape === 'rect' || telegraph.shape === 'polygon') && telegraph.shapeData) {
        // 矩形/多边形（技能形状编辑）：以攻击者位置为落点中心的轴对齐形状
        this.renderShapeIndicator(ctx, {
          type: telegraph.shape,
          x: attackerTransform.position.x,
          y: attackerTransform.position.y,
          shapeData: telegraph.shapeData,
          radius: telegraph.radius,
          ...indicator
        }, Math.min(1, remaining + 0.3));
        continue;
      }
      // 圆形（默认）：攻击范围 2.5D 虚线椭圆（全程固定半径）
      this.renderCircleIndicator(ctx, {
        type: 'circle',
        x: attackerTransform.position.x,
        y: attackerTransform.position.y,
        radius: telegraph.radius,
        ...indicator
      }, Math.min(1, remaining + 0.3));
    }
  }

  /**
   * 渲染伤害数字
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderDamageNumbers(ctx) {
    const combat = this.combat;
    if (combat.damageNumbers.length === 0) return;

    const currentTime = combat.now();
    // 调试日志（每秒只输出一次）
    if (this._lastDamageNumberLog == null || currentTime - this._lastDamageNumberLog > 1000) {
      Logger.log(`[renderDamageNumbers] 正在渲染 ${combat.damageNumbers.length} 个伤害数字`);
      this._lastDamageNumberLog = currentTime;
    }

    ctx.save();

    for (const dn of combat.damageNumbers) {
      // 转换为屏幕坐标
      const screenPos = this.worldToScreen({ x: dn.x, y: dn.y });
      const isWeaponCollision = typeof dn.damageType === 'string'
        && dn.damageType.startsWith('武器碰撞');

      // 调试：武器碰撞可能持续多帧，坐标日志最多每秒输出一次。
      if (isWeaponCollision
        && (this._lastWeaponCollisionRenderLog == null
          || currentTime - this._lastWeaponCollisionRenderLog > 1000)) {
        Logger.log(`[renderDamageNumbers] 武器碰撞伤害 世界坐标:(${dn.x.toFixed(0)}, ${dn.y.toFixed(0)}) -> 屏幕坐标:(${screenPos.x.toFixed(0)}, ${screenPos.y.toFixed(0)})`);
        this._lastWeaponCollisionRenderLog = currentTime;
      }

      // 计算透明度（根据生命周期）
      const alpha = dn.life / dn.maxLife;

      // 计算缩放（开始时放大，然后缩小）
      const scale = alpha > 0.8 ? 1.0 + (1.0 - alpha) * 2 : 1.0;

      // 绘制数字
      ctx.globalAlpha = alpha;
      // 根据伤害类型选择颜色
      if (dn.isHeal) {
        ctx.fillStyle = '#00ff00'; // 治疗为绿色
      } else if (dn.damage === 0) {
        ctx.fillStyle = '#aaaaaa'; // 0伤害（格挡/Miss）为灰色
      } else if (isWeaponCollision) {
        ctx.fillStyle = '#ff6666'; // 武器碰撞为红色
      } else {
        ctx.fillStyle = '#ffff00'; // 普通伤害为黄色
      }
      ctx.strokeStyle = '#000000';
      ctx.font = `bold ${Math.floor(24 * scale)}px Arial`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;

      // 构建显示文本：如果有伤害类型，显示"类型 -数值"，否则只显示"-数值"
      let text;
      if (dn.isHeal) {
        text = `+${dn.damage}`;
      } else if (dn.damage === 0) {
        // 0伤害显示为格挡或Miss
        if (dn.damageType && dn.damageType.includes('格挡')) {
          text = '格挡';
        } else if (dn.damageType && dn.damageType.includes('碰撞')) {
          text = '碰撞';
        } else {
          text = 'Miss';
        }
      } else if (dn.damageType) {
        text = `${dn.damageType} -${dn.damage}`;
      } else {
        text = `-${dn.damage}`;
      }

      // 描边
      ctx.strokeText(text, screenPos.x, screenPos.y);
      // 填充
      ctx.fillText(text, screenPos.x, screenPos.y);
    }

    ctx.restore();
  }

  /**
   * 渲染目标高亮
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {Entity} target - 目标实体
   */
  renderTargetHighlight(ctx, target) {
    const combat = this.combat;
    const transform = target.getComponent('transform');
    if (!transform) return;

    // 转换为屏幕坐标
    const screenPos = this.worldToScreen(transform.position);

    // 绘制高亮圆圈
    ctx.save();
    ctx.strokeStyle = combat.highlightConfig.color;
    ctx.lineWidth = combat.highlightConfig.lineWidth;
    ctx.beginPath();
    ctx.arc(
      screenPos.x,
      screenPos.y,
      combat.highlightConfig.radius,
      0,
      Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 渲染目标框架UI
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {Entity} target - 目标实体
   */
  renderTargetFrame(ctx, target) {
    const stats = target.getComponent('stats');
    if (!stats) return;

    // 目标框架位置（屏幕右上角）
    const frameX = ctx.canvas.width - 250;
    const frameY = 20;
    const frameWidth = 230;
    const frameHeight = 80;

    // 绘制背景
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(frameX, frameY, frameWidth, frameHeight);

    // 绘制边框
    ctx.strokeStyle = '#ffff00';
    ctx.lineWidth = 2;
    ctx.strokeRect(frameX, frameY, frameWidth, frameHeight);

    // 绘制目标名称
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(target.name || 'Unknown', frameX + 10, frameY + 25);

    // 绘制等级
    ctx.fillStyle = '#aaaaaa';
    ctx.font = '14px Arial';
    ctx.fillText(`Lv.${target.level || 1}`, frameX + 10, frameY + 45);

    // 绘制生命值条
    const hpBarX = frameX + 10;
    const hpBarY = frameY + 55;
    const hpBarWidth = frameWidth - 20;
    const hpBarHeight = 15;

    // 生命值条背景
    ctx.fillStyle = '#333333';
    ctx.fillRect(hpBarX, hpBarY, hpBarWidth, hpBarHeight);

    // 生命值条
    const hpPercent = stats.hp / stats.maxHp;
    ctx.fillStyle = this.getHealthBarColor(hpPercent);
    ctx.fillRect(hpBarX, hpBarY, hpBarWidth * hpPercent, hpBarHeight);

    // 生命值文本
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(
      `${Math.ceil(stats.hp)} / ${stats.maxHp}`,
      hpBarX + hpBarWidth / 2,
      hpBarY + hpBarHeight - 3
    );

    ctx.restore();
  }

  /**
   * 获取生命值条颜色
   * @param {number} percent - 生命值百分比
   * @returns {string}
   */
  getHealthBarColor(percent) {
    if (percent > 0.5) {
      return '#00ff00'; // 绿色
    } else if (percent > 0.25) {
      return '#ffff00'; // 黄色
    } else {
      return '#ff0000'; // 红色
    }
  }

  /**
   * 创建爆炸特效
   * @param {Object} position - 位置 {x, y}
   */
  createExplosionEffect(position) {
    const combat = this.combat;
    if (!combat.skillEffects || !combat.skillEffects.particleSystem) return;

    const particleSystem = combat.skillEffects.particleSystem;

    // 爆炸粒子
    for (let i = 0; i < 30; i++) {
      const angle = (i / 30) * Math.PI * 2;
      const speed = 100 + fxRng.next() * 100;

      particleSystem.emit({
        position: { x: position.x, y: position.y },
        velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        life: 0.5 + fxRng.next() * 0.3,
        size: 4 + fxRng.next() * 4,
        color: fxRng.next() < 0.5 ? '#ff4444' : '#ffaa00',
        alpha: 1.0,
        gravity: 200
      });
    }

    // 中心闪光
    for (let i = 0; i < 10; i++) {
      particleSystem.emit({
        position: { x: position.x, y: position.y },
        velocity: { x: (fxRng.next() - 0.5) * 50, y: (fxRng.next() - 0.5) * 50 },
        life: 0.3,
        size: 8 + fxRng.next() * 8,
        color: '#ffffff',
        alpha: 1.0
      });
    }
  }

  /**
   * 创建切割特效
   * @param {Object} position - 位置 {x, y}
   */
  createSliceEffect(position) {
    const combat = this.combat;
    if (!combat.skillEffects || !combat.skillEffects.particleSystem) return;

    const particleSystem = combat.skillEffects.particleSystem;

    // 随机切割角度
    const sliceAngle = fxRng.next() * Math.PI * 2;

    // 创建2-3块碎片
    const numPieces = 2 + Math.floor(fxRng.next() * 2); // 2或3块

    for (let i = 0; i < numPieces; i++) {
      // 碎片飞出方向（垂直于切割线）
      const pieceAngle = sliceAngle + (i - numPieces / 2) * 0.5;
      const speed = 80 + fxRng.next() * 60;

      // 创建多个粒子组成一块碎片
      for (let j = 0; j < 8; j++) {
        const offsetAngle = pieceAngle + (fxRng.next() - 0.5) * 0.3;
        const offsetSpeed = speed + (fxRng.next() - 0.5) * 40;

        particleSystem.emit({
          position: {
            x: position.x + (fxRng.next() - 0.5) * 10,
            y: position.y + (fxRng.next() - 0.5) * 10
          },
          velocity: {
            x: Math.cos(offsetAngle) * offsetSpeed,
            y: Math.sin(offsetAngle) * offsetSpeed
          },
          life: 0.6 + fxRng.next() * 0.3,
          size: 5 + fxRng.next() * 5,
          color: '#ff4444',
          alpha: 1.0,
          gravity: 250,
          rotation: fxRng.next() * Math.PI * 2,
          rotationSpeed: (fxRng.next() - 0.5) * 10
        });
      }
    }

    // 血液飞溅效果
    for (let i = 0; i < 15; i++) {
      const angle = fxRng.next() * Math.PI * 2;
      const speed = 60 + fxRng.next() * 80;

      particleSystem.emit({
        position: { x: position.x, y: position.y },
        velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        life: 0.4 + fxRng.next() * 0.2,
        size: 2 + fxRng.next() * 3,
        color: '#aa0000',
        alpha: 0.8,
        gravity: 300
      });
    }
  }

  /**
   * 显示伤害数字
   * @param {Object} position - 位置 {x, y}
   * @param {number} damage - 伤害值
   * @param {string} damageType - 伤害类型（可选）
   */
  showDamageNumber(position, damage, damageType = null) {
    const combat = this.combat;
    const currentTime = combat.now();
    const shouldLog = this._lastDamageNumberCreateLog == null
      || currentTime - this._lastDamageNumberCreateLog > 1000;
    // 调试日志保留，但高频群战时最多每秒输出一组。
    if (shouldLog) {
      Logger.log(`[showDamageNumber] 位置: (${position?.x?.toFixed(0)}, ${position?.y?.toFixed(0)}), 伤害: ${damage}, 类型: ${damageType}`);
      this._lastDamageNumberCreateLog = currentTime;
    }

    // 武器碰撞的伤害数字显示在更高的位置，避免重叠
    const isWeaponCollision = typeof damageType === 'string'
      && damageType.startsWith('武器碰撞');
    const yOffset = isWeaponCollision ? -50 : -20;

    const damageNumber = {
      x: position.x,
      y: position.y + yOffset, // 从实体上方开始
      damage: damage,
      damageType: damageType, // 添加伤害类型
      life: 2.0, // 生命周期（秒）
      maxLife: 3.0,
      velocity: { x: (fxRng.next() - 0.5) * 20, y: -50 } // 向上飘动
    };

    combat.damageNumbers.push(damageNumber);
    if (shouldLog) Logger.log(`[showDamageNumber] damageNumbers数组长度: ${combat.damageNumbers.length}`);
  }

  /**
   * 更新伤害数字
   * @param {number} deltaTime - 帧间隔时间（秒）
   */
  updateDamageNumbers(deltaTime) {
    const damageNumbers = this.combat.damageNumbers;
    // 更新所有伤害数字
    for (let i = damageNumbers.length - 1; i >= 0; i--) {
      const dn = damageNumbers[i];

      // 更新位置
      dn.x += dn.velocity.x * deltaTime;
      dn.y += dn.velocity.y * deltaTime;

      // 减速
      dn.velocity.y += 100 * deltaTime; // 重力效果

      // 减少生命周期
      dn.life -= deltaTime;

      // 移除过期的伤害数字
      if (dn.life <= 0) {
        damageNumbers.splice(i, 1);
      }
    }
  }

  /**
   * 播放受击效果
   * @param {Entity} target - 目标
   */
  playHitEffect(target) {
    const sprite = target.getComponent('sprite');
    if (!sprite) return;

    // 简单的闪烁效果
    sprite.flash = true;
    sprite.flashTime = 0.2; // 闪烁持续时间

    setTimeoutFn(() => {
      if (sprite) {
        sprite.flash = false;
      }
    }, 200);
  }

  /**
   * 播放受击动作（hurt）。
   * 骨骼实体：由 PlayerSkeletonStateMapper / LPC 映射器读 entity._hurtAt 优先播 hurt 剪辑，
   *   本方法不直接 playClip（避免与状态映射器的连续状态打架）。
   * 序列帧实体：标准动作表有 hurt（旧表回退 hit）时直接播放，短暂后回归行走/待机。
   * @param {Entity} target - 受击实体
   */
  playHurtAnimation(target) {
    const sprite = target.getComponent?.('sprite');
    if (!sprite || sprite.isSkeleton === true) return;
    const animations = sprite.animations;
    if (!animations || typeof animations.has !== 'function') return;
    const name = animations.has('hurt') ? 'hurt' : animations.has('hit') ? 'hit' : '';
    if (!name) return;
    sprite.playAnimation(name, true);
    setTimeoutFn(() => {
      if (sprite.currentAnimation === name) {
        sprite.playAnimation(sprite.isWalking === true ? 'walk' : 'idle');
      }
    }, 220);
  }

  /**
   * 显示治疗数字
   * @param {Object} position - 位置 {x, y}
   * @param {number} amount - 治疗量
   */
  showHealNumber(position, amount) {
    const healNumber = {
      x: position.x,
      y: position.y - 20,
      damage: amount,
      life: 1.0,
      maxLife: 1.0,
      velocity: { x: (fxRng.next() - 0.5) * 20, y: -50 },
      isHeal: true // 标记为治疗数字
    };

    this.combat.damageNumbers.push(healNumber);
  }

  /**
   * 世界坐标转屏幕坐标
   * @param {Object} worldPos - 世界坐标 {x, y}
   * @returns {Object} 屏幕坐标 {x, y}
   */
  worldToScreen(worldPos) {
    const camera = this.combat.camera;
    if (!camera) {
      return { x: worldPos.x, y: worldPos.y };
    }

    const viewBounds = camera.getViewBounds();
    const zoom = Number(camera.zoom) > 0 ? Number(camera.zoom) : 1;
    return {
      x: (worldPos.x - viewBounds.left) * zoom,
      y: (worldPos.y - viewBounds.top) * zoom
    };
  }

  /**
   * 渲染战场态势UI
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   */
  renderBattleSituation(ctx) {
    const combat = this.combat;
    if (!combat.largeBattle || !combat.largeBattle.active) return;

    const situation = combat.getBattleSituation();
    if (!situation) return;

    // 战场态势面板位置（屏幕左上角）
    const panelX = 20;
    const panelY = 20;
    const panelWidth = 250;
    const panelHeight = 120;

    ctx.save();

    // 绘制背景
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(panelX, panelY, panelWidth, panelHeight);

    // 绘制边框
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

    // 绘制标题
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'left';
    ctx.fillText('战场态势', panelX + 10, panelY + 25);

    // 绘制单位数量
    ctx.font = '14px Arial';
    ctx.fillStyle = '#00ff00';
    ctx.fillText(`友军: ${situation.aliveAllies}`, panelX + 10, panelY + 50);

    ctx.fillStyle = '#ff0000';
    ctx.fillText(`敌军: ${situation.aliveEnemies}`, panelX + 130, panelY + 50);

    // 绘制士气条
    const moraleBarY = panelY + 65;
    const moraleBarHeight = 15;

    // 友军士气
    ctx.fillStyle = '#333333';
    ctx.fillRect(panelX + 10, moraleBarY, 100, moraleBarHeight);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(panelX + 10, moraleBarY, situation.allyMorale, moraleBarHeight);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('友军士气', panelX + 60, moraleBarY + 12);

    // 敌军士气
    ctx.fillStyle = '#333333';
    ctx.fillRect(panelX + 130, moraleBarY, 100, moraleBarHeight);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(panelX + 130, moraleBarY, situation.enemyMorale, moraleBarHeight);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('敌军士气', panelX + 180, moraleBarY + 12);

    // 绘制战场态势指示器
    const indicatorY = panelY + 95;
    const indicatorWidth = 200;
    const indicatorX = panelX + 25;

    // 背景
    ctx.fillStyle = '#333333';
    ctx.fillRect(indicatorX, indicatorY, indicatorWidth, 10);

    // 态势指示器（-1到1映射到0到200）
    const indicatorPos = indicatorX + (situation.situation + 1) * 100;
    ctx.fillStyle = situation.situation > 0 ? '#00ff00' : '#ff0000';
    ctx.beginPath();
    ctx.arc(indicatorPos, indicatorY + 5, 8, 0, Math.PI * 2);
    ctx.fill();

    // 中线
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(indicatorX + 100, indicatorY);
    ctx.lineTo(indicatorX + 100, indicatorY + 10);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * 创建武器碰撞火花特效
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   */
  createWeaponClashEffect(x, y) {
    const combat = this.combat;
    if (!combat.skillEffects || !combat.skillEffects.particleSystem) return;

    combat.skillEffects.particleSystem.emitBurst(
      {
        position: { x, y },
        velocity: { x: 0, y: 0 },
        life: 300,
        size: 5,
        color: '#ffff00',
        gravity: 0
      },
      20,
      {
        velocityRange: { min: 100, max: 180 },
        angleRange: { min: 0, max: Math.PI * 2 },
        sizeRange: { min: 3, max: 7 }
      }
    );
  }

  /**
   * 创建武器击中特效
   * @param {Object} position - 位置 {x, y}
   */
  createWeaponHitEffect(position) {
    const combat = this.combat;
    if (!combat.skillEffects || !combat.skillEffects.particleSystem) return;

    combat.skillEffects.particleSystem.emitBurst(
      {
        position: { ...position },
        velocity: { x: 0, y: 0 },
        life: 400,
        size: 4,
        color: '#ff8800',
        gravity: 50
      },
      12,
      {
        velocityRange: { min: 60, max: 120 },
        angleRange: { min: 0, max: Math.PI * 2 },
        sizeRange: { min: 3, max: 6 }
      }
    );
  }

  /**
   * 添加技能影响范围指示器
   * @param {Object} casterPos - 施法者位置 {x, y}
   * @param {Object} targetPos - 技能落点位置 {x, y}
   * @param {Object} skill - 技能数据
   */
  addSkillRangeIndicator(casterPos, targetPos, skill) {
    const combat = this.combat;
    const color = combat.skillColorMap[skill.effectType] || '#ffff00';

    // 治疗和打坐不显示范围
    if (skill.id === 'heal' || skill.id === 'meditation') return;

    // 寒冰指：线性路径 + 终点圆
    if (skill.id === 'ice_finger') {
      combat.skillRangeIndicators.push({
        type: 'path',
        startX: casterPos.x,
        startY: casterPos.y,
        endX: targetPos.x,
        endY: targetPos.y,
        pathWidth: 30,
        endRadius: 50,
        color: color,
        life: 2.0,
        maxLife: 2.0,
        dashOffset: 0,
        skillName: skill.name
      });
      return;
    }

    // 火焰掌：主AOE + 溅射范围
    if (skill.id === 'flame_palm') {
      combat.skillRangeIndicators.push({
        type: 'circle',
        x: targetPos.x,
        y: targetPos.y,
        radius: skill.aoeRadius || 150,
        color: color,
        life: 2.0,
        maxLife: 2.0,
        dashOffset: 0,
        skillName: skill.name
      });
      // 溅射范围（内圈）
      combat.skillRangeIndicators.push({
        type: 'circle',
        x: targetPos.x,
        y: targetPos.y,
        radius: 80,
        color: '#ffaa00',
        life: 2.0,
        maxLife: 2.0,
        dashOffset: 0,
        skillName: '溅射'
      });
      return;
    }

    // 其他AOE技能：圆形范围
    const aoeRadius = skill.aoeRadius || 150;
    combat.skillRangeIndicators.push({
      type: 'circle',
      x: targetPos.x,
      y: targetPos.y,
      radius: aoeRadius,
      color: color,
      life: 2.0,
      maxLife: 2.0,
      dashOffset: 0,
      skillName: skill.name
    });
  }

  /**
   * 更新技能范围指示器
   * @param {number} deltaTime - 帧间隔时间（秒）
   */
  updateSkillRangeIndicators(deltaTime) {
    const indicators = this.combat.skillRangeIndicators;
    for (let i = indicators.length - 1; i >= 0; i--) {
      const indicator = indicators[i];
      indicator.life -= deltaTime;
      // 虚线旋转动画
      indicator.dashOffset += deltaTime * 20;
      if (indicator.life <= 0) {
        indicators.splice(i, 1);
      }
    }
  }

  /**
   * 渲染技能影响范围指示器（在世界坐标系中调用）
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文（已应用相机变换）
   */
  renderSkillRangeIndicators(ctx) {
    const indicators = this.combat.skillRangeIndicators;
    if (indicators.length === 0) return;

    ctx.save();
    for (const indicator of indicators) {
      // 根据剩余生命计算透明度（最后0.5秒淡出）
      let alpha = 1.0;
      if (indicator.life < 0.5) {
        alpha = indicator.life / 0.5;
      }

      if (indicator.type === 'path') {
        // 线性路径指示器（寒冰指）
        this.renderPathIndicator(ctx, indicator, alpha);
      } else {
        // 圆形AOE指示器
        this.renderCircleIndicator(ctx, indicator, alpha);
      }
    }
    ctx.restore();
  }

  /**
   * 渲染矩形/多边形范围指示器（技能形状编辑产物；2.5D Y 压扁与圆形指示器同风格）
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} indicator - { type:'rect'|'polygon', x, y, shapeData, radius, color, skillName, fillColor, dashOffset }
   * @param {number} alpha
   */
  renderShapeIndicator(ctx, indicator, alpha) {
    const shapeData = indicator.shapeData || {};
    ctx.save();
    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = indicator.color;
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -indicator.dashOffset;

    // 2.5D：Y 方向压扁 0.5 模拟俯视透视（以中心为基准）
    const flattenY = value => indicator.y + value * 0.5;
    ctx.beginPath();
    if (indicator.type === 'rect') {
      const hw = Math.max(8, Number(shapeData.width) || 0) / 2;
      const hh = Math.max(8, Number(shapeData.height) || 0) / 2;
      ctx.moveTo(indicator.x - hw, flattenY(-hh));
      ctx.lineTo(indicator.x + hw, flattenY(-hh));
      ctx.lineTo(indicator.x + hw, flattenY(hh));
      ctx.lineTo(indicator.x - hw, flattenY(hh));
    } else {
      const points = Array.isArray(shapeData.points) ? shapeData.points : [];
      if (points.length < 3) { ctx.restore(); return; }
      points.forEach(([px, py], index) => {
        if (index === 0) ctx.moveTo(indicator.x + px, flattenY(py));
        else ctx.lineTo(indicator.x + px, flattenY(py));
      });
    }
    ctx.closePath();
    if (indicator.fillColor) {
      ctx.fillStyle = indicator.fillColor;
      ctx.fill();
    }
    ctx.stroke();

    // 技能名称（顶点外接半径上方）
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = indicator.color;
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(indicator.skillName, indicator.x, indicator.y - (indicator.radius || 40) * 0.5 - 8);
    ctx.restore();
  }

  /**
   * 渲染圆形范围指示器
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} indicator
   * @param {number} alpha
   */
  renderCircleIndicator(ctx, indicator, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = indicator.color;
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -indicator.dashOffset;

    // 2.5D椭圆（纵向压扁0.5，模拟俯视透视）
    ctx.beginPath();
    ctx.ellipse(indicator.x, indicator.y, indicator.radius, indicator.radius * 0.5, 0, 0, Math.PI * 2);
    // 内部泛色填充（可选）：攻击预警用，玩家技能指示器不传 fillColor 不受影响
    if (indicator.fillColor) {
      ctx.fillStyle = indicator.fillColor;
      ctx.fill();
    }
    ctx.stroke();

    // 技能名称
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = indicator.color;
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(indicator.skillName, indicator.x, indicator.y - indicator.radius * 0.5 - 8);
    ctx.restore();
  }

  /**
   * 渲染路径范围指示器（寒冰指）
   * @param {CanvasRenderingContext2D} ctx
   * @param {Object} indicator
   * @param {number} alpha
   */
  renderPathIndicator(ctx, indicator, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.5;
    ctx.strokeStyle = indicator.color;
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -indicator.dashOffset;

    // 计算路径方向
    const dx = indicator.endX - indicator.startX;
    const dy = indicator.endY - indicator.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1) { ctx.restore(); return; }

    // 2.5D法线：Y方向压扁0.5模拟俯视透视
    const nx = -dy / dist;
    const ny = dx / dist;
    const hw = indicator.pathWidth; // 半宽
    // 应用2.5D压扁到法线的Y分量
    const nx25d = nx;
    const ny25d = ny * 0.5;

    // 绘制路径矩形（2.5D虚线边框）
    ctx.beginPath();
    ctx.moveTo(indicator.startX + nx25d * hw, indicator.startY + ny25d * hw);
    ctx.lineTo(indicator.endX + nx25d * hw, indicator.endY + ny25d * hw);
    ctx.lineTo(indicator.endX - nx25d * hw, indicator.endY - ny25d * hw);
    ctx.lineTo(indicator.startX - nx25d * hw, indicator.startY - ny25d * hw);
    ctx.closePath();
    // 内部泛色填充（可选）：攻击预警用，玩家技能指示器不传 fillColor 不受影响
    if (indicator.fillColor) {
      ctx.fillStyle = indicator.fillColor;
      ctx.fill();
    }
    ctx.stroke();

    // 终点AOE椭圆（2.5D）
    ctx.beginPath();
    ctx.ellipse(indicator.endX, indicator.endY, indicator.endRadius, indicator.endRadius * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 技能名称
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = indicator.color;
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(indicator.skillName, indicator.endX, indicator.endY - indicator.endRadius * 0.5 - 8);
    ctx.restore();
  }
}

export default CombatPresentation;
