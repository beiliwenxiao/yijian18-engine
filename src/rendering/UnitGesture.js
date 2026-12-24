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
 * UnitGesture.js - 静态立绘单位的短时动作（挥拳 / 握拳挥舞）
 *
 * S02 村民/黄巾信众/士兵均使用 isStatic 单图精灵（无骨骼剪辑，playAnimation
 * 不生效）。本模块在实体渲染阶段叠加程序化动作：
 *   - 业务方调用 playUnitGesture(entity, 'fist'|'cheer', durationMs) 在实体上
 *     写瞬时状态 entity.unitGesture（仅内存，不入档）；
 *   - EntityRenderer2D 只对挂有 unitGesture 的实体做一次查表（其余实体零开销），
 *     轻量弹跳/摇摆 + 像素描边风格举拳手臂；
 *   - 到期由 resolveUnitGesture 惰性清理（不依赖定时器）。
 */

const GESTURE_KINDS = new Set(['fist', 'cheer']);
const DEFAULT_DURATION_MS = 2400;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * 让单位做一段短时动作（重复调用覆盖为最新动作）。
 * @param {Object} entity
 * @param {'fist'|'cheer'} kind - fist=挥拳（招募入列），cheer=握拳挥舞（胜利欢呼）
 * @param {number} [durationMs]
 * @param {number} [startedAt] - 起始时间戳（毫秒；批量同步动作用）
 * @returns {{kind:string, startedAt:number, durationMs:number}|null}
 */
export function playUnitGesture(entity, kind, durationMs = DEFAULT_DURATION_MS, startedAt) {
  if (!entity) return null;
  const normalizedKind = GESTURE_KINDS.has(kind) ? kind : 'cheer';
  const duration = Math.max(200, Number(durationMs) || DEFAULT_DURATION_MS);
  const start = Number.isFinite(Number(startedAt)) ? Number(startedAt) : nowMs();
  entity.unitGesture = { kind: normalizedKind, startedAt: start, durationMs: duration };
  return entity.unitGesture;
}

/**
 * 取实体当前生效的动作（过期即清理并返回 null）。
 * @param {Object} entity
 * @param {number} [time] - 当前时间戳（毫秒；不传时仅在有动作时才取时钟）
 * @returns {{kind:string, elapsed:number, durationMs:number, progress:number}|null}
 */
export function resolveUnitGesture(entity, time) {
  const state = entity?.unitGesture;
  if (!state) return null;
  const startedAt = Number(state.startedAt);
  const durationMs = Number(state.durationMs);
  if (!Number.isFinite(startedAt) || !Number.isFinite(durationMs) || durationMs <= 0) return null;
  const current = time === undefined ? nowMs() : Number(time);
  const elapsed = current - startedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;
  if (elapsed >= durationMs) {
    if (entity.unitGesture === state) entity.unitGesture = null;
    return null;
  }
  return {
    kind: GESTURE_KINDS.has(state.kind) ? state.kind : 'cheer',
    elapsed,
    durationMs,
    progress: elapsed / durationMs
  };
}

/**
 * 动作对应的身体位姿偏移（脚底锚定）。
 * @param {{kind:string, progress:number}|null} gesture
 * @param {number} height - 精灵高度（像素）
 * @returns {{hop:number, shiftX:number, tilt:number}}
 */
export function resolveUnitGesturePose(gesture, height = 48) {
  const h = Math.max(12, Number(height) || 48);
  const p = Math.max(0, Math.min(1, Number(gesture?.progress) || 0));
  const kind = gesture?.kind === 'fist' ? 'fist' : 'cheer';
  const cycles = kind === 'fist' ? 4 : 6;
  const envelope = Math.min(1, p * 6, (1 - p) * 5);
  const hop = Math.abs(Math.sin(p * Math.PI * cycles)) * h * 0.085 * envelope;
  const sway = Math.sin(p * Math.PI * 2 * (kind === 'fist' ? 2 : 3));
  return {
    hop,
    shiftX: kind === 'fist' ? 0 : sway * h * 0.03 * envelope,
    tilt: (kind === 'fist' ? sway : -sway) * 0.035 * envelope
  };
}

function hashSeed(entityId) {
  const text = String(entityId ?? '');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * 绘制举拳手臂叠加层（脚底锚定坐标系：x=脚底中心，y=脚底）。
 * 左/右臂与挥舞相位按实体 id 派生，成群时自然错落。
 * @param {CanvasRenderingContext2D} ctx
 * @param {{kind:string, progress:number}|null} gesture
 * @param {{x:number, y:number, width?:number, height?:number, entityId?:string}} metrics
 * @returns {boolean} 是否绘制
 */
export function renderUnitGesture(ctx, gesture, {
  x = 0, y = 0, width = 40, height = 52, entityId = ''
} = {}) {
  if (!ctx || !gesture) return false;
  const w = Math.max(12, Number(width) || 40);
  const h = Math.max(12, Number(height) || 52);
  const p = Math.max(0, Math.min(1, Number(gesture.progress) || 0));
  const envelope = Math.min(1, p * 6, (1 - p) * 5);
  if (envelope <= 0) return false;
  const kind = gesture.kind === 'fist' ? 'fist' : 'cheer';
  const seed = hashSeed(entityId);
  const side = (seed & 1) === 0 ? 1 : -1;
  const cycles = kind === 'fist' ? 4 : 3;
  const phase = ((seed % 100) / 100 - 0.5) * 0.5;
  const wave = Math.sin(p * Math.PI * 2 * cycles + phase);

  const shoulderX = x + side * w * 0.26;
  const shoulderY = y - h * 0.60;
  const upperLen = h * 0.26;
  const foreLen = h * 0.22;
  // 上臂外展角：手臂始终举过肩，随节拍向内/外摆动
  const spread = kind === 'fist'
    ? 0.28 + 0.10 * (0.5 + 0.5 * wave)
    : 0.32 + 0.16 * (0.5 + 0.5 * wave);
  const upperAngle = side * spread;
  const elbowX = shoulderX + Math.sin(upperAngle) * upperLen;
  const elbowY = shoulderY - Math.cos(upperAngle) * upperLen;
  // 前臂内收角：拳头在头顶左右挥舞（cheer）或上下挥拳（fist）
  const bend = kind === 'fist'
    ? 0.30 + 0.35 * (0.5 + 0.5 * wave)
    : 0.55 + 0.50 * (0.5 + 0.5 * Math.sin(p * Math.PI * 2 * cycles + phase));
  const foreAngle = upperAngle - side * bend;
  const fistX = elbowX + Math.sin(foreAngle) * foreLen;
  const fistY = elbowY - Math.cos(foreAngle) * foreLen;

  const armWidth = Math.max(2.3, h * 0.075);
  const fistRadius = Math.max(2.4, h * 0.07);

  ctx.save();
  ctx.globalAlpha *= envelope;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 上臂（黄巾袖）
  ctx.strokeStyle = '#332617';
  ctx.lineWidth = armWidth + 1.6;
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY);
  ctx.lineTo(elbowX, elbowY);
  ctx.stroke();
  ctx.strokeStyle = '#d6aa35';
  ctx.lineWidth = armWidth;
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY);
  ctx.lineTo(elbowX, elbowY);
  ctx.stroke();

  // 前臂（肤色）
  ctx.strokeStyle = '#332617';
  ctx.lineWidth = armWidth + 1.2;
  ctx.beginPath();
  ctx.moveTo(elbowX, elbowY);
  ctx.lineTo(fistX, fistY);
  ctx.stroke();
  ctx.strokeStyle = '#e7b98a';
  ctx.lineWidth = Math.max(1.8, armWidth - 0.6);
  ctx.beginPath();
  ctx.moveTo(elbowX, elbowY);
  ctx.lineTo(fistX, fistY);
  ctx.stroke();

  // 握拳：描边圆 + 肤色填充 + 拳面高光
  ctx.fillStyle = '#332617';
  ctx.beginPath();
  ctx.arc(fistX, fistY, fistRadius + 1.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f1c493';
  ctx.beginPath();
  ctx.arc(fistX, fistY, fistRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 236, 200, 0.85)';
  ctx.lineWidth = Math.max(1, armWidth * 0.3);
  ctx.beginPath();
  ctx.moveTo(fistX - fistRadius * 0.45, fistY - fistRadius * 0.25);
  ctx.lineTo(fistX + fistRadius * 0.45, fistY - fistRadius * 0.25);
  ctx.stroke();

  ctx.restore();
  return true;
}

export default {
  playUnitGesture,
  resolveUnitGesture,
  resolveUnitGesturePose,
  renderUnitGesture
};
