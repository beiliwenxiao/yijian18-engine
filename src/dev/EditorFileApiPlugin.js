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

import fs from 'fs';
import path from 'path';
import { AtomicDiskAdapter } from './AtomicDiskAdapter.js';
import { assertCleanUtf8Text } from './ContentEncodingGuard.js';
import { CanonicalCandidatePipeline } from '../core/validation/CanonicalCandidatePipeline.js';
import { CandidateRuleValidator } from '../core/validation/CandidateRuleValidator.js';
import { createContentValidator } from '../core/validation/ContentSchemas.js';
import { CanonicalSceneValidator } from '../core/scene/CanonicalSceneValidation.js';
import { prepareSharedAtlasTransaction } from './sharedAtlasTransaction.js';
import { prepareLibraryItemImageTransaction } from './LibraryItemImageTransaction.js';
import { prepareSceneImageAssetTransaction } from './SceneImageAssetTransaction.js';
import { prepareSceneAudioAssetTransaction } from './SceneAudioAssetTransaction.js';
import { prepareSkeletonAssetTransaction, prepareAnimPresetTransaction } from './SkeletonAssetTransaction.js';
import { bindSkeletonParts } from './SkeletonBindService.js';
import { normalizeShardDeclaration, findShardFieldDuplication } from '../core/projectShards.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function reply(res, status, value) {
  res.statusCode = status;
  for (const [name, content] of Object.entries(JSON_HEADERS)) res.setHeader(name, content);
  res.end(JSON.stringify(value));
}

function resolveInside(root, relativePath) {
  const target = path.resolve(root, String(relativePath || ''));
  const relative = path.relative(root, target);
  if (!relative || relative === '.' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw Object.assign(new Error('路径越权'), { statusCode: 403 });
  }
  return target;
}

function normalizeRelative(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/** 读取原始请求体文本（不做 JSON.parse/转义）：供大存档镜像直传使用。 */
export function parseRawBody(req, maxBytes = 256 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let sizeError = null;
    req.on('data', chunk => {
      if (sizeError) return;
      chunks.push(chunk);
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        sizeError = Object.assign(new Error('请求体过大'), { statusCode: 413 });
        chunks.length = 0;
      }
    });
    req.on('end', () => {
      if (sizeError) { reject(sizeError); return; }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

export function parseBody(req) {
  // 请求体必须以 Buffer 聚合、最后一次性按 utf8 解码——逐 chunk `body += chunk`
  // 会把跨分包边界的多字节字符（中文 3 字节）拆开解码成 U+FFFD，随机损坏请求
  // 中的单个字符（2026-11-24 内容库乱码根因：每次整库保存随机坏 1~2 个字）。
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let sizeError = null;
    req.on('data', chunk => {
      if (sizeError) return;
      chunks.push(chunk);
      totalBytes += chunk.length;
      if (totalBytes > 64 * 1024 * 1024) {
        // 不能在这里 req.destroy()：那会让浏览器只看到 ERR_CONNECTION_ABORTED，
        // 拿不到 413，也无法区分“快照过大”和“开发服务器中断”。停止累计并继续
        // 排空请求，等 end 后由统一 catch 返回结构化 413。
        sizeError = Object.assign(new Error('请求体过大（上限 64MB）'), { statusCode: 413 });
        chunks.length = 0;
      }
    });
    req.on('end', () => {
      if (sizeError) { reject(sizeError); return; }
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(body || '{}'));
      } catch (error) { reject(Object.assign(error, { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function canonicalInfo(projectPath) {
  const normalized = normalizeRelative(projectPath);
  if (!normalized.endsWith('/game.project.json')) throw Object.assign(new Error('projectPath 无效'), { statusCode: 400 });
  const root = normalized.slice(0, -'/game.project.json'.length);
  return { projectPath: normalized, projectRoot: root, sceneRoot: `${root}/assets/scenes/`, shardRoot: `${root}/project/` };
}

function isCanonicalPath(filePath, allowedProjects) {
  const normalized = normalizeRelative(filePath);
  return allowedProjects.some(projectPath => {
    const info = canonicalInfo(projectPath);
    return normalized === info.projectPath
      || normalized.startsWith(info.sceneRoot)
      || normalized.startsWith(info.shardRoot);
  });
}

function isSharedAtlasAssetPath(filePath, allowedProjects) {
  const normalized = normalizeRelative(filePath);
  return allowedProjects.some(projectPath => {
    const info = canonicalInfo(projectPath);
    return normalized === `${info.projectRoot}/config/atlases.json`
      || normalized === `${info.projectRoot}/assets/manifests/assets.json`;
  });
}

function finalContent(repoRoot, changes, relativePath) {
  const normalized = normalizeRelative(relativePath);
  let content = fs.existsSync(path.resolve(repoRoot, normalized))
    ? fs.readFileSync(path.resolve(repoRoot, normalized), 'utf8')
    : null;
  for (const change of changes) {
    const target = normalizeRelative(change.path || change.to);
    const source = normalizeRelative(change.from);
    if (change.operation === 'rename' && source === normalized) content = null;
    if (target !== normalized) continue;
    if (change.operation === 'delete') content = null;
    else if (change.operation === 'rename' && change.content === undefined) {
      content = fs.readFileSync(path.resolve(repoRoot, source), 'utf8');
    } else content = String(change.content);
  }
  return content;
}

function validationFailure(errors, message = 'canonical 候选校验失败') {
  return Object.assign(new Error(message), { statusCode: 422, errors });
}

function parseCanonicalJson(text, source) {
  try { return JSON.parse(text); } catch (error) {
    throw validationFailure([{ path: '', category: 'parseFailed', reason: `${source} 无法解析: ${error.message}` }]);
  }
}

/** 合并后的 canonical project → 主文件内容（剥离分片字段，保留 shards 声明）。 */
function canonicalMainFromProject(project, shardEntries) {
  const shardFields = new Set(shardEntries.map(entry => entry.field));
  return Object.fromEntries(Object.entries(project).filter(([key]) => !shardFields.has(key)));
}

function validateCanonicalChangeSet(repoRoot, projectPath, changes) {
  const info = canonicalInfo(projectPath);
  const mainText = finalContent(repoRoot, changes, info.projectPath);
  if (mainText == null) throw validationFailure([{ path: '', category: 'missing', reason: '项目文件不得删除' }]);
  const mainProject = parseCanonicalJson(mainText, info.projectPath);

  // shards 分片：声明存在时，schema 校验必须面向「主文件 + 分片」合并后的完整 project
  //（gameProject schema 中 triggers/quests/dialogues/tutorials/library 为 required）。
  const shardEntries = normalizeShardDeclaration(mainProject);
  const shardByPath = new Map(shardEntries.map(entry => [`${info.projectRoot}/${entry.path}`, entry]));
  let candidateText = mainText;
  if (shardEntries.length > 0) {
    const duplication = findShardFieldDuplication(mainProject);
    if (duplication.length > 0) throw validationFailure([{
      path: duplication.join(','), category: 'schemaFailed',
      reason: `分片字段不得同时写入主文件: ${duplication.join(', ')}`
    }]);
    const merged = { ...mainProject };
    for (const [shardPath, entry] of shardByPath) {
      const shardText = finalContent(repoRoot, changes, shardPath);
      if (shardText == null) throw validationFailure([{
        path: `shards.${entry.field}`, category: 'missing', reason: `缺少分片文件 ${shardPath}`
      }]);
      merged[entry.field] = parseCanonicalJson(shardText, shardPath);
    }
    candidateText = JSON.stringify(merged, null, 2);
  }

  const contentValidator = createContentValidator();
  const pipeline = new CanonicalCandidatePipeline({
    contentValidator,
    ruleValidator: new CandidateRuleValidator({ contentValidator })
  });
  const projectResult = pipeline.process(candidateText, { schemaId: 'gameProject', source: info.projectPath });
  if (!projectResult.ok) throw validationFailure(projectResult.errors);
  const project = projectResult.value;
  const canonicalMain = canonicalMainFromProject(project, shardEntries);
  const currentProjectText = fs.readFileSync(path.resolve(repoRoot, info.projectPath), 'utf8');
  const currentProject = parseCanonicalJson(currentProjectText, info.projectPath);
  const projectIds = new Set([
    ...(currentProject.scenes || []).map(scene => scene?.id).filter(Boolean),
    ...(project.scenes || []).map(scene => scene?.id).filter(Boolean)
  ]);
  const finalProjectIds = new Set((project.scenes || []).map(scene => scene?.id).filter(Boolean));

  // 项目配置文件（UILayout/InputHints/gamepad/PanelLayout 等）：canonical 可写但无场景 schema，
  // 提交内容原样落盘。共享图集 atlases.json 例外——它有专用 /api/asset-transaction 原子通道。
  const configRoot = `${info.projectRoot}/config/`;
  const sharedAtlasConfigPath = `${info.projectRoot}/config/atlases.json`;
  for (const change of changes) {
    for (const candidate of [change.path || change.to, change.from].filter(Boolean)) {
      const normalized = normalizeRelative(candidate);
      if (normalized === info.projectPath || normalized === `${info.sceneRoot}_scene_order.json`) continue;
      if (shardByPath.has(normalized)) continue;
      if (normalized.startsWith(configRoot) && normalized.endsWith('.json') && normalized !== sharedAtlasConfigPath) continue;
      if (!normalized.startsWith(info.sceneRoot) || !normalized.endsWith('.json')) {
        throw Object.assign(new Error(`非当前项目 canonical JSON 路径: ${normalized}`), { statusCode: 403 });
      }
      const sceneId = path.posix.basename(normalized, '.json');
      if (!projectIds.has(sceneId)) {
        throw Object.assign(new Error(`场景路径不在当前项目 closure: ${sceneId}`), { statusCode: 403 });
      }
    }
  }

  const sceneValidator = new CanonicalSceneValidator();
  const orderPath = `${info.sceneRoot}_scene_order.json`;
  const orderText = finalContent(repoRoot, changes, orderPath);
  if (orderText == null) throw validationFailure([{ path: '', category: 'missing', reason: '场景列表不得删除' }]);
  const orderResult = sceneValidator.validateSceneOrder(orderText, { source: orderPath, project });
  if (!orderResult.ok) throw validationFailure(orderResult.errors);
  const orderIds = Object.keys(orderResult.value.scenes || {});
  const closureErrors = orderIds.filter(id => !finalProjectIds.has(id)).map(id => ({
    path: `scenes.${id}`, category: 'referenceFailed', reason: `场景列表 ID 未在项目登记: ${id}`
  }));
  if (closureErrors.length) throw validationFailure(closureErrors);

  const sceneValues = new Map();
  for (const sceneId of orderIds) {
    const scenePath = `${info.sceneRoot}${sceneId}.json`;
    const sceneText = finalContent(repoRoot, changes, scenePath);
    if (sceneText == null) throw validationFailure([{ path: `scenes.${sceneId}`, category: 'missing', reason: `缺少场景文件 ${sceneId}` }]);
    const result = sceneValidator.validateScene(sceneText, { source: scenePath, sceneId, project });
    if (!result.ok) throw validationFailure(result.errors);
    sceneValues.set(scenePath, result.value);
  }
  const canonicalChanges = changes.map(change => {
    if (change.operation === 'delete') return change;
    const target = normalizeRelative(change.path || change.to);
    let value = null;
    if (target === info.projectPath) value = canonicalMain;
    else if (shardByPath.has(target)) value = project[shardByPath.get(target).field];
    else if (target === orderPath) value = orderResult.value;
    else if (sceneValues.has(target)) value = sceneValues.get(target);
    return value == null ? change : { ...change, content: `${JSON.stringify(value, null, 2)}\n` };
  });
  return { project, order: orderResult.value, changes: canonicalChanges };
}
export function editorFileAPIPlugin({ repoRoot, allowedProjectPaths = [] } = {}) {
  const root = path.resolve(repoRoot || '.');
  const projects = allowedProjectPaths.map(normalizeRelative);
  const sceneRoots = projects.map(projectPath => path.resolve(root, canonicalInfo(projectPath).sceneRoot));
  const shardRoots = projects.map(projectPath => path.resolve(root, canonicalInfo(projectPath).shardRoot));
  const adapter = new AtomicDiskAdapter({ repositoryRoot: root });
  let recovery = null;

  return {
    name: 'editor-file-api',
    apply: 'serve',
    configureServer(server) {
      recovery = recovery || adapter.initialize();
      const notifiedRevisions = new Map();
      const sceneCommitEvent = 'yijian18:canonical-scene-commit';
      const projectCommitEvent = 'yijian18:canonical-project-commit';
      // SXX(-CNN) + 大地图坐标走廊块 s_行_列（如 s_5_8）均可热同步
      const canonicalSceneId = /^(?:S(?:0[1-9]|1[0-4])(?:-C\d{2})?|s_\d{1,2}_\d{1,2})$/;
      const logger = server.config?.logger || console;
      const resolveProjectCommit = filePath => {
        const absolutePath = path.resolve(String(filePath || ''));
        const relativePath = normalizeRelative(path.relative(root, absolutePath));
        for (const projectPath of projects) {
          const info = canonicalInfo(projectPath);
          // 主文件与分片文件都触发项目级热同步
          const isShardFile = relativePath.startsWith(info.shardRoot) && relativePath.endsWith('.json');
          if (relativePath !== info.projectPath && !isShardFile) continue;
          return {
            absolutePath,
            relativePath,
            projectPath: info.projectPath,
            gameId: path.posix.basename(info.projectRoot)
          };
        }
        return null;
      };
      const resolveSceneCommit = filePath => {
        const absolutePath = path.resolve(String(filePath || ''));
        const relativePath = normalizeRelative(path.relative(root, absolutePath));
        for (const projectPath of projects) {
          const info = canonicalInfo(projectPath);
          if (!relativePath.startsWith(info.sceneRoot)) continue;
          const fileName = relativePath.slice(info.sceneRoot.length);
          if (!fileName || fileName.includes('/') || !fileName.endsWith('.json') || fileName.startsWith('_')) continue;
          const sceneId = fileName.slice(0, -'.json'.length);
          if (!canonicalSceneId.test(sceneId)) continue;
          return {
            absolutePath,
            relativePath,
            projectPath: info.projectPath,
            gameId: path.posix.basename(info.projectRoot),
            sceneId
          };
        }
        return null;
      };
      // watcher.add() 可能为已有文件补发 add；先记录启动基线，避免服务器启动时误报全部场景。
      for (const canonicalRoot of [...sceneRoots, ...shardRoots]) {
        try {
          for (const fileName of fs.readdirSync(canonicalRoot)) {
            const commit = resolveSceneCommit(path.join(canonicalRoot, fileName))
              || resolveProjectCommit(path.join(canonicalRoot, fileName));
            if (!commit) continue;
            const stat = fs.statSync(commit.absolutePath);
            if (stat.isFile()) notifiedRevisions.set(commit.relativePath, `${stat.mtimeMs}:${stat.size}`);
          }
        } catch (error) {
          logger.warn(`[EditorFileApiPlugin][CanonicalHotSync] baselineFailed=${error?.message || error}`);
        }
      }
      const notifyProjectCommit = (filePath, source = 'transaction') => {
        const commit = resolveProjectCommit(filePath);
        if (!commit) return false;
        let stat;
        try {
          stat = fs.statSync(commit.absolutePath);
          if (!stat.isFile()) return false;
        } catch (error) {
          logger.warn(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} projectPath=${commit.projectPath} statFailed=${error?.message || error}`);
          return false;
        }
        const revision = `${stat.mtimeMs}:${stat.size}`;
        if (notifiedRevisions.get(commit.relativePath) === revision) {
          /* 火堆项目 HMR 排障日志：
          logger.info(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} projectPath=${commit.projectPath} revision=${revision} wsSent=false duplicate=true`);
          */
          return false;
        }
        try {
          server.ws.send({
            type: 'custom',
            event: projectCommitEvent,
            data: {
              gameId: commit.gameId,
              projectPath: commit.projectPath,
              revision,
              ts: Date.now()
            }
          });
          notifiedRevisions.set(commit.relativePath, revision);
          /* 火堆项目 HMR 排障日志：
          logger.info(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} projectPath=${commit.projectPath} revision=${revision} wsSent=true`);
          */
          return true;
        } catch (error) {
          logger.warn(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} projectPath=${commit.projectPath} revision=${revision} wsSent=false error=${error?.message || error}`);
          return false;
        }
      };
      const notifySceneCommit = (filePath, source = 'transaction') => {
        if (resolveProjectCommit(filePath)) return notifyProjectCommit(filePath, source);
        const commit = resolveSceneCommit(filePath);
        if (!commit) return false;
        let stat;
        try {
          stat = fs.statSync(commit.absolutePath);
          if (!stat.isFile()) return false;
        } catch (error) {
          logger.warn(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} sceneId=${commit.sceneId} statFailed=${error?.message || error}`);
          return false;
        }
        const revision = `${stat.mtimeMs}:${stat.size}`;
        if (notifiedRevisions.get(commit.relativePath) === revision) {
          logger.info(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} sceneId=${commit.sceneId} revision=${revision} wsSent=false duplicate=true`);
          return false;
        }
        try {
          server.ws.send({
            type: 'custom',
            event: sceneCommitEvent,
            data: {
              gameId: commit.gameId,
              projectPath: commit.projectPath,
              sceneId: commit.sceneId,
              revision,
              ts: Date.now()
            }
          });
          notifiedRevisions.set(commit.relativePath, revision);
          logger.info(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} sceneId=${commit.sceneId} revision=${revision} wsSent=true`);
          return true;
        } catch (error) {
          logger.warn(`[EditorFileApiPlugin][CanonicalHotSync] source=${source} sceneId=${commit.sceneId} revision=${revision} wsSent=false error=${error?.message || error}`);
          return false;
        }
      };
      const handleCanonicalAdd = filePath => { notifySceneCommit(filePath, 'add'); };
      const handleCanonicalChange = filePath => { notifySceneCommit(filePath, 'change'); };
      server.watcher.add([...sceneRoots, ...shardRoots]);
      server.watcher.on('add', handleCanonicalAdd);
      server.watcher.on('change', handleCanonicalChange);
      server.httpServer?.once('close', () => {
        server.watcher.off('add', handleCanonicalAdd);
        server.watcher.off('change', handleCanonicalChange);
        notifiedRevisions.clear();
      });

      server.middlewares.use(async (req, res, next) => {
        try {
          if (req.method === 'POST' && req.url === '/api/asset-transaction') {
            await recovery;
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) {
              return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            }
            if (!body.catalog || typeof body.catalog !== 'object' || Array.isArray(body.catalog)) {
              return reply(res, 400, { ok: false, committed: false, error: 'catalog 必须是对象' });
            }
            const info = canonicalInfo(projectPath);
            let prepared;
            const result = await adapter.commitPrepared(() => {
              prepared = prepareSharedAtlasTransaction({
                repoRoot: root,
                projectPath,
                projectRoot: info.projectRoot,
                sceneRoot: info.sceneRoot,
                catalog: body.catalog
              });
              return prepared.changes;
            });
            if (!result.ok) {
              return reply(res, 500, { ...result, error: result.error?.message || '共享图集磁盘提交失败' });
            }
            return reply(res, 200, {
              ...result,
              catalog: prepared.catalog,
              manifest: prepared.manifest
            });
          }

          // 「导入即登记」：场景编辑器导入图片后把稳定 imageId upsert 进 Asset Manifest。
          // save-file 对 manifest 路径 409 拦截，此处是普通图片条目的唯一登记通道。
          if (req.method === 'POST' && req.url === '/api/scene-image-asset-transaction') {
            await recovery;
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) {
              return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            }
            const info = canonicalInfo(projectPath);
            let prepared;
            const result = await adapter.commitPrepared(() => {
              prepared = prepareSceneImageAssetTransaction({
                repoRoot: root,
                projectPath,
                projectRoot: info.projectRoot,
                imageAssets: body.imageAssets
              });
              return prepared.changes;
            });
            if (!result.ok) {
              return reply(res, 500, { ...result, error: result.error?.message || '场景图片 Manifest 登记失败' });
            }
            return reply(res, 200, { ...result, manifest: prepared.manifest });
          }

          // 音频登记：把磁盘 assets/audio/ 下真实存在的音频文件 upsert 进 Asset Manifest
          // （runtime2D.mode='audio'），运行时由 AssetManager 注册进 AudioManager。
          if (req.method === 'POST' && req.url === '/api/scene-audio-asset-transaction') {
            await recovery;
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) {
              return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            }
            const info = canonicalInfo(projectPath);
            let prepared;
            const result = await adapter.commitPrepared(() => {
              prepared = prepareSceneAudioAssetTransaction({
                repoRoot: root,
                projectPath,
                projectRoot: info.projectRoot,
                audioAssets: body.audioAssets
              });
              return prepared.changes;
            });
            if (!result.ok) {
              return reply(res, 500, { ...result, error: result.error?.message || '音频 Manifest 登记失败' });
            }
            return reply(res, 200, { ...result, manifest: prepared.manifest });
          }

          // 骨骼动画资产：骨骼 JSON 落盘 + Asset Manifest 原子同步（编辑器保存通道）
          if (req.method === 'POST' && req.url === '/api/skeleton-asset-transaction') {
            await recovery;
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) {
              return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            }
            const info = canonicalInfo(projectPath);
            // 动作预设通道：presets 存在且无 skeletons → 写 anim-presets/，不动 Manifest
            if (Array.isArray(body.presets) && body.presets.length > 0 && !body.skeletons) {
              let presetPrepared;
              const presetResult = await adapter.commitPrepared(() => {
                presetPrepared = prepareAnimPresetTransaction({
                  repoRoot: root,
                  projectPath,
                  projectRoot: info.projectRoot,
                  presets: body.presets
                });
                return presetPrepared.changes;
              });
              if (!presetResult.ok) {
                return reply(res, 500, { ...presetResult, error: presetResult.error?.message || '动作预设磁盘提交失败' });
              }
              return reply(res, 200, { ...presetResult, presets: presetPrepared.presets });
            }
            let prepared;
            const result = await adapter.commitPrepared(() => {
              prepared = prepareSkeletonAssetTransaction({
                repoRoot: root,
                projectPath,
                projectRoot: info.projectRoot,
                skeletons: body.skeletons
              });
              return prepared.changes;
            });
            if (!result.ok) {
              return reply(res, 500, { ...result, error: result.error?.message || '骨骼资产磁盘提交失败' });
            }
            return reply(res, 200, { ...result, manifest: prepared.manifest, skeletons: prepared.skeletons });
          }

          // 绑骨：设计图截图 → 按骨段分区 + 图集打包 + 挂点换算（只返回 JSON，不写盘）
          if (req.method === 'POST' && req.url === '/api/skeleton-bind') {
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) {
              return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            }
            const info = canonicalInfo(projectPath);
            const sourceRelative = normalizeRelative(body.sourceImagePath);
            // resolveInside 同时兜住「./../」越权与空路径
            const sourceAbsolute = resolveInside(root, `${info.projectRoot}/${sourceRelative}`);
            const result = await bindSkeletonParts({
              sourceAbsolutePath: sourceAbsolute,
              bones: body.bones,
              pxPerUnit: body.pxPerUnit,
              designHeight: body.designHeight,
              pxJoints: body.pxJoints,
              atlasWidth: body.atlasWidth,
              headCutoff: body.headCutoff
            });
            return reply(res, 200, result);
          }

          if (req.method === 'POST' && req.url === '/api/library-item-image-transaction') {
            await recovery;
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) {
              return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            }
            const info = canonicalInfo(projectPath);
            let prepared;
            const result = await adapter.commitPrepared(() => {
              prepared = prepareLibraryItemImageTransaction({
                repoRoot: root,
                projectPath,
                projectRoot: info.projectRoot,
                library: body.library,
                imageUpdates: body.imageUpdates,
                canonicalizeProject: candidateProject => {
                  // 分片工程：候选源自主文件（不含分片字段），校验前先并回磁盘分片内容；
                  // 候选已携带的字段（如本次的 library）以候选为准，其余从磁盘补齐。
                  const shardEntries = normalizeShardDeclaration(candidateProject);
                  let candidateText = `${JSON.stringify(candidateProject, null, 2)}\n`;
                  if (shardEntries.length > 0) {
                    const info = canonicalInfo(projectPath);
                    const merged = { ...candidateProject };
                    for (const { field, path: shardRel } of shardEntries) {
                      if (merged[field] !== undefined) continue;
                      merged[field] = JSON.parse(fs.readFileSync(path.resolve(root, `${info.projectRoot}/${shardRel}`), 'utf8'));
                    }
                    candidateText = `${JSON.stringify(merged, null, 2)}\n`;
                  }
                  const validated = validateCanonicalChangeSet(root, projectPath, [{
                    operation: 'replace',
                    path: projectPath,
                    content: candidateText
                  }]);
                  return validated.project;
                }
              });
              return prepared.changes;
            });
            if (!result.ok) {
              return reply(res, 500, { ...result, error: result.error?.message || '内容库图片磁盘提交失败' });
            }
            return reply(res, 200, { ...result, project: prepared.project, manifest: prepared.manifest });
          }

          if (req.method === 'POST' && req.url === '/api/canonical-transaction') {
            await recovery;
            const body = await parseBody(req);
            const projectPath = normalizeRelative(body.projectPath);
            if (!projects.includes(projectPath)) return reply(res, 403, { ok: false, committed: false, error: '非当前项目' });
            if (!Array.isArray(body.changes) || body.changes.length === 0) {
              return reply(res, 400, { ok: false, committed: false, error: 'changes 不能为空' });
            }
            /* 火堆内容库提交排障日志：
            logger.info('[EditorFileApiPlugin][CanonicalTransaction] received', {
              projectPath,
              repositoryRoot: root,
              changes: body.changes.map(change => ({
                operation: change.operation,
                path: normalizeRelative(change.path || change.to),
                from: change.from ? normalizeRelative(change.from) : undefined
              }))
            });
            */
            let validated;
            const result = await adapter.commitPrepared(() => {
              validated = validateCanonicalChangeSet(root, projectPath, body.changes);
              /* 火堆内容库提交排障日志：
              const campfirePresentation = validated.project.library?.items
                ?.find(item => item?.id === 'story.s01.campfire')?.campfirePresentation?.presentation || null;
              logger.info('[EditorFileApiPlugin][CanonicalTransaction] validated', {
                projectPath,
                canonicalChanges: validated.changes.map(change => ({ operation: change.operation, path: change.path })),
                campfirePresentation
              });
              */
              return validated.changes;
            });
            if (!result.ok) return reply(res, 500, { ...result, error: result.error?.message || '磁盘提交失败' });
            /* 火堆内容库提交排障日志：
            logger.info('[EditorFileApiPlugin][CanonicalTransaction] committed', {
              projectPath,
              repositoryRoot: root,
              transactionId: result.transactionId,
              committed: result.committed
            });
            */
            for (const change of validated.changes) {
              if (change.operation === 'delete') continue;
              const target = normalizeRelative(change.path || change.to);
              if (target) notifySceneCommit(path.resolve(root, target));
            }
            return reply(res, 200, result);
          }

          if (req.method === 'POST' && req.url === '/api/save-file'
            && req.headers?.['x-save-file-path']) {
            // 原始文本直传：调用方（存档文件镜像）已持有完整 JSON 字符串，避免再次
            // JSON.stringify 包裹与转义几十 MB 内容。
            let rawPath = '';
            try {
              rawPath = decodeURIComponent(String(req.headers['x-save-file-path']));
            } catch (_error) {
              return reply(res, 400, { error: '无效的 x-save-file-path' });
            }
            const filePath = normalizeRelative(rawPath);
            if (isCanonicalPath(filePath, projects)) {
              return reply(res, 409, {
                ok: false,
                error: 'canonical 项目/场景只能通过 /api/canonical-transaction 提交'
              });
            }
            if (isSharedAtlasAssetPath(filePath, projects)) {
              return reply(res, 409, {
                ok: false,
                error: '共享图集 catalog 与 Asset Manifest 只能通过 /api/asset-transaction 原子提交'
              });
            }
            if (!filePath) return reply(res, 400, { error: '缺少 path' });
            const rawContent = await parseRawBody(req);
            if (String(filePath).toLowerCase().endsWith('.json')) {
              try {
                assertCleanUtf8Text(rawContent, filePath);
              } catch (guardError) {
                return reply(res, 422, { ok: false, error: guardError.message, code: guardError.code, hits: guardError.hits });
              }
            }
            const target = resolveInside(root, filePath);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, rawContent, 'utf8');
            return reply(res, 200, { ok: true, path: filePath });
          }

          if (req.method === 'POST' && req.url === '/api/save-file') {
            const body = await parseBody(req);
            const filePath = normalizeRelative(body.path);
            if (isCanonicalPath(filePath, projects)) {
              return reply(res, 409, {
                ok: false,
                error: 'canonical 项目/场景只能通过 /api/canonical-transaction 提交'
              });
            }
            if (isSharedAtlasAssetPath(filePath, projects)) {
              return reply(res, 409, {
                ok: false,
                error: '共享图集 catalog 与 Asset Manifest 只能通过 /api/asset-transaction 原子提交'
              });
            }
            if (!filePath || body.content === undefined) return reply(res, 400, { error: '缺少 path 或 content' });
            if (!['utf8', 'base64'].includes(body.encoding || 'utf8')) return reply(res, 400, { error: '不支持的文件编码' });
            // 乱码防线：utf8 写入的 JSON 内容若已含 U+FFFD 替换符（文本损坏）一律拒绝落盘，
            // 防止编辑器侧把损坏文本写回内容库、逐次保存递增损坏（2026-11-24 dialogues/library）。
            const utf8Content = body.encoding === 'base64' ? null : String(body.content);
            if (utf8Content !== null && String(filePath).toLowerCase().endsWith('.json')) {
              try {
                assertCleanUtf8Text(utf8Content, filePath);
              } catch (guardError) {
                return reply(res, 422, { ok: false, error: guardError.message, code: guardError.code, hits: guardError.hits });
              }
            }
            const target = resolveInside(root, filePath);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            const content = body.encoding === 'base64' ? Buffer.from(body.content, 'base64') : String(body.content);
            fs.writeFileSync(target, content, body.encoding === 'base64' ? undefined : 'utf8');
            return reply(res, 200, { ok: true, path: filePath });
          }

          if (req.method === 'GET' && req.url?.startsWith('/api/read-file')) {
            const url = new URL(req.url, 'http://localhost');
            const filePath = normalizeRelative(url.searchParams.get('path'));
            if (!filePath) return reply(res, 400, { error: '缺少 path 参数' });
            const target = resolveInside(root, filePath);
            if (!fs.existsSync(target)) return reply(res, 404, { error: '文件不存在', path: filePath });
            return reply(res, 200, { ok: true, content: fs.readFileSync(target, 'utf8') });
          }

          if (req.method === 'GET' && req.url?.startsWith('/api/list-files')) {
            const url = new URL(req.url, 'http://localhost');
            const dirPath = normalizeRelative(url.searchParams.get('path'));
            if (!dirPath) return reply(res, 400, { error: '缺少 path 参数' });
            const target = resolveInside(root, dirPath);
            if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) return reply(res, 404, { error: '目录不存在' });
            const files = fs.readdirSync(target).map(name => ({ name, isDir: fs.statSync(path.join(target, name)).isDirectory() }));
            return reply(res, 200, { ok: true, files });
          }

          if (req.method === 'GET' && req.url?.startsWith('/api/file-size')) {
            const url = new URL(req.url, 'http://localhost');
            const filePath = normalizeRelative(url.searchParams.get('path'));
            if (!filePath) return reply(res, 400, { error: '缺少 path 参数' });
            const target = resolveInside(root, filePath);
            if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return reply(res, 404, { error: '文件不存在' });
            return reply(res, 200, { ok: true, size: fs.statSync(target).size });
          }
          next();
        } catch (error) {
          reply(res, error.statusCode || 500, {
            ok: false,
            committed: false,
            error: error.message,
            errors: error.errors || []
          });
        }
      });
    }
  };
}

// parseBody 已在定义处具名导出（编辑器保存链路单测需要直接驱动分包解码）
export { validateCanonicalChangeSet };
export default editorFileAPIPlugin;