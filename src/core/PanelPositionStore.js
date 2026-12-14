/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-01
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * PanelPositionStore - 弹窗面板位置缓存（2026-12-01 用户裁定：所有弹窗面板可拖动，
 * 释放拖动时缓存位置，保存进度时随存档持久化）
 *
 * - 内存权威缓存：`positions`（panelId → {x, y}），拖动释放时更新并落 localStorage；
 * - localStorage 键 `yijian18.uiPanelPositions`（会话级即时恢复，读档前也生效）；
 * - 存档接入：SnapshotManager provider（key 'uiPanels'，required:false）由
 *   ScenePanelLayout 注册——snapshot 取 serialize()，restore 走 restore() 并
 *   应用到当前已注册的可拖面板。
 * - 应用侧 clamp（标题带至少留在屏内）由消费方（ScenePanelLayout）负责，
 *   本模块只存原始坐标。
 */

const STORAGE_KEY = 'yijian18.uiPanelPositions';

/** 内存权威缓存（panelId → {x, y}）。 */
const positions = new Map();

function isFinitePoint(point) {
  return point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y));
}

function loadFromStorage() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [panelId, point] of Object.entries(parsed)) {
      if (isFinitePoint(point)) positions.set(String(panelId), { x: Number(point.x), y: Number(point.y) });
    }
  } catch (_error) {
    // 缓存损坏时静默重置（位置缓存不是关键数据）
  }
}

function persistToStorage() {
  try {
    if (typeof localStorage === 'undefined') return;
    const plain = {};
    for (const [panelId, point] of positions) plain[panelId] = point;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plain));
  } catch (_error) {
    // localStorage 不可用（隐私模式等）：仅保留内存缓存
  }
}

loadFromStorage();

export const PanelPositionStore = {
  /** 面板当前位置缓存（无缓存返回 null）。 */
  get(panelId) {
    if (!panelId) return null;
    return positions.get(String(panelId)) || null;
  },

  /**
   * 记录面板位置（拖动释放/读档恢复时调用），同步落 localStorage。
   * context 可带 platform/layoutKey 等布局归属信息；旧的纯 x/y 缓存没有这些字段，
   * 由消费方判定是否适用于当前平台与分辨率。
   */
  set(panelId, x, y, context = null) {
    if (!panelId || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return;
    positions.set(String(panelId), {
      ...(context && typeof context === 'object' ? context : {}),
      x: Number(x),
      y: Number(y)
    });
    persistToStorage();
  },

  /** 全量序列化（存档 snapshot 段）。 */
  serialize() {
    const plain = {};
    for (const [panelId, point] of positions) plain[panelId] = { ...point };
    return plain;
  },

  /** 存档恢复：整表替换并落 localStorage（空数据视为无自定义位置，清空回默认）。 */
  restore(serialized) {
    positions.clear();
    if (serialized && typeof serialized === 'object') {
      for (const [panelId, point] of Object.entries(serialized)) {
        if (!isFinitePoint(point)) continue;
        positions.set(String(panelId), {
          ...point,
          x: Number(point.x),
          y: Number(point.y)
        });
      }
    }
    persistToStorage();
  },

  /** 测试辅助：清空缓存（不落盘）。 */
  _resetForTest() {
    positions.clear();
  }
};

export default PanelPositionStore;
