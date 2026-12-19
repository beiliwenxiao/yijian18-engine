/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-20
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

// 存档迁移核心：导出/导入本游戏的全部 IndexedDB 存档记录（正文 + 元信息）。
// 场景：存档按「浏览器 profile + 源」隔离（Chrome / Trae 内置预览 / 桌面壳各有
// 独立存储），导出为 JSON 文件后在另一环境导入即可迁移进度。
// 经 shell.saveGames.storage（IndexedDBAdapter）读写，与运行时存档同一权威存储；
// 键前缀（yijian18:<gameId>:save:）在导入侧强校验，跨 gameId 的记录被拒绝。
export function createSaveTransferCore(shell) {
const exportButton = document.getElementById('login-export-save');
const importButton = document.getElementById('login-import-save');
const importInput = document.getElementById('login-import-file');

const EXPORT_TYPE = 'yijian18-save-transfer';
const EXPORT_VERSION = 1;

/** 存储适配器（仅 IndexedDB 后端支持迁移；localStorage 后端拒绝并提示）。 */
function storageAdapter() {
    const storage = shell.saveGames?.storage;
    return storage && typeof storage.exportAllRecords === 'function' ? storage : null;
}

/** 把适配器记录打包为传输信封（版本化，向后兼容留余地）。 */
function buildTransferEnvelope(records) {
    return {
        type: EXPORT_TYPE,
        version: EXPORT_VERSION,
        gameId: shell.saveGames?.gameId || 'unknown',
        exportedAt: new Date().toISOString(),
        records
    };
}

/** 导出全部存档到 JSON 文件下载。返回摘要供调用方（按钮流程/诊断）使用。 */
async function exportSaves() {
    const adapter = storageAdapter();
    if (!adapter) {
        shell.setLoginMessage('当前存储后端不支持导出（需要 IndexedDB 存档）。');
        return { ok: false, count: 0 };
    }
    try {
        const records = await adapter.exportAllRecords();
        const count = records.snapshots.length;
        if (count === 0) {
            shell.setLoginMessage('当前浏览器没有可导出的存档。');
            return { ok: false, count: 0 };
        }
        const envelope = buildTransferEnvelope(records);
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
        const fileName = `yijian18-saves-${stamp}.json`;
        const blob = new Blob([JSON.stringify(envelope)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const message = `已导出 ${count} 条存档（${fileName}）。`;
        shell.setLoginMessage(message);
        console.info('[SaveTransfer] 导出完成', { fileName, count, meta: records.meta.length });
        return { ok: true, count, fileName, envelope };
    } catch (error) {
        const message = `导出存档失败：${error?.message || error}`;
        shell.setLoginMessage(message);
        console.warn('[SaveTransfer] 导出失败', error);
        return { ok: false, count: 0, errors: [{ code: 'exportFailed', message }] };
    }
}

/** 归一化导入源：File / JSON 字符串 / 信封对象统一为信封对象。 */
async function normalizeImportSource(source) {
    if (source instanceof File || source instanceof Blob) {
        const text = await source.text();
        return JSON.parse(text);
    }
    if (typeof source === 'string') return JSON.parse(source);
    return source;
}

/**
 * 导入存档信封（覆盖同 key 记录）。File 路径带 window.confirm 覆盖确认；
 * 传入信封对象（程序化调用/诊断）直接导入，便于验证与脚本化迁移。
 * 导入完成后刷新「继续游戏」按钮态与存档列表可用性。
 */
async function importSaves(source, { confirm = source instanceof File } = {}) {
    const adapter = storageAdapter();
    if (!adapter) {
        shell.setLoginMessage('当前存储后端不支持导入（需要 IndexedDB 存档）。');
        return { ok: false, imported: 0 };
    }
    let envelope = null;
    try {
        envelope = await normalizeImportSource(source);
    } catch (error) {
        const message = '存档文件不是有效的 JSON。';
        shell.setLoginMessage(message);
        console.warn('[SaveTransfer] 导入文件解析失败', error);
        return { ok: false, imported: 0, errors: [{ code: 'invalidJson', message }] };
    }
    if (envelope?.type !== EXPORT_TYPE || !envelope.records || !Array.isArray(envelope.records.snapshots)) {
        const message = '存档文件格式不正确（缺少 yijian18-save-transfer 信封）。';
        shell.setLoginMessage(message);
        return { ok: false, imported: 0, errors: [{ code: 'invalidEnvelope', message }] };
    }
    const gameId = shell.saveGames?.gameId || '';
    if (envelope.gameId && envelope.gameId !== gameId) {
        const message = `存档文件属于其他游戏（${envelope.gameId}），已拒绝导入。`;
        shell.setLoginMessage(message);
        return { ok: false, imported: 0, errors: [{ code: 'gameIdMismatch', message }] };
    }
    if (confirm) {
        const summary = `将导入 ${envelope.records.snapshots.length} 条存档快照（元信息 ${envelope.records.meta?.length || 0} 条）。与现有同槽位存档冲突时将被覆盖，确定继续？`;
        if (!window.confirm(summary)) {
            shell.setLoginMessage('已取消导入。');
            return { ok: false, imported: 0, cancelled: true };
        }
    }
    await shell.saveStorageReady;
    const result = await adapter.importRecords(envelope.records);
    if (!result.ok) {
        const reason = result.errors?.[0]?.message || '未知原因';
        shell.setLoginMessage(`导入存档失败：${reason}`);
        console.warn('[SaveTransfer] 导入失败', result.errors);
        return result;
    }
    // 刷新「继续游戏」按钮态（无档禁用 ↔ 可读取最近档）；读档列表下次打开时自然重建。
    await shell.refreshContinueGameAction?.();
    const message = `导入完成：${result.imported} 条存档快照已写入（${gameId}）。`;
    shell.setLoginMessage(message);
    console.info('[SaveTransfer] 导入完成', { imported: result.imported, gameId });
    return { ok: true, imported: result.imported };
}

if (exportButton) {
    exportButton.addEventListener('click', () => {
        if (shell.gameStarted) return;
        void exportSaves();
    });
}
if (importButton) {
    importButton.addEventListener('click', () => {
        if (shell.gameStarted || !importInput) return;
        importInput.click();
    });
}
if (importInput) {
    importInput.addEventListener('change', () => {
        const file = importInput.files && importInput.files[0];
        importInput.value = ''; // 允许重复选择同一文件
        if (file) void importSaves(file);
    });
}

    return {
        exportSaves,
        importSaves,
        buildTransferEnvelope
    };
}
