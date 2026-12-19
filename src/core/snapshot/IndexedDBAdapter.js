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
 * IndexedDB 快照存储适配器。
 *
 * IndexedDB 没有同步 API；所有存档读写必须等待对应 Promise 完成，
 * 不能将请求已提交误判为存档已经存在或已经保存。
 *
 * 正文与元信息分库（2026-12-04，卡顿修复）：
 * - 存档列表（主菜单/读档界面/自动存档选槽）只消费 version/createdAt/meta 等浅字段，
 *   却曾用 getAll 一次性解包**全部槽位的完整正文**——S02 级大档叠加自动档轮换，
 *   结构化克隆解包累计数十 MB，success handler 卡 2~7 秒（主菜单卡顿 + mousemove
 *   被挤到 166ms 的根因）；且每次自动存档选槽都重付一次。
 * - 现正文存 `snapshots`、轻量元信息存 `snapshots_meta`（同事务双写）；列表只读
 *   meta store（小对象，毫秒级）。旧档由 DB 升级（v1→v2）一次性迁移补 meta，
 *   此后列表读取永不触碰正文——「读取存档前就卡顿」从数据模型上消除。
 */

const DB_NAME = 'yijian18_saves';
const DB_VERSION = 2;
const STORE_NAME = 'snapshots';
const META_STORE_NAME = 'snapshots_meta';

export class IndexedDBAdapter {
  constructor({ prefix = 'yijian18_snapshot', dbName = DB_NAME, storeName = STORE_NAME } = {}) {
    this.prefix = prefix;
    this.dbName = dbName;
    this.storeName = storeName;
    this.metaStoreName = META_STORE_NAME;
    this._db = null;
    this._dbPromise = null;
  }

  _key(slot) {
    return `${this.prefix}:${slot}`;
  }

  async init() {
    await this._getDb();
    return true;
  }

  async _getDb() {
    if (this._db) return this._db;
    if (this._dbPromise) return this._dbPromise;
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB 不可用');

    this._dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, DB_VERSION);
      request.onerror = () => reject(request.error || new Error('无法打开 IndexedDB'));
      request.onupgradeneeded = upgradeEvent => {
        const database = request.result;
        if (!database.objectStoreNames.contains(this.storeName)) {
          database.createObjectStore(this.storeName, { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains(this.metaStoreName)) {
          database.createObjectStore(this.metaStoreName, { keyPath: 'key' });
        }
        // v1→v2 迁移：旧正文记录逐条补建元信息（一次性代价；此后列表永不解包正文）。
        // upgrade 事务内 cursor 逐条处理，浅取 snapshot 顶层 version/createdAt/meta。
        if (upgradeEvent?.oldVersion < 2) {
          const source = request.transaction.objectStore(this.storeName);
          const meta = request.transaction.objectStore(this.metaStoreName);
          const cursorRequest = source.openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            const record = cursor.value;
            const snapshot = record?.snapshot || null;
            meta.put({
              key: record.key,
              updatedAt: record.updatedAt || 0,
              version: snapshot?.version,
              createdAt: snapshot?.createdAt,
              meta: snapshot?.meta || {},
              sections: snapshot?.data ? Object.keys(snapshot.data) : []
            });
            cursor.continue();
          };
        }
      };
      request.onsuccess = () => {
        this._db = request.result;
        this._db.onversionchange = () => {
          this._db?.close();
          this._db = null;
          this._dbPromise = null;
        };
        resolve(this._db);
      };
    });

    return this._dbPromise;
  }

  /** 元信息轻量记录（列表消费面；正文永不进入此 store）。 */
  _metaRecord(key, snapshot, updatedAt) {
    return {
      key,
      updatedAt: updatedAt || 0,
      version: snapshot?.version,
      createdAt: snapshot?.createdAt,
      meta: snapshot?.meta || {},
      sections: snapshot?.data ? Object.keys(snapshot.data) : []
    };
  }

  async saveAsync(slot, snapshot) {
    try {
      const database = await this._getDb();
      return await new Promise(resolve => {
        const key = this._key(slot);
        const updatedAt = Date.now();
        // 正文与元信息同一事务双写：meta 缺正文或正文缺 meta 都视为保存失败
        const transaction = database.transaction([this.storeName, this.metaStoreName], 'readwrite');
        transaction.objectStore(this.storeName).put({ key, snapshot, updatedAt });
        transaction.objectStore(this.metaStoreName).put(this._metaRecord(key, snapshot, updatedAt));
        transaction.oncomplete = () => resolve({ ok: true, errors: [] });
        transaction.onerror = () => resolve({
          ok: false,
          errors: [{ code: 'saveFailed', path: slot, message: transaction.error?.message || 'IndexedDB 写入失败' }]
        });
        transaction.onabort = transaction.onerror;
      });
    } catch (error) {
      return {
        ok: false,
        errors: [{ code: 'saveFailed', path: slot, message: error?.message || String(error) }]
      };
    }
  }

  async loadAsync(slot) {
    try {
      const database = await this._getDb();
      return await new Promise(resolve => {
        const transaction = database.transaction(this.storeName, 'readonly');
        const request = transaction.objectStore(this.storeName).get(this._key(slot));
        request.onsuccess = () => {
          const record = request.result;
          resolve(record
            ? { ok: true, snapshot: record.snapshot, errors: [] }
            : { ok: false, errors: [{ code: 'notFound', path: slot, message: '存档不存在' }] });
        };
        request.onerror = () => resolve({
          ok: false,
          errors: [{ code: 'loadFailed', path: slot, message: request.error?.message || 'IndexedDB 读取失败' }]
        });
      });
    } catch (error) {
      return {
        ok: false,
        errors: [{ code: 'loadFailed', path: slot, message: error?.message || String(error) }]
      };
    }
  }

  async removeAsync(slot) {
    try {
      const database = await this._getDb();
      return await new Promise(resolve => {
        const key = this._key(slot);
        const transaction = database.transaction([this.storeName, this.metaStoreName], 'readwrite');
        transaction.objectStore(this.storeName).delete(key);
        transaction.objectStore(this.metaStoreName).delete(key);
        transaction.oncomplete = () => resolve(true);
        transaction.onerror = transaction.onabort = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  /**
   * 导出本前缀的全部记录（正文 + 元信息）：跨浏览器/跨环境迁移存档用。
   * 只读事务；记录原样返回（{key, snapshot, updatedAt} / {key, updatedAt, version,
   * createdAt, meta, sections}），调用方负责打包为传输信封。
   */
  async exportAllRecords() {
    const database = await this._getDb();
    const readStore = storeName => new Promise((resolve, reject) => {
      const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error(`读取 ${storeName} 失败`));
    });
    const [snapshots, meta] = await Promise.all([
      readStore(this.storeName),
      readStore(this.metaStoreName)
    ]);
    const prefixPattern = `${this.prefix}:`;
    return {
      snapshots: snapshots.filter(record => typeof record?.key === 'string' && record.key.startsWith(prefixPattern)),
      meta: meta.filter(record => typeof record?.key === 'string' && record.key.startsWith(prefixPattern))
    };
  }

  /**
   * 导入记录（put 覆盖同 key 记录）：跨浏览器/跨环境迁移存档用。
   * 只接受本前缀的 key（跨 gameId 的记录被静默跳过，防误导入别的游戏的档）；
   * 目标库不存在时由 _getDb 的升级路径按当前 DB_VERSION 自动建库建表。
   * 导入后建议由调用方刷新存档列表（继续游戏按钮态等）。
   */
  async importRecords({ snapshots = [], meta = [] } = {}) {
    if (!Array.isArray(snapshots) || !Array.isArray(meta)) {
      return { ok: false, errors: [{ code: 'importInvalidPayload', message: '导入数据缺少 records 数组' }] };
    }
    try {
      const database = await this._getDb();
      const prefixPattern = `${this.prefix}:`;
      return await new Promise(resolve => {
        const transaction = database.transaction([this.storeName, this.metaStoreName], 'readwrite');
        const snapshotStore = transaction.objectStore(this.storeName);
        const metaStore = transaction.objectStore(this.metaStoreName);
        let imported = 0;
        for (const record of snapshots) {
          if (typeof record?.key === 'string' && record.key.startsWith(prefixPattern) && record.snapshot) {
            snapshotStore.put({ key: record.key, snapshot: record.snapshot, updatedAt: record.updatedAt || 0 });
            imported++;
          }
        }
        for (const record of meta) {
          if (typeof record?.key === 'string' && record.key.startsWith(prefixPattern)) {
            metaStore.put({
              key: record.key,
              updatedAt: record.updatedAt || 0,
              version: record.version,
              createdAt: record.createdAt,
              meta: record.meta || {},
              sections: record.sections || []
            });
          }
        }
        transaction.oncomplete = () => resolve({ ok: true, errors: [], imported });
        transaction.onerror = () => resolve({
          ok: false,
          imported: 0,
          errors: [{ code: 'importFailed', message: transaction.error?.message || 'IndexedDB 导入失败' }]
        });
        transaction.onabort = transaction.onerror;
      });
    } catch (error) {
      return { ok: false, imported: 0, errors: [{ code: 'importFailed', message: error?.message || String(error) }] };
    }
  }

  /**
   * 读取全部存档元信息（轻量）：只读 meta store——正文大档永不解包。
   * 返回记录带 info（version/createdAt/meta/sections），snapshot 恒为 null；
   * SaveGameService 列表消费面只看 info 与 exists。
   * 存储不可用或事务失败时抛出，让调用方（存档列表 UI）
   * 得以显示明确错误，而不是静默返回空列表被误判为「没有存档」。
   */
  async listAllSlots() {
    const database = await this._getDb();
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(this.metaStoreName, 'readonly');
      const request = transaction.objectStore(this.metaStoreName).getAll();
      request.onsuccess = () => resolve((request.result || [])
        .filter(record => typeof record?.key === 'string' && record.key.startsWith(`${this.prefix}:`))
        .map(record => ({
          key: record.key,
          slot: record.key.slice(this.prefix.length + 1),
          snapshot: null,
          exists: true,
          info: {
            version: record.version,
            createdAt: record.createdAt,
            meta: record.meta || {},
            sections: record.sections || []
          },
          updatedAt: record.updatedAt
        })));
      request.onerror = () => reject(request.error || new Error('IndexedDB 存档列表读取失败'));
    });
  }
}

export default IndexedDBAdapter;
