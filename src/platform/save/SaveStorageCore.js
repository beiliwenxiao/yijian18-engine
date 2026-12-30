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

import { executeSaveMirror } from './SaveMirrorWorker.js';
import { formatPlayTimeDuration, formatPlayTimeLabel } from '../../systems/PlayTimeTracker.js';

// 存档持久化核心：缩略图采集/存档元数据/文件镜像/手动保存。抽取自 example/sanguo_zhangjiao/index.html，跨模块状态经 shell 宿主读写。
export function createSaveStorageCore(shell) {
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
    const story = current?.gameLoader?.blackboard?.get?.('storyState') || {};
    const storySceneId = story.currentSceneId;
    const currentSceneId = current?.currentSceneId || storySceneId || 'S01';
    // 游玩真实时长（秒，整数）：优先取场景内实时累计器，其次场景字段/黑板；同时写入秒数与可读字符串供列表与存档文件直接查看
    const playSeconds = Math.max(0, Math.floor(Number(
        current?._playTimeTracker?.getSeconds?.() ?? current?.playTimeSeconds ?? story.playTimeSeconds ?? 0
    ) || 0));
    return {
        characterName: name?.name || name?.displayName || player?.name || '张角',
        level: stats?.level || 1,
        currentSceneId,
        location: current?.locationName || `${currentSceneId} 区域`,
        playTimeSeconds: playSeconds,
        playTime: formatPlayTimeDuration(playSeconds),
        playTimeLabel: formatPlayTimeLabel(playSeconds),
        preview: captureSavePreview()
    };
}

// ─── 文件镜像 Worker 客户端（JSON.stringify / 乱码扫描 / fetch 上传全部在 Worker 线程执行） ───
let saveMirrorWorker = null;
let saveMirrorWorkerBroken = false;
let mirrorMessageId = 0;
const pendingMirrorMessages = new Map();

function getSaveMirrorWorker() {
    if (saveMirrorWorkerBroken) return null;
    if (saveMirrorWorker) return saveMirrorWorker;
    if (typeof Worker !== 'function') {
        saveMirrorWorkerBroken = true;
        return null;
    }
    try {
        const worker = new Worker(new URL('./SaveMirrorWorker.js', import.meta.url), { type: 'module' });
        worker.onmessage = event => {
            const { id, result } = event.data || {};
            const pending = pendingMirrorMessages.get(id);
            if (!pending) return;
            pendingMirrorMessages.delete(id);
            pending.resolve(result);
        };
        worker.onerror = () => {
            saveMirrorWorkerBroken = true;
            saveMirrorWorker = null;
            try { worker.terminate(); } catch (_error) { /* 忽略终止异常 */ }
            for (const pending of pendingMirrorMessages.values()) pending.reject(new Error('saveMirrorWorkerError'));
            pendingMirrorMessages.clear();
        };
        saveMirrorWorker = worker;
        return worker;
    } catch (_error) {
        saveMirrorWorkerBroken = true;
        return null;
    }
}

/** 将完整快照和对应缩略图镜像到 Demo 存档目录；浏览器 IndexedDB 是运行时存档权威。 */
async function persistSaveFiles(slotId, snapshot) {
    const worker = getSaveMirrorWorker();
    if (!worker) return executeSaveMirror(slotId, snapshot);
    try {
        return await new Promise((resolve, reject) => {
            const id = ++mirrorMessageId;
            pendingMirrorMessages.set(id, { resolve, reject });
            try {
                worker.postMessage({ id, slotId, snapshot });
            } catch (error) {
                pendingMirrorMessages.delete(id);
                reject(error);
            }
        });
    } catch (_error) {
        return executeSaveMirror(slotId, snapshot);
    }
}

/** 后台镜像队列：同槽位尚未开始的排队任务合并为最新快照，避免连续自动存档积压整批大档落盘。 */
let saveMirrorChain = Promise.resolve();
const queuedSlotMirrors = new Map();
function scheduleSaveMirror(slotId, snapshot) {
    const queued = queuedSlotMirrors.get(slotId);
    if (queued) {
        queued.snapshot = snapshot;
        return new Promise(resolve => queued.waiters.push(resolve));
    }
    return new Promise(resolve => {
        const job = { snapshot, waiters: [resolve] };
        queuedSlotMirrors.set(slotId, job);
        const run = () => new Promise(chainDone => {
            const start = () => {
                queuedSlotMirrors.delete(slotId);
                void persistSaveFiles(slotId, job.snapshot).then(
                    result => {
                        for (const waiter of job.waiters) waiter(result);
                        chainDone();
                    },
                    error => {
                        const failed = {
                            ok: false,
                            errors: [{ code: 'fileWriteUnavailable', path: slotId, message: String(error?.message || error) }]
                        };
                        for (const waiter of job.waiters) waiter(failed);
                        chainDone();
                    }
                );
            };
            if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(start, { timeout: 2500 });
            } else {
                setTimeout(start, 60);
            }
        });
        saveMirrorChain = saveMirrorChain.then(run, run);
    });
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
