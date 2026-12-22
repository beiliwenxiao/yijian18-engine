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
 * WorldMapRoadNetwork - Region 路网（roadEdges / 格道路标记 / cell.poi）的无 DOM CRUD。
 *
 * 数据仍落在 worldMap.regions[]（region.roadEdges 与 grid[r][c].road / .poi），
 * 自动层抽取器（WorldMapExtractor）读取同一份数据；本模块只做校验与写入，不画图、不抽层。
 * 写入函数直接改传入的 region 草稿对象；调用方负责保存、重抽自动层与重绘。
 */

import {
  isWorldMapPoi,
  isWorldMapRoadCell
} from '../src/core/WorldMapCell.js';

/** 读取 region 的 roadEdges 副本（缺省空数组）。 */
export function roadEdgesOf(region) {
  return Array.isArray(region?.roadEdges) ? region.roadEdges.slice() : [];
}

/** 两格坐标是否相同。 */
export function sameCell(left, right) {
  return Number(left?.[0]) === Number(right?.[0])
    && Number(left?.[1]) === Number(right?.[1]);
}

/** roadEdges 中是否已有 a–b（含反向）连接。 */
export function hasRoadEdge(edges, a, b) {
  return (edges || []).some(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) return false;
    return (sameCell(pair[0], a) && sameCell(pair[1], b))
      || (sameCell(pair[0], b) && sameCell(pair[1], a));
  });
}

/** 补缺：只补正交相邻两条道路格之间缺失的边；不覆盖、不删除既有边。 */
export function appendMissingRoadEdges(region, cells) {
  const edges = roadEdgesOf(region);
  const additions = [];
  for (const [row, col] of cells || []) {
    if (!isWorldMapRoadCell(region?.grid?.[row]?.[col])) continue;
    for (const [nextRow, nextCol] of [[row + 1, col], [row, col + 1]]) {
      if (!isWorldMapRoadCell(region?.grid?.[nextRow]?.[nextCol])) continue;
      if (hasRoadEdge(edges, [row, col], [nextRow, nextCol])) continue;
      if (hasRoadEdge(additions, [row, col], [nextRow, nextCol])) continue;
      additions.push([[row, col], [nextRow, nextCol]]);
    }
  }
  if (additions.length === 0) return 0;
  region.roadEdges = [...edges, ...additions];
  return additions.length;
}

/** 勾选道路格后：只给该格补正交邻接边，既有边一条不动。 */
export function deriveRoadEdgesForCell(region, row, col) {
  if (!region) return 0;
  return appendMissingRoadEdges(region, [
    [row, col],
    [row - 1, col],
    [row + 1, col],
    [row, col - 1],
    [row, col + 1]
  ]);
}

/** 全图补缺：只补正交相邻两条道路格之间缺失的边；不覆盖、不删除既有边。 */
export function deriveRoadEdges(region) {
  if (!region) return 0;
  const targets = [];
  const rows = Math.floor(Number(region.rows) || 0);
  const cols = Math.floor(Number(region.cols) || 0);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) targets.push([row, col]);
  }
  return appendMissingRoadEdges(region, targets);
}

/**
 * 两格正交相邻且都勾了「道路」才补边；对角不算连通。
 * @returns {{ok:boolean, code?:string, message?:string}}
 */
export function connectRoadCells(region, a, b) {
  if (!region || !Array.isArray(a) || !Array.isArray(b)) {
    return { ok: false, code: 'invalidInput', message: '' };
  }
  const [rowA, colA] = a.map(Number);
  const [rowB, colB] = b.map(Number);
  if (![rowA, colA, rowB, colB].every(Number.isInteger)) {
    return { ok: false, code: 'invalidInput', message: '' };
  }
  if (Math.abs(rowA - rowB) + Math.abs(colA - colB) !== 1) {
    return { ok: false, code: 'notAdjacent', message: '只支持正交相邻格连线，对角不算连通' };
  }
  if (!isWorldMapRoadCell(region.grid?.[rowA]?.[colA])
    || !isWorldMapRoadCell(region.grid?.[rowB]?.[colB])) {
    return { ok: false, code: 'notRoadCell', message: '两端都必须是「道路」格才能连线' };
  }
  const edges = roadEdgesOf(region);
  if (hasRoadEdge(edges, [rowA, colA], [rowB, colB])) {
    return { ok: false, code: 'duplicate', message: '这两格之间已有道路' };
  }
  region.roadEdges = [...edges, [[rowA, colA], [rowB, colB]]];
  return { ok: true };
}

/** 按索引删除 roadEdges 中的一条；非法索引返回 false。 */
export function deleteRoadEdge(region, index) {
  const edges = Array.isArray(region?.roadEdges) ? region.roadEdges : null;
  if (!edges || !Number.isInteger(index) || index < 0 || index >= edges.length) return false;
  const next = edges.slice();
  next.splice(index, 1);
  region.roadEdges = next;
  return true;
}

function updateCell(region, row, col, mutate) {
  if (!region || !Array.isArray(region.grid)) return { ok: false, code: 'invalidRegion' };
  if (region.mapType === 'sceneGrid') return { ok: false, code: 'sceneGridUnsupported' };
  if (!Number.isInteger(row) || !Number.isInteger(col)) return { ok: false, code: 'invalidCellCoord' };
  const cell = region.grid[row]?.[col];
  if (!cell || typeof cell !== 'object' || Array.isArray(cell)) return { ok: false, code: 'invalidCell' };
  const next = { ...cell };
  if (!mutate(next)) return { ok: true, changed: false };
  region.grid[row][col] = next;
  return { ok: true, changed: true };
}

/** 设置/清除格子的道路标记（sceneGrid 不承载 road）。 */
export function setCellRoad(region, row, col, enabled) {
  return updateCell(region, row, col, next => {
    const road = enabled === true;
    if ((next.road === true) === road) return false;
    if (road) next.road = true;
    else delete next.road;
    return true;
  });
}

/** 设置/清除格子的 POI 落点（pass/ferry；传空值清除，非法值拒绝）。 */
export function setCellPoi(region, row, col, poi) {
  const normalized = poi === '' || poi == null ? null : poi;
  if (normalized !== null && !isWorldMapPoi(normalized)) {
    return { ok: false, code: 'invalidPoi' };
  }
  return updateCell(region, row, col, next => {
    const current = isWorldMapPoi(next.poi) ? next.poi : null;
    if (current === normalized) return false;
    if (normalized) next.poi = normalized;
    else delete next.poi;
    return true;
  });
}
