/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

// 存档持久化核心：缩略图采集/存档元数据/文件镜像/手动保存。抽取自 example/sanguo_zhangjiao/index.html，跨模块状态经 shell 宿主读写。
export function createSaveStorageCore(shell) {
const SAVE_FILES_ROOT = 'example/sanguo_zhangjiao/saves';
const SAVE_SLOT_ID_PATTERN = /^(?:autosave-[1-3]|slot-(?:[1-9]\d?|100))$/;
let lastRenderedSavePreview = null;
let savePreviewCaptureInFlight = null;
let savePreviewCaptureGeneration = 0;
const renderedPreviewWaiters = new Set();

/** 生成不依赖主画布的保底缩略图，保证每个磁盘存档目录始终有图片文件。 */
function createFallbackSavePreview() {
    const preview = document.createElement('canvas');
    preview.width = 240;
    preview.height = 135;
    const previewContext = preview.getContext('2d');
    const gradient = previewContext.createLinearGradient(0, 0, preview.width, preview.height);
    gradient.addColorStop(0, '#6b4c27');
    gradient.addColorStop(1, '#182920');
    previewContext.fillStyle = gradient;
    previewContext.fillRect(0, 0, preview.width, preview.height);
    previewContext.fillStyle = 'rgba(255,255,255,.72)';
    previewContext.font = 'bold 18px sans-serif';
    previewContext.fillText('三国张角传', 18, 65);
    previewContext.font = '12px sans-serif';
    previewContext.fillText('存档缩略图', 18, 88);
    return preview.toDataURL('image/jpeg', 0.45);
}

/** 从主画布异步编码预览；仅由真实保存请求或首帧等待器调用。 */
async function encodeCanvasSavePreview() {
    if (!shell.canvas?.width || !shell.canvas?.height) return null;
    try {
        const preview = document.createElement('canvas');
        preview.width = 240;
        preview.height = 135;
        preview.getContext('2d').drawImage(shell.canvas, 0, 0, preview.width, preview.height);
        if (typeof preview.toBlob !== 'function') {
            return preview.toDataURL('image/jpeg', 0.45);
        }
        const blob = await new Promise(resolve => preview.toBlob(resolve, 'image/jpeg', 0.45));
        if (!blob) return null;
        return await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
        });
    } catch (_error) {
        return null;
    }
}

/** 淡黑转场与首帧前的 Canvas 都不能作为存档封面来源。 */
function canUseCurrentFrameForSavePreview() {
    const current = shell.sceneManager?.getCurrentScene?.() || shell.scene;
    return !!(shell.gameStarted && current && !current._fadeOverlayTransition?.active);
}

/**
 * 主画布复制会触发同步缩放/GPU 回读，必须避开游戏 RAF。
 * requestIdleCallback 不可用时延后一个任务队列；保存仍等待同一 in-flight Promise。
 */
function deferSavePreviewCapture() {
    return new Promise(resolve => {
        const run = () => resolve();
        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(run, { timeout: 750 });
        } else {
            setTimeout(run, 0);
        }
    });
}

/** 按需异步缓存有效画面，并唤醒等待首帧存档的调用方。 */
function updateRenderedSavePreview() {
    if (!canUseCurrentFrameForSavePreview()) return Promise.resolve(null);
    if (savePreviewCaptureInFlight) return savePreviewCaptureInFlight;
    const generation = savePreviewCaptureGeneration;
    const capture = deferSavePreviewCapture()
        .then(() => generation === savePreviewCaptureGeneration ? encodeCanvasSavePreview() : null)
        .then(preview => {
            if (!preview || generation !== savePreviewCaptureGeneration) return null;
            lastRenderedSavePreview = preview;
            for (const resolve of renderedPreviewWaiters) resolve(preview);
            renderedPreviewWaiters.clear();
            return preview;
        });
    const pending = capture.finally(() => {
        if (savePreviewCaptureInFlight === pending) savePreviewCaptureInFlight = null;
    });
    savePreviewCaptureInFlight = pending;
    return pending;
}

/** 保存发生时才刷新缩略图；转场期间复用上一张有效画面。 */
async function captureFreshSavePreview() {
    const preview = await updateRenderedSavePreview();
    return preview || lastRenderedSavePreview || createFallbackSavePreview();
}

/** 等待一张实际渲染的非转场画面；超时则由保底缩略图保证不出现黑图。 */
function waitForRenderedSavePreview(timeoutMs = 1500) {
    if (lastRenderedSavePreview) return Promise.resolve(lastRenderedSavePreview);
    return new Promise(resolve => {
        const onPreview = preview => {
            clearTimeout(timeout);
            renderedPreviewWaiters.delete(onPreview);
            resolve(preview);
        };
        const timeout = setTimeout(() => {
            renderedPreviewWaiters.delete(onPreview);
            resolve(lastRenderedSavePreview || createFallbackSavePreview());
        }, timeoutMs);
        renderedPreviewWaiters.add(onPreview);
    });
}

/** 优先复用最后一张完整帧，杜绝把透明首帧或淡黑遮罩写入存档。 */
function captureSavePreview() {
    return lastRenderedSavePreview || createFallbackSavePreview();
}

function currentSaveMeta() {
    const current = shell.sceneManager?.getCurrentScene?.() || shell.scene;
    const player = current?.playerEntity;
    const stats = player?.getComponent?.('stats');
    const name = player?.getComponent?.('name');
    const storySceneId = current?.gameLoader?.blackboard?.get?.('storyState')?.currentSceneId;
    const currentSceneId = current?.currentSceneId || storySceneId || 'S01';
    return {
        characterName: name?.name || name?.displayName || player?.name || '张角',
        level: stats?.level || 1,
        currentSceneId,
        location: current?.locationName || `${currentSceneId} 区域`,
        preview: captureSavePreview()
    };
}

/** 序列化后的 JSON 字符串级乱码检测：U+FFFD 直接命中；孤立代理项被 JSON.stringify
 *  转义成 \ud800-\udfff（合法代理对保留为原字符），正则一次扫描即可，替代逐节点递归遍历。 */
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

function saveFilePath(slotId, fileName) {
    if (!SAVE_SLOT_ID_PATTERN.test(slotId)) throw new RangeError(`无效存档文件栏位: ${slotId}`);
    return `${SAVE_FILES_ROOT}/${slotId}/${fileName}`;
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
                // hits：乱码防线（422）返回的 U+FFFD 命中明细——透传到 console 才能定位
                // 损坏字段（AutoSaveCore 会打印 errors 数组），否则 422 只是黑盒。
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

/** 原始文本直传（x-save-file-path 头）：避免对已序列化的大 JSON 再做一次
 *  JSON.stringify 包裹与转义（原来会把几十 MB 内容翻倍并再耗数秒）。 */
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

/** 将完整快照和对应缩略图镜像到 Demo 存档目录；浏览器 IndexedDB 是运行时存档权威。 */
async function persistSaveFiles(slotId, snapshot) {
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
    // 只复制 meta 并替换两个浅字段；禁止为删 preview 对整份大档做 JSON 深拷贝。
    const diskSnapshot = {
        ...snapshot,
        meta: { ...snapshot.meta, previewFile: `thumbnail.${extension}` }
    };
    delete diskSnapshot.meta.preview;
    // 镜像文件是开发期调试副本：去掉与 data.game 全量重复的 sdd 投影，减少一半序列化体积；
    // 读档权威仍是 IndexedDB（且 data.game 本身完整，旧链路可独立恢复）。
    delete diskSnapshot.sdd;
    const snapshotPath = saveFilePath(slotId, 'snapshot.json');
    const thumbnailPath = saveFilePath(slotId, diskSnapshot.meta.previewFile);
    // 只序列化一次：同一份 JSON 字符串既做乱码检测又直传落盘。
    const snapshotJson = JSON.stringify(diskSnapshot);
    const mojibakeHit = findInvalidUnicodeInJsonString(snapshotJson);
    if (mojibakeHit) {
        console.error('[SaveEncoding] 存档序列化结果含非法 Unicode，拒绝写入磁盘镜像', mojibakeHit);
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
    return { ok: true, errors: [], snapshotPath, thumbnailPath };
}

/** 后台镜像队列：自动存档只等 IndexedDB；文件镜像在空闲时串行补写，不再阻塞主流程。 */
let saveMirrorChain = Promise.resolve();
function scheduleSaveMirror(slotId, snapshot) {
    const run = () => new Promise(resolve => {
        const start = () => {
            void persistSaveFiles(slotId, snapshot).then(
                result => resolve(result),
                error => resolve({
                    ok: false,
                    errors: [{ code: 'fileWriteUnavailable', path: slotId, message: String(error?.message || error) }]
                })
            );
        };
        if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(start, { timeout: 2500 });
        } else {
            setTimeout(start, 60);
        }
    });
    saveMirrorChain = saveMirrorChain.then(run, run);
    return saveMirrorChain;
}

async function saveCurrentGame({ silent = false } = {}) {
    if (!shell.gameStarted || !shell.scene?.playerEntity) return null;
    const startedAt = performance.now();
    await shell.saveStorageReady;
    const readyMs = performance.now() - startedAt;
    const previewStartedAt = performance.now();
    await captureFreshSavePreview();
    const previewMs = performance.now() - previewStartedAt;
    const saveStartedAt = performance.now();
    const result = await shell.saveGames.saveAsync(shell.activeSaveSlot, currentSaveMeta());
    const saveMs = performance.now() - saveStartedAt;
    if (!result.ok) {
        if (!silent) shell.setLoginMessage('手动保存失败，请稍后重试。');
        console.warn('手动保存失败', result.errors);
        return result;
    }
    const mirrorStartedAt = performance.now();
    const fileResult = await persistSaveFiles(shell.saveGames.slotId(shell.activeSaveSlot), result.snapshot);
    const mirrorMs = performance.now() - mirrorStartedAt;
    console.info(`[SavePerf] manual ready=${readyMs.toFixed(1)}ms preview=${previewMs.toFixed(1)}ms save=${saveMs.toFixed(1)}ms mirror=${mirrorMs.toFixed(1)}ms total=${(performance.now() - startedAt).toFixed(1)}ms`);
    // IndexedDB 是运行时存档权威；开发目录镜像失败（连接中断/服务重启）不把
    // 已成功的手动存档改判为失败——与 AutoSaveCore 口径一致。
    const completed = {
        ...result,
        ok: true,
        saved: true,
        filePersisted: fileResult.ok,
        errors: [...result.errors, ...fileResult.errors]
    };
    if (!silent) {
        const firstError = fileResult.errors?.[0];
        const reason = firstError?.message ? String(firstError.message).slice(0, 120) : '未知原因';
        shell.setLoginMessage(fileResult.ok
            ? `已手动保存到栏位 ${shell.activeSaveSlot}`
            : `已保存到栏位 ${shell.activeSaveSlot}（浏览器存储）；开发目录镜像失败：${reason}`);
    }
    if (!fileResult.ok) console.warn('手动存档文件镜像失败，但 IndexedDB 已成功', fileResult.errors);
    return completed;
}

    /** initGame 重置缩略图管线：与原内联脚本 4 行重置逐行等价。 */
    function resetSavePreviewState() {
        lastRenderedSavePreview = null;
        savePreviewCaptureGeneration++;
        savePreviewCaptureInFlight = null;
        renderedPreviewWaiters.clear();
    }

    function hasRenderedPreviewWaiters() {
        return renderedPreviewWaiters.size > 0;
    }

    function isSavePreviewCaptureInFlight() {
        return Boolean(savePreviewCaptureInFlight);
    }

    return {
        resetSavePreviewState,
        hasRenderedPreviewWaiters,
        isSavePreviewCaptureInFlight,
        updateRenderedSavePreview,
        waitForRenderedSavePreview,
        captureFreshSavePreview,
        currentSaveMeta,
        persistSaveFiles,
        scheduleSaveMirror,
        saveCurrentGame
    };
}
