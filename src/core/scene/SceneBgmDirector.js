/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * SceneBgmDirector - 数据驱动的场景背景音乐编排器。
 *
 * 音乐本身不在这里编辑或注册：场景 JSON 顶层 `audio` 字段声明「这个场景播什么」，本编排器
 * 只按场景 ID 把两者接起来。bgm 支持两种引用形态：
 *
 *   sceneData.audio = { bgm: 'assets/audio/s01_bgm.mp3' }  // 相对路径：免登记直接播放
 *   sceneData.audio = { bgm: 'audio.s01.wind' }            // Manifest 音频资产 ID
 *
 * 语义：
 * - 场景声明了 bgm → 播放（AudioManager.playMusic 同曲幂等，相邻场景同曲无缝续播）；
 *   路径形态按需注册一次 cue（key=`path:<相对路径>`，循环播放），URL 由 resolveAudioUrl 解析；
 * - 场景未声明 bgm → 只回收自己启动的音乐（淡出），不碰场景专属 director（如 S09）
 *   正在播的曲子——所有权用「启动 key 对比当前曲」判定，避免误停他人音乐。
 * - 音量以 manifest 条目的 audio.volume 为准，淡入开关跟随场景声明。
 *
 * 不拥有音频资源；无 audioManager、文件缺失或 Manifest 未登记对应 cue 时安全降级 no-op。
 */
/** 音频引用形态判定：含路径分隔符或音频扩展名 = 相对路径（免登记直接播放）；否则为 Manifest 资产 ID。 */
const AUDIO_PATH_REFERENCE_PATTERN = /(\/|\\)|\.(mp3|ogg|wav|m4a|aac|flac|webm)$/i;

export class SceneBgmDirector {
    /**
     * @param {Object} options
     * @param {Object|null} options.audioManager - 场景唯一 AudioManager
     * @param {function(sceneId): {bgm: string, fadeIn?: boolean}|null} options.getSceneAudio
     *        按场景 ID 返回 canonical sceneData.audio（未配置返回 null）
     * @param {function(path): string} [options.resolveAudioUrl] - 把相对路径解析为可播放 URL（默认原样透传）
     */
    constructor({ audioManager = null, getSceneAudio = null, resolveAudioUrl = null } = {}) {
        this.audioManager = audioManager;
        this.getSceneAudio = typeof getSceneAudio === 'function' ? getSceneAudio : (() => null);
        this.resolveAudioUrl = typeof resolveAudioUrl === 'function' ? resolveAudioUrl : (path => path);
        this._startedKey = null;
    }

    /**
     * 场景切换/存档恢复时同步音乐。返回是否触发了音乐操作。
     * @param {string} sceneId
     * @returns {boolean}
     */
    syncScene(sceneId) {
        const audio = this.audioManager;
        if (!audio) return false;
        const config = this.getSceneAudio(sceneId) || null;
        const bgmValue = typeof config?.bgm === 'string' ? config.bgm.trim() : '';
        if (!bgmValue) return this._releaseIfOwned();

        const isPath = AUDIO_PATH_REFERENCE_PATTERN.test(bgmValue);
        // 音量以 manifest 条目的 audio.volume 为准（addMusic 注册时已应用），
        // 场景级不再二次覆写，避免绕过 masterVolume/musicVolume 统一调节。
        if (isPath) {
            // 相对路径直接播放：按需注册一次 cue（key 固定，重复 sync 不重建 Audio 元素）
            const key = `path:${bgmValue}`;
            if (!audio.hasMusic?.(key)) {
                audio.addMusic?.(key, this.resolveAudioUrl(bgmValue), { loop: true });
            }
            if (!audio.hasMusic?.(key)) return this._releaseIfOwned();
            const started = audio.playMusic?.(key, config.fadeIn !== false) !== false;
            if (started) this._startedKey = key;
            else this._releaseIfOwned();
            return started;
        }

        if (audio.hasMusic?.(bgmValue)) {
            const started = audio.playMusic?.(bgmValue, config.fadeIn !== false) !== false;
            if (started) this._startedKey = bgmValue;
            else this._releaseIfOwned();
            return started;
        }

        // cue 未登记：只回收自己启动的音乐。
        return this._releaseIfOwned();
    }

    /** 只回收自己启动的音乐（不碰场景专属 director 正在播的曲子）。 */
    _releaseIfOwned() {
        const audio = this.audioManager;
        if (this._startedKey && audio?.getCurrentMusic?.() === this._startedKey) {
            audio.stopMusic?.(true);
        }
        this._startedKey = null;
        return false;
    }

    /** 释放所有权（不主动停曲，交给场景释放流程统一静音）。 */
    dispose() {
        this._startedKey = null;
        this.audioManager = null;
    }
}

export default SceneBgmDirector;
