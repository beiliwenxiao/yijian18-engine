/**
 * 《三国张角传》入口引导脚本（由 example/sanguo_zhangjiao/index.html 内联 <script type="module"> 原样外置）。
 * 位于与 index.html 相同目录，所有相对 import 与 DOM 查找语义与原先完全一致。
 */
import { DataDrivenPrologueScene } from './scenes/DataDrivenPrologueScene.js';
        import { SceneManager } from '../../src/core/SceneManager.js';
        import { Logger } from '../../src/core/Logger.js';
        import { AssetManager } from '../../src/core/AssetManager.js';
        import { InputHints } from '../../src/core/input/InputHints.js';
        import { DialogueBox } from '../../src/ui/DialogueBox.js';
        import { SkillTreePanel } from '../../src/ui/SkillTreePanel.js';
        import { NotificationSystem } from '../../src/ui/NotificationSystem.js';
        import { InventoryPanel } from '../../src/ui/InventoryPanel.js';
        import { AttributePanel } from '../../src/ui/AttributePanel.js';
        import { PlayerInfoPanel } from '../../src/ui/PlayerInfoPanel.js';
        import { ItemIconRenderer } from '../../src/ui/ItemIconRenderer.js';
        import { SaveGameService } from '../../src/core/snapshot/SaveGameService.js';
        import { createRuntimeDocumentProjector, createSddSnapshotTransformer } from '../../src/core/snapshot/SddSaveWiring.js';
        import { CanvasDisplayScaler } from '../../src/core/CanvasDisplayScaler.js';
        import { normalizePresentationProfile } from '../../src/core/PresentationProfile.js';
        import presentationProfileData from './config/presentation.json' with { type: 'json' };
        import { PortraitsConfig } from './data/PortraitsConfig.js';
        import { SelectedCharacterStore } from './data/SelectedCharacterStore.js';
        import { createSaveStorageCore } from '../../src/platform/save/SaveStorageCore.js';
        import { createSavePickerCore } from '../../src/platform/save/SavePickerCore.js';
        import { createSaveTransferCore } from '../../src/platform/save/SaveTransferCore.js';
        import { createAutoSaveCore } from '../../src/platform/save/AutoSaveCore.js';
        import { createLoginMenuCore } from '../../src/platform/login/LoginMenuCore.js';
        import { createTouchControlsCore } from '../../src/platform/touch/TouchControlsCore.js';

        const presentationProfile = normalizePresentationProfile(presentationProfileData);
        const logicalResolution = presentationProfile.logicalResolution;
        
        // 场景管理器
        let sceneManager = null;
        let assetManager = null;
        let detachAssetLoadProgress = null;
        
        // UI组件
        let dialogueBox = null;
        let skillTreePanel = null;
        let notificationSystem = null;
        let inventoryPanel = null;
        let attributePanel = null;
        let playerInfoPanel = null;
        
        // 游戏状态
        let scene = null;
        let lastTime = performance.now();
        let fps = 60;
        let frameCount = 0;
        let fpsTime = 0;
        let projectConfig = null;
        let gameStarted = false;
        let initGamePromise = null;
        let gameLoopRunning = false;
        let gameLoopRafId = null;
        let gameLoopGeneration = 0;
        let gameLoopStartCount = 0;
        let activeSaveSlot = 1; // 当前选择的手动栏位；自动存档使用三个独立轮换栏位。
        let autosaveTimer = null;
        const AUTO_SAVE_INTERVAL_MS = 5 * 60 * 1000; // 自动存档：每 5 分钟一次（场景切换另有存档）
        // 平台模块宿主（shell）：登录/存档/摇杆/触控核心经此读写共享可变状态；
        // 引擎层模块禁止 import example/ 代码，SelectedCharacterStore 等由宿主注入。
        const shell = {};
        Object.defineProperties(shell, {
            scene: { get() { return scene; }, set(value) { scene = value; } },
            sceneManager: { get() { return sceneManager; }, set(value) { sceneManager = value; } },
            gameStarted: { get() { return gameStarted; }, set(value) { gameStarted = value; } },
            initGamePromise: { get() { return initGamePromise; }, set(value) { initGamePromise = value; } },
            projectConfig: { get() { return projectConfig; }, set(value) { projectConfig = value; } },
            activeSaveSlot: { get() { return activeSaveSlot; }, set(value) { activeSaveSlot = value; } },
            notificationSystem: { get() { return notificationSystem; }, set(value) { notificationSystem = value; } },
            lastTime: { get() { return lastTime; }, set(value) { lastTime = value; } }
        });

        const saveGames = new SaveGameService({
            gameId: 'sanguo_zhangjiao',
            slotCount: 100,
            migrateLegacyAutoSlot: false,
            useIndexedDB: true,  // 使用 IndexedDB 存储大型存档
            // SDD 双写接线（阶段 4 收敛）：工厂实现唯一（SddSaveWiring.js），产品与回归
            // 测试共用同一闭包——禁止再复制。quests/narrative 已自持运行时文档
            // （questSystem.sdd / gameLoader.sddStore，与各自 serialize 同源同步），
            // 投影时以运行时节点为准；读端带 sdd 的存档以文档节点覆盖旧链路字段
            // （覆盖面=全部投影节点：quests/narrative=运行时文档节点；player/ui/world/
            // eventJournal/clock=存档时文档节点，clock 逐字段判空跳过；标量
            // currentSceneId/campaignId/gameSchemaVersion 一并收口——restore 输入 100%
            // 由 sdd 决定；旧档无 sdd 原样走旧链路）。
            documentProjector: createRuntimeDocumentProjector(() => scene),
            snapshotTransformer: createSddSnapshotTransformer()
        });
        shell.saveGames = saveGames;

        // 先将保留的旧 slot-1..6 迁入 IndexedDB，成功复制后才清理 localStorage。
        const saveStorageReady = saveGames.migrateLegacyLocalStorage({ keepFrom: 1, keepTo: 6 })
            .then(result => {
                if (!result.ok) console.warn('旧存档迁移未完全完成', result.errors);
                return result;
            })
            .catch(error => {
                const result = { ok: false, errors: [{ code: 'legacyMigrationFailed', message: error?.message || String(error) }] };
                console.warn('旧存档迁移失败', result.errors);
                return result;
            });
        shell.saveStorageReady = saveStorageReady;

        saveGames.setAutoSaveExecutor(options => shell.autoSaveCurrentGame(options));
        saveGames.setCheckpointLoadExecutor(options => shell.loadCheckpointAutoSave(options));
        saveGames.setLatestSaveLoadExecutor(options => shell.loadLatestAutoSave(options));
        // 获取元素
        const canvas = document.getElementById('gameCanvas');
        // alpha:false（不透明主画布）：帧内每帧都会整屏铺满背景，画布不存在需要
        // 透出页面底色的区域；带 alpha 的 canvas 要按像素与背板混合，实测把它关掉
        // 后合成/光栅成本显著下降（S01 同机 A/B：rAF 均帧 31.8ms → 24.4ms，
        // >33.3ms 帧 158 → 62 / 378 帧）。
        const ctx = canvas.getContext('2d', { alpha: false });
        const gameContainer = document.getElementById('game-container');
        const displayScaler = new CanvasDisplayScaler(canvas, {
            logicalWidth: logicalResolution.width,
            logicalHeight: logicalResolution.height,
            scaleMode: logicalResolution.scaleMode,
            // Canvas2D window 模式保持与 0.0.2 相同的 CSS 像素 backing。
            // DPR=2 会把栅格像素量放大 4 倍，并把成本推迟到 RAF 回调后的浏览器绘制阶段。
            maxDpr: 1,
            maxBackingScale: 1,
            imageSmoothingQuality: 'low'
        });
        
        // window 模式：世界、相机、UI 与输入使用窗口 CSS 像素；Canvas backing 保持 1:1，避免高 DPR 栅格化长任务。
        function resizeCanvas() {
            const display = displayScaler.resize();
            gameContainer.style.setProperty('--game-display-width', `${display.cssWidth}px`);
            gameContainer.style.setProperty('--game-display-height', `${display.cssHeight}px`);
            
            if (sceneManager) {
                sceneManager.setRenderSize(display.logicalWidth, display.logicalHeight);
                const currentScene = sceneManager.getCurrentScene();
                if (currentScene && currentScene.onResize) {
                    currentScene.onResize(display.logicalWidth, display.logicalHeight);
                }
            }
        }
        // 首次加载时检测是否需要竖屏旋转，确保第一帧尺寸正确
        (function initForceLandscape() {
            const isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
            const portrait = window.innerHeight > window.innerWidth;
            if (isTouch && portrait) {
                document.body.classList.add('force-landscape');
            }
        })();
        resizeCanvas();
        window.addEventListener('resize', resizeCanvas);
        
        const loadingScreen = document.getElementById('loading-screen');
        const progressFill = document.getElementById('progress-fill');
        const loadingText = document.getElementById('loading-text');
        
        const tipsPanel = document.getElementById('tips-panel');
        const tipsTitle = document.getElementById('tips-title');
        const tipsText = document.getElementById('tips-text');

        // 跨模块稳定绑定：从不重新赋值的元素/服务直接挂到 shell。
        shell.logicalResolution = logicalResolution;
        shell.SelectedCharacterStore = SelectedCharacterStore;
        shell.canvas = canvas;
        shell.displayScaler = displayScaler;
        shell.loadingScreen = loadingScreen;
        shell.resizeCanvas = resizeCanvas;
        shell.initGame = initGame;

        // 平台核心模块（登录/存档/摇杆/触控）：工厂调用时机 = 原内联脚本执行时机，DOM 已就绪。
        // 顺序：saveStorage → savePicker → autoSave → login → touch，保证任何运行期调用前全部 API 已注册。
        Object.assign(shell, createSaveStorageCore(shell));
        Object.assign(shell, createSavePickerCore(shell));
        // 存档迁移（导入/导出）：依赖 savePicker 的 refreshContinueGameAction，先于 login 装配
        Object.assign(shell, createSaveTransferCore(shell));
        Object.assign(shell, createAutoSaveCore(shell));
        Object.assign(shell, createLoginMenuCore(shell));
        Object.assign(shell, createTouchControlsCore(shell));

        // 登录菜单底部显示当前 origin：存档 IndexedDB 按 源+浏览器profile 隔离，
        // 换端口/换域名打开会“看不到存档”，小字帮助玩家一眼自查是否走对了入口。
        const loginOriginNote = document.getElementById('login-origin-note');
        if (loginOriginNote) {
            loginOriginNote.textContent = `存档所属源：${location.origin || location.href}`;
        }

        /**
         * 系统菜单音频设置接线：音乐/音效开关 + 音量滑杆 ↔ AudioManager。
         * 开关与音量随 AudioManager 持久化（localStorage），打开菜单时回显当前值。
         */
        function bindAudioSettingsControls(audioManager) {
            if (!audioManager) return;
            const musicEnabled = document.getElementById('audio-music-enabled');
            const musicVolume = document.getElementById('audio-music-volume');
            const musicValue = document.getElementById('audio-music-volume-value');
            const sfxEnabled = document.getElementById('audio-sfx-enabled');
            const sfxVolume = document.getElementById('audio-sfx-volume');
            const sfxValue = document.getElementById('audio-sfx-volume-value');
            if (!musicEnabled || !musicVolume || !sfxEnabled || !sfxVolume) return;

            const percent = value => `${Math.round(value * 100)}%`;
            const syncFromManager = () => {
                musicEnabled.checked = audioManager.musicEnabled !== false;
                sfxEnabled.checked = audioManager.soundEnabled !== false;
                musicVolume.value = String(Math.round(audioManager.musicVolume * 100));
                sfxVolume.value = String(Math.round(audioManager.soundVolume * 100));
                musicValue.textContent = percent(audioManager.musicVolume);
                sfxValue.textContent = percent(audioManager.soundVolume);
            };
            syncFromManager();

            musicEnabled.addEventListener('change', () => audioManager.setMusicEnabled(musicEnabled.checked));
            sfxEnabled.addEventListener('change', () => audioManager.setSoundEnabled(sfxEnabled.checked));
            musicVolume.addEventListener('input', () => {
                const value = Number(musicVolume.value) / 100;
                audioManager.setMusicVolume(value);
                musicValue.textContent = percent(value);
            });
            sfxVolume.addEventListener('input', () => {
                const value = Number(sfxVolume.value) / 100;
                audioManager.setSoundVolume(value);
                sfxValue.textContent = percent(value);
            });
        }

        /**
         * 「关闭游戏界面」（截图模式，2026-12-07）：勾选后隐藏默认显示的所有
         * 画布 UI（场景 flag → 渲染管线按层门控）与触屏 DOM 按钮（body 类），
         * 游戏功能不受影响；偏好随 localStorage 持久化，场景创建时自动恢复。
         */
        const uiChromeHiddenCheckbox = document.getElementById('ui-chrome-hidden');
        function applyGameUiChromeHidden(hidden) {
            document.body.classList.toggle('ui-chrome-hidden', hidden === true);
            const sceneInstance = window.__shell?.sceneManager?.getCurrentScene?.();
            if (typeof sceneInstance?.setUiChromeHidden === 'function') sceneInstance.setUiChromeHidden(hidden === true);
            else if (sceneInstance) sceneInstance.uiChromeHidden = hidden === true;
        }
        if (uiChromeHiddenCheckbox) {
            uiChromeHiddenCheckbox.checked = localStorage.getItem('yijian.uiChromeHidden') === '1';
            applyGameUiChromeHidden(uiChromeHiddenCheckbox.checked);
            uiChromeHiddenCheckbox.addEventListener('change', () => {
                localStorage.setItem('yijian.uiChromeHidden', uiChromeHiddenCheckbox.checked ? '1' : '0');
                applyGameUiChromeHidden(uiChromeHiddenCheckbox.checked);
            });
        }

        // 为场景设置回调
        function setupSceneCallbacks(sceneInstance) {
            if (!sceneInstance) {
                console.warn('setupSceneCallbacks: 场景不存在');
                return;
            }
            
            Logger.log('setupSceneCallbacks: 为场景设置回调');
            
            // 设置对话系统回调（如果有）
            if (sceneInstance.dialogueSystem) {
                // 创建或更新 DialogueBox
                if (!dialogueBox) {
                    dialogueBox = new DialogueBox({
                        x: 100,
                        y: 370,
                        width: 600,
                        height: 200,
                        visible: false,
                        dialogueSystem: sceneInstance.dialogueSystem,
                        audioManager: sceneInstance.audioManager || assetManager?.getAudioManager?.() || null,
                        // 旁白配音相对路径解析（node.voice → AudioManager 音效轨按需注册）
                        resolveAudioUrl: path => assetManager?.resolveAssetPath?.(path) || path,
                        portraits: PortraitsConfig
                    });
                } else {
                    dialogueBox.setDialogueSystem(sceneInstance.dialogueSystem);
                    dialogueBox.setAudioManager?.(sceneInstance.audioManager || assetManager?.getAudioManager?.() || null);
                    dialogueBox.setResolveAudioUrl?.(path => assetManager?.resolveAssetPath?.(path) || path);
                }
                
                // 当对话开始时显示对话框
                sceneInstance.dialogueSystem.onStart(() => {
                    dialogueBox.show();
                });
                
                // 当对话结束时隐藏对话框
                sceneInstance.dialogueSystem.onEnd(() => {
                    dialogueBox.hide();
                });
                
                // 如果对话已经在进行中，立即显示对话框
                if (sceneInstance.dialogueSystem.isDialogueActive()) {
                    dialogueBox.show();
                }
            }
            
            // 设置通知系统回调（用于第二幕）
            if (sceneInstance.setNotificationCallback) {
                sceneInstance.setNotificationCallback((message, type) => {
                    if (notificationSystem) {
                        notificationSystem.addNotification(message, type);
                    }
                });
            }
            
            // 设置场景提示回调（复用提示面板）
            if (sceneInstance.setHintCallbacks) {
                sceneInstance.setHintCallbacks(
                    (text, title) => showTips(title, text),
                    () => hideTips()
                );
            }
            
            // 设置玩家实体引用（用于背包系统）
            if (sceneInstance.setPlayerEntity && sceneInstance.playerEntity) {
                sceneInstance.setPlayerEntity(sceneInstance.playerEntity);
            }
        }
        
        // 初始化游戏
        async function initGame(options = {}) {
            shell.resetSavePreviewState();
            try {
                // 项目配置已在登录页阶段读取；加载页复用同一份配置。
                const project = await shell.loadProjectConfig();
                const loadingConfig = project.system?.loading || null;

                // 应用加载页面配置
                if (loadingConfig) {
                    const ls = document.getElementById('loading-screen');
                    const h1 = ls?.querySelector('h1');
                    const h2 = ls?.querySelector('h2');
                    if (h1 && loadingConfig.title) h1.textContent = loadingConfig.title;
                    if (h2 && loadingConfig.subtitle) h2.textContent = loadingConfig.subtitle;
                    if (h1 && loadingConfig.titleColor) h1.style.color = loadingConfig.titleColor;
                    if (ls && loadingConfig.backgroundColor) ls.style.background = loadingConfig.backgroundColor;
                    if (loadingConfig.progressBarColor) {
                        const pf = document.getElementById('progress-fill');
                        if (pf) pf.style.background = `linear-gradient(90deg, ${loadingConfig.progressBarColor})`;
                    }
                    if (loadingConfig.icon) {
                        // 幂等插入，避免重复创建。
                        let iconEl = document.getElementById('loading-icon');
                        if (!iconEl) {
                            iconEl = document.createElement('img');
                            iconEl.id = 'loading-icon';
                            iconEl.alt = 'logo';
                            if (h1) h1.parentNode.insertBefore(iconEl, h1);
                            else if (ls) ls.insertBefore(iconEl, ls.firstChild);
                        }
                        iconEl.src = loadingConfig.icon;
                        // 图标显示尺寸：配置了宽/高（px）则按配置缩放，未配置（0）按原始尺寸
                        const iconWidth = Number(loadingConfig.iconWidth) || 0;
                        const iconHeight = Number(loadingConfig.iconHeight) || 0;
                        iconEl.style.width = iconWidth > 0 ? `${iconWidth}px` : '';
                        iconEl.style.height = iconHeight > 0 ? `${iconHeight}px` : '';
                    }
                    if (loadingConfig.loadingText) {
                        loadingText.textContent = loadingConfig.loadingText;
                    }
                }

                // 按配置的步骤加载，或使用默认步骤
                const steps = loadingConfig?.steps || [
                    { progress: 0, text: '初始化 ECS 系统...', delay: 500 },
                    { progress: 25, text: '加载核心系统...', delay: 500 },
                    { progress: 50, text: '创建场景管理器...', delay: 300 },
                    { progress: 60, text: '注册场景...', delay: 500 },
                    { progress: 75, text: '初始化玩家实体...', delay: 0 },
                    { progress: 90, text: '进入 S01...', delay: 500 },
                    { progress: 100, text: '完成！', delay: 500 }
                ];
                let stepIndex = 0;
                const nextStep = async () => {
                    if (stepIndex < steps.length) {
                        const s = steps[stepIndex];
                        updateLoading(s.progress, s.text);
                        if (s.delay > 0) await sleep(s.delay);
                        stepIndex++;
                    }
                };

                // 模拟加载过程（按步骤推进）
                await nextStep(); // 步骤 0

                await nextStep(); // 步骤 1
                // 创建并初始化 AssetManager
                detachAssetLoadProgress?.();
                detachAssetLoadProgress = null;
                assetManager = new AssetManager();
                assetManager.setAssetBasePath('assets/');
                // 换肤：URL ?skin= / localStorage 在此生效（项目级默认 system.assetSkin 由加载流程兜底）
                const startupSkin = AssetManager.resolveStartupSkin();
                if (startupSkin) assetManager.setSkinRoot(startupSkin);
                detachAssetLoadProgress = assetManager.onLoadProgress(({ completed, total }) => {
                    if (total <= 0) return;
                    const progress = Math.min(100, Math.max(0, (completed / total) * 100));
                    updateLoading(progress, `资源加载中... ${completed}/${total}`);
                });
                assetManager.loadPlaceholderAssets();
                bindAudioSettingsControls(assetManager.getAudioManager());

                await nextStep(); // 步骤 2
                sceneManager = new SceneManager();
                sceneManager.setRenderSize(displayScaler.logicalWidth, displayScaler.logicalHeight);

                await nextStep(); // 步骤 3
                notificationSystem = new NotificationSystem({ x: 10, y: 100, maxNotifications: 5 });
                scene = null;

                await nextStep(); // 步骤 4

                await nextStep(); // 步骤 5
                // 正式运行只注册唯一的大地图场景；编辑器也读取相同 canonical 磁盘数据。
                const dd = new DataDrivenPrologueScene();
                dd.assetManager = assetManager;
                dd.audioManager = assetManager.getAudioManager();
                // 启动意图必须在 enter() 前写入，避免世界加载过快时新档/读档竞态。
                dd.setProgressionBootstrap?.({ isNewGame: !options.loadSave });
                sceneManager.registerScene('DataDrivenPrologueScene', dd);
                dd.setSceneManager(sceneManager);
                dd.setSaveGameService(saveGames);
                scene = dd;
                sceneManager.switchTo('DataDrivenPrologueScene');
                
                if (scene) {
                    setupSceneCallbacks(scene);
                    scene.setSystemMenuCallback?.(() => shell.openSystemMenu());

                    // 启动必须等待世界和 GameLoader 成功；任何失败都不能进入可运行或可写档状态。
                    const readyTasks = [
                        scene._worldLoadPromise,
                        scene._gameLoaderReady,
                        scene._worldRuntimeReadyPromise
                    ].filter(Boolean);
                    if (readyTasks.length) await Promise.all(readyTasks);
                    saveGames.setStateProvider({
                        capture: meta => scene.captureSaveState({ snapshotMeta: meta }),
                        validate: data => scene.validateSaveState(data),
                        restore: data => scene.restoreSaveState(data)
                    });
                    const selection = options.saveSelection || { kind: 'manual', index: shell.activeSaveSlot };
                    if (selection.kind === 'manual') shell.activeSaveSlot = selection.index;
                    await saveStorageReady;
                    if (options.loadSave) {
                        const inspected = selection.kind === 'auto'
                            ? await saveGames.inspectAutoAsync(selection.index)
                            : await saveGames.inspectAsync(selection.index);
                        if (inspected.ok) {
                            const savedState = inspected.snapshot?.data?.game;
                            const prepared = await scene.prepareRestoreRegion?.(savedState);
                            if (prepared?.ok === false) {
                                throw new Error(prepared.errors?.[0]?.message || '无法准备存档所在区域');
                            }
                        }
                        const loaded = selection.kind === 'auto'
                            ? await saveGames.loadAutoAsync(selection.index)
                            : await saveGames.loadAsync(selection.index);
                        if (!loaded.ok) {
                            console.warn('读取存档失败', loaded.errors);
                            const incompatible = loaded.errors?.some(error => error.code === 'incompatibleSave');
                            const message = incompatible
                                ? '版本不兼容，请开始新游戏'
                                : (loaded.errors?.[0]?.message || '存档读取失败，存档数据可能已损坏。');
                            throw new Error(message);
                        }
                    } else {
                        // 新游戏只清理所选手动栏位，绝不影响自动存档位。
                        await saveGames.clearAsync(shell.activeSaveSlot);
                    }
                    // 读档后任务图事实对账：StoryState 已成立但任务节点未计数的事实补喂合成事件，
                    // 消除旧档在任务节点修复/顺序变化后的中间态死锁。
                    Logger.log('[init-debug] before reconcileTaskFacts');
                    await scene.reconcileTaskFacts?.();
                    Logger.log('[init-debug] after reconcileTaskFacts');
                }

                await nextStep(); // 步骤 6（完成）
                Logger.log('[init-debug] before gameStarted=true');
                gameStarted = true;
                Logger.log('[init-debug] gameStarted=true, starting loop');

                // 先启动唯一游戏循环，等待首个完整渲染帧后才创建新游戏初始存档，避免透明 Canvas 被 JPEG 编码为黑图。
                startGameLoop();
                if (!options.loadSave) {
                    await shell.waitForRenderedSavePreview();
                    await shell.saveCurrentGame({ silent: true });
                }
                clearInterval(autosaveTimer);
                autosaveTimer = setInterval(() => {
                    if (sceneManager?.getCurrentScene?.()?.isPaused === true) return;
                    void shell.autoSaveCurrentGame({ reason: 'interval' });
                }, AUTO_SAVE_INTERVAL_MS);
                
                // 隐藏加载屏幕
                loadingScreen.style.display = 'none';
                // 用户裁定修复加载死锁：sceneEnter 触发器（任务启动/intro 编排，含「等待对话/教程
                // 完成」步骤）必须在玩家可见画面之后运行，否则加载页遮挡交互 → 双向死锁。
                // fire-and-forget：编排在后台推进，玩家正常看到并交互开场对话/教程。
                void scene.fireSceneEnterTriggers?.();

                Logger.log('游戏初始化完成，游戏循环已启动');
            } catch (error) {
                console.error('游戏初始化失败:', error);
                loadingText.textContent = '加载失败: ' + error.message;
                setTimeout(() => {
                    loadingScreen.style.display = 'none';
                    shell.loginScreen.classList.remove('hidden');
                    shell.setLoginMessage(error.message || '游戏加载失败，请重试。');
                }, 800);
            }
        }
        
        // 更新加载进度
        function updateLoading(progress, text) {
            progressFill.style.width = progress + '%';
            loadingText.textContent = text;
        }
        
        // 延迟函数
        function sleep(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        }
        
        // 是否触屏设备
        const IS_TOUCH = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
        
        // DOM 提示面板统一消费 InputHints，禁止把 {move} 等 token 原样显示。
        function localizeHintKeys(html) {
            return InputHints.formatHtml(String(html || ''));
        }
        
        // 显示提示（渐进式提示，无按钮）
        function showTips(title, text) {
            tipsTitle.textContent = title;
            // 使用innerHTML支持HTML标签（触屏时把按键替换为屏幕按钮名）
            tipsText.innerHTML = localizeHintKeys(text);
            tipsPanel.classList.remove('hidden');
        }
        
        // 隐藏提示
        function hideTips() {
            tipsPanel.classList.add('hidden');
        }

        // 暴露给数据驱动场景(DataDrivenPrologueScene)复用原版提示样式
        window.__ddShowTips = (title, text) => showTips(title, text);
        window.__ddHideTips = () => hideTips();
        window.__shell = shell; // 临时调试暴露（复现庇护所出门问题用，复现完删除）
        
        // 触控按键在页面加载后固定存在；缓存 DOM 查询并按 1% 冷却进度刷新样式，
        // 避免每个 RAF 重复 selector、布局无效化与 Canvas 图标扫描。
        const _skillCooldownButtons = [...document.querySelectorAll('.action-btn.skill[data-skill]')];
        const _moveCooldownButtons = {
            flight: document.getElementById('act-flight'),
            throw: document.getElementById('act-throw'),
            block: document.getElementById('act-block'),
            dodge: document.getElementById('act-dodge')
        };
        const _cooldownVisualState = new WeakMap();
        const _potionIconState = { health: null, mana: null };
        let _potionInventory = null;
        let _nextPotionScanAt = 0;

        function updateCooldownVisual(button, cdMs, totalMs, { readyFilter = '', coolingFilter = '' } = {}) {
            if (!button) return;
            const remaining = Math.max(0, Number(cdMs) || 0);
            const total = Math.max(1, Number(totalMs) || 1);
            const ratio = Math.min(1, remaining / total);
            const display = remaining >= 1000
                ? `${Math.ceil(remaining / 1000)}`
                : `${Math.ceil(remaining / 100) / 10}`;
            const signature = remaining > 0
                ? `cooling:${Math.ceil(ratio * 100)}:${display}:${coolingFilter}`
                : `ready:${readyFilter}`;
            if (_cooldownVisualState.get(button) === signature) return;
            _cooldownVisualState.set(button, signature);

            const overlay = button.querySelector('.skill-cd-overlay');
            const cdText = button.querySelector('.skill-cd-text');
            if (remaining > 0) {
                button.classList.add('on-cd');
                button.style.filter = coolingFilter;
                if (overlay) {
                    overlay.style.display = 'block';
                    const degrees = Math.ceil(ratio * 100) * 3.6;
                    overlay.style.background = `conic-gradient(from 0deg, rgba(0,0,0,0.75) ${degrees}deg, transparent ${degrees}deg)`;
                }
                if (cdText) {
                    cdText.style.display = 'block';
                    cdText.textContent = display;
                }
                return;
            }
            button.classList.remove('on-cd');
            button.style.filter = readyFilter;
            if (overlay) overlay.style.display = 'none';
            if (cdText) cdText.style.display = 'none';
        }

        // 更新技能按钮冷却状态（技能3/4/5 = data-skill 0/1/2）
        function updateSkillButtonCooldowns() {
            const cs = sceneManager ? sceneManager.getCurrentScene() : scene;
            if (!cs || !cs.playerEntity) return;
            const combat = cs.playerEntity.getComponent('combat');
            const stats = cs.playerEntity.getComponent('stats');
            if (!combat || !combat.skills) return;

            const currentTime = cs.simulationClock?.now?.() ?? performance.now();
            for (const btn of _skillCooldownButtons) {
                const idx = parseInt(btn.dataset.skill, 10);
                const skill = combat.skills[idx];
                if (!skill) continue;
                const cdMs = combat.getSkillCooldownRemaining(skill.id, currentTime);
                const noMana = stats && skill.manaCost && stats.mp < skill.manaCost;
                updateCooldownVisual(btn, cdMs, (skill.cooldown || 1) * 1000, {
                    readyFilter: noMana ? 'grayscale(1) opacity(0.5)' : '',
                    coolingFilter: 'grayscale(0.7) opacity(0.6)'
                });
            }
        }
        
        // 更新轻功、投掷和格挡按钮的冷却动画
        function updateMoveCooldowns() {
            const cs = sceneManager ? sceneManager.getCurrentScene() : scene;
            if (!cs) return;
            if (cs.flightSystem) {
                updateCooldownVisual(
                    _moveCooldownButtons.flight,
                    cs.flightSystem.getCooldownRemaining(),
                    cs.flightSystem.getCooldownTotal()
                );
            }
            if (cs.weaponRenderer) {
                updateCooldownVisual(
                    _moveCooldownButtons.throw,
                    cs.weaponRenderer.getThrowCooldownRemaining(),
                    cs.weaponRenderer.getThrowCooldownTotal()
                );
            }
            if (cs.combatSystem) {
                updateCooldownVisual(
                    _moveCooldownButtons.block,
                    cs.combatSystem.getBlockCooldownRemaining(),
                    cs.combatSystem.getBlockCooldownTotal()
                );
            }
            if (cs.dodgeSystem) {
                updateCooldownVisual(
                    _moveCooldownButtons.dodge,
                    cs.dodgeSystem.getDodgeCooldownRemaining(),
                    cs.dodgeSystem.getDodgeCooldownTotal()
                );
            }
        }
        
        // 更新红瓶/蓝瓶按钮：PC 风格图标 + 剩余数量
        function updatePotionButtons() {
            const cs = sceneManager ? sceneManager.getCurrentScene() : scene;
            const player = cs && cs.playerEntity;
            const inv = player && player.getComponent && player.getComponent('inventory');
            const now = performance.now();
            // 背包不变时最多每 250ms 重新扫描；实际物品使用的即时反馈仍由场景 UI 负责。
            if (_potionInventory === inv && now < _nextPotionScanAt) return;
            _potionInventory = inv;
            _nextPotionScanAt = now + 250;
            
            const defs = [
                { id: 'hb-hp', effect: 'heal', placeholderId: 'health_potion', key: 'health' },
                { id: 'hb-mp', effect: 'restore_mana', placeholderId: 'mana_potion', key: 'mana' }
            ];
            for (const def of defs) {
                const btn = document.getElementById(def.id);
                if (!btn) continue;
                const cvs = btn.querySelector('.hb-canvas');
                const countEl = btn.querySelector('.hb-count');
                if (!cvs) continue;
                
                // 统计背包中对应药水的总数与第一个物品
                let count = 0;
                let item = null;
                if (inv && inv.getAllItems) {
                    for (const { slot } of inv.getAllItems()) {
                        if (slot.item && slot.item.type === 'consumable' && slot.item.usable &&
                            slot.item.effect && slot.item.effect.type === def.effect) {
                            if (!item) item = slot.item;
                            count += slot.quantity;
                        }
                    }
                }
                
                // 数量文本
                if (countEl) countEl.textContent = `${count}`;
                
                // 图标：仅在 (物品身份 + 是否为空) 变化时重绘，避免每帧清画
                const signature = (item ? item.id : def.placeholderId) + '|' + (count > 0 ? '1' : '0');
                if (_potionIconState[def.key] !== signature) {
                    _potionIconState[def.key] = signature;
                    const ictx = cvs.getContext('2d');
                    ictx.clearRect(0, 0, cvs.width, cvs.height);
                    const drawItem = item || {
                        id: def.placeholderId, type: 'consumable', effect: { type: def.effect }
                    };
                    ictx.save();
                    if (count <= 0) ictx.globalAlpha = 0.35;
                    // 居中绘制，尺寸略小于画布
                    ItemIconRenderer.drawIcon(ictx, drawItem, cvs.width / 2, cvs.height / 2, cvs.width * 0.9);
                    ictx.restore();
                }
            }
        }
        
        function createFrameCadenceCounters() {
            return {
                rafCallbacks: 0,
                activeCallbacks: 0,
                pausedCallbacks: 0,
                hiddenCallbacks: 0,
                focusedCallbacks: 0,
                unfocusedCallbacks: 0,
                intervalCount: 0,
                intervalSum: 0,
                intervalMax: 0,
                over16: 0,
                over33: 0,
                over50: 0,
                rawDeltaMax: 0,
                clampedDeltaFrames: 0,
                timerProbeCount: 0,
                timerDelaySum: 0,
                timerDelayMax: 0,
                timerOver33: 0,
                longTaskCount: 0,
                longTaskTotal: 0,
                longTaskMax: 0
            };
        }

        function createLongTaskCounters() {
            return { count: 0, total: 0, max: 0 };
        }

        let frameLongTaskObserver = null;
        let frameLongTaskSupported = false;
        function ensureFrameLongTaskObserver() {
            if (frameLongTaskObserver || typeof PerformanceObserver === 'undefined') return;
            try {
                frameLongTaskObserver = new PerformanceObserver(list => {
                    const targetScene = sceneManager?.getCurrentScene?.() || scene;
                    const profile = targetScene?._framePerformanceProfile;
                    if (!targetScene?.debugMode || !profile?.longTasks) return;
                    for (const entry of list.getEntries()) {
                        const duration = Number(entry.duration) || 0;
                        profile.longTasks.count++;
                        profile.longTasks.total += duration;
                        profile.longTasks.max = Math.max(profile.longTasks.max, duration);
                    }
                });
                frameLongTaskObserver.observe({ entryTypes: ['longtask'] });
                frameLongTaskSupported = true;
            } catch (_error) {
                frameLongTaskObserver = null;
                frameLongTaskSupported = false;
            }
        }

        function getFramePerformanceProfile(targetScene, currentTime) {
            if (!targetScene?.debugMode) return null;
            ensureFrameLongTaskObserver();
            const profile = targetScene._framePerformanceProfile || (targetScene._framePerformanceProfile = {
                windowStartedAt: currentTime,
                frameCount: 0,
                sums: {},
                maximums: {},
                over16: 0,
                over33: 0,
                lastLongLogAt: -Infinity,
                lastRafAt: null,
                timerProbePending: false,
                cadence: createFrameCadenceCounters(),
                longTasks: createLongTaskCounters(),
                current: null
            });
            profile.cadence ||= createFrameCadenceCounters();
            profile.longTasks ||= createLongTaskCounters();
            return profile;
        }

        function recordFrameCadence(targetScene, currentTime, { paused = false, rawDeltaMs = 0, clamped = false } = {}) {
            const profile = getFramePerformanceProfile(targetScene, currentTime);
            if (!profile) return null;
            const cadence = profile.cadence;
            cadence.rafCallbacks++;
            if (paused) cadence.pausedCallbacks++;
            else cadence.activeCallbacks++;
            if (document.visibilityState !== 'visible') cadence.hiddenCallbacks++;
            if (document.hasFocus?.()) cadence.focusedCallbacks++;
            else cadence.unfocusedCallbacks++;
            if (Number.isFinite(rawDeltaMs)) cadence.rawDeltaMax = Math.max(cadence.rawDeltaMax, rawDeltaMs);
            if (clamped) cadence.clampedDeltaFrames++;
            if (Number.isFinite(profile.lastRafAt)) {
                const interval = Math.max(0, currentTime - profile.lastRafAt);
                cadence.intervalCount++;
                cadence.intervalSum += interval;
                cadence.intervalMax = Math.max(cadence.intervalMax, interval);
                if (interval > 16.7) cadence.over16++;
                if (interval > 33.3) cadence.over33++;
                if (interval > 50) cadence.over50++;
            }
            profile.lastRafAt = currentTime;

            // 每个 RAF 最多安排一个轻量 16ms timer。它与 RAF cadence 对比可区分
            // “主线程整体阻塞/节流”与“宿主只节流 requestAnimationFrame”。
            if (!profile.timerProbePending) {
                profile.timerProbePending = true;
                const scheduledAt = performance.now();
                const cadenceAtSchedule = cadence;
                setTimeout(() => {
                    profile.timerProbePending = false;
                    if (profile.cadence !== cadenceAtSchedule) return;
                    const delay = Math.max(0, performance.now() - scheduledAt);
                    cadenceAtSchedule.timerProbeCount++;
                    cadenceAtSchedule.timerDelaySum += delay;
                    cadenceAtSchedule.timerDelayMax = Math.max(cadenceAtSchedule.timerDelayMax, delay);
                    if (delay > 33.3) cadenceAtSchedule.timerOver33++;
                }, 16);
            }
            return profile;
        }

        function beginFramePerformanceProfile(targetScene, currentTime) {
            const profile = getFramePerformanceProfile(targetScene, currentTime);
            if (!profile) return null;
            profile.current = { startedAt: performance.now() };
            return profile;
        }

        function recordFramePhase(profile, name, startedAt) {
            if (profile) profile.current[name] = performance.now() - startedAt;
        }

        function finishFramePerformanceProfile(profile, targetScene, currentTime) {
            if (!profile?.current) return;
            const sample = profile.current;
            sample.total = performance.now() - sample.startedAt;
            profile.frameCount++;
            if (sample.total > 16.7) profile.over16++;
            if (sample.total > 33.3) profile.over33++;
            for (const [name, value] of Object.entries(sample)) {
                if (name === 'startedAt' || typeof value !== 'number') continue;
                profile.sums[name] = (profile.sums[name] || 0) + value;
                profile.maximums[name] = Math.max(profile.maximums[name] || 0, value);
            }
            if (sample.total > 33.3 && currentTime - profile.lastLongLogAt >= 1000) {
                profile.lastLongLogAt = currentTime;
                const phases = Object.fromEntries(Object.entries(sample)
                    .filter(([name]) => name !== 'startedAt' && name !== 'total')
                    .map(([name, value]) => [name, typeof value === 'number' ? Number(value.toFixed(2)) : value]));
                const topLevelNames = ['canvasClear', 'sceneUpdate', 'sceneRender', 'hostUi', 'savePreview'];
                const dominant = topLevelNames.reduce((best, name) => {
                    const value = Number(sample[name]) || 0;
                    return value > best.value ? { name, value } : best;
                }, { name: 'unattributed', value: 0 });
                const measured = topLevelNames.reduce((sum, name) => sum + (Number(sample[name]) || 0), 0);
                const unattributed = Math.max(0, sample.total - measured);
                const counterNames = new Set([
                    'activeParticles', 'effectZones', 'worldQueueLength',
                    'visibleEntityCount', 'worldDepthParticleCount'
                ]);
                const aggregateNames = new Set([
                    'updateDemoBeforeBase', 'updateBaseFrame', 'updateDemoAfterBase',
                    'renderScreenUi',
                    // 有细分子段的聚合段：叶子热点只展示子段，避免父子重复计数
                    'updateFrameMovementCollision', 'updateFrameUiCleanup'
                ]);
                const detailEntries = Object.entries(sample)
                    .filter(([name, value]) => name !== 'startedAt' && name !== 'total'
                        && !topLevelNames.includes(name) && !counterNames.has(name)
                        && typeof value === 'number' && value > 0)
                    .sort((left, right) => right[1] - left[1]);
                const hotDetails = detailEntries.slice(0, 3)
                    .map(([name, value]) => ({ name, value }));
                const leafHotDetails = detailEntries
                    .filter(([name]) => !aggregateNames.has(name))
                    .slice(0, 6)
                    .map(([name, value]) => ({ name, value }));
                const topLevelText = topLevelNames
                    .map(name => `${name}=${(Number(sample[name]) || 0).toFixed(2)}ms`)
                    .join('，');
                const detailText = hotDetails.length > 0
                    ? hotDetails.map(item => `${item.name}=${item.value.toFixed(2)}ms`).join('，')
                    : '无';
                const leafDetailText = leafHotDetails.length > 0
                    ? leafHotDetails.map(item => `${item.name}=${item.value.toFixed(2)}ms`).join('，')
                    : '无';
                // worldQueueDraw 按队列项类型的分解（SceneRenderPipeline debugMode 注入）+ 世界规模计数
                const queueBreakdown = sample.worldQueueDrawByType && typeof sample.worldQueueDrawByType === 'object'
                    ? '；队列绘制 ' + Object.entries(sample.worldQueueDrawByType)
                        .filter(([, value]) => typeof value === 'number' && value > 0.01)
                        .sort((left, right) => right[1] - left[1])
                        .slice(0, 6)
                        .map(([name, value]) => `${name}=${Number(value).toFixed(2)}ms`)
                        .join('，')
                    : '';
                const worldScaleText = `实体=${sample.visibleEntityCount ?? '?'} 队列=${sample.worldQueueLength ?? '?'} 深度粒子=${sample.worldDepthParticleCount ?? '?'}`;
                const entityTop3 = typeof sample.worldQueueDrawByType?.entityTop3 === 'string'
                    ? `；实体Top3 ${sample.worldQueueDrawByType.entityTop3}`
                    : '';
                const sceneId = targetScene?.currentSceneId || targetScene?.name;
                // AFTER_SCENE 分钩子分解（SceneFramePipeline 采样时由 GameSceneRuntime 写入）
                const afterSceneHooks = Array.isArray(sample.afterSceneHooks) ? sample.afterSceneHooks : null;
                const afterSceneText = afterSceneHooks && afterSceneHooks.length > 0
                    ? '；AFTER_SCENE 分解 ' + afterSceneHooks
                        .filter(item => item && Number(item.ms) > 1)
                        .sort((left, right) => right.ms - left.ms)
                        .map(item => `${item.name}=${Number(item.ms).toFixed(2)}ms`)
                        .join('，')
                    : '';
                console.warn(
                    `[DDScene][FrameProfile][长帧] ${sceneId} ${sample.total.toFixed(2)}ms；顶层 ${topLevelText}；聚合热点 ${detailText}；叶子热点 ${leafDetailText}${queueBreakdown}${entityTop3}${afterSceneText}；规模 ${worldScaleText}；未归因=${unattributed.toFixed(2)}ms`,
                    {
                        sceneId,
                        milliseconds: Number(sample.total.toFixed(2)),
                        dominant,
                        hotDetails,
                        leafHotDetails,
                        afterSceneHooks,
                        unattributed: Number(unattributed.toFixed(2)),
                        loop: { generation: gameLoopGeneration, starts: gameLoopStartCount },
                        phases
                    }
                );
            }
            const windowElapsed = currentTime - profile.windowStartedAt;
            if (windowElapsed < 60000) return;
            const average = name => Number(((profile.sums[name] || 0) / Math.max(1, profile.frameCount)).toFixed(2));
            const maximum = name => Number((profile.maximums[name] || 0).toFixed(2));
            const cadence = profile.cadence;
            const intervalAverage = cadence.intervalCount > 0
                ? Number((cadence.intervalSum / cadence.intervalCount).toFixed(2))
                : 0;
            const timerDelayAverage = cadence.timerProbeCount > 0
                ? Number((cadence.timerDelaySum / cadence.timerProbeCount).toFixed(2))
                : 0;
            const effectiveFps = Number((profile.frameCount * 1000 / Math.max(1, windowElapsed)).toFixed(1));
            const rafFps = Number((cadence.rafCallbacks * 1000 / Math.max(1, windowElapsed)).toFixed(1));
            console.info('[DDScene][FrameProfile][60秒汇总]', {
                sceneId: targetScene?.currentSceneId || targetScene?.name,
                frames: profile.frameCount,
                fps: effectiveFps,
                loop: {
                    running: gameLoopRunning,
                    generation: gameLoopGeneration,
                    starts: gameLoopStartCount,
                    scheduled: gameLoopRafId !== null
                },
                rafCallbacks: cadence.rafCallbacks,
                rafFps,
                over16ms: cadence.over16,
                over33ms: cadence.over33,
                over50ms: cadence.over50,
                cpuOver16ms: profile.over16,
                cpuOver33ms: profile.over33,
                cadence: {
                    interval: { average: intervalAverage, max: Number(cadence.intervalMax.toFixed(2)) },
                    timerProbe: {
                        target: 16,
                        average: timerDelayAverage,
                        max: Number(cadence.timerDelayMax.toFixed(2)),
                        over33ms: cadence.timerOver33,
                        samples: cadence.timerProbeCount
                    },
                    activeCallbacks: cadence.activeCallbacks,
                    pausedCallbacks: cadence.pausedCallbacks,
                    hiddenCallbacks: cadence.hiddenCallbacks,
                    focusedCallbacks: cadence.focusedCallbacks,
                    unfocusedCallbacks: cadence.unfocusedCallbacks,
                    rawDeltaMax: Number(cadence.rawDeltaMax.toFixed(2)),
                    clampedDeltaFrames: cadence.clampedDeltaFrames
                },
                longTasks: {
                    supported: frameLongTaskSupported,
                    count: profile.longTasks.count,
                    total: Number(profile.longTasks.total.toFixed(2)),
                    max: Number(profile.longTasks.max.toFixed(2))
                },
                total: { average: average('total'), max: maximum('total'), meaning: 'cpuWorkMs' },
                update: { average: average('sceneUpdate'), max: maximum('sceneUpdate') },
                render: { average: average('sceneRender'), max: maximum('sceneRender') },
                hostUi: { average: average('hostUi'), max: maximum('hostUi') },
                canvasClear: { average: average('canvasClear'), max: maximum('canvasClear') },
                savePreview: { average: average('savePreview'), max: maximum('savePreview') },
                particles: {
                    update: { average: average('particleUpdate'), max: maximum('particleUpdate') },
                    effectZoneEmit: { average: average('effectZoneEmit'), max: maximum('effectZoneEmit') },
                    active: sample.activeParticles || 0,
                    zones: sample.effectZones || 0
                },
                worldQueue: {
                    build: { average: average('worldQueueBuild'), max: maximum('worldQueueBuild') },
                    sort: { average: average('worldQueueSort'), max: maximum('worldQueueSort') },
                    draw: { average: average('worldQueueDraw'), max: maximum('worldQueueDraw') },
                    shadowTree: { average: average('shadowTree'), max: maximum('shadowTree') },
                    shadowEntities: { average: average('shadowEntities'), max: maximum('shadowEntities') },
                    length: sample.worldQueueLength || 0,
                    entities: sample.visibleEntityCount || 0,
                    depthParticles: sample.worldDepthParticleCount || 0
                },
                updateBreakdown: {
                    input: { average: average('updateFrameInput'), max: maximum('updateFrameInput') },
                    preparation: { average: average('updateFramePreparation'), max: maximum('updateFramePreparation') },
                    entities: { average: average('updateFrameEntities'), max: maximum('updateFrameEntities') },
                    movementCollision: { average: average('updateFrameMovementCollision'), max: maximum('updateFrameMovementCollision') },
                    aiCombat: { average: average('updateFrameAiCombat'), max: maximum('updateFrameAiCombat') },
                    gameplay: { average: average('updateFrameGameplay'), max: maximum('updateFrameGameplay') },
                    effects: { average: average('updateFrameEffects'), max: maximum('updateFrameEffects') },
                    uiCleanup: { average: average('updateFrameUiCleanup'), max: maximum('updateFrameUiCleanup') }
                },
                renderBreakdown: {
                    background: { average: average('renderBackground'), max: maximum('renderBackground') },
                    pickups: { average: average('renderPickups'), max: maximum('renderPickups') },
                    worldObjects: { average: average('renderWorldObjects'), max: maximum('renderWorldObjects') },
                    worldEffects: { average: average('renderWorldEffects'), max: maximum('renderWorldEffects') },
                    atmosphere: { average: average('renderAtmosphere'), max: maximum('renderAtmosphere') },
                    screenUi: { average: average('renderScreenUi'), max: maximum('renderScreenUi') },
                    screenLayers: {
                        skillEffects: { average: average('renderSkillEffects'), max: maximum('renderSkillEffects') },
                        combatEffects: { average: average('renderCombatEffects'), max: maximum('renderCombatEffects') },
                        floatingText: { average: average('renderFloatingText'), max: maximum('renderFloatingText') },
                        tutorial: { average: average('renderTutorial'), max: maximum('renderTutorial') },
                        dialogue: { average: average('renderDialogue'), max: maximum('renderDialogue') },
                        combatUi: { average: average('renderCombatUi'), max: maximum('renderCombatUi') },
                        bottomControlBar: { average: average('renderBottomControlBar'), max: maximum('renderBottomControlBar') },
                        blockButton: { average: average('renderBlockButton'), max: maximum('renderBlockButton') },
                        jumpButton: { average: average('renderJumpButton'), max: maximum('renderJumpButton') },
                        flightButton: { average: average('renderFlightButton'), max: maximum('renderFlightButton') },
                        throwButton: { average: average('renderThrowButton'), max: maximum('renderThrowButton') },
                        bagButton: { average: average('renderBagButton'), max: maximum('renderBagButton') },
                        settingsButton: { average: average('renderSettingsButton'), max: maximum('renderSettingsButton') },
                        playerHud: { average: average('renderPlayerHud'), max: maximum('renderPlayerHud') },
                        minimap: { average: average('renderMinimap'), max: maximum('renderMinimap') },
                        combatState: { average: average('renderCombatState'), max: maximum('renderCombatState') },
                        transition: { average: average('renderTransition'), max: maximum('renderTransition') },
                        performanceMonitor: { average: average('renderPerformanceMonitor'), max: maximum('renderPerformanceMonitor') }
                    },
                    modalUi: { average: average('renderModalUi'), max: maximum('renderModalUi') },
                    postPipeline: { average: average('renderPostPipeline'), max: maximum('renderPostPipeline') }
                }
            });
            profile.windowStartedAt = currentTime;
            profile.frameCount = 0;
            profile.sums = {};
            profile.maximums = {};
            profile.over16 = 0;
            profile.over33 = 0;
            profile.cadence = createFrameCadenceCounters();
            profile.longTasks = createLongTaskCounters();
            profile.current = null;
        }

        function scheduleNextGameFrame() {
            if (!gameLoopRunning || gameLoopRafId !== null) return false;
            const generation = gameLoopGeneration;
            gameLoopRafId = requestAnimationFrame(currentTime => {
                if (!gameLoopRunning || generation !== gameLoopGeneration) return;
                gameLoopRafId = null;
                gameLoop(currentTime);
            });
            return true;
        }

        function startGameLoop() {
            if (gameLoopRunning) return false;
            gameLoopRunning = true;
            gameLoopGeneration++;
            gameLoopStartCount++;
            lastTime = performance.now();
            return scheduleNextGameFrame();
        }

        // 游戏循环：暂停时保留唯一 RAF 和 DebugPanel DOM 循环，但定格当前 Canvas，
        // 不再运行 SceneManager、渲染管线、宿主 UI 或存档封面更新。
        function gameLoop(currentTime) {
            const profiledScene = sceneManager?.getCurrentScene?.() || scene;
            const rawDeltaTime = Math.max((currentTime - lastTime) / 1000, 0);
            // 页面切换或长任务后的异常间隔最多推进 50ms，避免实体瞬移。
            const deltaTime = Math.min(rawDeltaTime, 0.05);
            lastTime = currentTime;

            // FPS 使用真实 RAF 墙钟时间；模拟更新仍使用上面的安全钳制 delta。
            frameCount++;
            fpsTime += rawDeltaTime;
            if (fpsTime >= 1.0) {
                fps = Math.round(frameCount / fpsTime);
                frameCount = 0;
                fpsTime = 0;
            }

            const isPaused = profiledScene?.isPaused === true;
            recordFrameCadence(profiledScene, currentTime, {
                paused: isPaused,
                rawDeltaMs: rawDeltaTime * 1000,
                clamped: rawDeltaTime > 0.05
            });
            if (isPaused) {
                profiledScene.gameLoopFps = fps;
                profiledScene.discardPausedInput?.();
                scheduleNextGameFrame();
                return;
            }

            const frameProfile = beginFramePerformanceProfile(profiledScene, currentTime);
            
            // 活动场景的 RenderPipeline 会完整覆盖逻辑画面；这里只恢复变换，避免物理 backing 与逻辑画面双重全屏填充。
            const canvasClearStartedAt = frameProfile ? performance.now() : 0;
            const shouldClearBacking = !profiledScene || profiledScene.isActive === false;
            displayScaler.beginFrame(ctx, '#2a2a2a', shouldClearBacking);
            recordFramePhase(frameProfile, 'canvasClear', canvasClearStartedAt);
            
            // 更新和渲染场景
            if (sceneManager) {
                const sceneUpdateStartedAt = frameProfile ? performance.now() : 0;
                sceneManager.update(deltaTime);
                recordFramePhase(frameProfile, 'sceneUpdate', sceneUpdateStartedAt);
                const sceneRenderStartedAt = frameProfile ? performance.now() : 0;
                sceneManager.render(ctx);
                recordFramePhase(frameProfile, 'sceneRender', sceneRenderStartedAt);
                const hostUiStartedAt = frameProfile ? performance.now() : 0;
                updateSkillButtonCooldowns();
                // 更新轻功/投掷按钮冷却状态
                updateMoveCooldowns();
                // 更新红瓶/蓝瓶图标与数量
                updatePotionButtons();
                
                // 对话框由场景自己渲染，这里不需要重复渲染
                
                // 更新和渲染技能树面板
                if (skillTreePanel) {
                    skillTreePanel.render(ctx);
                }
                
                // 更新和渲染通知系统
                if (notificationSystem) {
                    notificationSystem.update(deltaTime * 1000); // 转换为毫秒
                    notificationSystem.render(ctx);
                }
                
                // 背包面板由场景自己渲染，这里不需要重复渲染
                // 只有当场景没有背包面板时才渲染全局的
                if (inventoryPanel && (!scene || !scene.inventoryPanel)) {
                    inventoryPanel.update(deltaTime);
                    inventoryPanel.render(ctx);
                }
                
                // 角色信息面板由场景自己渲染，这里不需要重复渲染
                // 只有当场景没有角色信息面板时才渲染全局的
                if (playerInfoPanel && (!scene || !scene.playerInfoPanel)) {
                    playerInfoPanel.update(deltaTime);
                    playerInfoPanel.render(ctx);
                }
                
                // 获取当前场景
                const currentScene = sceneManager.getCurrentScene();
                
                // 如果场景切换了，设置新场景的回调
                if (currentScene !== scene) {
                    Logger.log('场景切换检测到，设置新场景回调');
                    scene = currentScene;
                    if (scene) {
                        setupSceneCallbacks(scene);
                        
                        // 如果是第二幕场景，设置玩家实体和背包面板
                        if (scene.setPlayerEntity && scene.playerEntity) {
                            scene.setPlayerEntity(scene.playerEntity);
                        }
                        
                        // 更新背包面板的实体引用
                        if (inventoryPanel && scene.playerEntity) {
                            inventoryPanel.setEntity(scene.playerEntity);
                        }
                        
                        // 重置技能树面板和属性面板（因为不同场景可能有不同的系统实例）
                        if (skillTreePanel) {
                            skillTreePanel.hide();
                            skillTreePanel = null;
                        }
                        if (attributePanel) {
                            attributePanel.hide();
                            attributePanel = null;
                        }
                        // 重置全局角色信息面板（因为不同场景可能有不同的玩家实体）
                        if (playerInfoPanel) {
                            playerInfoPanel.hide();
                            playerInfoPanel = null;
                        }
                    }
                }
                
                // 更新调试信息
                if (scene) {
                    updateDebugInfo();
                }
                recordFramePhase(frameProfile, 'hostUi', hostUiStartedAt);
            }
            
            // 首帧存档等待器存在时才发起一次异步封面编码；普通 RAF 不再同步压缩 JPEG。
            if (shell.hasRenderedPreviewWaiters() && !shell.isSavePreviewCaptureInFlight()) {
                const savePreviewStartedAt = frameProfile ? performance.now() : 0;
                void shell.updateRenderedSavePreview();
                recordFramePhase(frameProfile, 'savePreview', savePreviewStartedAt);
            } else if (frameProfile) {
                frameProfile.current.savePreview = 0;
            }
            finishFramePerformanceProfile(frameProfile, profiledScene, currentTime);
            scheduleNextGameFrame();
        }
        
        // 更新调试信息（向新 DebugPanel 暴露主游戏循环 FPS + 刷新技能栏）
        function updateDebugInfo() {
            if (!scene) return;

            // 向通用 DebugPanel 暴露主游戏循环的真实 FPS 快照
            scene.gameLoopFps = fps;
            
            // 更新技能栏
            updateSkillBar();
        }
        
        // 更新技能栏显示
        function updateSkillBar() {
            if (!scene || !scene.playerEntity) return;
            
            const skills = scene.playerEntity.getComponent('skills');
            if (!skills) return;
            
            const skillSlots = document.querySelectorAll('.skill-slot');
            skillSlots.forEach((slot, index) => {
                const skill = skills.skills[index];
                if (!skill) return;
                
                // 检查冷却
                const cooldownRemaining = skills.getCooldownRemaining(skill.id);
                const isOnCooldown = cooldownRemaining > 0;
                
                // 更新样式
                if (isOnCooldown) {
                    slot.classList.add('on-cooldown');
                    // 显示冷却时间
                    let cooldownDiv = slot.querySelector('.skill-cooldown');
                    if (!cooldownDiv) {
                        cooldownDiv = document.createElement('div');
                        cooldownDiv.className = 'skill-cooldown';
                        slot.appendChild(cooldownDiv);
                    }
                    cooldownDiv.textContent = Math.ceil(cooldownRemaining);
                } else {
                    slot.classList.remove('on-cooldown');
                    const cooldownDiv = slot.querySelector('.skill-cooldown');
                    if (cooldownDiv) {
                        cooldownDiv.remove();
                    }
                }
            });
        }
        
        // 技能栏点击事件
        document.querySelectorAll('.skill-slot').forEach((slot, index) => {
            slot.addEventListener('click', () => {
                if (!scene || !scene.playerEntity) return;
                useSkill(index);
            });
        });
        
        // 使用技能
        function useSkill(skillIndex) {
            const currentScene = sceneManager ? sceneManager.getCurrentScene() : scene;
            if (!currentScene) return;
            // 统一走场景的 useSkillByIndex：PC 上方向类技能进入瞄准模式（左键确认），
            // 治疗/打坐等自身技能立即释放
            if (currentScene.useSkillByIndex) {
                currentScene.useSkillByIndex(skillIndex);
                return;
            }
            // 回退：旧逻辑
            if (!currentScene.combatSystem || !currentScene.playerEntity) return;
            const combat = currentScene.playerEntity.getComponent('combat');
            const skill = combat && combat.skills ? combat.skills[skillIndex] : null;
            if (skill) currentScene.combatSystem.useSkill(currentScene.playerEntity, skill.id);
        }
        
        // 键盘快捷键
        document.addEventListener('keydown', (e) => {
            // 空格键 - 继续对话
            if (e.code === 'Space' && dialogueBox && dialogueBox.visible) {
                e.preventDefault();
                dialogueBox.continueDialogue();
                return;
            }
            
            // K键 - 打开技能树
            if (e.code === 'KeyK') {
                // 获取当前场景的技能树系统和玩家
                const currentSkillTreeSystem = scene?.skillTreeSystem || scene?.getSkillTreeSystem?.();
                const currentPlayer = scene?.player;
                
                if (skillTreePanel) {
                    skillTreePanel.toggle();
                } else if (currentSkillTreeSystem && currentPlayer) {
                    // 创建技能树面板
                    skillTreePanel = new SkillTreePanel({
                        x: 100,
                        y: 50,
                        width: 600,
                        height: 500,
                        skillTreeSystem: currentSkillTreeSystem,
                        character: currentPlayer
                    });
                    skillTreePanel.show();
                } else {
                    Logger.log('技能树系统或玩家数据不可用');
                }
                return;
            }
            
            // B键 - 打开背包
            // B 键背包由 SceneInputBindings 的场景热键统一处理（toggle_inventory）；
            // C/V 键已移除，角色信息入口统一在背包面板内。

            if (!scene || !scene.playerEntity) return;
            
            // 技能快捷键 1-4
            if (e.key >= '1' && e.key <= '4') {
                const skillIndex = parseInt(e.key) - 1;
                useSkill(skillIndex);
            }

            // 格挡键（默认 Q）由 UI 编辑器布局热键 pc-block.hotkey 注册，见 SceneInputBindings。
        });
        
        // 鼠标移动事件
        canvas.addEventListener('mousemove', (e) => {
            const rect = canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            if (skillTreePanel && skillTreePanel.isVisible) {
                skillTreePanel.handleMouseMove(mouseX, mouseY);
            }
            
            if (dialogueBox && dialogueBox.visible) {
                dialogueBox.handleMouseMove(mouseX, mouseY);
            }
            
            // 背包面板的鼠标移动由场景处理
            // 只有当场景没有背包面板时才处理全局的
            if (inventoryPanel && inventoryPanel.visible && (!scene || !scene.inventoryPanel)) {
                inventoryPanel.handleMouseMove(mouseX, mouseY);
            }
            
            // 角色信息面板的鼠标移动由场景处理
            // 只有当场景没有角色信息面板时才处理全局的
            if (playerInfoPanel && playerInfoPanel.visible && (!scene || !scene.playerInfoPanel)) {
                playerInfoPanel.handleMouseMove(mouseX, mouseY);
            }
        });
        
        // 鼠标点击事件
        canvas.addEventListener('click', (e) => {
            const rect = canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            // 背包面板的点击由场景处理
            // 只有当场景没有背包面板时才处理全局的
            if (inventoryPanel && inventoryPanel.visible && (!scene || !scene.inventoryPanel)) {
                if (inventoryPanel.handleMouseClick(mouseX, mouseY, 'left')) {
                    return;
                }
            }
            
            // 角色信息面板的点击由场景处理
            // 只有当场景没有角色信息面板时才处理全局的
            if (playerInfoPanel && playerInfoPanel.visible && (!scene || !scene.playerInfoPanel)) {
                if (playerInfoPanel.handleMouseClick(mouseX, mouseY, 'left')) {
                    return;
                }
            }
            
            // 优先处理技能树面板点击
            if (skillTreePanel && skillTreePanel.isVisible) {
                if (skillTreePanel.handleClick(mouseX, mouseY)) {
                    return;
                }
            }
            
            if (dialogueBox && dialogueBox.visible) {
                dialogueBox.handleMouseClick(mouseX, mouseY);
            }
        });
        
        // 右键菜单事件（用于背包）
        canvas.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const rect = canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            // 背包面板的右键由场景处理
            // 只有当场景没有背包面板时才处理全局的
            if (inventoryPanel && inventoryPanel.visible && (!scene || !scene.inventoryPanel)) {
                inventoryPanel.handleMouseClick(mouseX, mouseY, 'right');
            }
        });

        // 显示登录界面；选择开始/继续后才进入加载页面
        shell.bootGameMenu();
