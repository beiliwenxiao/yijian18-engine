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
 * WorldMapHitTest - 大地图面板命中判定纯函数层（B3-12 分层）
 *
 * 从 WorldMapPanel 抽出的几何命中内核：只吃「矩形/命中表 + 坐标」，不读写面板状态、
 * 不依赖 canvas / 数据源。WorldMapPanel 保留同名薄方法委托到这里，保证既有调用点
 * （输入、渲染登记命中表）零改动。命中优先级（overlay > 顶栏按钮 > 底栏 > 抽屉 >
 * 多选条 > 小地图 > 指令环 > 标记）仍由面板点击流程编排，本模块只做单层判定。
 */

/** 点是否在矩形内（含边界；rect 为 {x,y,w,h}）。 */
export function pointInRect(x, y, rect) {
  return Boolean(rect)
    && x >= rect.x && x <= rect.x + rect.w
    && y >= rect.y && y <= rect.y + rect.h;
}

/** 顶栏按钮命中：rects 为 { name: rect }，返回按钮名或 null。 */
export function hitButtonRects(buttonRects, x, y) {
  for (const [name, rect] of Object.entries(buttonRects || {})) {
    if (pointInRect(x, y, rect)) return name;
  }
  return null;
}

/** 底栏命中：按钮（禁用项返回 bar 吞掉点击）/ 底栏空白 / null。 */
export function hitBar(barButtonRects, bottomBar, x, y) {
  for (const rect of barButtonRects || []) {
    if (!pointInRect(x, y, rect)) continue;
    return rect.disabled ? { type: 'bar' } : { type: 'button', key: rect.key };
  }
  if (pointInRect(x, y, bottomBar)) return { type: 'bar' };
  return null;
}

/** 多选条命中：条内可点区域（item）优先，其次整条体区（body），否则 null。 */
export function hitSelectionBar(selectionRects, barRect, x, y) {
  for (const item of selectionRects || []) {
    if (pointInRect(x, y, item)) return item;
  }
  if (pointInRect(x, y, barRect)) return { type: 'body', action: null };
  return null;
}

/**
 * 右侧抽屉命中：抽屉体区外返回 null；宿主嵌入军团面板时整块转交（hostedArmy），
 * 否则先查抽屉内可点区域（drawerRects），再回退体区（body）。
 */
export function hitDrawer(drawerRect, drawerRects, x, y, { hosted = false } = {}) {
  if (!pointInRect(x, y, drawerRect)) return null;
  if (hosted) return { type: 'hostedArmy', action: null, x, y };
  for (const item of drawerRects || []) {
    if (pointInRect(x, y, item)) return item;
  }
  return { type: 'body', action: null };
}

/** 小地图命中：'toggle' 折叠钮 | 'body' 小地图本体 | null。折叠态整个小钮即热区。 */
export function hitMinimap(minimapRect, toggleRect, collapsed, x, y) {
  if (collapsed) return pointInRect(x, y, minimapRect) ? 'toggle' : null;
  if (pointInRect(x, y, toggleRect)) return 'toggle';
  return pointInRect(x, y, minimapRect) ? 'body' : null;
}

/** 军团详情浮层命中：按钮（type/unitId）| 'body'（吞点击不穿透）| null（不在浮层内）。 */
export function hitOverlay(overlayRect, overlayRects, x, y) {
  if (!pointInRect(x, y, overlayRect)) return null;
  for (const button of overlayRects || []) {
    if (pointInRect(x, y, button)) {
      return { type: button.type, unitId: button.unitId || null };
    }
  }
  return { type: 'body' };
}

/** 遭遇四选按钮命中：返回命中的矩形项或 null。 */
export function hitEncounter(encounterRects, x, y) {
  for (const rect of encounterRects || []) {
    if (pointInRect(x, y, rect)) return rect;
  }
  return null;
}

/**
 * 标记命中：在候选标记中取屏幕距离 ≤ radius 的最近一个。
 * @param {Array<Object>} candidates - 候选标记（军团 / NPC / 逻辑节点 / 旧城池）
 * @param {(marker:Object)=>{x:number,y:number}} project - 标记 → 屏幕坐标投影
 * @param {number} x - 点击屏幕 x
 * @param {number} y - 点击屏幕 y
 * @param {number} radius - 命中半径
 * @param {{canHit?:Function}} [options] - 可选可命中谓词（默认缺省全过，旧调用行为不变）
 */
export function findMarker(candidates, project, x, y, radius, options = {}) {
  const canHit = typeof options?.canHit === 'function' ? options.canHit : null;
  let best = null;
  for (const marker of candidates || []) {
    if (canHit && !canHit(marker)) continue;
    const screen = project(marker);
    if (!screen) continue;
    const distance = Math.hypot(screen.x - x, screen.y - y);
    if (distance > radius) continue;
    if (!best || distance < best.distance) best = { marker, distance };
  }
  return best ? best.marker : null;
}
