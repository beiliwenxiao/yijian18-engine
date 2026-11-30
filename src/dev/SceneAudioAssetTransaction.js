/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

import fs from 'fs';
import path from 'path';
import { createContentValidator } from '../core/validation/ContentSchemas.js';

const AUDIO_ID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]*$/;
const AUDIO_EXTENSIONS = /\.(mp3|ogg|wav|m4a|aac|flac|webm)$/i;

function failure(message, errors = []) {
  return Object.assign(new Error(message), { statusCode: 422, errors });
}

function validationError(pathValue, reason) {
  return { path: pathValue, category: 'invalidReference', reason };
}

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function readJson(absolutePath, source) {
  try {
    return JSON.parse(fs.readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    throw failure(`${source} 无法解析: ${error.message}`, [validationError(source, error.message)]);
  }
}

function resolveRuntimeAudioPath({ repoRoot, projectRoot, runtimePath, source }) {
  const rawPath = String(runtimePath || '').trim();
  const normalizedPath = rawPath.replace(/\\/g, '/');
  if (
    !rawPath
    || rawPath !== normalizedPath
    || path.posix.normalize(normalizedPath) !== normalizedPath
    || !normalizedPath.startsWith('assets/audio/')
    || !AUDIO_EXTENSIONS.test(normalizedPath)
  ) {
    throw failure('音频路径必须是当前游戏 assets/audio/ 下的音频文件相对路径', [
      validationError(`${source}.runtimePath`, '路径仅允许 assets/audio/…（mp3/ogg/wav/m4a/aac/flac/webm），且不能包含 .. 或反斜杠')
    ]);
  }
  const projectAbsolute = path.resolve(repoRoot, projectRoot);
  const absolutePath = path.resolve(projectAbsolute, normalizedPath);
  const relative = path.relative(projectAbsolute, absolutePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw failure('音频路径越出当前游戏目录', [validationError(`${source}.runtimePath`, '路径越权')]);
  }
  return { runtimePath: normalizedPath, absolutePath };
}

/**
 * 音频登记事务：把磁盘 assets/audio/ 下真实存在的音频文件 upsert 进 Asset Manifest
 * （runtime2D.mode='audio'）。运行时 AssetManager.registerManifest 按条目把 cue
 * 注册进 AudioManager（music 默认循环 / sfx 默认单次），场景 JSON audio.bgm 与
 * 触发器 playBgm/playSound 按 assetId 引用。
 *
 * 约定（与 AudioConfig.json 登记政策一致）：
 * - 音频文件必须已存在于磁盘（先放入 assets/audio/，不做二进制上传）；
 * - 音频条目无 imageId/pivot/bounds/runtime3D/animations/targetPhase（schema 已豁免）；
 * - 已存在条目只更新路径与 audio 元数据（revision+1），usage/status 保留；
 * - 目标条目已是视觉类资产（image/atlas/skeleton/video）时拒绝改写；
 * - 重命名：item 带 previousId（≠ audioId）时按旧 ID 定位条目改写 assetId
 *   （Manifest 内改名；跨文件引用由编辑器层级联，事务只管 Manifest）。
 *
 * @param {Object} params
 * @param {string} params.repoRoot - dev server 工作根
 * @param {string} params.projectPath - 项目路径（game.project.json）
 * @param {string} params.projectRoot - 项目根（不含 game.project.json）
 * @param {Array<{audioId: string, previousId?: string, runtimePath: string, sceneId?: string,
 *   kind?: 'music'|'sfx', loop?: boolean, volume?: number}>} params.audioAssets
 * @returns {{ manifest: Object, changes: Array<{operation: string, path: string, content: string}> }}
 */
export function prepareSceneAudioAssetTransaction({
  repoRoot,
  projectPath,
  projectRoot,
  audioAssets
} = {}) {
  if (!Array.isArray(audioAssets) || audioAssets.length === 0) {
    throw failure('audioAssets 不能为空', [validationError('audioAssets', '至少需要一项音频登记')]);
  }
  const manifestPath = `${projectRoot}/assets/manifests/assets.json`;
  const manifestAbsolute = path.resolve(repoRoot, manifestPath);
  const manifest = readJson(manifestAbsolute, manifestPath);
  const manifestEntries = manifest.assets || [];
  const seenIds = new Set();
  const seenPaths = new Set();

  for (const [index, update] of audioAssets.entries()) {
    const source = `audioAssets[${index}]`;
    const audioId = String(update?.audioId || '').trim();
    if (!audioId || !AUDIO_ID_PATTERN.test(audioId)) {
      throw failure(`稳定 audioId 无效: ${audioId}`, [
        validationError(`${source}.audioId`, 'audioId 只能包含字母、数字、点、下划线和短横线，且必须以字母开头')
      ]);
    }
    if (seenIds.has(audioId)) {
      throw failure(`同一事务重复登记 audioId: ${audioId}`, [
        validationError(`${source}.audioId`, '每个稳定 audioId 只能登记一次')
      ]);
    }
    seenIds.add(audioId);

    const { runtimePath, absolutePath } = resolveRuntimeAudioPath({
      repoRoot,
      projectRoot,
      runtimePath: update?.runtimePath,
      source
    });
    if (seenPaths.has(runtimePath)) {
      throw failure(`同一音频路径重复: ${runtimePath}`, [
        validationError(`${source}.runtimePath`, '同一事务不能重复登记目标文件')
      ]);
    }
    seenPaths.add(runtimePath);
    if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) {
      throw failure(`音频文件不存在: ${runtimePath}`, [
        validationError(`${source}.runtimePath`, '音频文件必须先放入项目 assets/audio/ 目录')
      ]);
    }

    const kind = update?.kind === 'sfx' ? 'sfx' : 'music';
    const audioMeta = { kind };
    if (update?.loop !== undefined) audioMeta.loop = update.loop === true;
    if (update?.volume !== undefined) {
      const volume = Number(update.volume);
      if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
        throw failure(`音量无效: ${update.volume}`, [
          validationError(`${source}.volume`, 'volume 必须位于 [0,1]')
        ]);
      }
      audioMeta.volume = volume;
    }

    const sceneId = String(update?.sceneId || '').trim();
    const previousId = String(update?.previousId || '').trim();
    const isRename = previousId && previousId !== audioId;
    if (isRename) {
      // 重命名：按旧 ID 定位条目改写 assetId（新 ID 不得与其他条目冲突）
      const existingIndex = manifestEntries.findIndex(entry => entry?.assetId === previousId);
      if (existingIndex < 0) {
        throw failure(`重命名目标不存在: ${previousId}`, [
          validationError(`${source}.previousId`, `旧资产 ID ${previousId} 未登记`)
        ]);
      }
      if (manifestEntries.some((entry, index) => index !== existingIndex && entry?.assetId === audioId)) {
        throw failure(`新资产 ID 已被占用: ${audioId}`, [
          validationError(`${source}.audioId`, `assetId ${audioId} 已存在，重命名会冲突`)
        ]);
      }
      const entry = manifestEntries[existingIndex];
      if (entry.runtime2D?.mode !== 'audio') {
        throw failure(`目标条目是视觉类资产，不允许通过音频事务改写: ${previousId}`, [
          validationError(`${source}.previousId`, 'image/atlas/skeleton/video 资产请用各自的事务通道维护')
        ]);
      }
      manifestEntries[existingIndex] = {
        ...entry,
        assetId: audioId,
        sourceFile: runtimePath,
        runtime2D: { path: runtimePath, mode: 'audio' },
        audio: { ...(entry.audio || {}), ...audioMeta },
        revision: Math.max(1, Number(entry.revision) || 1) + 1
      };
      const nextEntry = manifestEntries[existingIndex];
      const usage = Array.isArray(nextEntry.usage) ? nextEntry.usage : (nextEntry.usage = []);
      for (const id of [sceneId, sceneId.toLowerCase()]) {
        if (id && !usage.includes(id)) usage.push(id);
      }
      continue;
    }

    const existingIndex = manifestEntries.findIndex(entry => entry?.assetId === audioId);
    if (existingIndex >= 0) {
      const entry = manifestEntries[existingIndex];
      if (entry.runtime2D?.mode !== 'audio') {
        throw failure(`目标条目是视觉类资产，不允许通过音频事务改写: ${audioId}`, [
          validationError(`${source}.audioId`, 'image/atlas/skeleton/video 资产请用各自的事务通道维护')
        ]);
      }
      manifestEntries[existingIndex] = {
        ...entry,
        sourceFile: runtimePath,
        runtime2D: { path: runtimePath, mode: 'audio' },
        audio: { ...(entry.audio || {}), ...audioMeta },
        revision: Math.max(1, Number(entry.revision) || 1) + 1
      };
      const nextEntry = manifestEntries[existingIndex];
      const usage = Array.isArray(nextEntry.usage) ? nextEntry.usage : (nextEntry.usage = []);
      for (const id of [sceneId, sceneId.toLowerCase()]) {
        if (id && !usage.includes(id)) usage.push(id);
      }
    } else {
      manifestEntries.push({
        assetId: audioId,
        category: 'audio',
        usage: [sceneId, sceneId.toLowerCase()].filter(Boolean),
        sourceFile: runtimePath,
        runtime2D: { path: runtimePath, mode: 'audio' },
        audio: audioMeta,
        status: 'placeholder',
        revision: 1
      });
    }
  }

  const manifestValidation = createContentValidator().validate(manifest, 'assetManifest');
  if (!manifestValidation.ok) {
    throw failure('登记后的 Asset Manifest 校验失败', manifestValidation.errors);
  }

  return {
    manifest,
    changes: [
      { operation: 'replace', path: manifestPath, content: json(manifest) }
    ]
  };
}

export default prepareSceneAudioAssetTransaction;
