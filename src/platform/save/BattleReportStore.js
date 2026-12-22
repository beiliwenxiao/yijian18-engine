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
 * BattleReportStore - 独立战报存储（模块 17）
 *
 * 设计要点：
 * - 与主存档分离，独立 IndexedDB 数据库（默认 yijian18_battle_reports），
 *   主存档只保存战报 id 引用 / 按 playerId 查询历史；
 * - 历史战报全部保留（不做条数裁剪），列表查询返回摘要、详情按 id 读取；
 * - 无 indexedDB 环境（单测/jsdom）自动退回内存 Map，保持接口一致。
 */

import { summarizeBattleReport } from '../../systems/BattleReportSystem.js';

const DEFAULT_DB_NAME = 'yijian18_battle_reports';
const STORE_NAME = 'reports';
const DB_VERSION = 1;

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export class BattleReportStore {
  /**
   * @param {Object} [options]
   * @param {string} [options.dbName]
   * @param {IDBFactory|null} [options.indexedDB] - 缺省 globalThis.indexedDB
   * @param {boolean} [options.memoryOnly=false]
   */
  constructor({
    dbName = DEFAULT_DB_NAME,
    indexedDB = globalThis.indexedDB || null,
    memoryOnly = false
  } = {}) {
    this.dbName = dbName;
    this._indexedDB = indexedDB;
    this._memoryOnly = memoryOnly === true || !indexedDB;
    this._dbPromise = null;
    /** @type {Map<string, Object>} 内存回退/缓存 */
    this._memory = new Map();
  }

  _open() {
    if (this._memoryOnly) return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      let request;
      try {
        request = this._indexedDB.open(this.dbName, DB_VERSION);
      } catch (error) {
        this._memoryOnly = true;
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('playerId', 'playerId', { unique: false });
          store.createIndex('gameId', 'gameId', { unique: false });
          store.createIndex('type', 'type', { unique: false });
          store.createIndex('startedAt', 'startedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        this._memoryOnly = true;
        resolve(null);
      };
    });
    return this._dbPromise;
  }

  async saveReport(report) {
    if (!report || !report.id) return null;
    const record = clone(report);
    if (this._memoryOnly) {
      this._memory.set(String(record.id), record);
      return record;
    }
    try {
      const db = await this._open();
      if (!db) {
        this._memory.set(String(record.id), record);
        return record;
      }
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('battle report save failed'));
        tx.onabort = () => reject(tx.error || new Error('battle report save aborted'));
      });
      this._memory.set(String(record.id), record);
      return record;
    } catch {
      // IndexedDB 写入失败时退回内存缓存，保证战斗流程不受影响
      this._memory.set(String(record.id), record);
      return record;
    }
  }

  async getReport(id) {
    const key = String(id || '');
    if (!key) return null;
    if (this._memoryOnly) return clone(this._memory.get(key)) || null;
    try {
      const db = await this._open();
      if (!db) return clone(this._memory.get(key)) || null;
      const tx = db.transaction(STORE_NAME, 'readonly');
      const record = await requestToPromise(tx.objectStore(STORE_NAME).get(key));
      if (record) return clone(record);
    } catch { /* fall through to memory */ }
    return clone(this._memory.get(key)) || null;
  }

  /**
   * 历史战报列表（按 startedAt 倒序，返回摘要不带 entries）。
   * @param {{playerId?:string|null, gameId?:string|null, type?:string|null, tags?:string[], limit?:number, offset?:number}} [filter]
   */
  async listReports(filter = {}) {
    let records = [];
    if (this._memoryOnly) {
      records = [...this._memory.values()].map(clone);
    } else {
      try {
        const db = await this._open();
        if (!db) {
          records = [...this._memory.values()].map(clone);
        } else {
          const tx = db.transaction(STORE_NAME, 'readonly');
          records = await requestToPromise(tx.objectStore(STORE_NAME).getAll());
        }
      } catch {
        records = [...this._memory.values()].map(clone);
      }
    }
    const playerId = filter.playerId != null ? String(filter.playerId) : null;
    const gameId = filter.gameId != null ? String(filter.gameId) : null;
    const type = filter.type != null ? String(filter.type) : null;
    const tags = Array.isArray(filter.tags)
      ? filter.tags.map(tag => String(tag || '').trim()).filter(Boolean)
      : [];
    let list = (Array.isArray(records) ? records : []).filter(record => {
      if (!record) return false;
      if (playerId && String(record.playerId || '') !== playerId) return false;
      if (gameId && String(record.gameId || '') !== gameId) return false;
      if (type && String(record.type || '') !== type) return false;
      if (tags.length > 0) {
        const recordTags = Array.isArray(record.tags) ? record.tags.map(String) : [];
        if (!tags.every(tag => recordTags.includes(tag))) return false;
      }
      return true;
    });
    list.sort((left, right) => (Number(right.startedAt) || 0) - (Number(left.startedAt) || 0));
    const offset = Math.max(0, Math.floor(Number(filter.offset) || 0));
    const limit = Math.max(0, Math.floor(Number(filter.limit) || 0));
    if (offset > 0 || limit > 0) {
      list = list.slice(offset, limit > 0 ? offset + limit : undefined);
    }
    return list.map(summarizeBattleReport);
  }

  async deleteReport(id) {
    const key = String(id || '');
    if (!key) return false;
    this._memory.delete(key);
    if (this._memoryOnly) return true;
    try {
      const db = await this._open();
      if (!db) return true;
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }

  /** 仅测试用：清空本存储实例内存与 IndexedDB 库。 */
  async clearForTests() {
    this._memory.clear();
    if (this._memoryOnly) return true;
    try {
      const db = await this._open();
      if (!db) return true;
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }
}

/** 创建内存版存储（测试/无 IndexedDB 环境）。 */
export function createMemoryBattleReportStore() {
  return new BattleReportStore({ indexedDB: null, memoryOnly: true });
}

export default BattleReportStore;
