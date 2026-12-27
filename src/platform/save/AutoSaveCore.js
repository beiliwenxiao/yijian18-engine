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

// 自动存档核心：串行队列/检查点调度/checkpoint 恢复。抽取自 example/sanguo_zhangjiao/index.html，跨模块状态经 shell 宿主读写。
export function createAutoSaveCore(shell) {
let autoSaveInFlight = null;
let autoSaveRequestSequence = 0;
let autoSaveQueueDraining = false;
const autoSaveQueue = [];
const autoSaveRequests = new Map();
const scheduledCheckpointIds = new Set();

/** 触发器静止窗口（ms）：事件链各环节之间（通知总线分发、下一帧任务图推进）存在瞬时 idle，
 *  快照若落在空档里会丢掉链路后半段（读档后任务卡死）——要求 idle 持续该时长且期间无新触发才放行捕获。 */
const TRIGGER_SETTLE_MS = 300;
/** 静止窗口最多重试轮数：剧情持续活动（玩家连点对话等）时超轮后按现状捕获（等同旧行为）。 */
const TRIGGER_SETTLE_MAX_ROUNDS = 8;

/** 自动存档状态只通过游戏画面的 NotificationSystem 显示，不写入登录/系统菜单。 */
function showAutoSaveStatus(message, type = 'info') {
    const current = shell.sceneManager?.getCurrentScene?.() || shell.scene;
    const notifier = current?.notificationSystem || shell.notificationSystem;
    if (!notifier) return;
    if (type === 'success') notifier.addSuccess(message);
    else if (type === 'error') notifier.addError(message);
    else notifier.addNotification(message, 'info', 4500);
}

/**
 * 慢准备（缩略图渲染、存储就绪、选槽读 IndexedDB 全量存档，均可达秒级）：全部安排在
 * 等待触发器静止之前完成，使「静止判定 → 快照捕获」之间不再隔着宏任务——此前这几步
 * 排在 waitForIdle 之后，真正捕获时剧情链早已继续推进，撞上 scenarioExecutionBusy。
 */
async function prepareAutoSave({ reason = 'unknown', checkpointId = null, sceneId = null, checkpointMode = 'bestEffort' } = {}) {
    showAutoSaveStatus('自动存档保存中...');
    try {
        await shell.captureFreshSavePreview();
    } catch (error) {
        // 缩略图只属于表现层；采集失败不能阻断业务事务或自动存档尝试。
        console.warn('自动存档预览采集失败，将继续保存状态', { reason, checkpointId, error });
    }
    const meta = shell.currentSaveMeta();
    meta.reason = reason;
    meta.checkpointMode = checkpointMode;
    if (checkpointId) meta.checkpointId = checkpointId;
    if (sceneId) meta.currentSceneId = sceneId;
    await shell.saveStorageReady;
    return { meta, slot: await shell.saveGames.prepareAutoSaveSlot?.(meta) || null };
}

async function performAutoSave({ reason = 'unknown', checkpointId = null, checkpointMode = 'bestEffort' } = {}, { meta, slot = null } = {}) {
    const startedAt = performance.now();
    const result = await shell.saveGames.saveAutoAsync(meta, { slot });
    const saveMs = performance.now() - startedAt;
    if (!result.ok) {
        // Snapshot 失败时 saveAuto 不会覆盖目标槽位；调用方决定该 checkpoint 是否可阻断流程。
        if (checkpointMode !== 'bestEffort') showAutoSaveStatus('自动存档保存失败', 'error');
        const errors = result.errors || [];
        // 错误码/忙态 Trigger 拼进日志：console 对对象数组的折叠显示（errors: Array(n)）会让文件日志丢失关键诊断信息
        console.warn('自动保存失败，保留原自动槽位内容', {
            reason,
            checkpointId,
            errorCodes: errors.map(error => error?.code || 'unknown').join(','),
            busyTriggerIds: errors.flatMap(error => error?.triggerIds || []).join(','),
            errors
        });
        return {
            ...result,
            ok: false,
            nonBlocking: checkpointMode === 'bestEffort',
            saved: false,
            checkpointSkipped: true,
            autoSaveFailed: true,
            errors
        };
    }
    // 文件镜像是开发期调试副本：空闲时后台串行补写，绝不阻塞自动存档完成与主线程帧。
    const mirrorStartedAt = performance.now();
    const mirrorTask = (typeof shell.scheduleSaveMirror === 'function'
        ? shell.scheduleSaveMirror(result.autoSlotId, result.snapshot)
        : shell.persistSaveFiles(result.autoSlotId, result.snapshot));
    Promise.resolve(mirrorTask).then(fileResult => {
        const mirrorWallMs = performance.now() - mirrorStartedAt;
        const mirrorExecMs = Number.isFinite(fileResult?.workerMs) ? `${fileResult.workerMs.toFixed(1)}ms` : 'n/a';
        // mirrorWall 含空闲排队与合并等待（墙钟，非阻塞时长）；mirrorExec 才是 Worker 内序列化+上传实际耗时
        console.info(`[SavePerf] auto reason=${reason} save=${saveMs.toFixed(1)}ms mirrorExec=${mirrorExecMs} mirrorWall=${mirrorWallMs.toFixed(1)}ms mirrorInWorker=true`);
        if (!fileResult?.ok) {
            console.warn('自动存档文件镜像失败，但浏览器缓存已成功', {
                reason, checkpointId, errors: fileResult?.errors || []
            });
        }
    }).catch(error => {
        console.warn('自动存档文件镜像异常，但浏览器缓存已成功', { reason, checkpointId, error });
    });
    showAutoSaveStatus('自动存档保存成功', 'success');
    return {
        ...result,
        ok: true,
        saved: true,
        mirrorPending: true,
        errors: [...result.errors]
    };
}

function checkpointSaveIdentity(options = {}) {
    const checkpointId = String(options.checkpointId || '').trim();
    if (!checkpointId) return null;
    const originOperationId = String(
        options.originOperationId || options.operationId || `checkpoint:${checkpointId}`
    ).trim();
    return `${originOperationId}:${checkpointId}`;
}

function isAuthorityBusySaveResult(result) {
    const busyCodes = new Set([
        'authoritySnapshotBusy',
        'authorityEventJournalBusy',
        'authorityNotificationDispatchBusy',
        'scenarioExecutionBusy',
        'rollbackUnavailable'
    ]);
    return (result?.errors || []).some(error => busyCodes.has(error?.code));
}

/**
 * 触发器静止：通知总线与 TriggerSystem 均 idle，且静止持续 TRIGGER_SETTLE_MS 期间没有新的
 * 触发请求到达（事件链走完 / 进入等待玩家输入）。被新触发打断则重新计时。
 */
async function waitForTriggerSettle() {
    const runtime = shell.scene?.sceneRuntime;
    const triggerSystem = shell.scene?.gameLoader?.triggerSystem;
    if (typeof triggerSystem?.waitForIdle !== 'function') {
        await runtime?.notificationBus?.waitForIdle?.();
        return;
    }
    for (let round = 0; round < TRIGGER_SETTLE_MAX_ROUNDS; round++) {
        await runtime?.notificationBus?.waitForIdle?.();
        await triggerSystem.waitForIdle();
        const sequence = triggerSystem.getOperationSequence?.() ?? null;
        await new Promise(resolve => setTimeout(resolve, TRIGGER_SETTLE_MS));
        await triggerSystem.waitForIdle();
        if (triggerSystem.getOperationSequence?.() === sequence) return;
    }
}

async function performQueuedAutoSave(options = {}) {
    const checkpointId = String(options.checkpointId || '').trim();
    // checkpoint 与普通自动存档（interval/scene-switch）都做忙态重试：
    // 权威端口忙（事务在途/通知分派中）是瞬态冲突，定时存档撞上时不应直接放弃本槽位。
    const retryDelays = checkpointId ? [0, 500, 1000, 2000] : [0, 400, 1200];
    // 慢准备每次请求只做一次：重试时重复读全量存档既慢，又徒增与剧情链撞车的窗口
    const prepared = await prepareAutoSave(options);
    let result = null;
    for (const delay of retryDelays) {
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        await waitForTriggerSettle();
        result = await performAutoSave(options, prepared);
        if (result?.ok === true || !isAuthorityBusySaveResult(result)) return result;
    }
    return result;
}

async function drainAutoSaveQueue() {
    if (autoSaveQueueDraining) return;
    autoSaveQueueDraining = true;
    try {
        while (autoSaveQueue.length > 0) {
            const request = autoSaveQueue.shift();
            try {
                autoSaveInFlight = performQueuedAutoSave(request.options);
                const result = await autoSaveInFlight;
                request.resolve(result);
            } catch (error) {
                request.resolve({
                    ok: false,
                    saved: false,
                    code: error?.code || 'autoSaveFailed',
                    errors: [{
                        code: error?.code || 'autoSaveFailed',
                        path: 'game',
                        message: error?.message || String(error)
                    }]
                });
            } finally {
                autoSaveInFlight = null;
                if (request.identity && autoSaveRequests.get(request.identity) === request.promise) {
                    autoSaveRequests.delete(request.identity);
                }
            }
        }
    } finally {
        autoSaveQueueDraining = false;
        if (autoSaveQueue.length > 0) queueMicrotask(() => { void drainAutoSaveQueue(); });
    }
}

function enqueueAutoSave(options = {}) {
    const checkpointIdentity = checkpointSaveIdentity(options);
    const identity = checkpointIdentity || `auto-save:${++autoSaveRequestSequence}`;
    if (checkpointIdentity && autoSaveRequests.has(identity)) {
        return autoSaveRequests.get(identity);
    }
    let resolveRequest;
    const promise = new Promise(resolve => { resolveRequest = resolve; });
    const request = {
        identity,
        options: { ...options, deferUntilIdle: false },
        promise,
        resolve: resolveRequest
    };
    autoSaveRequests.set(identity, promise);
    autoSaveQueue.push(request);
    queueMicrotask(() => { void drainAutoSaveQueue(); });
    return promise;
}

function scheduleCheckpointSave(options = {}) {
    const identity = checkpointSaveIdentity(options);
    if (!identity) return enqueueAutoSave(options);
    if (scheduledCheckpointIds.has(identity) || autoSaveRequests.has(identity)) {
        return Promise.resolve({
            ok: true,
            saved: false,
            checkpointDeferred: true,
            idempotent: true,
            checkpointRequestId: identity,
            code: 'checkpointAlreadyScheduled'
        });
    }
    scheduledCheckpointIds.add(identity);
    setTimeout(() => {
        void enqueueAutoSave({
            ...options,
            originOperationId: options.originOperationId || options.operationId || null,
            checkpointMode: options.checkpointMode === 'bestEffort' ? 'bestEffort' : 'required'
        }).then(result => {
            if (result?.ok === false) {
                showAutoSaveStatus('检查点保存失败，请尽快手动保存。', 'error');
                console.warn('封账后 checkpoint 保存失败', {
                    checkpointRequestId: identity,
                    errors: result.errors || []
                });
            }
        }).finally(() => scheduledCheckpointIds.delete(identity));
    }, 0);
    return Promise.resolve({
        ok: true,
        saved: false,
        checkpointDeferred: true,
        nonBlocking: true,
        checkpointRequestId: identity,
        code: 'checkpointScheduledAfterCommit'
    });
}

/** 定时、剧情和地图切换共享串行队列；不同 checkpoint 绝不共享保存结果。 */
function autoSaveCurrentGame(options = {}) {
    if (!shell.gameStarted || !shell.scene?.playerEntity) return Promise.resolve(null);
    if (options.reason === 'checkpoint' && options.deferUntilIdle !== false) {
        return scheduleCheckpointSave(options);
    }
    return enqueueAutoSave(options);
}

async function waitForAutoSaveQueueIdle() {
    while (scheduledCheckpointIds.size > 0 || autoSaveQueue.length > 0 || autoSaveInFlight) {
        const pending = [...autoSaveRequests.values()];
        if (pending.length > 0) await Promise.allSettled(pending);
        else await new Promise(resolve => setTimeout(resolve, 0));
    }
}

/** 只恢复精确匹配 checkpointId 的最新自动存档，不猜测普通自动位。 */
async function loadCheckpointAutoSave({ checkpointId } = {}) {
    const targetId = String(checkpointId || '');
    if (!targetId) return { ok: false, code: 'checkpointIdMissing' };
    await waitForAutoSaveQueueIdle();
    await shell.saveStorageReady;
    let autoSlots = [];
    try {
        autoSlots = await shell.saveGames.getAutoSlotsAsync();
    } catch (error) {
        console.error('checkpoint 恢复读取自动存档列表失败', error);
        return {
            ok: false,
            code: 'autoSlotsReadFailed',
            checkpointId: targetId,
            errors: [{ code: 'autoSlotsReadFailed', path: 'autosave', message: error?.message || String(error) }]
        };
    }
    const candidate = autoSlots
        .filter(slot => slot.exists && slot.info?.meta?.checkpointId === targetId)
        .sort((a, b) => (Number(b.info?.createdAt) || 0) - (Number(a.info?.createdAt) || 0))[0];
    if (!candidate) return { ok: false, code: 'checkpointNotFound', checkpointId: targetId };

    const inspected = await shell.saveGames.inspectAutoAsync(candidate.index);
    if (!inspected.ok) return { ...inspected, code: 'checkpointInspectFailed' };
    const savedState = inspected.snapshot?.data?.game;
    const prepared = await shell.scene?.prepareRestoreRegion?.(savedState);
    if (prepared?.ok === false) {
        return {
            ok: false,
            code: 'checkpointRegionPrepareFailed',
            errors: prepared.errors || []
        };
    }
    const loaded = await shell.saveGames.loadAutoAsync(candidate.index);
    return loaded.ok
        ? { ...loaded, checkpointId: targetId, autoSlotIndex: candidate.index }
        : { ...loaded, code: 'checkpointRestoreFailed' };
}
globalThis.__loadCheckpointAutoSave = loadCheckpointAutoSave;

/** 读取最新一份存档（自动/手动取 createdAt 最新者）：结局「读取最新存档」按钮。 */
async function loadLatestAutoSave() {
    await waitForAutoSaveQueueIdle();
    await shell.saveStorageReady;
    let candidates = [];
    try {
        const autoSlots = await shell.saveGames.getAutoSlotsAsync();
        for (const slot of autoSlots) {
            if (slot.exists) candidates.push({ kind: 'auto', index: slot.index, createdAt: Number(slot.info?.createdAt) || 0 });
        }
        const manualSlots = typeof shell.saveGames.listExistingSlotsAsync === 'function'
            ? await shell.saveGames.listExistingSlotsAsync() : [];
        for (const slot of manualSlots) {
            if (slot?.exists) candidates.push({ kind: 'manual', index: slot.index, createdAt: Number(slot.info?.createdAt) || 0 });
        }
    } catch (error) {
        console.error('读取最新存档列表失败', error);
        return { ok: false, code: 'latestSaveListFailed', errors: [{ code: 'latestSaveListFailed', message: error?.message || String(error) }] };
    }
    candidates.sort((a, b) => b.createdAt - a.createdAt);
    const target = candidates[0] || null;
    if (!target) return { ok: false, code: 'noSaveFound' };
    const inspected = target.kind === 'auto'
        ? await shell.saveGames.inspectAutoAsync(target.index)
        : await shell.saveGames.inspectAsync(target.index);
    if (!inspected?.ok) return { ...(inspected || {}), ok: false, code: 'latestSaveInspectFailed' };
    const savedState = inspected.snapshot?.data?.game;
    const prepared = await shell.scene?.prepareRestoreRegion?.(savedState);
    if (prepared?.ok === false) {
        return { ok: false, code: 'latestSaveRegionPrepareFailed', errors: prepared.errors || [] };
    }
    const loaded = target.kind === 'auto'
        ? await shell.saveGames.loadAutoAsync(target.index)
        : await shell.saveGames.loadAsync(target.index);
    return loaded?.ok
        ? { ...loaded, kind: target.kind, slotIndex: target.index }
        : { ...(loaded || {}), ok: false, code: 'latestSaveRestoreFailed' };
}
globalThis.__loadLatestAutoSave = loadLatestAutoSave;

    return {
        autoSaveCurrentGame,
        waitForAutoSaveQueueIdle,
        loadCheckpointAutoSave,
        loadLatestAutoSave
    };
}
