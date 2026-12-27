/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 ************************************************************/

// 文件镜像序列化与落盘（在 Worker 内运行，主线程兜底复用同一函数，不重复维护两份口径）：
// 大 JSON.stringify、乱码正则全文扫描与 fetch 上传均移出游戏主线程，避免 requestIdleCallback 内阻塞 RAF。
const SAVE_FILES_ROOT = 'example/sanguo_zhangjiao/saves';
const SAVE_SLOT_ID_PATTERN = /^(?:autosave-[1-3]|slot-(?:[1-9]\d?|100))$/;

function saveFilePath(slotId, fileName) {
  if (!SAVE_SLOT_ID_PATTERN.test(slotId)) throw new RangeError(`无效存档文件栏位: ${slotId}`);
  return `${SAVE_FILES_ROOT}/${slotId}/${fileName}`;
}

function findInvalidUnicodeInJsonString(json) {
  const replacementIndex = json.indexOf('\uFFFD');
  if (replacementIndex >= 0) {
    return {
      kind: 'U+FFFD',
      index: replacementIndex,
      snippet: json.slice(Math.max(0, replacementIndex - 50), replacementIndex + 70)
    };
  }
  const loneSurrogate = /\\ud[89ab][0-9a-f]{2}/i.exec(json);
  if (loneSurrogate) {
    return {
      kind: 'lone-surrogate',
      index: loneSurrogate.index,
      snippet: json.slice(Math.max(0, loneSurrogate.index - 50), loneSurrogate.index + 70)
    };
  }
  return null;
}

async function writeSaveFile(path, content, encoding = 'utf8') {
  try {
    const response = await fetch('/api/save-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, encoding })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) {
      return {
        ok: false,
        errors: [{
          code: 'fileWriteFailed',
          path,
          message: payload.error || `文件保存失败 (${response.status})`,
          hits: Array.isArray(payload.hits) ? payload.hits : undefined
        }]
      };
    }
    return { ok: true, errors: [] };
  } catch (error) {
    return {
      ok: false,
      errors: [{ code: 'fileWriteUnavailable', path, message: String(error?.message || error) }]
    };
  }
}

async function writeSaveFileRaw(path, text) {
  try {
    const response = await fetch('/api/save-file', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'x-save-file-path': encodeURIComponent(path)
      },
      body: text
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) {
      return {
        ok: false,
        errors: [{
          code: 'fileWriteFailed',
          path,
          message: payload.error || `文件保存失败 (${response.status})`,
          hits: Array.isArray(payload.hits) ? payload.hits : undefined
        }]
      };
    }
    return { ok: true, errors: [] };
  } catch (error) {
    return {
      ok: false,
      errors: [{ code: 'fileWriteUnavailable', path, message: String(error?.message || error) }]
    };
  }
}

export async function executeSaveMirror(slotId, snapshot) {
  const workerStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!snapshot) {
    return { ok: false, errors: [{ code: 'missingSnapshot', path: slotId, message: '没有可写入文件的存档快照' }] };
  }
  const preview = snapshot.meta?.preview;
  const previewMatch = typeof preview === 'string'
    ? /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(preview)
    : null;
  if (!previewMatch) {
    return { ok: false, errors: [{ code: 'missingPreview', path: slotId, message: '当前画面缩略图不可用，未写入存档文件' }] };
  }

  const extension = previewMatch[1] === 'jpeg' ? 'jpg' : previewMatch[1];
  // 只浅复制 meta 并替换 preview/previewFile；镜像文件去掉与 data.game 重复的 sdd 投影（读档权威仍是 IndexedDB）。
  const diskSnapshot = {
    ...snapshot,
    meta: { ...snapshot.meta, previewFile: `thumbnail.${extension}` }
  };
  delete diskSnapshot.meta.preview;
  delete diskSnapshot.sdd;
  const snapshotPath = saveFilePath(slotId, 'snapshot.json');
  const thumbnailPath = saveFilePath(slotId, diskSnapshot.meta.previewFile);
  const snapshotJson = JSON.stringify(diskSnapshot);
  const mojibakeHit = findInvalidUnicodeInJsonString(snapshotJson);
  if (mojibakeHit) {
    return {
      ok: false,
      errors: [{
        code: 'mojibakeContentRejected',
        path: slotId,
        message: `存档含非法 Unicode（${mojibakeHit.kind}）：字符偏移 ${mojibakeHit.index}，片段：${mojibakeHit.snippet}`,
        hits: [mojibakeHit]
      }]
    };
  }
  const thumbnailWrite = await writeSaveFile(thumbnailPath, previewMatch[2], 'base64');
  if (!thumbnailWrite.ok) return thumbnailWrite;
  const snapshotWrite = await writeSaveFileRaw(snapshotPath, snapshotJson);
  if (!snapshotWrite.ok) return snapshotWrite;
  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { ok: true, errors: [], snapshotPath, thumbnailPath, workerMs: finishedAt - workerStartedAt };
}

// 仅在 Worker 全局作用域挂载消息监听（主线程 import 本模块做兜底时不挂载）。
if (typeof window === 'undefined' && typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
  self.addEventListener('message', event => {
    const { id, slotId, snapshot } = event.data || {};
    Promise.resolve(executeSaveMirror(slotId, snapshot))
      .then(result => self.postMessage({ id, result }))
      .catch(error => self.postMessage({
        id,
        result: {
          ok: false,
          errors: [{ code: 'fileWriteUnavailable', path: slotId, message: String(error?.message || error) }]
        }
      }));
  });
}
