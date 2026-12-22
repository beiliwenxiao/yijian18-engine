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

/**
 * FormationHud - 军阵状态 HUD 与减员动画（模块 16 阶段 3）
 *
 * - 状态徽章：按有效编制层级展示（部 1000 / 曲 500 / 百人 100 / 5×5 / 4×4 / 什 3×3+1），
 *   显示「层级 存活/容量」与共享 HP 池血条；阵营色区分敌我（敌红/友绿），只画视野内。
 * - 减员动画：收到 FormationCombatSystem 的阵亡事件时，在阵亡成员世界坐标处画扩散环 +
 *   聚合飘字「阵亡 -N」并淡出（纯 Canvas 2D，零 DOM，动画列表上限截断）。
 * - 性能：编制池扫描 120ms 节流（10Hz 足够 UI 读取），逐帧只画缓存的徽章与少量动画。
 */
import {
  getFormationPoolMembers,
  computeFormationPoolHp,
  resolveBlockFormationSpec,
  isFormationBroken,
  getFormationBreakRatio
} from '../systems/FormationPool.js';
import { NPC_BU_SIZE, NPC_QU_SIZE, NPC_BIG_SQUAD_SIZE } from '../systems/NpcSquadSystem.js';
import { isHostileTarget } from '../core/FactionRules.js';

const TIER_LABELS = Object.freeze({
  bu: '部',
  qu: '曲',
  big: '百人',
  '5x5': '5×5',
  '4x4': '4×4',
  '3x3+1': '什',
  '3x3': '3×3'
});

const POOL_SCAN_INTERVAL_MS = 120;
const MAX_BADGES = 18;
const MAX_ANIMATIONS = 24;

export class FormationHud {
  constructor(scene) {
    this.scene = scene;
    this._pools = [];
    this._poolScanAt = 0;
    this._animations = [];
    this._playerEntity = null;
    /** @type {Array<{entity:Object}>} 120ms 节流收集的旗手（身上小旗绘制） */
    this._flagBearers = [];
  }

  /** FormationCombatSystem 回调：军阵受击/减员事件 → 减员动画。 */
  notifyFormationDamage(info) {
    if (!info) return;
    const killedCount = Math.max(0, Math.floor(Number(info.killedCount) || 0));
    if (killedCount <= 0) return;
    const killedPositions = Array.isArray(info.killedPositions) ? info.killedPositions.slice(0, 8) : [];
    this._animations.push({
      kind: 'attrition',
      x: Number(info.x) || 0,
      y: Number(info.y) || 0,
      killedCount,
      killedPositions,
      startedAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      duration: 760
    });
    if (this._animations.length > MAX_ANIMATIONS) {
      this._animations.splice(0, this._animations.length - MAX_ANIMATIONS);
    }
  }

  /** FormationCombatSystem 回调：陷阵破阵 / 旗手阵亡事件 → 碎裂环 + 飘字。 */
  notifyFormationBreak(info) {
    if (!info) return;
    this._animations.push({
      kind: 'break',
      x: Number(info.x) || 0,
      y: Number(info.y) || 0,
      killedCount: 0,
      killedPositions: [],
      label: info.flagBearerKilled === true ? '旗倒' : '阵破',
      startedAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      duration: 900
    });
    if (this._animations.length > MAX_ANIMATIONS) {
      this._animations.splice(0, this._animations.length - MAX_ANIMATIONS);
    }
  }

  _now() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  /** 扫描当前有效编制池（120ms 节流；层级满编优先，残块落到方阵块）。 */
  _collectPools(now) {
    if (now - this._poolScanAt < POOL_SCAN_INTERVAL_MS) return;
    this._poolScanAt = now;
    const pools = this._pools;
    pools.length = 0;
    const flags = this._flagBearers;
    flags.length = 0;
    const system = this.scene?.npcSquadSystem;
    if (!system) return;
    for (const squad of system.squads?.() || []) {
      if ((Number(squad?.aliveCount) || 0) <= 0) continue;
      const flagBearer = squad.flagBearer;
      if (flagBearer && squad.flagBearerKilled !== true && flagBearer.isDead !== true && flagBearer.isDying !== true) {
        flags.push({ entity: flagBearer });
      }
    }
    const pushSquad = squad => {
      const aliveCount = Number(squad?.aliveCount) || 0;
      if (aliveCount < 5) return;
      const spec = resolveBlockFormationSpec(aliveCount);
      pools.push({
        kind: 'squad',
        tier: spec.tier,
        capacity: spec.capacity,
        aliveCount,
        node: squad
      });
    };
    for (const bu of system.buGroups()) {
      if (!(bu.memberCount > 0)) continue;
      if (bu.memberCount === NPC_BU_SIZE) {
        pools.push({ kind: 'bu', tier: 'bu', capacity: NPC_BU_SIZE, aliveCount: bu.memberCount, node: bu });
        continue;
      }
      for (const qu of bu.qus) {
        if (!(qu.memberCount > 0)) continue;
        if (qu.memberCount === NPC_QU_SIZE) {
          pools.push({ kind: 'qu', tier: 'qu', capacity: NPC_QU_SIZE, aliveCount: qu.memberCount, node: qu });
          continue;
        }
        for (const big of qu.bigs) {
          if (!(big.memberCount > 0)) continue;
          if (big.memberCount === NPC_BIG_SQUAD_SIZE) {
            pools.push({ kind: 'big', tier: 'big', capacity: NPC_BIG_SQUAD_SIZE, aliveCount: big.memberCount, node: big });
            continue;
          }
          for (let index = 0; index < big.alive.length; index += 1) pushSquad(big.alive[index]);
        }
      }
    }
    // 10Hz 扫描时缓存 HP 池读数/阵营色/阵破状态，逐帧渲染零池遍历
    const wallNow = Date.now();
    for (let index = 0; index < pools.length; index += 1) {
      const pool = pools[index];
      pool.members = getFormationPoolMembers(pool);
      pool.hp = computeFormationPoolHp(pool.members);
      pool.color = this._relationColor(pool);
      pool.broken = isFormationBroken(pool.node, wallNow);
      pool.breakRatio = pool.broken ? 1 : getFormationBreakRatio(pool.node, wallNow);
    }
  }

  _relationColor(pool) {
    const members = pool.members || getFormationPoolMembers(pool);
    let rep = null;
    for (let index = 0; index < members.length; index += 1) {
      const candidate = members[index];
      if (candidate && candidate.isDead !== true && candidate.isDying !== true) {
        rep = candidate;
        break;
      }
    }
    const player = this.scene?.playerEntity || null;
    if (player && rep && isHostileTarget(player, rep)) return '#e2543f';
    if (rep && (rep.faction === 'ally' || rep.faction === 'friendly' || rep.type === 'player')) return '#55c86a';
    return '#e2543f';
  }

  _drawPoolBadge(ctx, pool, camera, width, height) {
    const node = pool.node;
    if (!node?.center) return;
    const screen = camera.worldToScreen(node.center.x, node.center.y);
    if (!screen) return;
    if (screen.x < -90 || screen.x > width + 90 || screen.y < -40 || screen.y > height + 90) return;
    const poolHp = pool.hp;
    if (!poolHp || !(poolHp.maxHp > 0)) return;
    const broken = pool.broken === true;
    const baseLabel = `${TIER_LABELS[pool.tier] || pool.tier} ${poolHp.aliveCount}/${pool.capacity}`;
    const label = broken ? `${baseLabel} · 阵破` : baseLabel;
    const barWidth = 64;
    const barHeight = 6;
    const x = Math.round(screen.x - barWidth / 2);
    const y = Math.round(screen.y - 46);
    const color = broken ? '#ffb347' : (pool.color || '#e2543f');
    const breakRatio = broken ? 1 : Math.max(0, Math.min(1, Number(pool.breakRatio) || 0));
    const showBreakBar = broken || breakRatio > 0;
    const boardWidth = broken ? 88 : 68;
    const boardHeight = showBreakBar ? 33 : 27;

    ctx.save();
    // 底板
    ctx.fillStyle = 'rgba(12, 10, 8, 0.72)';
    this._roundRect(ctx, x + barWidth / 2 - boardWidth / 2, y - 15, boardWidth, boardHeight, 3);
    ctx.fill();
    ctx.strokeStyle = broken ? 'rgba(255, 179, 71, 0.85)' : 'rgba(201, 162, 39, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // 文本
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(label, x + barWidth / 2, y - 5);
    // 共享 HP 池血条
    const ratio = Math.max(0, Math.min(1, poolHp.ratio));
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x, y + 4, barWidth, barHeight);
    ctx.fillStyle = ratio > 0.5 ? '#55c86a' : ratio > 0.25 ? '#ffc02d' : '#ff5a3c';
    ctx.fillRect(x, y + 4, Math.max(1, Math.round(barWidth * ratio)), barHeight);
    // 破阵进度条（陷阵）：金色累积，满值转为阵破标识
    if (showBreakBar) {
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x, y + 12, barWidth, 3);
      ctx.fillStyle = broken ? '#ff8a2b' : '#ffd166';
      ctx.fillRect(x, y + 12, Math.max(1, Math.round(barWidth * breakRatio)), 3);
    }
    ctx.restore();
  }

  _drawAnimations(ctx, camera, now) {
    const animations = this._animations;
    for (let index = animations.length - 1; index >= 0; index -= 1) {
      const anim = animations[index];
      const elapsed = now - anim.startedAt;
      if (elapsed >= anim.duration) {
        animations.splice(index, 1);
        continue;
      }
      const progress = Math.max(0, Math.min(1, elapsed / anim.duration));
      const alpha = 1 - progress;
      const screen = camera.worldToScreen(anim.x, anim.y);
      if (!screen) continue;
      const isBreak = anim.kind === 'break';
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      if (isBreak) {
        // 陷阵破阵：双层金色碎裂环 + 「阵破」飘字
        ctx.strokeStyle = '#ffb347';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y - 20, 10 + progress * 34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y - 20, 4 + progress * 22, 0, Math.PI * 2);
        ctx.stroke();
        const rise = progress * 26;
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillStyle = '#ffb347';
        const text = anim.label || '阵破';
        ctx.strokeText(text, screen.x, screen.y - 40 - rise);
        ctx.fillText(text, screen.x, screen.y - 40 - rise);
        ctx.restore();
        continue;
      }
      // 扩散环
      ctx.strokeStyle = '#ff5a3c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y - 18, 6 + progress * 20, 0, Math.PI * 2);
      ctx.stroke();
      // 阵亡成员位置的小爆点
      for (let k = 0; k < anim.killedPositions.length; k += 1) {
        const pos = anim.killedPositions[k];
        const memberScreen = camera.worldToScreen(pos.x, pos.y);
        if (!memberScreen) continue;
        const radius = 3 + progress * 9;
        ctx.strokeStyle = 'rgba(255, 140, 90, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(memberScreen.x, memberScreen.y - 14, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 聚合飘字「阵亡 -N」
      const rise = progress * 26;
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillStyle = '#ff7a5c';
      const text = `阵亡 -${anim.killedCount}`;
      ctx.strokeText(text, screen.x, screen.y - 30 - rise);
      ctx.fillText(text, screen.x, screen.y - 30 - rise);
      ctx.restore();
    }
  }

  render(ctx) {
    const scene = this.scene;
    if (!scene) return;
    const camera = scene.camera || scene.context?.camera?.instance || null;
    if (!camera?.worldToScreen) return;
    const now = this._now();
    this._collectPools(now);
    const width = Number(scene.logicalWidth) || 1280;
    const height = Number(scene.logicalHeight) || 720;
    const pools = this._pools;
    const drawn = Math.min(pools.length, MAX_BADGES);
    for (let index = 0; index < drawn; index += 1) {
      this._drawPoolBadge(ctx, pools[index], camera, width, height);
    }
    this._drawFlagBearers(ctx, camera, width, height);
    if (this._animations.length > 0) this._drawAnimations(ctx, camera, now);
  }

  /** 旗手身上小旗标志（模块 17）：只画视野内旗手，属表现层负担极轻。 */
  _drawFlagBearers(ctx, camera, width, height) {
    const flags = this._flagBearers;
    if (!flags || flags.length === 0) return;
    for (let index = 0; index < flags.length; index += 1) {
      const entity = flags[index]?.entity;
      const pos = entity?.getComponent?.('transform')?.position;
      if (!pos) continue;
      const screen = camera.worldToScreen(pos.x, pos.y);
      if (!screen) continue;
      if (screen.x < -24 || screen.x > width + 24 || screen.y < -40 || screen.y > height + 40) continue;
      const hostile = entity.factionId !== (this.scene?.playerEntity?.factionId || 'yellow_turban')
        && !(entity.faction === 'ally' || entity.faction === 'friendly');
      const color = hostile ? '#e2543f' : '#55c86a';
      const x = Math.round(screen.x);
      const top = Math.round(screen.y - 30);
      ctx.save();
      ctx.strokeStyle = 'rgba(24, 18, 12, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + 16);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x + 1, top);
      ctx.lineTo(x + 13, top + 4);
      ctx.lineTo(x + 1, top + 9);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  _roundRect(ctx, x, y, w, h, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }
}

export default FormationHud;
