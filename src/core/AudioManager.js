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

/** 音频设置持久化键（音乐/音效开关与音量，跨会话保留）。 */
const AUDIO_SETTINGS_STORAGE_KEY = 'yijian18-audio-settings-v1';

function clamp01(value) {
    return Math.max(0, Math.min(1, Number(value) || 0));
}

/**
 * 音频管理器
 * 负责管理游戏音效和背景音乐
 */
export class AudioManager {
    constructor() {
        // 音频缓存
        this.sounds = new Map();
        this.music = new Map();
        
        // 当前播放的背景音乐
        this.currentMusic = null;
        this.currentMusicKey = null;
        
        // 音量设置
        this.masterVolume = 1.0;
        this.soundVolume = 0.7;
        this.musicVolume = 0.5;
        
        // 音乐/音效独立开关（系统设置面板控制；关闭≠静音，只作用于各自轨道）
        this.musicEnabled = true;
        this.soundEnabled = true;
        // 音乐关闭期间记住最后请求的曲目，重新开启时恢复播放
        this._suspendedMusicKey = null;

        // 音效轨 Web Audio 池：解码缓存 + 活动实例注册表；HTMLAudio 为回退路径
        this._audioBuffers = new Map();      // key → AudioBuffer（每 cue 解码一次，常驻）
        this._decodingBuffers = new Map();   // key → Promise（并发去重）
        this._activeWebSources = new Map();  // key → Set<{source, gainNode, baseVolume}>
        this._webAudioAvailable = false;
        this._audioUnlockBound = false;

        // 静音状态
        this.muted = false;
        
        // 音频上下文（用于Web Audio API）
        this.audioContext = null;
        
        Logger.log('AudioManager: Initialized');

        this._loadPersistedAudioSettings();
    }

    /** 从 localStorage 恢复音乐/音效开关与音量（非浏览器环境安全跳过）。 */
    _loadPersistedAudioSettings() {
        try {
            if (typeof localStorage === 'undefined') return;
            const raw = localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY);
            if (!raw) return;
            const settings = JSON.parse(raw);
            if (settings && typeof settings === 'object') {
                if (typeof settings.musicVolume === 'number') this.musicVolume = clamp01(settings.musicVolume);
                if (typeof settings.soundVolume === 'number') this.soundVolume = clamp01(settings.soundVolume);
                if (typeof settings.musicEnabled === 'boolean') this.musicEnabled = settings.musicEnabled;
                if (typeof settings.soundEnabled === 'boolean') this.soundEnabled = settings.soundEnabled;
            }
        } catch (error) {
            console.warn('AudioManager: 音频设置恢复失败', error);
        }
    }

    _persistAudioSettings() {
        try {
            if (typeof localStorage === 'undefined') return;
            localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify({
                musicEnabled: this.musicEnabled,
                soundEnabled: this.soundEnabled,
                musicVolume: this.musicVolume,
                soundVolume: this.soundVolume
            }));
        } catch { /* 持久化失败不影响播放 */ }
    }

    /**
     * 音乐轨开关：关闭淡出当前 BGM 并记住曲目；重新开启时恢复播放该曲目。
     * @param {boolean} enabled
     */
    setMusicEnabled(enabled) {
        this.musicEnabled = enabled === true;
        if (!this.musicEnabled) {
            this._suspendedMusicKey = this.currentMusicKey || this._suspendedMusicKey;
            this.stopMusic(true);
        } else {
            const key = this._suspendedMusicKey;
            this._suspendedMusicKey = null;
            if (key && !this.muted && this.hasMusic(key)) this.playMusic(key, true);
        }
        this._persistAudioSettings();
        Logger.log(`AudioManager: Music enabled = ${this.musicEnabled}`);
    }

    /**
     * 音效轨开关：关闭立即停掉所有在播实例；重新开启不自动补播（音效是一次性的）。
     * @param {boolean} enabled
     */
    setSoundEnabled(enabled) {
        this.soundEnabled = enabled === true;
        if (!this.soundEnabled) {
            this.sounds.forEach(soundData => {
                soundData.instances.forEach(audio => audio.pause());
                soundData.instances = [];
            });
            for (const registry of this._activeWebSources.values()) {
                for (const entry of registry) {
                    try { entry.source.stop(); } catch { /* ignore */ }
                    try { entry.source.disconnect(); } catch { /* ignore */ }
                    try { entry.gainNode.disconnect(); } catch { /* ignore */ }
                }
            }
            this._activeWebSources.clear();
        }
        this._persistAudioSettings();
        Logger.log(`AudioManager: Sound enabled = ${this.soundEnabled}`);
    }

    /**
     * 初始化音频上下文（幂等）。jsdom/无 Web Audio 环境安全返回 null（音效走 HTMLAudio 回退）。
     */
    initAudioContext() {
        if (this._webAudioAvailable) return this.audioContext;
        if (typeof window === 'undefined') return null;
        try {
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextCtor) return null;
            this.audioContext = new AudioContextCtor();
            this._webAudioAvailable = true;
            Logger.log('AudioManager: Audio context initialized');
        } catch (error) {
            this._webAudioAvailable = false;
            console.warn('AudioManager: Web Audio API not supported', error);
        }
        return this.audioContext;
    }

    /**
     * 确保音频上下文就绪，并绑定首次用户交互解锁（浏览器自动播放策略：
     * AudioContext 初始为 suspended，需用户手势 resume）。
     */
    _ensureAudioContext() {
        if (typeof document === 'undefined') return null;
        if (!this._audioUnlockBound) {
            this._audioUnlockBound = true;
            const unlock = () => {
                const context = this.initAudioContext();
                if (context?.state === 'suspended') context.resume().catch(() => {});
            };
            document.addEventListener('pointerdown', unlock, { passive: true });
            document.addEventListener('keydown', unlock, { passive: true });
        }
        return this.initAudioContext();
    }

    /**
     * 添加音效
     * @param {string} key - 音效键名
     * @param {string} url - 音效URL
     * @param {object} options - 选项 {volume, loop}
     */
    addSound(key, url, options = {}) {
        const audio = new Audio(url);
        const baseVolume = options.volume !== undefined ? options.volume : 1.0; // cue 相对音量
        audio.volume = baseVolume * this.soundVolume * this.masterVolume;
        audio.loop = options.loop || false;
        audio.preload = 'auto';

        this.sounds.set(key, {
            audio,
            url,
            baseVolume,
            instances: [] // 用于支持同时播放多个实例
        });

        // Web Audio 预解码（战斗/技能音效首次播放零延迟；失败静默，播放时回退 HTMLAudio）
        const context = this._ensureAudioContext();
        if (context) this._getAudioBuffer(key, url).catch(() => {});

        Logger.log(`AudioManager: Sound '${key}' added`);
    }

    /**
     * 添加背景音乐
     * @param {string} key - 音乐键名
     * @param {string} url - 音乐URL
     * @param {object} options - 选项 {volume}
     */
    addMusic(key, url, options = {}) {
        const audio = new Audio(url);
        audio.volume = (options.volume ?? this.musicVolume) * this.masterVolume;
        audio.loop = options.loop !== false;
        audio.preload = 'auto';
        
        this.music.set(key, {
            audio,
            baseVolume: options.volume ?? this.musicVolume
        });
        
        Logger.log(`AudioManager: Music '${key}' added`);
    }

    /**
     * 播放音效。
     * 快路径：Web Audio 解码缓存 + AudioBufferSourceNode（纳秒级创建、并发无上限、
     * 支持 pitchJitter 音高抖动）；无 Web Audio 或解码失败时回退 HTMLAudio 克隆路径。
     * @param {string} key - 音效键名
     * @param {object} options - 选项 {volume, loop, pitchJitter}
     *        pitchJitter: 音高随机抖动幅度（0~1，0.1≈±5%——混战中同类音效不单调）
     */
    playSound(key, options = {}) {
        if (this.muted || !this.soundEnabled) return;

        const soundData = this.sounds.get(key);
        if (!soundData) {
            console.warn(`AudioManager: Sound '${key}' not found`);
            return;
        }

        // Web Audio 快路径（context 未就绪时 _ensureAudioContext 返回 null → 回退）
        if (this._ensureAudioContext()) {
            this._playWebSound(key, soundData, options);
            return;
        }
        this._playFallbackSound(key, soundData, options);
    }

    async _playWebSound(key, soundData, options) {
        try {
            const buffer = await this._getAudioBuffer(key, soundData.url);
            if (!buffer) throw new Error('解码失败');
            if (this.muted || !this.soundEnabled) return;
            const context = this.audioContext;
            if (context.state === 'suspended') context.resume().catch(() => {});

            const volume = options.volume !== undefined ? options.volume : soundData.baseVolume;
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.loop = options.loop !== undefined ? !!options.loop : false;
            if (options.pitchJitter) {
                source.playbackRate.value = Math.max(0.25, 1 + (Math.random() - 0.5) * options.pitchJitter);
            }
            const gainNode = context.createGain();
            gainNode.gain.value = volume * this.soundVolume * this.masterVolume;
            source.connect(gainNode);
            gainNode.connect(context.destination);

            const entry = { source, gainNode, baseVolume: volume };
            let registry = this._activeWebSources.get(key);
            if (!registry) {
                registry = new Set();
                this._activeWebSources.set(key, registry);
            }
            registry.add(entry);
            if (!source.loop) {
                source.onended = () => {
                    registry.delete(entry);
                    try { source.disconnect(); } catch { /* ignore */ }
                    try { gainNode.disconnect(); } catch { /* ignore */ }
                };
            }
            source.start();
        } catch (error) {
            console.warn(`AudioManager: Web Audio 播放失败，回退 HTMLAudio '${key}'`, error);
            this._playFallbackSound(key, soundData, options);
        }
    }

    /** 按 cue 解码 AudioBuffer（结果常驻缓存；并发去重；失败返回 null）。 */
    _getAudioBuffer(key, url) {
        if (this._audioBuffers.has(key)) return Promise.resolve(this._audioBuffers.get(key));
        if (!this._decodingBuffers.has(key)) {
            const promise = fetch(url)
                .then(response => {
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.arrayBuffer();
                })
                .then(arrayBuffer => this.audioContext.decodeAudioData(arrayBuffer))
                .then(buffer => {
                    this._audioBuffers.set(key, buffer);
                    this._decodingBuffers.delete(key);
                    return buffer;
                })
                .catch(error => {
                    console.warn(`AudioManager: 音频解码失败 '${key}'`, error);
                    this._decodingBuffers.delete(key);
                    return null;
                });
            this._decodingBuffers.set(key, promise);
        }
        return this._decodingBuffers.get(key);
    }

    /** HTMLAudio 回退路径（原实现：cloneNode 重叠播放），供无 Web Audio / 解码失败时使用。 */
    _playFallbackSound(key, soundData, options) {
        try {
            // 创建新的音频实例以支持重叠播放
            const audio = soundData.audio.cloneNode();
            const volume = options.volume !== undefined ? options.volume : soundData.baseVolume;
            audio.volume = volume * this.soundVolume * this.masterVolume;

            if (options.loop !== undefined) {
                audio.loop = options.loop;
            }

            // 播放音效
            const playPromise = audio.play();

            if (playPromise !== undefined) {
                playPromise.catch(error => {
                    console.warn(`AudioManager: Failed to play sound '${key}'`, error);
                });
            }

            // 清理已完成的实例
            audio.addEventListener('ended', () => {
                const index = soundData.instances.indexOf(audio);
                if (index > -1) {
                    soundData.instances.splice(index, 1);
                }
            });

            soundData.instances.push(audio);
        } catch (error) {
            console.warn(`AudioManager: Error playing sound '${key}'`, error);
        }
    }

    /**
     * 停止音效
     * @param {string} key - 音效键名
     */
    stopSound(key) {
        const soundData = this.sounds.get(key);
        if (soundData) {
            // 停止所有实例
            soundData.instances.forEach(audio => {
                audio.pause();
                audio.currentTime = 0;
            });
            soundData.instances = [];
        }
        // Web Audio 活动实例（含 loop 常驻环境音）
        const registry = this._activeWebSources.get(key);
        if (registry) {
            for (const entry of registry) {
                try { entry.source.stop(); } catch { /* ignore */ }
                try { entry.source.disconnect(); } catch { /* ignore */ }
                try { entry.gainNode.disconnect(); } catch { /* ignore */ }
            }
            this._activeWebSources.delete(key);
        }
    }

    /**
     * 播放背景音乐
     * @param {string} key - 音乐键名
     * @param {boolean} fadeIn - 是否淡入
     */
    playMusic(key, fadeIn = false) {
        if (this.muted) return;
        // 音乐轨关闭时记住最后请求曲目：重新开启（setMusicEnabled）时自动恢复
        if (!this.musicEnabled) {
            this._suspendedMusicKey = key;
            return;
        }
        
        const musicData = this.music.get(key);
        if (!musicData) {
            console.warn(`AudioManager: Music '${key}' not found`);
            return;
        }

        // 如果已经在播放相同的音乐，不做任何操作
        if (this.currentMusicKey === key && this.currentMusic && !this.currentMusic.paused) {
            return;
        }

        // 停止当前音乐
        if (this.currentMusic) {
            this.stopMusic(true);
        }

        try {
            this.currentMusic = musicData.audio;
            this.currentMusicKey = key;
            
            if (fadeIn) {
                // 淡入效果
                this.currentMusic.volume = 0;
                this.currentMusic.play();
                this.fadeVolume(this.currentMusic, musicData.baseVolume * this.masterVolume, 1000);
            } else {
                this.currentMusic.volume = musicData.baseVolume * this.masterVolume;
                this.currentMusic.play();
            }
            
            Logger.log(`AudioManager: Playing music '${key}'`);
            
        } catch (error) {
            console.warn(`AudioManager: Error playing music '${key}'`, error);
        }
    }

    /**
     * 停止背景音乐
     * @param {boolean} fadeOut - 是否淡出
     */
    stopMusic(fadeOut = false) {
        if (!this.currentMusic) return;
        
        if (fadeOut) {
            this.fadeVolume(this.currentMusic, 0, 1000, () => {
                this.currentMusic.pause();
                this.currentMusic.currentTime = 0;
                this.currentMusic = null;
                this.currentMusicKey = null;
            });
        } else {
            this.currentMusic.pause();
            this.currentMusic.currentTime = 0;
            this.currentMusic = null;
            this.currentMusicKey = null;
        }
    }

    /**
     * 暂停背景音乐
     */
    pauseMusic() {
        if (this.currentMusic) {
            this.currentMusic.pause();
        }
    }

    /**
     * 恢复背景音乐
     */
    resumeMusic() {
        if (this.currentMusic && this.currentMusic.paused && !this.muted && this.musicEnabled) {
            this.currentMusic.play();
        }
    }

    /**
     * 音量淡入淡出
     * @param {HTMLAudioElement} audio - 音频元素
     * @param {number} targetVolume - 目标音量
     * @param {number} duration - 持续时间（毫秒）
     * @param {function} callback - 完成回调
     */
    fadeVolume(audio, targetVolume, duration, callback) {
        const startVolume = audio.volume;
        const volumeChange = targetVolume - startVolume;
        const startTime = Date.now();
        
        const fade = () => {
            const elapsed = Date.now() - startTime;
            const progress = Math.min(elapsed / duration, 1);
            
            audio.volume = startVolume + volumeChange * progress;
            
            if (progress < 1) {
                requestAnimationFrame(fade);
            } else if (callback) {
                callback();
            }
        };
        
        fade();
    }

    /**
     * 设置主音量
     * @param {number} volume - 音量 (0-1)
     */
    setMasterVolume(volume) {
        this.masterVolume = Math.max(0, Math.min(1, volume));
        this.updateAllVolumes();
        Logger.log(`AudioManager: Master volume set to ${this.masterVolume}`);
    }

    /**
     * 设置音效音量
     * @param {number} volume - 音量 (0-1)
     */
    setSoundVolume(volume) {
        this.soundVolume = Math.max(0, Math.min(1, volume));
        this.updateAllVolumes();
        this._persistAudioSettings();
        Logger.log(`AudioManager: Sound volume set to ${this.soundVolume}`);
    }

    /**
     * 设置音乐音量
     * @param {number} volume - 音量 (0-1)
     */
    setMusicVolume(volume) {
        this.musicVolume = Math.max(0, Math.min(1, volume));
        this.updateAllVolumes();
        this._persistAudioSettings();
        Logger.log(`AudioManager: Music volume set to ${this.musicVolume}`);
    }

    /**
     * 更新所有音频的音量
     */
    updateAllVolumes() {
        // 更新音效音量（HTMLAudio 元素/实例 + Web Audio 活动实例）
        this.sounds.forEach(soundData => {
            soundData.audio.volume = soundData.baseVolume * this.soundVolume * this.masterVolume;
            soundData.instances.forEach(audio => {
                audio.volume = soundData.baseVolume * this.soundVolume * this.masterVolume;
            });
        });
        for (const registry of this._activeWebSources.values()) {
            for (const entry of registry) {
                entry.gainNode.gain.value = entry.baseVolume * this.soundVolume * this.masterVolume;
            }
        }

        // 更新音乐音量
        this.music.forEach((musicData, key) => {
            musicData.audio.volume = musicData.baseVolume * this.musicVolume * this.masterVolume;
        });
    }

    /**
     * 静音/取消静音
     * @param {boolean} muted - 是否静音
     */
    setMuted(muted) {
        this.muted = muted;
        
        if (muted) {
            // 暂停所有音频
            this.pauseMusic();
            this.sounds.forEach((soundData) => {
                soundData.instances.forEach(audio => audio.pause());
            });
        } else {
            // 恢复音乐
            this.resumeMusic();
        }
        
        Logger.log(`AudioManager: Muted = ${this.muted}`);
    }

    /**
     * 切换静音状态
     */
    toggleMute() {
        this.setMuted(!this.muted);
    }

    /**
     * 获取音效是否存在
     * @param {string} key - 音效键名
     * @returns {boolean}
     */
    hasSound(key) {
        return this.sounds.has(key);
    }

    /**
     * 获取音乐是否存在
     * @param {string} key - 音乐键名
     * @returns {boolean}
     */
    hasMusic(key) {
        return this.music.has(key);
    }

    /**
     * 清除所有音频
     */
    clear() {
        // 停止所有音效（含 Web Audio 活动实例）
        this.sounds.forEach((_soundData, key) => {
            this.stopSound(key);
        });
        this.sounds.clear();
        this._activeWebSources.clear();
        this._audioBuffers.clear();
        this._decodingBuffers.clear();

        // 停止音乐
        this.stopMusic();
        this.music.clear();

        Logger.log('AudioManager: All audio cleared');
    }

    /**
     * 获取当前播放的音乐键名
     * @returns {string|null}
     */
    getCurrentMusic() {
        return this.currentMusicKey;
    }

    /**
     * 获取音频统计信息
     * @returns {object}
     */
    getStats() {
        let activeSounds = 0;
        this.sounds.forEach(soundData => {
            activeSounds += soundData.instances.length;
        });
        for (const registry of this._activeWebSources.values()) {
            activeSounds += registry.size;
        }

        return {
            totalSounds: this.sounds.size,
            totalMusic: this.music.size,
            activeSounds,
            decodedBuffers: this._audioBuffers.size,
            webAudio: this._webAudioAvailable,
            currentMusic: this.currentMusicKey,
            masterVolume: this.masterVolume,
            soundVolume: this.soundVolume,
            musicVolume: this.musicVolume,
            muted: this.muted
        };
    }
}
