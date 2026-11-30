/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { Logger } from './Logger.js';
import { PlaceholderAssets } from './PlaceholderAssets.js';
import { AudioManager } from './AudioManager.js';
import { parseSkeletonAsset } from '../animation/SkeletonAsset.js';

// 模块级活动皮肤根（如 'assets_001/'）：启动时由 setSkinRoot 置定（一次性，不支持热切换），
// 供少量不走 AssetManager 实例的 DOM 直连路径（登录背景等）经 AssetManager.skinPath 查询。
let activeSkinRoot = '';

/**
 * 资源管理器
 * 负责加载和管理游戏资源（图片、音频等）
 */
export class AssetManager {
    constructor(config = {}) {
        // 资源缓存
        this.images = new Map();
        // 视频缓存（全景/过场）：key -> HTMLVideoElement，仅内存持有，不插入 DOM
        this.videos = new Map();
        this.audio = new Map();

        // 加载队列
        this.loadQueue = [];
        this.loadedCount = 0;
        this.totalCount = 0;

        // 加载状态
        this.isLoading = false;
        this.loadProgress = 0;

        // 精灵图集数据
        this.spriteSheets = new Map();

        // 稳定资源 Manifest：条目可同时由 assetId 和 imageId 查询。
        this.manifestEntries = new Map();
        this.manifestAliases = new Map();
        this._manifestQueuedKeys = new Set();
        this._inflightAssets = new Map();
        this._inflightImages = new Map();
        this._failedImageLoads = new Set();
        // 骨骼动画资产缓存：stableId -> parseSkeletonAsset 产物（懒加载）
        this.skeletonAssets = new Map();
        this._inflightSkeletons = new Map();
        this._failedSkeletonLoads = new Set();
        this._activeLoadBatches = 0;
        this._loadGeneration = 0;
        this._loadProgressListeners = new Set();

        // 占位符资源生成器
        this.placeholderAssets = new PlaceholderAssets();

        // 音频管理器
        this.audioManager = new AudioManager();

        // 资源基础路径（默认空字符串，所有路径相对于 HTML 页面）
        this.assetBasePath = '';
        this.setAssetBasePath(config.assetBasePath || '');

        // 皮肤根目录（换肤）：'001' → 'assets_001/'；为空 = 使用默认 assets/
        this.skinRoot = '';
        if (config.assetSkin) this.setSkinRoot(config.assetSkin);
    }

    /**
     * 设置皮肤根目录（启动期一次性，不支持热切换）
     * @param {string} skin - 皮肤名，如 '001'；或完整目录名 'assets_001'；空值清除回默认
     */
    setSkinRoot(skin) {
        AssetManager.activateSkin(skin);
        this.skinRoot = activeSkinRoot;
        if (this.skinRoot) {
            Logger.log(`AssetManager: 皮肤根目录 = ${this.skinRoot}`);
        }
    }

    /**
     * 仅置定模块级活动皮肤根（不动实例）：供先于游戏 boot 渲染的 DOM 直连路径
     * （登录背景等）在 AssetManager 实例创建前激活换肤。
     * @param {string} skin - 皮肤名，如 '001'；或完整目录名 'assets_001'；空值清除回默认
     */
    static activateSkin(skin) {
        const raw = String(skin ?? '').trim().replace(/\/+$/, '');
        if (!raw || raw === 'assets') {
            activeSkinRoot = '';
            return;
        }
        activeSkinRoot = raw.startsWith('assets') ? `${raw}/` : `assets_${raw}/`;
    }

    /**
     * 皮肤重写：把以 'assets/' 开头的工程路径替换为当前皮肤根（如 'assets_001/images/x.png'）。
     * 皮肤未启用时原样返回。
     * @param {string} path - 形如 'assets/images/x.png' 的工程路径或已解析 URL
     * @returns {string}
     */
    static skinPath(path) {
        if (!path || !activeSkinRoot) return path;
        const str = String(path);
        // 已带基础目录前缀的完整 URL（如 'example/game/assets/images/x.png'）只重写末段 'assets/'
        const idx = str.lastIndexOf('assets/');
        if (idx === -1) return str;
        return str.slice(0, idx) + activeSkinRoot + str.slice(idx + 'assets/'.length);
    }

    /**
     * 从启动环境解析皮肤配置（优先级：URL ?skin= > localStorage）。
     * 项目级默认（game.project.json system.assetSkin）由加载流程在两者未命中时兜底。
     * @returns {string|null}
     */
    static resolveStartupSkin() {
        try {
            if (typeof window !== 'undefined' && window.location?.search) {
                const urlSkin = new URLSearchParams(window.location.search).get('skin');
                if (urlSkin) return urlSkin;
            }
            if (typeof localStorage !== 'undefined') {
                const stored = localStorage.getItem('yijian18.skin');
                if (stored) return stored;
            }
        } catch { /* 非浏览器环境忽略 */ }
        return null;
    }

    /**
     * 计算皮肤加载失败的回退 URL：皮肤根段换回默认 'assets/'（皮肤包允许只覆盖部分图）。
     * 非皮肤路径返回 null。
     * @param {string} url - 已解析的资源 URL
     * @returns {string|null}
     */
    getSkinFallbackUrl(url) {
        if (!this.skinRoot || !url) return null;
        const idx = String(url).indexOf(this.skinRoot);
        if (idx === -1) return null;
        return `${url.slice(0, idx)}assets/${url.slice(idx + this.skinRoot.length)}`;
    }

    /**
     * 设置资源基础路径
     * 用于 demo/示例项目隔离引擎代码中的硬编码路径
     * @param {string} basePath - 基础路径，如 'assets/' 或 'assets/images/'
     */
    setAssetBasePath(basePath) {
        // 保证以 / 结尾
        if (basePath && !basePath.endsWith('/')) {
            basePath += '/';
        }
        this.assetBasePath = basePath || '';
    }

    /**
     * 拼接资源完整路径。若 Manifest 已给出带基础目录的工程路径，不重复拼接。
     * 启用皮肤时把路径中的 'assets/' 根段重写为皮肤根（如 'assets_001/images/x.png'），
     * 兼容 assetBasePath='assets/'（路径自带前缀）与 basePath 为空（引擎补前缀）两种约定。
     * @param {string} relativePath - 相对路径
     * @returns {string} 完整路径
     */
    resolveAssetPath(relativePath) {
        if (!relativePath) return relativePath;
        if (/^(https?:|data:|blob:|\/)/.test(relativePath)) return relativePath;
        let path = relativePath;
        if (this.assetBasePath && !path.startsWith(this.assetBasePath)) {
            path = this.assetBasePath + path;
        }
        if (this.skinRoot) {
            const idx = path.indexOf('assets/');
            if (idx !== -1) {
                path = path.slice(0, idx) + this.skinRoot + path.slice(idx + 'assets/'.length);
            }
        }
        return path;
    }

    /**
     * 注册经过内容校验的 Asset Manifest。默认只建立稳定 ID 索引，不触发 I/O；
     * 旧调用方如确需全量队列，必须显式传入 enqueueImages:true。
     * @param {{assets:Array<Object>}} manifest
     * @param {{basePath?:string,enqueueImages?:boolean}} options
     * @returns {{registered:number,indexed:number,queued:number}}
     */
    registerManifest(manifest, { basePath = '', enqueueImages = false } = {}) {
        if (!manifest || !Array.isArray(manifest.assets)) {
            throw new TypeError('AssetManager.registerManifest: manifest.assets 必须是数组');
        }
        if (!this._multiBackendAssets) this._multiBackendAssets = new Map();

        let registered = 0;
        let indexed = 0;
        let queued = 0;
        for (const entry of manifest.assets) {
            if (!entry?.assetId) continue;
            const ids = [entry.assetId, entry.imageId].filter(Boolean);
            const key = entry.imageId || entry.assetId;
            for (const id of ids) {
                this.manifestEntries.set(id, entry);
                this.manifestAliases.set(id, key);
                indexed++;
            }
            registered++;

            // 'atlas' 条目（共享图集）本体同样是一张图：登记 descriptor 后
            // getImage/getAsset 可按需补载（Scene1Terrain 等图集消费者依赖）。
            const mode2d = entry.runtime2D?.mode;
            const isVideo = mode2d === 'video';
            if (mode2d === 'audio') {
                // 音频 cue：登记进 AudioManager（music 默认循环；sfx 默认单次）。
                // 不建 image descriptor、不进预载队列——BGM 在场景切换时才需要真正加载。
                if (entry.runtime2D.path) {
                    const url = this.resolveAssetPath(`${basePath || ''}${entry.runtime2D.path}`);
                    const audioMeta = entry.audio || {};
                    const volume = Number.isFinite(audioMeta.volume) ? audioMeta.volume : undefined;
                    if (audioMeta.kind === 'sfx') {
                        this.audioManager.addSound(key, url, { volume, loop: audioMeta.loop === true });
                    } else {
                        this.audioManager.addMusic(key, url, { volume, loop: audioMeta.loop !== false });
                    }
                }
                continue;
            }
            if ((mode2d !== 'image' && mode2d !== 'atlas' && !isVideo) || !entry.runtime2D.path) continue;
            const rawPath = `${basePath || ''}${entry.runtime2D.path}`;
            const url = this.resolveAssetPath(rawPath);
            const descriptor = { name: key, key, type: isVideo ? 'video' : 'image', url, backends: ['2d', '3d'], manifestEntry: entry };
            for (const id of ids) this._multiBackendAssets.set(id, [descriptor]);

            // 视频体积大，永不进预加载队列：仅在 getVideo/loadAsset 时懒加载。
            if (isVideo || !enqueueImages) continue;
            const alreadyQueued = this._manifestQueuedKeys.has(key)
                || this.loadQueue.some(asset => asset.type === 'image' && asset.key === key);
            if (!this.images.has(key) && !alreadyQueued) {
                this.addImage(key, url);
                this._manifestQueuedKeys.add(key);
                queued++;
            }
        }
        return { registered, indexed, queued };
    }

    /** @returns {Object|null} */
    getManifestEntry(assetIdOrImageId) {
        return this.manifestEntries.get(assetIdOrImageId) || null;
    }

    /**
     * 将稳定 ID 解析为可加载的运行时描述符，不把 ID 当作 URL。
     * @param {string} assetIdOrImageId
     * @param {'2d'|'3d'} mode
     * @returns {Object|null}
     */
    resolveManifestAsset(assetIdOrImageId, mode = '2d') {
        const entry = this.getManifestEntry(assetIdOrImageId);
        if (!entry) return null;
        if (mode === '3d' && entry.runtime3D?.mode === 'model' && entry.runtime3D.path) {
            return {
                key: entry.assetId,
                assetId: entry.assetId,
                imageId: entry.imageId || null,
                type: 'gltf',
                mode: '3d',
                url: this.resolveAssetPath(entry.runtime3D.path),
                entry
            };
        }
        const runtime = entry.runtime2D;
        if (!runtime?.path) return null;
        return {
            key: entry.imageId || entry.assetId,
            assetId: entry.assetId,
            imageId: entry.imageId || null,
            type: runtime.mode,
            mode: '2d',
            url: this.resolveAssetPath(runtime.path),
            entry
        };
    }

    /**
     * 添加图片资源到加载队列
     * @param {string} key - 资源键名
     * @param {string} url - 资源URL
     */
    addImage(key, url) {
        this.loadQueue.push({
            type: 'image',
            key,
            url
        });
        this.totalCount++;
    }

    /**
     * 添加音频资源到加载队列
     * @param {string} key - 资源键名
     * @param {string} url - 资源URL
     */
    addAudio(key, url) {
        this.loadQueue.push({
            type: 'audio',
            key,
            url
        });
        this.totalCount++;
    }

    /**
     * 添加精灵图集
     * @param {string} key - 图集键名
     * @param {object} data - 图集数据
     */
    addSpriteSheet(key, data) {
        this.spriteSheets.set(key, data);
    }

    /**
     * 加载所有队列中的资源
     * @returns {Promise<void>}
     */
    async loadAll() {
        if (this.loadQueue.length === 0) {
            Logger.log('AssetManager: No assets to load');
            return;
        }

        const batch = this.loadQueue.splice(0, this.loadQueue.length);
        this._beginLoadBatch(batch.length);

        Logger.log(`AssetManager: Loading ${batch.length} queued assets...`);

        const promises = batch.map(async asset => {
            await this.loadAssetWithFallback(asset);
            this._markLoadItemComplete();
        });

        try {
            await Promise.all(promises);
            Logger.log('AssetManager: All queued assets loaded successfully');
        } catch (error) {
            console.error('AssetManager: Failed to load some assets', error);

            // 尝试加载占位符资源作为降级方案
            console.warn('AssetManager: Loading placeholder assets as fallback');
            this.loadPlaceholderAssets();
        } finally {
            this._endLoadBatch();
        }
    }

    /**
     * 加载资源并提供降级方案
     * @param {object} asset - 资源对象
     * @returns {Promise<void>}
     */
    async loadAssetWithFallback(asset) {
        try {
            await this.loadAsset(asset);
        } catch (error) {
            console.warn(`AssetManager: Failed to load ${asset.key}, using fallback`, error);
            
            // 为失败的资源创建占位符
            if (asset.type === 'image') {
                this.createFallbackImage(asset.key);
            }
            
            // 继续加载，不抛出错误；批次进度由调用方统一提交。
        }
    }

    /**
     * 为失败的图片创建降级占位符
     * @param {string} key - 资源键名
     */
    createFallbackImage(key) {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        
        // 绘制简单的占位符
        ctx.fillStyle = '#ff6b6b';
        ctx.fillRect(0, 0, 64, 64);
        ctx.fillStyle = '#ffffff';
        ctx.font = '12px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Missing', 32, 28);
        ctx.fillText('Asset', 32, 42);
        
        this.images.set(key, canvas);
        Logger.log(`AssetManager: Created fallback image for ${key}`);
    }

    /**
     * 加载单个资源。字符串参数按 Manifest 稳定 ID 解析；对象参数保留旧队列兼容。
     * @param {object|string} asset - 资源描述符或稳定 assetId/imageId
     * @param {{mode?:'2d'|'3d',signal?:AbortSignal,required?:boolean}} options
     * @returns {Promise<*>}
     */
    async loadAsset(asset, { mode = '2d', signal = null, required = true } = {}) {
        const manifestRequest = typeof asset === 'string';
        const descriptor = manifestRequest ? this.resolveManifestAsset(asset, mode) : asset;
        if (!descriptor?.key || !descriptor?.type || !descriptor?.url) {
            if (!required) return null;
            throw new Error(`AssetManager: 未找到可加载资源 ${String(asset)}`);
        }
        if (signal?.aborted) throw new Error(`AssetManager: 资源加载已取消 ${descriptor.key}`);

        const key = this.manifestAliases.get(descriptor.key) || descriptor.key;
        const cached = descriptor.type === 'audio'
            ? this.audio.get(key)
            : descriptor.type === 'video'
                ? this.videos.get(key)
                : this.images.get(key);
        if (cached) return cached;

        const inflightKey = `${descriptor.type}:${key}`;
        let promise = this._inflightAssets.get(inflightKey);
        if (!promise) {
            promise = (async () => {
                if (descriptor.type === 'image' || descriptor.type === 'texture' || descriptor.type === 'atlas') {
                    return this.loadImage(key, descriptor.url);
                }
                if (descriptor.type === 'skeleton') return this.loadSkeletonAsset(key, descriptor.url);
                if (descriptor.type === 'audio') return this.loadAudioFile(key, descriptor.url);
                if (descriptor.type === 'video') return this.loadVideo(key, descriptor.url);
                throw new Error(`AssetManager: 不支持按需加载类型 ${descriptor.type}`);
            })();
            this._inflightAssets.set(inflightKey, promise);
            promise.finally(() => {
                if (this._inflightAssets.get(inflightKey) === promise) this._inflightAssets.delete(inflightKey);
            }).catch(() => {});
        }

        try {
            const result = await promise;
            if (signal?.aborted) throw new Error(`AssetManager: 资源加载已取消 ${key}`);
            return result;
        } catch (error) {
            console.error(`AssetManager: Failed to load ${key}`, error);
            throw error;
        }
    }

    /** 按稳定 ID 并行加载一个 chunk 所需资源；不会扫描或加载整个 Manifest。 */
    async loadAssets(assetIds, options = {}) {
        const candidates = assetIds == null
            ? []
            : typeof assetIds[Symbol.iterator] === 'function'
                ? [...assetIds]
                : [];
        const ids = [...new Set(candidates
            .filter(id => typeof id === 'string' && id.trim())
            .map(id => id.trim()))];
        if (ids.length === 0) return { loaded: [], count: 0 };
        this._beginLoadBatch(ids.length);
        Logger.log(`AssetManager: Loading ${ids.length} targeted assets...`);
        try {
            const loaded = await Promise.all(ids.map(async id => {
                const result = await this.loadAsset(id, options);
                this._markLoadItemComplete();
                Logger.log(`AssetManager: Loaded ${id} (${this.loadedCount}/${this.totalCount})`);
                return result;
            }));
            Logger.log('AssetManager: Targeted assets loaded successfully');
            return { loaded, count: loaded.length };
        } finally {
            this._endLoadBatch();
        }
    }

    /**
     * 返回当前真实资源批次的只读快照。
     * @returns {{completed:number,total:number,progress:number,isLoading:boolean}}
     */
    getLoadSnapshot() {
        const completed = Math.max(0, Number(this.loadedCount) || 0);
        const total = Math.max(0, Number(this.totalCount) || 0);
        const progress = total > 0 ? Math.min(1, completed / total) : 0;
        return Object.freeze({
            completed,
            total,
            progress,
            isLoading: this.isLoading
        });
    }

    /**
     * 订阅真实资源批次进度；返回的函数用于注销监听。
     * @param {(snapshot:{completed:number,total:number,progress:number,isLoading:boolean})=>void} listener
     * @returns {()=>void}
     */
    onLoadProgress(listener) {
        if (typeof listener !== 'function') {
            throw new TypeError('AssetManager.onLoadProgress: listener 必须是函数');
        }
        this._loadProgressListeners.add(listener);
        return () => this._loadProgressListeners.delete(listener);
    }

    _emitLoadProgress() {
        if (this._loadProgressListeners.size === 0) return;
        const snapshot = this.getLoadSnapshot();
        for (const listener of [...this._loadProgressListeners]) {
            try {
                listener(snapshot);
            } catch (error) {
                console.warn('AssetManager: load progress listener failed', error);
            }
        }
    }

    _beginLoadBatch(total) {
        if (this._activeLoadBatches === 0) {
            this.loadedCount = 0;
            this.totalCount = 0;
            this.loadProgress = 0;
        }
        this._activeLoadBatches++;
        this.totalCount += Math.max(0, Number(total) || 0);
        this.isLoading = true;
        this._emitLoadProgress();
    }

    _markLoadItemComplete() {
        this.loadedCount++;
        this.loadProgress = this.totalCount > 0 ? this.loadedCount / this.totalCount : 1;
        this._emitLoadProgress();
    }

    _endLoadBatch() {
        this._activeLoadBatches = Math.max(0, this._activeLoadBatches - 1);
        this.isLoading = this._activeLoadBatches > 0;
        if (!this.isLoading && this.totalCount > 0) {
            this.loadProgress = this.loadedCount / this.totalCount;
        }
        this._emitLoadProgress();
    }

    /**
     * 加载图片资源
     * @param {string} key - 资源键名
     * @param {string} url - 图片URL
     * @returns {Promise<HTMLImageElement>}
     */
    loadImage(key, url) {
        const resolvedKey = this.manifestAliases.get(key) || key;
        const cached = this.images.get(resolvedKey);
        if (cached) return Promise.resolve(cached);
        const existing = this._inflightImages.get(resolvedKey);
        if (existing) return existing;

        const generation = this._loadGeneration;
        // 皮肤缺图回退：皮肤根下加载失败时自动重试默认 assets/ 同名路径（皮肤包允许只覆盖部分图）
        const skinFallbackUrl = this.getSkinFallbackUrl(url);
        const promise = new Promise((resolve, reject) => {
            const img = new Image();
            let triedSkinFallback = false;

            img.onload = () => {
                if (generation !== this._loadGeneration) {
                    reject(new Error(`AssetManager: 已取消过期图片加载 ${resolvedKey}`));
                    return;
                }
                this.images.set(resolvedKey, img);
                // 异步预解码：下载完成≠像素就绪，首次 drawImage 才同步解码会造成
                // 实体首绘 40ms+ 尖峰；decode() 在后台完成解码供后续绘制直接使用
                this._predecodeImage(img);
                resolve(img);
            };

            img.onerror = () => {
                if (skinFallbackUrl && !triedSkinFallback) {
                    triedSkinFallback = true;
                    Logger.log(`AssetManager: 皮肤缺图回退 ${url} -> ${skinFallbackUrl}`);
                    img.src = skinFallbackUrl;
                    return;
                }
                reject(new Error(`Failed to load image: ${url}`));
            };

            img.src = url;
        });
        this._inflightImages.set(resolvedKey, promise);
        promise.finally(() => {
            if (this._inflightImages.get(resolvedKey) === promise) this._inflightImages.delete(resolvedKey);
        }).catch(() => {});
        return promise;
    }

    /**
     * 加载音频资源
     * @param {string} key - 资源键名
     * @param {string} url - 音频URL
     * @returns {Promise<HTMLAudioElement>}
     */
    loadAudioFile(key, url) {
        return new Promise((resolve, reject) => {
            const audio = new Audio();
            
            audio.oncanplaythrough = () => {
                this.audio.set(key, audio);
                resolve(audio);
            };
            
            audio.onerror = () => {
                reject(new Error(`Failed to load audio: ${url}`));
            };
            
            audio.src = url;
        });
    }

    /**
     * 获取图片资源
     * @param {string} key - 资源键名
     * @returns {HTMLImageElement|null}
     */
    getImage(key) {
        const resolvedKey = this.manifestAliases.get(key) || key;
        const cached = this.images.get(resolvedKey);
        if (cached) return cached;
        // 清单已登记但尚未加载的图像按需补载（死亡掉落等运行期才首次渲染的资源）：
        // 本次仍返回 null 走手绘兜底，图到位后下一帧自然显示。
        // 已发起/进行中/已知失败的键不再重复告警（避免渲染期逐帧刷屏）；无法发起加载才告警。
        const requested = this._requestManifestImage(resolvedKey);
        if (!requested && !this._failedImageLoads.has(resolvedKey)) {
            console.warn(`AssetManager: Image '${key}' not found`);
        }
        return null;
    }

    /** 按 manifest 描述符按需加载图像（仅限 registerManifest 登记过的稳定 ID）。
     * @returns {Promise|null} 加载 Promise（已就位/进行中返回已完成 Promise）；无法发起时返回 null */
    _requestManifestImage(resolvedKey) {
        if (this._failedImageLoads.has(resolvedKey)) return null;
        if (this.images.has(resolvedKey)) return Promise.resolve();
        const inflight = this._inflightImages.get(resolvedKey);
        if (inflight) return inflight;
        const descriptor = this._multiBackendAssets?.get(resolvedKey)?.find(entry => entry?.type === 'image' && entry?.url);
        const url = descriptor?.url;
        if (!url) return null;
        const promise = this.loadImage(resolvedKey, url).catch(error => {
            this._failedImageLoads.add(resolvedKey);
            console.warn(`AssetManager: 图片按需加载失败 '${resolvedKey}'`, error?.message || error);
        });
        return promise;
    }

    /**
     * 加载视频资源（全景/过场）。返回尚未插入 DOM 的 HTMLVideoElement，
     * 由调用方（PanoramaOverlay）drawImage 绘制到画布。
     * @param {string} key - 资源键名
     * @param {string} url - 视频 URL
     * @returns {Promise<HTMLVideoElement>}
     */
    loadVideo(key, url) {
        const resolvedKey = this.manifestAliases.get(key) || key;
        const cached = this.videos.get(resolvedKey);
        if (cached) return Promise.resolve(cached);
        const existing = this._inflightVideos?.get(resolvedKey);
        if (existing) return existing;

        if (!this._inflightVideos) this._inflightVideos = new Map();
        const promise = new Promise((resolve, reject) => {
            const video = document.createElement('video');
            video.playsInline = true;
            video.preload = 'auto';
            video.loop = false;
            video.muted = true;
            video.crossOrigin = 'anonymous';
            const cleanup = () => {
                video.removeEventListener('loadeddata', onLoaded);
                video.removeEventListener('error', onError);
            };
            const onLoaded = () => {
                cleanup();
                this.videos.set(resolvedKey, video);
                resolve(video);
            };
            const onError = () => {
                cleanup();
                reject(new Error(`Failed to load video: ${url}`));
            };
            video.addEventListener('loadeddata', onLoaded);
            video.addEventListener('error', onError);
            video.src = url;
            video.load();
        });
        this._inflightVideos.set(resolvedKey, promise);
        promise.finally(() => {
            if (this._inflightVideos.get(resolvedKey) === promise) this._inflightVideos.delete(resolvedKey);
        }).catch(() => {});
        return promise;
    }

    /**
     * 获取视频资源；未加载时发起懒加载并返回 null（调用方下一帧重试或 await loadAsset）。
     * @param {string} key - 资源键名
     * @returns {HTMLVideoElement|null}
     */
    getVideo(key) {
        const resolvedKey = this.manifestAliases.get(key) || key;
        const cached = this.videos.get(resolvedKey);
        if (cached) return cached;
        const descriptor = this._multiBackendAssets?.get(resolvedKey)?.find(entry => entry?.type === 'video' && entry?.url);
        if (descriptor) this.loadVideo(resolvedKey, descriptor.url).catch(() => {});
        return null;
    }

    /**
     * 获取骨骼动画资产（parseSkeletonAsset 产物）。
     * 未加载时触发异步加载，本帧返回 null（渲染走兜底，到位后自然显示）。
     * @param {string} assetIdOrImageId - 骨骼资产稳定 ID
     * @returns {Object|null}
     */
    getSkeletonAsset(assetIdOrImageId) {
        const resolvedKey = this.manifestAliases.get(assetIdOrImageId) || assetIdOrImageId;
        const cached = this.skeletonAssets.get(resolvedKey);
        if (cached) return cached;
        this._requestSkeletonAsset(resolvedKey);
        return null;
    }

    _requestSkeletonAsset(resolvedKey) {
        if (this._failedSkeletonLoads.has(resolvedKey)) return;
        if (this.skeletonAssets.has(resolvedKey) || this._inflightSkeletons.has(resolvedKey)) return;
        const entry = this.getManifestEntry(resolvedKey);
        if (entry?.runtime2D?.mode !== 'skeleton' || !entry.runtime2D.path) return;
        const url = this.resolveAssetPath(entry.runtime2D.path);
        const promise = this.loadSkeletonAsset(resolvedKey, url);
        this._inflightSkeletons.set(resolvedKey, promise);
        promise.finally(() => {
            if (this._inflightSkeletons.get(resolvedKey) === promise) this._inflightSkeletons.delete(resolvedKey);
        }).catch(() => {});
    }

    /**
     * 清空骨骼资产缓存（编辑器热重载：manifest/骨架 JSON 变化后免刷新重载）。
     * 正在使用的 SkeletonComponent 仍持旧引用，渲染每帧 getSkeletonAsset 未命中
     * 会自动重新加载并 setSkeletonAsset 换新——无需调用方逐组件清理。
     * @param {string} [assetId] 只清指定骨架；缺省清全部
     */
    clearSkeletonAssets(assetId) {
        if (assetId) {
            const resolvedKey = this.manifestAliases.get(assetId) || assetId;
            this.skeletonAssets.delete(resolvedKey);
            this._failedSkeletonLoads.delete(resolvedKey);
            this._failedSkeletonLoads.delete(assetId);
            return;
        }
        this.skeletonAssets.clear();
        this._failedSkeletonLoads.clear();
    }

    /** 拉取并解析骨骼 JSON；附件引用的图片全部热加载完成后才对外发布资产，
     *  保证首次渲染时部件/body 贴图必然就位（避免渲染期按需补载的首帧缺口）。 */
    async loadSkeletonAsset(key, url) {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const doc = await response.json();
            const parsed = parseSkeletonAsset(doc);
            if (!parsed) throw new Error('骨骼资产结构无效');
            const imageWaits = [];
            for (const slot of parsed.slots) {
                const ref = slot.attachment?.assetId || slot.attachment?.spriteSheet;
                if (!ref) continue;
                const alias = this.manifestAliases.get(ref) || ref;
                const pending = this._requestManifestImage(alias);
                if (pending) imageWaits.push(pending.catch(() => {}));
            }
            if (imageWaits.length > 0) await Promise.all(imageWaits);
            this.skeletonAssets.set(key, parsed);
            return parsed;
        } catch (error) {
            this._failedSkeletonLoads.add(key);
            console.error(`AssetManager: 骨骼资产加载失败 ${key}`, error);
            throw error;
        }
    }

    /**
     * 获取资源（getImage的别名，用于兼容）
     * 阶段 A：保持现有行为；支持可选 mode 参数用于多后端资源选择
     * @param {string} key - 资源键名
     * @param {'2d'|'3d'} [mode] - 期望的后端模式
     * @returns {HTMLImageElement|null}
     */
    getAsset(key, mode) {
        // 多后端注册表优先
        if (this._multiBackendAssets) {
            const entry = this._multiBackendAssets.get(key);
            if (entry) {
                const matched = this._pickBackendVariant(entry, mode);
                if (matched) return matched;
            }
        }
        return this.getImage(key);
    }

    /**
     * 注册多后端资源
     * @param {string} name
     * @param {{ type: 'image'|'texture'|'gltf'|'audio', url: string, backends?: ('2d'|'3d')[] }} desc
     */
    registerAsset(name, desc) {
        if (!desc) return;
        if (!this._multiBackendAssets) this._multiBackendAssets = new Map();
        const arr = this._multiBackendAssets.get(name) || [];
        arr.push({ ...desc, name, backends: desc.backends || ['2d', '3d'] });
        this._multiBackendAssets.set(name, arr);

        // 约定：image/texture 类型会在 loadAll 时加载到 this.images
        if (desc.type === 'image' || desc.type === 'texture') {
            this.addImage(name, desc.url);
        }
    }

    /**
     * 从注册表中选择一份与 mode 匹配的条目对应的已加载资源
     * @private
     */
    _pickBackendVariant(entries, mode) {
        if (!mode) return null;
        for (const entry of entries) {
            if (entry.backends.includes(mode)) {
                // 目前主要支持图像资源；后续 M6+ 可扩展 glTF/Texture
                if (entry.type === 'image' || entry.type === 'texture') {
                    return this.images.get(entry.url) || this.images.get(entry.name) || null;
                }
            }
        }
        return null;
    }

    /**
     * 获取音频资源
     * @param {string} key - 资源键名
     * @returns {HTMLAudioElement|null}
     */
    getAudio(key) {
        if (!this.audio.has(key)) {
            console.warn(`AssetManager: Audio '${key}' not found`);
            return null;
        }
        return this.audio.get(key);
    }

    /**
     * 获取精灵图集
     * @param {string} key - 图集键名
     * @returns {object|null}
     */
    getSpriteSheet(key) {
        if (!this.spriteSheets.has(key)) {
            console.warn(`AssetManager: Sprite sheet '${key}' not found`);
            return null;
        }
        return this.spriteSheets.get(key);
    }

    /**
     * 获取加载进度
     * @returns {number} 0-1之间的进度值
     */
    getProgress() {
        return this.loadProgress;
    }

    /**
     * 检查资源是否已加载
     * @param {string} key - 资源键名
     * @returns {boolean}
     */
    hasImage(key) {
        return this.images.has(this.manifestAliases.get(key) || key);
    }

    /**
     * 检查音频是否已加载
     * @param {string} key - 资源键名
     * @returns {boolean}
     */
    hasAudio(key) {
        return this.audio.has(key);
    }

    /**
     * 清除所有资源
     */
    clear() {
        this.images.clear();
        for (const video of this.videos.values()) {
            try { video.pause(); } catch { /* ignore */ }
        }
        this.videos.clear();
        this.audio.clear();
        this.spriteSheets.clear();
        this.manifestEntries.clear();
        this.manifestAliases.clear();
        this._manifestQueuedKeys.clear();
        this._loadGeneration++;
        this._inflightAssets.clear();
        this._inflightImages.clear();
        this._inflightVideos?.clear?.();
        this._activeLoadBatches = 0;
        this.isLoading = false;
        this._multiBackendAssets?.clear?.();
        this.loadQueue = [];
        this.loadedCount = 0;
        this.totalCount = 0;
        this.loadProgress = 0;
        this._emitLoadProgress();
        Logger.log('AssetManager: All assets cleared');
    }

    /**
     * 清除特定资源
     * @param {string} key - 资源键名
     */
    remove(key) {
        const resolvedKey = this.manifestAliases.get(key) || key;
        this.images.delete(resolvedKey);
        // 失效同键的在途请求与失败记录：编辑器覆盖同路径图片后需要能重新发起加载。
        this._inflightImages.delete(resolvedKey);
        this._failedImageLoads.delete(resolvedKey);
        const video = this.videos.get(resolvedKey);
        if (video) {
            try { video.pause(); } catch { /* ignore */ }
            video.removeAttribute?.('src');
            video.load?.();
        }
        this.videos.delete(resolvedKey);
        this.audio.delete(key);
        this.spriteSheets.delete(key);
        this._manifestQueuedKeys.delete(resolvedKey);
    }

    /**
     * 生成并加载占位符资源
     * 用于快速开发，无需外部图片文件
     */
    loadPlaceholderAssets() {
        Logger.log('AssetManager: Loading placeholder assets...');

        // 加载4x8动画精灵（玩家角色）
        this.loadAnimatedSpriteImage('player_animated', this.resolveAssetPath('images/girl.png'));

        // 九宫格方向精灵（用于玩家）
        const characterClasses = ['warrior', 'strategist', 'archer', 'refugee'];
        // 仅 refugee.png 存在真实图片，其余职业直接使用占位符，避免无效加载请求
        const realImageClasses = ['refugee'];
        characterClasses.forEach(className => {
            if (realImageClasses.includes(className)) {
                const realImagePath = this.resolveAssetPath(`images/${className}.png`);
                this.loadDirectionalSpriteImage(className, realImagePath);
            } else {
                const directional = this.placeholderAssets.createDirectionalSprite(className, 32);
                this.images.set(`directional_${className}`, directional);
            }

            // 保留旧的单帧精灵作为备用
            const sprite = this.placeholderAssets.createCharacterSprite(className, 64);
            this.images.set(`character_${className}`, sprite);
        });

        // 敌人精灵（4x8动画格式）
        const animatedEnemyTypes = ['wild_dog', 'soldier', 'government_soldier', 'bandit', 'starving', 'refugee'];
        animatedEnemyTypes.forEach(enemyType => {
            const sprite = this.placeholderAssets.createAnimatedEnemySprite(enemyType, 64);
            this.images.set(`enemy_animated_${enemyType}`, sprite);
        });

        // 敌人精灵（旧格式备用）
        const enemyTypes = ['slime', 'goblin', 'skeleton'];
        enemyTypes.forEach(enemyType => {
            const sprite = this.placeholderAssets.createEnemySprite(enemyType, 64);
            this.images.set(`enemy_${enemyType}`, sprite);
        });

        // 技能图标
        const skills = ['attack', 'fireball', 'heal', 'shield', 'arrow', 'frost'];
        skills.forEach(skillName => {
            const icon = this.placeholderAssets.createSkillIcon(skillName, 48);
            this.images.set(`skill_${skillName}`, icon);
        });

        // UI元素
        const uiElements = [
            { type: 'healthbar_bg', width: 200, height: 20 },
            { type: 'healthbar_fill', width: 196, height: 16 },
            { type: 'manabar_fill', width: 196, height: 16 },
            { type: 'button', width: 150, height: 40 },
            { type: 'panel', width: 300, height: 200 }
        ];
        uiElements.forEach(({ type, width, height }) => {
            const element = this.placeholderAssets.createUIElement(type, width, height);
            this.images.set(`ui_${type}`, element);
        });

        // 粒子纹理
        const particleTypes = ['fire', 'heal', 'frost', 'spark'];
        particleTypes.forEach(particleType => {
            const texture = this.placeholderAssets.createParticleTexture(particleType, 16);
            this.images.set(`particle_${particleType}`, texture);
        });

        Logger.log('AssetManager: Placeholder assets loaded successfully');
        Logger.log('AssetManager: 已加载的图片资源:', Array.from(this.images.keys()));
    }

    /**
     * 加载九宫格方向精灵图片
     * @param {string} className - 职业名称
     * @param {string} imagePath - 图片路径
     */
    loadDirectionalSpriteImage(className, imagePath) {
        const key = `directional_${className}`;
        
        // 先设置占位符
        const placeholder = this.placeholderAssets.createDirectionalSprite(className, 32);
        this.images.set(key, placeholder);
        
        // 尝试加载真实图片
        const img = new Image();
        img.onload = () => {
            this._predecodeImage(img);
            this.images.set(key, img);
            Logger.log(`AssetManager: 成功加载真实精灵图 ${key} (${img.width}x${img.height})`);
        };
        img.onerror = () => {
            Logger.log(`AssetManager: 无法加载 ${imagePath}，使用占位符`);
        };
        img.src = imagePath;
    }

    /**
     * 加载4x9动画精灵图片
     * @param {string} key - 资源键名
     * @param {string} imagePath - 图片路径
     */
    loadAnimatedSpriteImage(key, imagePath) {
        // 先设置4x8占位符canvas，避免加载期间 getImage 返回 null
        const placeholder = this.placeholderAssets.createAnimatedEnemySprite('refugee', 64);
        this.images.set(key, placeholder);
        
        // 尝试加载真实图片
        const img = new Image();
        img.onload = () => {
            this._predecodeImage(img);
            this.images.set(key, img);
            Logger.log(`AssetManager: 成功加载动画精灵图 ${key} (${img.width}x${img.height})`);
        };
        img.onerror = () => {
            Logger.log(`AssetManager: 无法加载 ${imagePath}，使用占位符渲染`);
        };
        img.src = imagePath;
    }

    /**
     * 触发浏览器异步解码（预热）。decode 失败静默——个别浏览器/图源不支持时
     * 退回原有首次绘制解码行为，无副作用。
     * @param {HTMLImageElement} img - 已完成加载的图片
     */
    _predecodeImage(img) {
        try {
            const decoding = typeof img.decode === 'function' ? img.decode() : null;
            if (decoding && typeof decoding.catch === 'function') decoding.catch(() => {});
        } catch {
            // 预解码是纯优化，任何异常都静默忽略
        }
    }

    /**
     * 获取占位符资源生成器
     * @returns {PlaceholderAssets}
     */
    getPlaceholderAssets() {
        return this.placeholderAssets;
    }

    /**
     * 获取音频管理器
     * @returns {AudioManager}
     */
    getAudioManager() {
        return this.audioManager;
    }

    /**
     * 加载占位符音效
     * 注意：这些是占位符，实际游戏应该使用真实的音频文件
     */
    loadPlaceholderSounds() {
        Logger.log('AudioManager: Placeholder sounds would be loaded here');
        Logger.log('Note: Actual audio files should be added to assets/audio/ directory');
        
        // 示例：如果有真实音频文件，可以这样加载
        // this.audioManager.addSound('attack', 'assets/audio/attack.mp3');
        // this.audioManager.addSound('skill', 'assets/audio/skill.mp3');
        // this.audioManager.addMusic('bgm', 'assets/audio/background.mp3');
    }
}
