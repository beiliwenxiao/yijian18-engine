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

import {
  SCENE_BATTLE_FLOW_STRING_FIELDS
} from '../src/core/scene/SceneBattleFlowRegistry.js';
import {
  SCENE_OBJECT_SELECTOR_MODES,
  sceneObjectMatchesSelector,
  sceneObjectSelectorValues
} from '../src/core/scene/SceneObjectSelector.js';
import { isSpatialTriggerEvent } from '../src/systems/TriggerCatalog.js';
import { MAX_PLACEMENT_INSTANCE_COUNT } from '../src/core/scene/PlacementSpawner.js';
import { ZoneFXPresets } from '../src/rendering/fx/ZoneFXPresets.js';
import { SwayFXPresets } from '../src/rendering/fx/SwayFX.js';
import { resolveManifestImageUrl } from './ManifestImageCatalog.js';

/** 支持「数量」批量刷出的 placement 类型：怪物/士兵/NPC（军队走 armies 编制，物品/建筑不适用）。 */
const BATCHABLE_PLACEMENT_KINDS = new Set(['enemy', 'soldier', 'npc']);

const BATTLE_FLOW_FIELD_LABELS = Object.freeze({
  locationName: '地点名称',
  unavailableMessage: '不可用提示',
  conflictMessage: '冲突提示',
  activeMessage: '进行中提示',
  appliedTitle: '已结算标题',
  resultTitle: '战果标题',
  resultMessage: '战果说明',
  settlementMessage: '结算提示',
  interventionMessage: '介入提示',
  resolvedKey: '完成状态键',
  winnerKey: '胜方状态键',
  checkpointId: '检查点 ID'
});

const STABLE_CONTENT_ID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]*$/;
const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/** 音频引用形态判定：含路径分隔符或音频扩展名=相对路径直接播放；否则视为 Manifest 资产 ID。 */
const AUDIO_PATH_REFERENCE_PATTERN = /(\/|\\)|\.(mp3|ogg|wav|m4a|aac|flac|webm)$/i;
function isAudioPathReference(value) {
  return AUDIO_PATH_REFERENCE_PATTERN.test(String(value || '').trim());
}

/**
 * 地势战斗（M5 · 5C）预设。选中地势类型时只写既有 terrainCombat 字段
 * （effect.tags / effect.modifiers），不新增第二套字段；倍率语义见
 * src/systems/TerrainCombatResolver.js。
 */
export const TERRAIN_COMBAT_PRESETS = Object.freeze({
  highGround: {
    label: '高台', fill: 'rgba(216,180,90,0.18)', border: 'rgba(216,180,90,0.75)',
    modifiers: { archerRangeMultiplier: 1.25, defenseMultiplier: 1.1 }
  },
  forest: {
    label: '树林', fill: 'rgba(74,154,90,0.18)', border: 'rgba(74,154,90,0.75)',
    modifiers: { moveSpeedMultiplier: 0.6 }
  },
  riverbank: {
    label: '河岸/浅滩', fill: 'rgba(74,138,216,0.18)', border: 'rgba(74,138,216,0.75)',
    modifiers: { moveSpeedMultiplier: 0.5 }
  },
  pass: {
    label: '隘口', fill: 'rgba(176,106,58,0.18)', border: 'rgba(176,106,58,0.75)',
    modifiers: { defenseMultiplier: 1.3 }
  },
  camp: {
    label: '营地', fill: 'rgba(154,122,208,0.18)', border: 'rgba(154,122,208,0.75)',
    modifiers: {}
  }
});

export const TERRAIN_COMBAT_MODIFIER_FIELDS = Object.freeze([
  { key: 'attackMultiplier', label: '攻击倍率', short: '攻' },
  { key: 'defenseMultiplier', label: '防御倍率', short: '防' },
  { key: 'archerRangeMultiplier', label: '远程射程倍率', short: '射程' },
  { key: 'moveSpeedMultiplier', label: '移动速度倍率', short: '移速' }
]);

/** 画布小标签：地势名 + 非 1 的倍率（只读展示，不产生数据）。 */
export function terrainCombatSummary(effect) {
  const tag = Array.isArray(effect?.tags) ? String(effect.tags[0] || '') : '';
  const preset = TERRAIN_COMBAT_PRESETS[tag];
  const modifiers = effect?.modifiers && typeof effect.modifiers === 'object' ? effect.modifiers : {};
  const parts = [];
  for (const field of TERRAIN_COMBAT_MODIFIER_FIELDS) {
    const value = Number(modifiers[field.key]);
    if (Number.isFinite(value) && value !== 1) parts.push(`${field.short}×${value}`);
  }
  const name = preset?.label || tag || '地势';
  return parts.length ? `${name} · ${parts.join(' ')}` : name;
}


/**
 * SceneEditorUI - 场景编辑器 UI 模块
 * 负责 UI 面板初始化、属性面板更新、基础工具操作
 */
export class SceneEditorUI {
  /**
   * @param {import('./SceneEditor.js').SceneEditor} editor - 主编辑器实例
   */
  constructor(editor) {
    this.editor = editor;
    this._canvasResizeObserver = null;
    this._canvasResizeFrame = 0;
    this._canvasContainer = null;
    this._canvasSize = { width: 0, height: 0 };
    this._contentDefinitionModalGeneration = 0;
  }

  /**
   * 初始化 UI（生成 HTML 结构）
   */
  initUI() {
    const editor = this.editor;
    const battleFlowFieldsHtml = SCENE_BATTLE_FLOW_STRING_FIELDS.map(field => `
      <div class="info-row" style="align-items:flex-start;">
        <label title="gameplay.battleFlow.${field}">${BATTLE_FLOW_FIELD_LABELS[field]}:</label>
        <textarea data-battle-flow-field="${field}" rows="2" style="flex:1;min-width:0;resize:vertical;"></textarea>
      </div>
    `).join('');
    editor.container.innerHTML = `
      <div class="scene-editor">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <button id="editor-save" class="primary" title="保存场景到工程（localStorage + assets/scenes JSON 文件）">💾 保存到工程</button>
            <button id="editor-clear-cache" title="清理本地 localStorage 缓存（下次从工程 JSON 文件重新加载）">🧹 清理缓存</button>
            <button id="editor-select-all" title="全选当前图层所有对象">☐ 全选</button>
            <button id="editor-copy" title="复制选中对象">📋 复制</button>
            <button id="editor-paste" title="粘贴已复制的对象">📌 粘贴</button>
          </div>
          <div class="toolbar-group">
            <button id="editor-undo" title="撤销 (Ctrl+Z)">↶</button>
            <button id="editor-redo" title="重做 (Ctrl+Y)">↷</button>
          </div>
          <div class="toolbar-group">
            <button id="editor-select" class="active" title="选择工具 (V)">↖</button>
            <button id="editor-pan" title="平移工具 (H)">🖐️</button>
            <button id="editor-place" title="放置工具 (P)">+</button>
          </div>
          <div class="toolbar-group">
            <label>场景名称:</label>
            <input type="text" id="editor-scene-name" value="${editor.sceneData.name}">
          </div>
          <div class="toolbar-group">
            <label>背景色:</label>
            <input type="color" id="editor-bg-color" value="${editor.sceneData.backgroundColor}">
          </div>
          <div class="toolbar-group">
            <label>网格:</label>
            <input type="checkbox" id="editor-show-grid" ${editor.options.showGrid ? 'checked' : ''}>
          </div>
          <div class="toolbar-group">
            <label>辅助方框:</label>
            <input type="checkbox" id="editor-show-background" ${editor.options.showBackground ? 'checked' : ''}>
          </div>
          <div class="toolbar-group">
            <button id="editor-export">导出JSON</button>
            <button id="editor-import">导入JSON</button>
          </div>
        </div>
        
        <div class="editor-main">
          <div class="editor-sidebar left" id="editor-sidebar-left">
            <div class="sidebar-section">
              <h3>资源库</h3>
              <div class="asset-library">
                <div class="asset-tabs">
                  <button class="asset-tab active" data-tab="shapes">图形</button>
                  <button class="asset-tab" data-tab="atlases">图集</button>
                  <button class="asset-tab" data-tab="logic">逻辑</button>
                  <button class="asset-tab" data-tab="content">内容</button>
                </div>
                <div class="asset-actions" id="editor-image-actions" style="display:none;">
                  <button id="editor-add-image">添加图片</button>
                  <button id="editor-audit-assets" title="核对 Manifest、磁盘文件、场景引用、授权与 3D fallback">🔎 资产审计</button>
                  <button id="editor-save-scene-btn">💾 保存</button>
                </div>
                <div id="asset-shapes" class="asset-panel">
                  <div class="asset-list" id="editor-asset-list"></div>
                </div>
                <div id="asset-atlases" class="asset-panel" style="display:none;">
                  <div class="asset-actions" style="margin-bottom:6px;">
                    <button id="editor-atlas-add" title="新增一个图集">+ 新增图集</button>
                    <button id="editor-atlas-delete" title="删除选中的图集">🗑 删除</button>
                    <button id="editor-atlas-save" title="保存所有图集到 config/atlases.json">💾 保存图集</button>
                  </div>
                  <div class="atlas-list" id="editor-atlas-list"></div>
                </div>
                <div id="asset-logic" class="asset-panel" style="display:none;">
                  <div class="asset-list" id="editor-logic-list"></div>
                </div>
                <div id="asset-content" class="asset-panel" style="display:none;">
                  <div class="content-filter" style="margin-bottom:6px;">
                    <select id="editor-content-filter" style="width:100%;padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:11px;"></select>
                  </div>
                  <div class="asset-actions" style="margin-bottom:6px;">
                    <button id="editor-content-add" title="在内容库(定义)中新增一条">+ 新增定义</button>
                    <button id="editor-content-save" title="保存内容库定义到工程">💾 保存库</button>
                  </div>
                  <div class="asset-list" id="editor-content-list"></div>
                </div>
                <!-- 音乐音效管理已迁至 系统编辑器 → 音乐音效 页签（AudioAssetPanel，全宽单行布局） -->
              </div>
            </div>
            <div class="sidebar-section">
              <h3 id="slice-panel-title">选中切片</h3>
              <div id="slice-properties">
                <div class="no-selection">未选中切片</div>
              </div>
            </div>
          </div>
          
          <div class="editor-resizer" id="editor-resizer-left"></div>
          
          <div class="editor-canvas-area">
            <div id="editor-scene-event-filter" class="scene-event-filter-bar" aria-label="当前场景事件视图筛选"></div>
            <div class="canvas-container" id="editor-canvas-container">
              <canvas id="editor-canvas"></canvas>
              <canvas id="editor-overlay"></canvas>
            </div>
            <div class="zoom-controls">
              <button id="editor-zoom-out">-</button>
              <span id="editor-zoom-level">100%</span>
              <button id="editor-zoom-in">+</button>
              <button id="editor-zoom-fit">适应</button>
              <button id="editor-toggle-neighbors" title="显示/隐藏相邻场景参考">🗺️</button>
            </div>
          </div>
          
          <div class="editor-resizer" id="editor-resizer-right"></div>
          
          <div class="editor-sidebar right" id="editor-sidebar-right">
            <div class="sidebar-section editor-right-panel editor-layer-section" id="editor-layers-section">
              <h3>图层</h3>
              <div class="layer-list" id="editor-layer-list"></div>
              <div class="layer-actions">
                <button id="editor-add-layer" title="新增图层">+ 新增</button>
                <button id="editor-delete-layer" title="删除选中图层">🗑 删除</button>
                <button id="editor-layer-up" title="图层上移（提高遮挡优先级）">⬆</button>
                <button id="editor-layer-down" title="图层下移（降低遮挡优先级）">⬇</button>
              </div>
              <div class="layer-actions" style="margin-top:4px;">
                <button id="editor-move-obj-layer" title="将选中对象移动到当前激活图层">📦 移入当前层</button>
                <button id="editor-batch-depth" title="按名称筛选对象并批量设置深度">🔧 批量设深度</button>
                <button id="editor-dedup-objects" title="去掉同一位置的重复对象">🧹 去重</button>
                <button id="editor-batch-offset" title="批量偏移当前图层所有对象">↕ 批量偏移</button>
              </div>
            </div>

            <div class="editor-horizontal-resizer" id="editor-resizer-right-panels" title="上下拖动以调整图层和选中对象面板的高度"></div>

            <div class="sidebar-section editor-right-panel editor-object-section" id="editor-object-section">
              <h3>选中对象</h3>
              <div id="editor-object-properties">
                <div class="no-selection">未选中任何对象</div>
              </div>
            </div>
            
            <div class="sidebar-section editor-scene-info-section">
              <h3>场景信息</h3>
              <div class="scene-info">
                <div class="info-row">
                  <label title="场景唯一标识。触发器里的 sceneId 要填这个值，不是场景名称">场景ID:</label>
                  <input type="text" id="editor-scene-id" value="${editor.sceneData.id || ''}" placeholder="如 scene_Prologue" style="flex:1;">
                </div>
                <div class="info-row">
                  <label>尺寸:</label>
                  <input type="number" id="editor-scene-width" value="${editor.sceneData.width}" min="100">
                  <span>×</span>
                  <input type="number" id="editor-scene-height" value="${editor.sceneData.height}" min="100">
                </div>
                <div class="info-row">
                  <label>对象数:</label>
                  <span id="editor-object-count">0</span>
                </div>
                <div class="info-row">
                  <label title="来自 game.project.json worldMap 的 canonical Region">Region:</label>
                  <input type="text" id="editor-world-region" value="未定位" readonly style="flex:1;min-width:0;" title="只读，不写入场景 JSON">
                </div>
                <div class="info-row">
                  <label title="全局 20×20 大地图中的 0-based (row,col)">坐标:</label>
                  <input type="text" id="editor-world-coordinate" value="未定位" readonly style="flex:1;min-width:0;" title="0-based (row,col)，只读">
                </div>
                <details id="editor-battle-flow-panel" style="margin-top:8px;">
                  <summary style="cursor:pointer;color:#e8c46a;">战役流程参数</summary>
                  <div style="margin-top:8px;">
                    <div class="info-row">
                      <label title="对应 game.project.json 已登记的 battleId">战役 ID:</label>
                      <input type="text" id="editor-battle-id" placeholder="如 battle.s03.yingchuan" style="flex:1;min-width:0;">
                    </div>
                    <div id="editor-battle-flow-fields" style="display:none;">
                      ${battleFlowFieldsHtml}
                      <div class="info-row" style="align-items:flex-start;">
                        <label title="仅用于战果展示摘要，不会作为任意 Blackboard patch">世界变化:</label>
                        <textarea id="editor-battle-world-changes" rows="4" style="flex:1;min-width:0;resize:vertical;" placeholder='{"month": 5}'></textarea>
                      </div>
                      <button id="editor-apply-battle-flow" type="button" style="width:100%;margin-top:4px;">应用战役流程参数</button>
                      <small style="display:block;margin-top:5px;color:#9aa7bd;">提示文案可保留 {interact} 等 InputHints token；保存时写入当前磁盘场景 JSON。</small>
                    </div>
                  </div>
                </details>
                <details id="editor-scene-audio-panel" style="margin-top:8px;">
                  <summary style="cursor:pointer;color:#e8c46a;">场景音乐（BGM）</summary>
                  <div style="margin-top:8px;">
                    <div class="info-row" style="align-items:flex-start;">
                      <label title="进场景自动播放的背景音乐。直接写相对路径（assets/audio/xxx.mp3）即可播放，无需登记；也可填 Manifest 音频资产 ID。留空=安静场景。相邻场景同曲自动无缝续播">BGM:</label>
                      <input type="text" id="editor-scene-bgm" placeholder="assets/audio/xxx.mp3 或音频资产 ID" autocomplete="off" spellcheck="false" style="flex:1;min-width:0;">
                    </div>
                    <div class="info-row">
                      <label title="切歌时淡入（默认开启）">淡入:</label>
                      <input type="checkbox" id="editor-scene-bgm-fadein" checked>
                      <button id="editor-scene-bgm-audition" type="button" title="试听填写的 BGM">▶ 试听</button>
                    </div>
                    <small style="display:block;margin-top:5px;color:#9aa7bd;">直接写音乐相对路径（相对游戏根，如 assets/audio/s01_bgm.mp3）；也可填 Manifest 音频资产 ID。改动写入场景 JSON 的 audio.bgm / audio.fadeIn，随「保存到工程」提交；区域换乐请在画布摆触发器绑 playBgm 动作。</small>
                  </div>
                </details>
                <details id="editor-scene-paths-panel" style="margin-top:8px;">
                  <summary style="cursor:pointer;color:#e8c46a;">剧情路径（行军/事件路线）</summary>
                  <div style="margin-top:8px;">
                    <div id="editor-scene-paths-list"></div>
                    <button id="editor-scene-path-add" type="button" style="width:100%;margin-top:4px;" title="新建场景级剧情路径">+ 新建路径</button>
                    <small style="display:block;margin-top:5px;color:#9aa7bd;">点序=行进序。选中路径后「编辑路线」：画布拖动圆点调整，右键顶点/边增删；触发器 army.march 用路径 ID（routeId）引用。</small>
                  </div>
                </details>
              </div>
            </div>
          </div>
        </div>
        
        <input type="file" id="editor-image-input" accept="image/*" style="display:none">
        <input type="file" id="editor-json-input" accept=".json" style="display:none">
      </div>
    `;
    this._addStyles();
    editor.layers.updateLayerList();
    this._initAssetTabs();
    this._initScenePathsPanel();
    this._initResizers();
    // 事件条会占用画布区域高度，必须先完成其 DOM 投影，再读取 Canvas 容器尺寸。
    editor.eventFilter?.bindUI();
    this._initCanvas();
    this.refreshWorldMapLocation();
    this.refreshBattleFlowFields();
  }
  /** 将 canonical 世界位置瞬态投影到只读场景信息字段。 */
  refreshWorldMapLocation() {
    const regionInput = document.getElementById('editor-world-region');
    const coordinateInput = document.getElementById('editor-world-coordinate');
    if (!regionInput || !coordinateInput) return;

    const location = this.editor.worldMapLocation;
    if (!location) {
      regionInput.value = '未定位';
      coordinateInput.value = '未定位';
      return;
    }

    regionInput.value = location.regionName && location.regionName !== location.regionId
      ? `${location.regionName} (${location.regionId})`
      : location.regionId;
    coordinateInput.value = `(${location.row},${location.col})`;
  }

  /** 将 canonical gameplay.battleId/battleFlow 投影到场景信息面板。 */
  refreshBattleFlowFields() {
    const gameplay = this.editor.sceneData?.gameplay || {};
    const flow = gameplay.battleFlow || {};
    const battleIdInput = document.getElementById('editor-battle-id');
    const fieldsContainer = document.getElementById('editor-battle-flow-fields');
    if (!battleIdInput || !fieldsContainer) return;

    battleIdInput.value = gameplay.battleId || '';
    fieldsContainer.style.display = gameplay.battleId ? '' : 'none';
    for (const input of fieldsContainer.querySelectorAll('[data-battle-flow-field]')) {
      input.value = flow[input.dataset.battleFlowField] || '';
    }
    const worldChangesInput = document.getElementById('editor-battle-world-changes');
    if (worldChangesInput) {
      worldChangesInput.value = JSON.stringify(flow.worldChanges || {}, null, 2);
    }
    const panel = document.getElementById('editor-battle-flow-panel');
    if (panel && gameplay.battleId) panel.open = true;
  }

  /**
   * 将 canonical sceneData.audio 投影到场景音乐面板。
   * 用户裁定：BGM 不用下拉，直接写音乐的相对路径（assets/audio/xxx.mp3）；
   * 也兼容 Manifest 音频资产 ID（audio.xxx）。
   */
  refreshSceneAudioFields() {
    const input = document.getElementById('editor-scene-bgm');
    if (!input) return;
    const audio = this.editor.sceneData?.audio || {};
    const currentBgm = String(audio.bgm || '');

    input.value = currentBgm;
    const fadeInInput = document.getElementById('editor-scene-bgm-fadein');
    if (fadeInInput) fadeInInput.checked = audio.fadeIn !== false;
    const auditionBtn = document.getElementById('editor-scene-bgm-audition');
    if (auditionBtn) auditionBtn.disabled = !currentBgm;
  }

  /** 编辑器本地试听当前场景 BGM（路径直接解析；资产 ID 走 Manifest）。 */
  async auditionSceneBgm() {
    const input = document.getElementById('editor-scene-bgm');
    const button = document.getElementById('editor-scene-bgm-audition');
    const bgmValue = String(input?.value || '').trim();
    if (!bgmValue) return;
    let url = null;
    if (isAudioPathReference(bgmValue)) {
      url = `/${this.editor.assets._projectRoot()}/${bgmValue.replace(/^\//, '')}`;
    } else {
      let options = null;
      try {
        options = await this.editor.assets.getAudioAssetOptions();
      } catch { /* ignore */ }
      url = options?.find(candidate => candidate.id === bgmValue)?.url || null;
    }
    if (!url) {
      this.editor.ui.showToast?.(`未找到音频文件: ${bgmValue}`, 'error');
      return;
    }
    this.editor.assets._toggleAudioAudition(bgmValue, url, button);
  }

  /**
   * 初始化剧情路径面板（场景信息区）：新建按钮绑定 + 状态复位。
   * 路径列表渲染由 updateScenePathsPanel 完成（loadScene / 路径增删改后调用）。
   * @private
   */
  _initScenePathsPanel() {
    this._selectedScenePathId = null;
    this._editingScenePathId = null;
    const addBtn = document.getElementById('editor-scene-path-add');
    if (addBtn) {
      addBtn.addEventListener('click', () => this.addScenePath());
    }
    this.updateScenePathsPanel();
  }

  /**
   * 渲染剧情路径列表：名称/点数 + 选中显示 routeId + 编辑/删除按钮。
   * 点击行选中路径；「编辑路线」开关进入画布顶点编辑态（_editingScenePathId）。
   */
  updateScenePathsPanel() {
    const editor = this.editor;
    const listEl = document.getElementById('editor-scene-paths-list');
    if (!listEl) return;
    const paths = Array.isArray(editor.sceneData.paths) ? editor.sceneData.paths : [];
    // 编辑/选中态的路径被删除后自动复位
    if (this._editingScenePathId && !paths.some(p => p?.id === this._editingScenePathId)) {
      this._editingScenePathId = null;
    }
    if (this._selectedScenePathId && !paths.some(p => p?.id === this._selectedScenePathId)) {
      this._selectedScenePathId = null;
    }

    if (paths.length === 0) {
      listEl.innerHTML = '<div style="color:#66708a;font-size:11px;">暂无路径</div>';
      return;
    }

    listEl.innerHTML = paths.map(path => {
      const selected = this._selectedScenePathId === path.id;
      const editing = this._editingScenePathId === path.id;
      const pointCount = Array.isArray(path.points) ? path.points.length : 0;
      return `<div data-scene-path-row="${path.id}" style="border:1px solid ${selected ? '#e8c46a' : '#2a3a5e'};border-radius:4px;padding:4px 6px;margin-bottom:4px;background:${selected ? 'rgba(232,196,106,0.08)' : 'transparent'};">
        <div style="display:flex;align-items:center;gap:5px;">
          <span style="color:${path.color || '#b48cff'};font-size:10px;">●</span>
          <span data-scene-path-select="${path.id}" style="flex:1;font-size:11px;cursor:pointer;color:${selected ? '#e8c46a' : '#cdd6e4'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${path.id}">${path.name || path.id}（${pointCount}点）</span>
        </div>
        ${selected ? `<div style="font-size:10px;color:#9aa7bd;margin:2px 0 0 15px;">ID: ${path.id}</div>` : ''}
        <div style="display:flex;gap:4px;margin-top:3px;">
          <button data-scene-path-edit="${path.id}" style="flex:1;font-size:10px;padding:2px 0;${editing ? 'background:#2a6a4a;' : ''}">${editing ? '完成路线编辑' : '编辑路线'}</button>
          <button data-scene-path-delete="${path.id}" style="font-size:10px;padding:2px 6px;" title="删除此路径">🗑</button>
        </div>
      </div>`;
    }).join('');

    for (const el of listEl.querySelectorAll('[data-scene-path-select]')) {
      el.addEventListener('click', () => {
        this._selectedScenePathId = el.dataset.scenePathSelect;
        this.updateScenePathsPanel();
        this.editor.render();
      });
    }
    for (const el of listEl.querySelectorAll('[data-scene-path-edit]')) {
      el.addEventListener('click', () => {
        const pathId = el.dataset.scenePathEdit;
        this._selectedScenePathId = pathId;
        this._editingScenePathId = this._editingScenePathId === pathId ? null : pathId;
        this.updateScenePathsPanel();
        this.editor.render();
        if (this._editingScenePathId) {
          this.showToast?.('路线编辑中：画布拖动圆点调整，右键顶点/边增删，完成后点「完成路线编辑」');
        }
      });
    }
    for (const el of listEl.querySelectorAll('[data-scene-path-delete]')) {
      el.addEventListener('click', () => this.deleteScenePath(el.dataset.scenePathDelete));
    }
  }

  /**
   * 新建剧情路径：默认两点横线（画布中央），自动进入选中+编辑态。
   * ID 自动编号避免冲突（path.1 / path.2 ...）；点序即行进序。
   */
  addScenePath() {
    const editor = this.editor;
    editor.sceneData.paths = Array.isArray(editor.sceneData.paths) ? editor.sceneData.paths : [];
    let index = editor.sceneData.paths.length + 1;
    let id = `path.${index}`;
    while (editor.sceneData.paths.some(p => p?.id === id)) {
      index++;
      id = `path.${index}`;
    }
    editor.history.saveHistory();
    const cx = Math.round((editor.sceneData.width || 1280) / 2);
    const cy = Math.round((editor.sceneData.height || 720) / 2);
    const path = {
      id,
      name: `剧情路径 ${index}`,
      points: [[cx - 240, cy], [cx + 240, cy]],
      color: '#b48cff'
    };
    editor.sceneData.paths.push(path);
    this._selectedScenePathId = id;
    this._editingScenePathId = id;
    const panel = document.getElementById('editor-scene-paths-panel');
    if (panel) panel.open = true;
    this.updateScenePathsPanel();
    editor.render();
    this.showToast?.(`已新建 ${path.name}，画布拖动圆点调整路线`);
  }

  /** 删除剧情路径（历史可撤销）；清理选中/编辑态。 */
  deleteScenePath(pathId) {
    const editor = this.editor;
    const paths = Array.isArray(editor.sceneData.paths) ? editor.sceneData.paths : [];
    const index = paths.findIndex(p => p?.id === pathId);
    if (index === -1) return;
    editor.history.saveHistory();
    const [removed] = paths.splice(index, 1);
    if (this._editingScenePathId === pathId) this._editingScenePathId = null;
    if (this._selectedScenePathId === pathId) this._selectedScenePathId = null;
    this.updateScenePathsPanel();
    editor.render();
    this.showToast?.(`已删除路径 ${removed?.name || pathId}`);
  }

  /**
   * 添加样式（引用外部 CSS）
   * @private
   */
  _addStyles() {
    if (document.getElementById('scene-editor-styles')) return;
    const link = document.createElement('link');
    link.id = 'scene-editor-styles';
    link.rel = 'stylesheet';
    link.href = './styles/scene-editor.css';
    document.head.appendChild(link);
  }

  /**
   * 初始化资源标签页
   * @private
   */
  _initAssetTabs() {
    const editor = this.editor;
    const tabs = editor.container.querySelectorAll('.asset-tab');
    const panels = {
      shapes: '#asset-shapes',
      atlases: '#asset-atlases',
      logic: '#asset-logic',
      content: '#asset-content'
    };
    // Tab 默认描述
    const tabDescriptions = {
      shapes: '用于基础的几何图形、背景图填充、碰撞多边形等。',
      atlases: '图片，以及图片的切片。用于构造装饰层，以及大部分地图上的视觉效果。',
      logic: '用于事件触发，以及刷怪、传送、Buff区域等等。',
      content: '物品、道具、玩家、NPC、商店、建筑、载具等等。'
    };
    const showTabDefault = (tabName) => {
      const title = document.getElementById('slice-panel-title');
      const propsPanel = document.getElementById('slice-properties');
      if (title) title.textContent = '说明';
      if (propsPanel) propsPanel.innerHTML = `<div class="no-selection" style="white-space:normal;">${tabDescriptions[tabName] || ''}</div>`;
      editor.selectedSlice = null;
      editor.selectedAtlasId = null;
    };
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const tabName = tab.dataset.tab;
        for (const [name, sel] of Object.entries(panels)) {
          const el = editor.container.querySelector(sel);
          if (el) el.style.display = (name === tabName) ? 'block' : 'none';
        }
        // 「添加图片」按钮仅在图形 Tab 显示
        const imgActions = editor.container.querySelector('#editor-image-actions');
        if (imgActions) imgActions.style.display = (tabName === 'shapes') ? 'flex' : 'none';
        // 切换 Tab 时重置下方面板为默认描述
        showTabDefault(tabName);
        // 内容 Tab 首次打开时加载内容库定义
        if (tabName === 'logic') editor.assets.updateLogicList?.();
        if (tabName === 'content') editor.assets.updateContentLibrary?.();
      });
    });
    // 初始显示默认描述（图形 Tab）
    showTabDefault('shapes');
    // 图形 Tab 默认激活，显示添加图片按钮
    const imgActionsInit = editor.container.querySelector('#editor-image-actions');
    if (imgActionsInit) imgActionsInit.style.display = 'flex';
    // 内容 Tab 的按钮
    const addBtn = editor.container.querySelector('#editor-content-add');
    if (addBtn) addBtn.addEventListener('click', () => editor.assets.addContentDefinition?.());
    const saveBtn = editor.container.querySelector('#editor-content-save');
    if (saveBtn) saveBtn.addEventListener('click', () => editor.assets.saveContentLibrary?.());
    const filter = editor.container.querySelector('#editor-content-filter');
    if (filter) filter.addEventListener('change', () => editor.assets.updateContentList?.());
    // 图集 Tab 的按钮
    const atlasAddBtn = editor.container.querySelector('#editor-atlas-add');
    if (atlasAddBtn) atlasAddBtn.addEventListener('click', () => editor.assets.addAtlas?.());
    const atlasDelBtn = editor.container.querySelector('#editor-atlas-delete');
    if (atlasDelBtn) atlasDelBtn.addEventListener('click', () => editor.assets.deleteAtlas?.());
    const atlasSaveBtn = editor.container.querySelector('#editor-atlas-save');
    if (atlasSaveBtn) atlasSaveBtn.addEventListener('click', () => editor.assets.saveAtlases?.());
  }

  /**
   * 初始化拖拽分隔条
   * @private
   */
  _initResizers() {
    const editor = this.editor;
    const leftSidebar = document.getElementById('editor-sidebar-left');
    const rightSidebar = document.getElementById('editor-sidebar-right');
    const resizerLeft = document.getElementById('editor-resizer-left');
    const resizerRight = document.getElementById('editor-resizer-right');
    const panelResizer = document.getElementById('editor-resizer-right-panels');
    const layerPanel = document.getElementById('editor-layers-section');
    const objectPanel = document.getElementById('editor-object-section');
    const sceneInfoPanel = rightSidebar?.querySelector('.editor-scene-info-section');

    if (resizerLeft && resizerRight) {
      this._setupResizer(resizerLeft, leftSidebar, 'left');
      this._setupResizer(resizerRight, rightSidebar, 'right');
    }
    if (panelResizer && layerPanel && objectPanel && sceneInfoPanel) {
      this._setupHorizontalPanelResizer(panelResizer, layerPanel, objectPanel, sceneInfoPanel, rightSidebar);
    }
  }

  /**
   * 设置单个分隔条的拖拽逻辑
   * @private
   */
  _setupResizer(resizer, sidebar, side) {
    const editor = this.editor;
    let startX = 0;
    let startWidth = 0;

    const onMouseDown = (e) => {
      e.preventDefault();
      startX = e.clientX;
      startWidth = sidebar.offsetWidth;
      resizer.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (e) => {
      const dx = e.clientX - startX;
      let newWidth;
      if (side === 'left') {
        newWidth = startWidth + dx;
      } else {
        newWidth = startWidth - dx;
      }
      // 限制最小/最大宽度
      newWidth = Math.max(120, Math.min(500, newWidth));
      sidebar.style.width = newWidth + 'px';
      sidebar.style.minWidth = newWidth + 'px';

      // 触发画布重绘以适应新尺寸
      if (editor.initialized) {
        this.fitToContainer();
        editor.render();
      }
    };

    const onMouseUp = () => {
      resizer.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    resizer.addEventListener('mousedown', onMouseDown);
  }

  /**
   * 设置右侧图层与选中对象之间的横向分隔条。
   * @private
   */
  _setupHorizontalPanelResizer(resizer, layerPanel, objectPanel, sceneInfoPanel, sidebar) {
    const MIN_LAYER_HEIGHT = 130;
    const MIN_OBJECT_HEIGHT = 150;
    let startY = 0;
    let startHeight = 0;

    const onMouseDown = (event) => {
      event.preventDefault();
      startY = event.clientY;
      startHeight = layerPanel.getBoundingClientRect().height;
      resizer.classList.add('active');
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (event) => {
      const minObjectHeight = Math.max(
        MIN_OBJECT_HEIGHT,
        parseFloat(window.getComputedStyle(objectPanel).minHeight) || 0
      );
      const availableHeight = sidebar.clientHeight
        - sceneInfoPanel.getBoundingClientRect().height
        - resizer.getBoundingClientRect().height;
      const maxLayerHeight = Math.max(MIN_LAYER_HEIGHT, availableHeight - minObjectHeight);
      const nextHeight = Math.max(
        MIN_LAYER_HEIGHT,
        Math.min(maxLayerHeight, startHeight + event.clientY - startY)
      );
      layerPanel.style.flexBasis = `${Math.round(nextHeight)}px`;
    };

    const onMouseUp = () => {
      resizer.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    resizer.addEventListener('mousedown', onMouseDown);
  }

  /**
   * 初始化画布
   * @private
   */
  _initCanvas() {
    const editor = this.editor;
    const canvas = document.getElementById('editor-canvas');
    const overlay = document.getElementById('editor-overlay');
    const container = document.getElementById('editor-canvas-container');

    if (!canvas || !overlay || !container) {
      throw new Error('SceneEditorUI: Canvas 容器尚未创建');
    }

    this._observeCanvasContainer(container);
    if (!this._syncCanvasViewport(container, { force: true })) return;

    editor.render();
    editor.initialized = true;
  }

  /**
   * 监听 Canvas 容器自身的最终布局尺寸。
   * 外部样式、事件筛选条和 flex 布局都可能在首页首帧后改变该元素尺寸，
   * 仅监听 window.resize 无法覆盖这些变化。
   * @private
   */
  _observeCanvasContainer(container) {
    if (this._canvasContainer === container && this._canvasResizeObserver) return;

    this._canvasResizeObserver?.disconnect();
    if (this._canvasResizeFrame) {
      cancelAnimationFrame(this._canvasResizeFrame);
      this._canvasResizeFrame = 0;
    }
    this._canvasContainer = container;

    if (typeof ResizeObserver !== 'function') return;
    this._canvasResizeObserver = new ResizeObserver(() => {
      if (this._canvasResizeFrame) return;
      this._canvasResizeFrame = requestAnimationFrame(() => {
        this._canvasResizeFrame = 0;
        if (!this._canvasContainer?.isConnected) return;
        if (!this._syncCanvasViewport(this._canvasContainer)) return;
        this.editor.initialized = true;
        this.editor.render();
      });
    });
    this._canvasResizeObserver.observe(container);
  }

  _getCanvasViewportSize(container) {
    const containerRect = container.getBoundingClientRect();
    const hostRect = this.editor.container.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const visibleRight = Math.min(containerRect.right, hostRect.right, viewportWidth);
    const visibleBottom = Math.min(containerRect.bottom, hostRect.bottom, viewportHeight);
    return {
      width: Math.round(Math.max(0, visibleRight - containerRect.left)),
      height: Math.round(Math.max(0, visibleBottom - containerRect.top))
    };
  }

  /**
   * 返回当前画布应完整容纳的世界矩形；邻居开启时使用中心场景与全部邻居的联合范围。
   * @private
   */
  _getViewportContentBounds() {
    const editor = this.editor;
    const readRect = (sceneData, offsetX, offsetY, label) => {
      const width = Number(sceneData?.width);
      const height = Number(sceneData?.height);
      const x = Number(offsetX);
      const y = Number(offsetY);
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
        throw new Error(`SceneEditorUI: ${label}尺寸必须是正数`);
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error(`SceneEditorUI: ${label}偏移必须是有限数值`);
      }
      return { left: x, top: y, right: x + width, bottom: y + height };
    };

    const center = readRect(editor.sceneData, 0, 0, '当前场景');
    let left = center.left;
    let top = center.top;
    let right = center.right;
    let bottom = center.bottom;
    if (editor.showNeighbors) {
      for (const neighbor of editor.neighborScenes || []) {
        const id = neighbor?.sceneData?.id || neighbor?.sceneData?.name || '未命名邻居场景';
        const rect = readRect(neighbor?.sceneData, neighbor?.offsetX, neighbor?.offsetY, `邻居场景 ${id} `);
        left = Math.min(left, rect.left);
        top = Math.min(top, rect.top);
        right = Math.max(right, rect.right);
        bottom = Math.max(bottom, rect.bottom);
      }
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  /**
   * 将 Canvas backing 与工作台实际可见尺寸同步，并按当前显示内容的联合矩形重建视口。
   * @private
   */
  _syncCanvasViewport(container, { force = false } = {}) {
    const editor = this.editor;
    const canvas = document.getElementById('editor-canvas');
    const overlay = document.getElementById('editor-overlay');
    if (!canvas || !overlay || !container) return false;

    // flex 子项在外部样式首次应用前可能高于宿主并被 overflow 裁剪；
    // 居中必须以用户实际可见的工作台交集为准，不能把裁剪区计入中心。
    const { width, height } = this._getCanvasViewportSize(container);
    if (width <= 0 || height <= 0) return false;

    const sizeChanged = width !== this._canvasSize.width || height !== this._canvasSize.height;
    if (!force && !sizeChanged) return false;

    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    this._canvasSize = { width, height };

    const bounds = this._getViewportContentBounds();
    const scaleX = width / bounds.width;
    const scaleY = height / bounds.height;
    editor.viewport.scale = Math.min(scaleX, scaleY, 2) * 0.9;
    editor.viewport.offsetX = (width - bounds.width * editor.viewport.scale) / 2
      - bounds.left * editor.viewport.scale;
    editor.viewport.offsetY = (height - bounds.height * editor.viewport.scale) / 2
      - bounds.top * editor.viewport.scale;
    this._updateZoomDisplay();
    return true;
  }

  /**
   * 适应容器
   */
  fitToContainer() {
    const container = document.getElementById('editor-canvas-container');
    if (!container) throw new Error('SceneEditorUI: Canvas 容器尚未创建');
    return this._syncCanvasViewport(container, { force: true });
  }

  /**
   * 设置交互模式
   */
  setMode(mode) {
    const editor = this.editor;
    editor.interaction.mode = mode;
    document.querySelectorAll('.toolbar-group button').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`editor-${mode}`).classList.add('active');
    document.getElementById('editor-canvas-container').style.cursor = mode === 'pan' ? 'grab' : 'crosshair';
  }

  /**
   * 缩放视图
   */
  zoom(factor, pivotX, pivotY) {
    const editor = this.editor;
    const oldScale = editor.viewport.scale;
    editor.viewport.scale = Math.max(0.1, Math.min(5, editor.viewport.scale * factor));

    if (pivotX !== undefined && pivotY !== undefined) {
      const ratio = editor.viewport.scale / oldScale;
      editor.viewport.offsetX = pivotX - (pivotX - editor.viewport.offsetX) * ratio;
      editor.viewport.offsetY = pivotY - (pivotY - editor.viewport.offsetY) * ratio;
    }

    this._updateZoomDisplay();
    editor.render();
  }

  /**
   * 更新缩放显示
   * @private
   */
  _updateZoomDisplay() {
    const el = document.getElementById('editor-zoom-level');
    if (el) el.textContent = Math.round(this.editor.viewport.scale * 100) + '%';
  }

  /**
   * 添加对象到当前图层
   */
  addObject(objData) {
    const editor = this.editor;
    const layer = editor.sceneData.layers[editor.activeLayerIndex];
    if (!layer || layer.locked) return null;

    const obj = { id: 'obj_' + Date.now(), ...objData };
    layer.objects.push(obj);
    this.updateObjectCount();
    editor.eventFilter?.rebuild({ preserveSelection: true });
    editor.history.saveHistory();
    editor.render();
    return obj;
  }

  /**
   * 删除选中对象
   */
  deleteSelectedObjects() {
    const editor = this.editor;
    const editableObjects = editor.selectedObjects.filter(obj => (
      obj.type === 'decoration' && obj._decoRef
    ) || editor.layers.isObjectEditableFor(obj));
    if (editableObjects.length === 0) {
      this.showToast('选中对象已锁定或隐藏，无法删除', 'warn');
      return;
    }

    for (const obj of editableObjects) {
      if (obj.type === 'decoration' && obj._decoRef) {
        const index = editor.sceneData.decorations.indexOf(obj._decoRef);
        if (index !== -1) editor.sceneData.decorations.splice(index, 1);
      } else {
        for (const layer of editor.sceneData.layers) {
          const index = layer.objects.indexOf(obj);
          if (index !== -1) { layer.objects.splice(index, 1); break; }
        }
      }
    }

    editor.selectedObjects = editor.selectedObjects.filter(obj => !editableObjects.includes(obj));
    editor.eventFilter?.rebuild({ preserveSelection: true });
    editor.layers.updateLayerList();
    this.updateObjectProperties();
    this.updateObjectCount();
    editor.history.saveHistory();
    editor.render();
  }

  /**
   * 更新对象数量显示
   */
  updateObjectCount() {
    const editor = this.editor;
    let count = 0;
    for (const layer of editor.sceneData.layers) {
      count += layer.objects.length;
    }
    const el = document.getElementById('editor-object-count');
    if (el) el.textContent = count;
  }

  /**
   * 栅栏环选中信息面板（蓝图编辑态点击栅栏墙段/营门时显示）：
   * 明确列出组成块数（墙段 + 营门）、每块血量、总血量，说明近战需先击破栅栏才能攻入营地。
   */
  _buildFenceSelectionProperties(info) {
    const escape = value => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const row = (label, value, color = '') => (
      `<div class="property-row"><label>${label}</label>`
      + `<input value="${escape(value)}" disabled${color ? ` style="color:${color};"` : ''}></div>`
    );
    const gatePart = info.gateCount > 0 ? ` + ${info.gateCount} 座营门` : '';
    const pieces = info.pieceCount > 0
      ? `${info.wallCount} 段栅栏${gatePart}（共 ${info.pieceCount} 块）`
      : '—';
    let html = '';
    html += row('类型:', '栅栏环（蓝图生成）');
    if (info.blueprintName) html += row('所属蓝图:', info.blueprintName);
    html += row('营型:', `${info.shapeLabel || '—'}${info.presetLabel && info.presetLabel !== info.shapeLabel ? `（${info.presetLabel}）` : ''}`);
    html += row('材质:', info.styleName || '—');
    if (info.styleKey) html += row('材质 ID:', info.styleKey);
    if (info.imageId) html += row('墙段贴图:', info.imageId);
    if (info.gateImageId) html += row('营门贴图(关):', info.gateImageId);
    if (info.gateOpenImageId) html += row('营门贴图(开):', info.gateOpenImageId);
    html += row('组成:', pieces, '#FFD700');
    html += row('每块血量:', info.pieceHp > 0 ? `${info.pieceHp}` : '—', '#8fdc8f');
    html += row('总血量:', info.pieceHp > 0 ? `${info.totalHp}` : '—', '#8fdc8f');
    html += row('段长 / 厚度:', `${info.segmentLength}px / ${info.thickness}px`);
    html += row('营门尺寸:', `${info.gateWidth}×${info.gateHeight}px`);
    html += '<div class="no-selection" style="margin-top:6px;line-height:1.55;">'
      + '战斗中近战需先击破对应栅栏段或营门，才能攻入营地；块数与血量随营型/材质/顶点编辑实时更新。'
      + '</div>';
    return html;
  }

  /**
   * 更新选中对象属性面板
   */
  updateObjectProperties() {
    const editor = this.editor;
    const panel = document.getElementById('editor-object-properties');
    if (!panel) return;

    // fx 贴图参数（水面/浪花）的 Manifest 选项目录：首次异步拉取后缓存重建面板
    if (!this._fxTextureOptions && editor.assets?.getManifestImageOptions) {
      editor.assets.getManifestImageOptions()
        .then((options) => {
          if (!Array.isArray(options) || options.length === 0) return;
          this._fxTextureOptions = options;
          this.updateObjectProperties();
        })
        .catch(() => { /* manifest 不可用时下拉仅显示当前值，贴图留空即程序化兜底 */ });
    }

    if (editor.selectedObjects.length === 1) {
      const selectedLayer = editor.layers.getObjectLayer(editor.selectedObjects[0]);
      const selectedLayerIndex = selectedLayer ? editor.sceneData.layers.indexOf(selectedLayer) : -1;
      if (selectedLayerIndex >= 0) editor.activeLayerIndex = selectedLayerIndex;
      editor.layers.updateLayerList();
    }

    if (editor.selectedObjects.length > 0 && editor.fenceSelection) editor.fenceSelection = null;

    if (editor.selectedObjects.length === 0) {
      const fenceInfo = editor.fenceSelection?.kind === 'blueprintFence'
        ? editor.canvasInteraction?.getFenceSelectionInfo?.()
        : null;
      if (fenceInfo) {
        panel.innerHTML = this._buildFenceSelectionProperties(fenceInfo);
        return;
      }
      panel.innerHTML = '<div class="no-selection">未选中任何对象</div>';
      return;
    }

    if (editor.selectedObjects.length > 1) {
      panel.innerHTML = `<div>已选中 ${editor.selectedObjects.length} 个对象</div>`;
      return;
    }

    const obj = editor.selectedObjects[0];
    // 巡逻路线/技能范围编辑态只在「单选敌怪 ref」时保持；换选其他对象自动退出，避免顶点操作被误路由
    if (!(obj.type === 'ref' && obj.kind === 'enemy')) {
      this._editingPatrolRoute = false;
      this._editingSkillRange = null;
    }
    const isObjectEditable = () => (obj.type === 'decoration' && obj._decoRef)
      || editor.layers.isObjectEditableFor(obj);
    const objectEditable = isObjectEditable();
    let html = '';

    if (obj.type === 'decoration') {
      html = `<div class="property-row"><label>类型:</label><input value="装饰物" disabled></div>`;
      html += `<div class="property-row"><label>名称:</label><input value="${obj.key || '未知'}" disabled></div>`;
      html += `<div class="property-row"><label>X:</label><input type="number" value="${Math.round(obj.x)}" data-prop="x"></div>`;
      html += `<div class="property-row"><label>Y:</label><input type="number" value="${Math.round(obj.y)}" data-prop="y"></div>`;
      html += `<div class="property-row"><label>缩放:</label><input type="number" value="${obj.scale || 1}" step="0.1" data-prop="scale"></div>`;
    } else {
      let objLayerName = '未知';
      for (const layer of editor.sceneData.layers) {
        if (layer.objects.includes(obj)) { objLayerName = layer.name; break; }
      }
      html = `<div class="property-row"><label>ID:</label><input value="${obj.id || ''}" data-prop="id" style="font-size:11px;"></div>`;
      html += `<div class="property-row"><label>所在图层:</label><input value="${objLayerName}" disabled style="color:#FFD700;"></div>`;

      let depth = -1;
      for (const layer of editor.sceneData.layers) {
        const idx = layer.objects.indexOf(obj);
        if (idx !== -1) { depth = idx; break; }
      }
      html += `<div class="property-row"><label>深度:</label><input value="${depth}" disabled style="color:#88ccff;"></div>`;

      // 顶点型 shape（多边形/路径）无 X/Y/宽高，用顶点拖拽编辑
      const isVertexShape = obj.type === 'shape' && (obj.shapeType === 'polygon' || obj.shapeType === 'path');
      if (isVertexShape) {
        html += `<div class="property-row"><label>形状:</label><input value="${obj.shapeType}" disabled></div>`;
        html += `<div class="property-row"><label>顶点数:</label><input type="number" value="${(obj.points || []).length}" min="3" max="100" data-prop="_vertexCount" title="3~100，修改后按正多边形重新生成顶点"></div>`;
      } else {
        html += `<div class="property-row"><label>X:</label><input type="number" value="${Math.round(obj.x)}" data-prop="x"></div>`;
        html += `<div class="property-row"><label>Y:</label><input type="number" value="${Math.round(obj.y)}" data-prop="y"></div>`;
        // 图片对象缺尺寸字段时以图片自然尺寸补齐（旧数据/特殊流程创建的对象兼容）
      if (obj.type === 'image' && (!Number.isFinite(obj.width) || !Number.isFinite(obj.height))) {
        const imgEl = this.editor.loadedImages.get(obj.imageId);
        if (imgEl?.naturalWidth > 0) {
          obj.width = imgEl.naturalWidth;
          obj.height = imgEl.naturalHeight;
        }
      }
      if (obj.type === 'rect' || obj.type === 'image' || obj.type === 'slice' || obj.type === 'fill' || obj.type === 'deco' || obj.type === 'ellipse' || obj.type === 'shape' || obj.type === 'region') {
        html += `<div class="property-row"><label>宽度:</label><input type="number" value="${Math.round(obj.width)}" data-prop="width"></div>`;
        html += `<div class="property-row"><label>高度:</label><input type="number" value="${Math.round(obj.height)}" data-prop="height"></div>`;
      } else if (obj.type === 'circle') {
          html += `<div class="property-row"><label>半径:</label><input type="number" value="${Math.round(obj.radius)}" data-prop="radius"></div>`;
        }
      }

      if (obj.type === 'image' && obj.rotation !== undefined) {
        html += `<div class="property-row"><label>旋转:</label><input type="number" value="${Math.round(obj.rotation)}" data-prop="rotation"></div>`;
      }

      if (obj.type === 'image') {
        html += this._buildImageProperties(obj);
      } else if (obj.type === 'fill') {
        html += this._buildFillProperties(obj);
      } else if (obj.type === 'ellipse') {
        html += this._buildEllipseProperties(obj);
      } else if (obj.type === 'shape') {
        html += this._buildShapeProperties(obj);
      } else if (obj.type === 'region' || obj.type === 'spawn' || obj.type === 'portal' || obj.type === 'npc' || obj.type === 'trigger' || obj.type === 'anchor' || obj.type === 'roadSegment') {
        html += this._buildLogicProperties(obj);
      } else if (obj.type === 'buffZone') {
        html += this._buildBuffZoneProperties(obj);
      } else if (obj.type === 'effectZone') {
        html += this._buildEffectZoneProperties(obj);
      } else if (obj.type === 'ref') {
        html += this._buildRefProperties(obj);
      } else if (obj.fill) {
        html += `<div class="property-row"><label>颜色:</label><input type="color" value="${obj.fill}" data-prop="fill"></div>`;
      }
    }

    // 「可攀爬」通用属性：任意放置物件（藤蔓/树/石头…）都可勾选为可攀爬；
    // shape 走三态互斥面板（_buildShapeProperties），这里补非 shape 类型（贴图/放置引用/装饰物等）。
    if (obj.type !== 'shape') {
      html += this._buildClimbProperties(obj);
    }

    // 物体摆动（M3 SwayFX）：deco/slice 装饰物（树/草）直存 obj.sway，画布实时预览；
    // ref（resourceNode/item）存 overrides.sway（随 spawn 合并进定义），画布同款实时预览
    if (obj.type === 'deco' || obj.type === 'slice') {
      html += this._buildSwayProperties(obj);
    } else if (obj.type === 'ref' && (obj.kind === 'resourceNode' || obj.kind === 'item')) {
      html += this._buildSwayProperties(obj, 'overrides.sway');
    }

    html += this._buildObjectRelationshipProperties(obj);
    html += `<div class="property-row"><button id="editor-delete-obj">删除对象</button></div>`;
    panel.innerHTML = html;
    // fx 贴图参数行：回填 32×32 缩略图 + 点击大图预览（面板重建后执行）
    this._refreshFxThumbnails(panel);

    if (!objectEditable) {
      const notice = document.createElement('div');
      notice.className = 'no-selection';
      notice.style.cssText = 'color:#f0a8a8;margin-bottom:6px;';
      notice.textContent = '此对象或所属图层已隐藏或锁定，仅可查看属性。';
      panel.prepend(notice);
      panel.querySelectorAll('input[data-prop], select[data-prop], textarea[data-prop], button, #editor-trigger-picker, #editor-image-id, #editor-image-src, #editor-related-object-ids').forEach(control => {
        control.disabled = true;
      });
      // 关联跳转/流程聚焦只改变编辑器选中态，不修改受锁对象，保留只读查看链路。
      panel.querySelectorAll('button[data-editor-select-object-id], button[data-editor-focus-trigger]').forEach(control => {
        control.disabled = false;
      });
    }

    // 可攀爬三区：切换画布上正在编辑的多边形区（进入/攀爬/离开），并支持一键生成默认区域
    panel.querySelectorAll('button[data-climb-zone]').forEach(button => {
      button.addEventListener('click', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          return;
        }
        this._activeClimbZone = button.dataset.climbZone;
        this.updateObjectProperties();
        editor.render();
      });
    });
    const climbGenZones = panel.querySelector('button[data-climb-gen-zones]');
    if (climbGenZones) {
      climbGenZones.addEventListener('click', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          return;
        }
        editor.history?.saveHistory?.();
        const hadExitZone = Array.isArray(obj.climbZones?.exit) && obj.climbZones.exit.length >= 3;
        obj.climbZones = this._generateDefaultClimbZones(obj);
        // 已启用离开区的（勾选框勾着）重新生成，不因「生成默认区域」被清掉
        if (hadExitZone) obj.climbZones.exit = this._generateExitBand(obj);
        this._activeClimbZone = 'climb';
        this.updateObjectProperties();
        editor.render();
      });
    }

    // 巡逻路线编辑开关：进入后画布显示路径点手柄（SceneEditorInteraction/Canvas 按
    // ui._editingPatrolRoute 分流读写 overrides.ai.patrol.points）
    panel.querySelectorAll('button[data-patrol-toggle]').forEach(button => {
      button.addEventListener('click', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          return;
        }
        this._editingPatrolRoute = !this._editingPatrolRoute;
        // 巡逻/技能范围两种顶点编辑互斥，避免画布操作路由歧义
        this._editingSkillRange = null;
        this.updateObjectProperties();
        editor.render();
      });
    });

    // 技能范围编辑开关：进入后画布显示技能虚线圆 + 正五边形手柄
    //（SceneEditorInteraction/Canvas 按 ui._editingSkillRange 分流，拖顶点=改半径）
    panel.querySelectorAll('button[data-skillrange-toggle]').forEach(button => {
      button.addEventListener('click', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          return;
        }
        const index = parseInt(button.dataset.skillrangeToggle, 10);
        if (!Number.isInteger(index)) return;
        if (this._editingSkillRange !== index) {
          // 进入前把有效编排骨架落成本处覆盖（一次），之后拖顶点就地写 paramsOverride.radius
          if (!this._ensureSkillRangeOverride(obj, index)) return;
          this._editingPatrolRoute = false;
          this._editingSkillRange = index;
        } else {
          this._editingSkillRange = null;
        }
        this.updateObjectProperties();
        editor.render();
      });
    });

    // 引用触发器按钮：跳转触发器编辑器（与事件过滤条同一入口）
    panel.querySelectorAll('button[data-open-trigger]').forEach(button => {
      button.addEventListener('click', () => {
        editor.options.openTriggerEditor?.(button.dataset.openTrigger, 'triggers');
      });
    });

    // 绑定属性修改事件
    panel.querySelectorAll('input[data-prop], select[data-prop], textarea[data-prop]').forEach(input => {
      input.addEventListener('change', (e) => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          this.updateObjectProperties();
          return;
        }
        const prop = e.target.dataset.prop;
        let value;
        if (e.target.type === 'checkbox') value = e.target.checked;
        else if (e.target.type === 'number') value = parseFloat(e.target.value);
        else value = e.target.value;
        // multiselect 复选框组（data-value 标记组员）：收集同 prop 全部勾选项，
        // 合并为逗号分隔值再走常规写入（coerceField 收敛合法子集）
        if (e.target.type === 'checkbox' && e.target.dataset.value !== undefined) {
          value = Array.from(panel.querySelectorAll(`input[data-prop="${prop}"][data-value]`))
            .filter((box) => box.checked)
            .map((box) => box.dataset.value)
            .join(',');
        }
        // densityRow（勾选+数量同行）：收集同 prop 的 checkbox 与 number 合并 'on,qty'
        if (prop.startsWith('fx.')) {
          const pair = panel.querySelectorAll(`input[data-prop="${prop}"]`);
          if (pair.length === 2 && pair[0].type === 'checkbox' && pair[1].type === 'number') {
            const qty = Math.max(0, Math.min(100, Number.parseFloat(pair[1].value) || 0));
            value = `${pair[0].checked ? 1 : 0},${qty}`;
          }
        }

        if (prop === 'activeWhen' && obj.type === 'trigger') {
          const text = String(value || '').trim();
          let nextValue;
          if (text) {
            try {
              nextValue = JSON.parse(text);
            } catch (error) {
              e.target.value = obj.activeWhen ? JSON.stringify(obj.activeWhen, null, 2) : '';
              this.showToast(`activeWhen JSON 格式错误：${error.message}`, 'error');
              return;
            }
            if (!nextValue || typeof nextValue !== 'object' || Array.isArray(nextValue)) {
              e.target.value = obj.activeWhen ? JSON.stringify(obj.activeWhen, null, 2) : '';
              this.showToast('activeWhen 必须是 JSON 对象，不能是数组或 null', 'error');
              return;
            }
          }
          editor.history?.saveHistory?.();
          if (text) obj.activeWhen = nextValue;
          else delete obj.activeWhen;
          e.target.value = text ? JSON.stringify(nextValue, null, 2) : '';
          editor.eventFilter?.rebuild({ preserveSelection: true, notify: true });
          editor.render();
          return;
        }

        // 路段区域参数（§5-③）：JSON 对象（hazards 火坑/水坑），空 = 删除字段
        if (prop === 'zoneParams' && obj.type === 'roadSegment') {
          const text = String(value || '').trim();
          let nextValue;
          if (text) {
            try {
              nextValue = JSON.parse(text);
            } catch (error) {
              e.target.value = obj.zoneParams ? JSON.stringify(obj.zoneParams, null, 2) : '';
              this.showToast(`区域参数 JSON 格式错误：${error.message}`, 'error');
              return;
            }
            if (!nextValue || typeof nextValue !== 'object' || Array.isArray(nextValue)) {
              e.target.value = obj.zoneParams ? JSON.stringify(obj.zoneParams, null, 2) : '';
              this.showToast('区域参数必须是 JSON 对象，不能是数组或 null', 'error');
              return;
            }
          }
          editor.history?.saveHistory?.();
          if (text) obj.zoneParams = nextValue;
          else delete obj.zoneParams;
          e.target.value = text ? JSON.stringify(nextValue, null, 2) : '';
          editor.render();
          return;
        }

        // triggerId 是场景空间 binding 到项目行为定义的唯一连接。
        if (prop === 'triggerId' && obj.type === 'trigger') {
          this._commitTriggerId(obj, value);
          return;
        }

        // 碰撞/可落脚/可攀爬三态互斥：勾选一个自动取消另外两个；取消仅清自身
        if (prop === 'collide' && value) {
          obj.collide = true;
          obj.walkable = false;
          obj.climbable = false;
          this.updateObjectProperties();
          editor.render();
          return;
        } else if (prop === 'walkable' && value) {
          obj.walkable = true;
          obj.collide = false;
          obj.climbable = false;
          this.updateObjectProperties();
          editor.render();
          return;
        } else if (prop === 'climbable' && value) {
          obj.climbable = true;
          obj.collide = false;
          obj.walkable = false;
          this.updateObjectProperties();
          editor.render();
          return;
        } else if (prop === 'collide' && !value) {
          obj.collide = false;
          editor.render();
          return;
        } else if (prop === 'walkable' && !value) {
          obj.walkable = false;
          editor.render();
          return;
        } else if (prop === 'climbable' && !value) {
          obj.climbable = false;
          editor.render();
          return;
        }

        // 生成模式三选一：story=剧情生成（触发器权威生成+账本）；condition=简单等值出生条件；always=清空两者
        if (prop === 'spawnMode') {
          const mode = String(value || '').trim();
          editor.history?.saveHistory?.();
          if (mode === 'story') {
            obj.spawnMode = 'story';
            delete obj.spawnWhen;
          } else if (mode === 'condition') {
            // 不预写空条件：空 spawnWhen 在运行时是永假门，会让对象隐形。
            // 只有输入了事实路径（spawnWhenPath）才落盘；未填时选择项仅为本地面板状态。
            delete obj.spawnMode;
          } else {
            delete obj.spawnMode;
            delete obj.spawnWhen;
          }
          this.updateObjectProperties();
          editor.render();
          return;
        }
        // 条件门控的简单事实路径（storyState 下布尔事实）；留空 = 撤门
        if (prop === 'spawnWhenPath') {
          editor.history?.saveHistory?.();
          const path = String(value || '').trim();
          if (path) obj.spawnWhen = { blackboardKey: 'storyState', equals: true, path };
          else delete obj.spawnWhen;
          this.updateObjectProperties();
          editor.render();
          return;
        }

        // 批量刷出数量（type:'ref' 的敌人/NPC/士兵）：1=单个不写字段（旧数据零回归），>1 钳制到上限
        if (prop === 'count' && obj.type === 'ref') {
          editor.history?.saveHistory?.();
          const parsed = Math.floor(Number(value));
          if (!Number.isFinite(parsed) || parsed <= 1) delete obj.count;
          else obj.count = Math.min(MAX_PLACEMENT_INSTANCE_COUNT, parsed);
          this.updateObjectProperties();
          editor.render();
          return;
        }

        if (prop === 'gradientColor0' || prop === 'gradientColor1') {
          if (!obj.gradientStops) {
            obj.gradientStops = [{ offset: 0, color: '#000000' }, { offset: 1, color: '#333333' }];
          }
          obj.gradientStops[prop === 'gradientColor0' ? 0 : 1].color = value;
        } else if (prop === 'fillMode') {
          obj.fillMode = value;
          this.updateObjectProperties();
        } else if (prop === 'targetMode' && obj.type === 'trigger') {
          obj.targetMode = SCENE_OBJECT_SELECTOR_MODES.includes(value) ? value : 'id';
          // 保留原 target；切换模式后立即刷新候选并显式提示失配，禁止静默改绑。
          this.updateObjectProperties();
        } else if (prop === 'tags') {
          const tags = [...new Set(String(value || '').split(',').map(tag => tag.trim()).filter(Boolean))];
          if (tags.length) obj.tags = tags;
          else delete obj.tags;
        } else if (prop === 'faction') {
          // 军队出兵点阵营：留空 = 沿用运行时默认（ally），不写空字符串进场景 JSON
          editor.history?.saveHistory?.();
          if (value) obj.faction = value;
          else delete obj.faction;
        } else if (prop === '_vertexCount') {
          // 修改顶点数：加点=在随机边中点插入；减点=随机删除一个顶点（保持形状不变形）
          const n = Math.max(3, Math.min(100, Math.round(value)));
          if (!Array.isArray(obj.points) || obj.points.length < 3) return;
          const cur = obj.points.length;
          if (n === cur) { /* 不变 */ }
          else if (n > cur) {
            // 加点：每次在随机边的中点处插入新顶点
            while (obj.points.length < n) {
              const idx = Math.floor(Math.random() * obj.points.length);
              const next = (idx + 1) % obj.points.length;
              const mx = Math.round((obj.points[idx][0] + obj.points[next][0]) / 2);
              const my = Math.round((obj.points[idx][1] + obj.points[next][1]) / 2);
              obj.points.splice(next, 0, [mx, my]);
            }
          } else {
            // 减点：随机删除顶点直到目标数（最少保留3个）
            while (obj.points.length > n && obj.points.length > 3) {
              const idx = Math.floor(Math.random() * obj.points.length);
              obj.points.splice(idx, 1);
            }
          }
          // buffZone/effectZone：同步包围盒
          if (obj.type === 'buffZone' || obj.type === 'effectZone') {
            let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
            for (const p of obj.points) { if (p[0] < bMinX) bMinX = p[0]; if (p[0] > bMaxX) bMaxX = p[0]; if (p[1] < bMinY) bMinY = p[1]; if (p[1] > bMaxY) bMaxY = p[1]; }
            obj.x = bMinX; obj.y = bMinY; obj.width = bMaxX - bMinX; obj.height = bMaxY - bMinY;
          }
          this.updateObjectProperties();
        } else if (prop === 'id') {
          // ID 修改查重：遍历所有图层对象确保唯一
          const newId = (value || '').trim();
          if (!newId) {
            this.showToast('ID 不能为空', true);
            e.target.value = obj.id || '';
            return;
          }
          if (newId !== obj.id) {
            const layers = editor.sceneData.layers || [];
            let duplicate = false;
            for (const layer of layers) {
              for (const o of (layer.objects || [])) {
                if (o !== obj && o.id === newId) { duplicate = true; break; }
              }
              if (duplicate) break;
            }
            if (duplicate) {
              this.showToast(`ID "${newId}" 已存在，不允许重复`, true);
              e.target.value = obj.id || '';
              return;
            }
            obj.id = newId;
          }
        } else if (prop.startsWith('effect.')) {
          // Buff 多边形嵌套属性：effect.stat、effect.modifiers.*、effect.tags 等
          if (!obj.effect) obj.effect = {};
          const path = prop.slice(7).split('.');
          const numericKeys = [
            'value', 'interval', 'delay', 'leaveDuration',
            'attackMultiplier', 'defenseMultiplier', 'archerRangeMultiplier', 'moveSpeedMultiplier'
          ];
          // 效果类别切换：时序效果 ↔ 地势战斗，只保留当前类别用得到的字段
          if (prop === 'effect.kind') {
            editor.history?.saveHistory?.();
            if (value === 'terrainCombat') {
              obj.effect.kind = 'terrainCombat';
              if (!obj.effect.side) obj.effect.side = 'any';
            } else {
              delete obj.effect.kind;
              delete obj.effect.side;
              delete obj.effect.tags;
              delete obj.effect.unitTypeFilter;
              delete obj.effect.modifiers;
            }
            this.updateObjectProperties();
            editor.render();
            return;
          }
          // 地势类型：写既有 tags，并按预设铺一遍 modifiers（数值可再改）
          if (prop === 'effect.tags') {
            editor.history?.saveHistory?.();
            if (value) {
              obj.effect.tags = [value];
              obj.effect.modifiers = { ...(TERRAIN_COMBAT_PRESETS[value]?.modifiers || {}) };
            } else {
              delete obj.effect.tags;
              delete obj.effect.modifiers;
            }
            this.updateObjectProperties();
            editor.render();
            return;
          }
          let holder = obj.effect;
          for (const key of path.slice(0, -1)) {
            if (!holder[key] || typeof holder[key] !== 'object') holder[key] = {};
            holder = holder[key];
          }
          const leaf = path[path.length - 1];
          if (prop === 'effect.unitTypeFilter') {
            const list = String(value || '').split(/[,，\s]+/).map(item => item.trim()).filter(Boolean);
            if (list.length) obj.effect.unitTypeFilter = list;
            else delete obj.effect.unitTypeFilter;
          } else if (numericKeys.includes(leaf)) {
            const num = parseFloat(value);
            if (Number.isFinite(num)) holder[leaf] = num;
            else delete holder[leaf];
          } else if (value === '' || value == null) {
            delete holder[leaf];
          } else {
            holder[leaf] = value;
          }
          // 清掉空 modifiers，保持场景 JSON 干净
          if (obj.effect.modifiers && typeof obj.effect.modifiers === 'object'
            && Object.keys(obj.effect.modifiers).length === 0) {
            delete obj.effect.modifiers;
          }
        } else if (prop.startsWith('fx.')) {
          // 区域视觉特效（shape.fx）：fx.preset 切换预设；fx.<key> 经预设 schema 矫正写入。
          // 等于默认值的参数不落盘，保持场景 JSON 干净（运行时 coerceParams 兜底默认值）。
          editor.history?.saveHistory?.();
          if (prop === 'fx.preset') {
            if (value) obj.fx = { preset: value };
            else delete obj.fx;
            this.updateObjectProperties();
          } else if (obj.fx?.preset) {
            const key = prop.slice(3);
            // 贴图类参数：输入图片地址时反查 manifest imageId（找不到原样存，运行时缺图降级）
            let inputValue = value;
            const fxField = ZoneFXPresets.get(obj.fx.preset)?.schema.find((f) => f.key === key);
            if (fxField?.type === 'image' && value) {
              inputValue = this._resolveFxImagePath(value) || value;
            }
            const coerced = ZoneFXPresets.coerceField(obj.fx.preset, key, inputValue);
            if (coerced !== null) {
              if (!obj.fx.params) obj.fx.params = {};
              obj.fx.params[key] = coerced;
              const defaults = ZoneFXPresets.getDefaults(obj.fx.preset) || {};
              if (obj.fx.params[key] === defaults[key]) delete obj.fx.params[key];
              if (Object.keys(obj.fx.params).length === 0) delete obj.fx.params;
            }
          }
          editor.render();
          return;
        } else if (prop.startsWith('sway.')) {
          // 物体摆动（M3 SwayFX）：deco/slice 上的 sway 声明，模式与 fx. 分支一致——
          // sway.preset 切换预设；sway.<key> 经 SwayFXPresets schema 矫正写入；
          // 等于默认值的参数不落盘，保持场景 JSON 干净。
          editor.history?.saveHistory?.();
          if (prop === 'sway.preset') {
            if (value) obj.sway = { preset: value };
            else delete obj.sway;
            this.updateObjectProperties();
          } else if (obj.sway?.preset) {
            const key = prop.slice(5);
            const coerced = SwayFXPresets.coerceField(obj.sway.preset, key, value);
            if (coerced !== null) {
              if (!obj.sway.params) obj.sway.params = {};
              obj.sway.params[key] = coerced;
              const defaults = SwayFXPresets.getDefaults(obj.sway.preset) || {};
              if (obj.sway.params[key] === defaults[key]) delete obj.sway.params[key];
              if (Object.keys(obj.sway.params).length === 0) delete obj.sway.params;
            }
          }
          editor.render();
          return;
        } else if (prop.startsWith('overrides.sway.')) {
          // ref/resourceNode 的摆动声明（M3 SwayFX）：存 overrides.sway，随 spawn
          // 合并进库定义（{...libraryDef, ...overrides}）→ EntityFactory 透传 entity.sway；
          // coerce 与 sway. 分支同款（默认值不落盘，保持场景 JSON 干净）
          editor.history?.saveHistory?.();
          if (!obj.overrides) obj.overrides = {};
          const subKey = prop.slice('overrides.sway.'.length);
          if (subKey === 'preset') {
            if (value) obj.overrides.sway = { preset: value };
            else delete obj.overrides.sway;
            this.updateObjectProperties();
          } else if (obj.overrides.sway?.preset) {
            const coerced = SwayFXPresets.coerceField(obj.overrides.sway.preset, subKey, value);
            if (coerced !== null) {
              if (!obj.overrides.sway.params) obj.overrides.sway.params = {};
              obj.overrides.sway.params[subKey] = coerced;
              const swayDefaults = SwayFXPresets.getDefaults(obj.overrides.sway.preset) || {};
              if (obj.overrides.sway.params[subKey] === swayDefaults[subKey]) delete obj.overrides.sway.params[subKey];
              if (Object.keys(obj.overrides.sway.params).length === 0) delete obj.overrides.sway.params;
            }
          }
          this._pruneEmptyObjects(obj.overrides);
          if (obj.overrides && Object.keys(obj.overrides).length === 0) delete obj.overrides;
          editor.render();
          return;
        } else if (prop.startsWith('overrides.')) {
          // 放置点级覆盖（type:'ref'）：同一库定义在不同场景呈现不同交互
          // 运行时 spawnGroup 会做 { ...libraryDef, ...placement.overrides }
          // 留空表示不覆盖，需从 overrides 中删除，避免写入空字符串盖掉库定义
          const path = prop.slice(10).split('.'); // 去掉 'overrides.'
          if (!obj.overrides) obj.overrides = {};
          let holder = obj.overrides;
          for (let i = 0; i < path.length - 1; i++) {
            if (!holder[path[i]] || typeof holder[path[i]] !== 'object') holder[path[i]] = {};
            holder = holder[path[i]];
          }
          const leaf = path[path.length - 1];
          const isEmpty = value === '' || value === null || (typeof value === 'number' && isNaN(value));
          if (isEmpty) delete holder[leaf];
          else holder[leaf] = value;
          // 清理空对象，保持场景 JSON 干净
          this._pruneEmptyObjects(obj.overrides);
          if (Object.keys(obj.overrides).length === 0) delete obj.overrides;
        } else if (prop.startsWith('travel.')) {
          // 传送点嵌套属性：travel.toSceneId / travel.fromSceneId。
          // 选择场景时按 option 的 data-scene-name 自动写入对应场景名称；清空即移除该方向。
          editor.history?.saveHistory?.();
          const subKey = prop.slice(7);
          if (!obj.travel || typeof obj.travel !== 'object') obj.travel = {};
          const nameKey = subKey === 'toSceneId' ? 'toSceneName'
            : subKey === 'fromSceneId' ? 'fromSceneName' : null;
          if (nameKey) {
            if (!value) {
              delete obj.travel[subKey];
              delete obj.travel[nameKey];
            } else {
              obj.travel[subKey] = value;
              const sceneName = e.target.selectedOptions?.[0]?.dataset?.sceneName || '';
              if (sceneName) obj.travel[nameKey] = sceneName;
              else delete obj.travel[nameKey];
            }
            this._pruneEmptyObjects(obj.travel);
            if (Object.keys(obj.travel).length === 0) delete obj.travel;
            this.updateObjectProperties();
          } else {
            obj.travel[subKey] = value;
          }
        } else if (prop === 'climbExitZone') {
          // 离开区勾选：勾选=生成顶部离开区（抵达才算出口）；取消=删除离开区，跳跃随时脱离
          editor.history?.saveHistory?.();
          if (value) {
            obj.climbZones = obj.climbZones || {};
            obj.climbZones.exit = this._generateExitBand(obj);
            this._activeClimbZone = 'exit';
          } else if (obj.climbZones) {
            delete obj.climbZones.exit;
            if (this._activeClimbZone === 'exit') this._activeClimbZone = 'climb';
          }
          this.updateObjectProperties();
          editor.render();
          return;
        } else if (prop === 'climbable') {
          // 可攀爬勾选：勾选时自动生成默认区域（进入/攀爬两区；离开区由独立勾选框控制）；
          // 取消时清理区域与旧的 climbSurface 语义标记，避免勾选态与运行时表现不一致
          editor.history?.saveHistory?.();
          if (value) {
            obj.climbable = true;
            // 面板展示三区编辑（装饰物只显示勾选框），仅对会展示的物件生成默认区域
            if (obj.type !== 'decoration' && (!obj.climbZones || Object.keys(obj.climbZones).length === 0)) {
              obj.climbZones = this._generateDefaultClimbZones(obj);
            }
          } else {
            delete obj.climbable;
            delete obj.climbZones;
            if (obj.semanticRole === 'climbSurface') delete obj.semanticRole;
          }
          this.updateObjectProperties();
          editor.render();
          return;
        } else {
          // 直接编辑 Y 属于整体位移；显式排序基线跟随同一差值。
          // width/height 调整只改变外框，显式 sortY 保持用户指定的世界脚底线。
          if (prop === 'y' && Number.isFinite(obj.y) && Number.isFinite(obj.sortY) && Number.isFinite(value)) {
            obj.sortY += value - obj.y;
          }
          obj[prop] = value;
          // 触发 binding 的交互范围：运行时优先用 pointerRadius，修改时同步二者，确保实际生效。
          if (prop === 'radius' && obj.type === 'trigger') {
            obj.pointerRadius = value;
          }
        }

        if (obj.type === 'decoration' && obj._decoRef) {
          obj._decoRef[prop] = value;
        }

        if (obj.type === 'trigger' && ['id', 'name', 'triggerId', 'targetMode', 'target', 'enabled'].includes(prop)) {
          editor.eventFilter?.rebuild({ preserveSelection: true });
          // enabled=false 时保留右侧属性入口，避免隐藏后无法重新启用；画布投影仍立即移除。
          if (prop !== 'enabled') editor.eventFilter?.sanitizeInteractionState();
          editor.layers.updateLayerList();
        }

        // 图片填充形状（椭圆/多边形 fillMode:'image'）：路径变更即时换图——
        // 按项目根解析 URL 加载并注册画布缓存；同时校正 imageId 绑定（旧稳定 ID
        // 指向别的文件时会一直盖住新图：渲染查找与运行时预载都优先 imageId）。
        if (prop === 'imageSrc' && obj.fillMode === 'image' && obj.type !== 'image') {
          const url = this._resolveSceneAssetUrl(obj.imageSrc);
          if (url) {
            const fillImg = new Image();
            fillImg.onload = () => {
              editor.loadedImages.set(String(obj.imageSrc || '').trim(), fillImg);
              editor.render();
            };
            fillImg.onerror = () => this.showToast('图片加载失败: ' + url, 'error');
            fillImg.src = url;
          }
          void this._adoptFillImageId(obj);
        }

        editor.render();
      });
    });

    const refCollisionMode = document.getElementById('editor-ref-collision-mode');
    if (refCollisionMode && obj.type === 'ref') {
      refCollisionMode.addEventListener('change', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          this.updateObjectProperties();
          return;
        }
        const mode = refCollisionMode.value;
        if (mode === 'none') {
          if (!obj.collision) return;
          editor.history?.saveHistory?.();
          delete obj.collision;
          this.updateObjectProperties();
          editor.render();
          return;
        }
        if (!obj.collision) {
          const visual = editor.assets.resolvePlacementVisual?.(obj);
          const width = Math.max(48, Math.round(visual?.bounds?.width || 96));
          const height = Math.max(36, Math.round(visual?.bounds?.height || 64));
          const halfWidth = Math.max(16, Math.round(width * 0.42));
          const shoulderY = Math.max(12, Math.round(height * 0.18));
          const peakY = Math.max(20, Math.round(height * 0.3));
          obj.collision = {
            mode,
            shapeType: 'polygon',
            points: [
              [-halfWidth, 0],
              [halfWidth, 0],
              [halfWidth, -shoulderY],
              [0, -peakY],
              [-halfWidth, -shoulderY]
            ]
          };
        } else {
          obj.collision.mode = mode;
          obj.collision.shapeType = 'polygon';
        }
        editor.history?.saveHistory?.();
        this.updateObjectProperties();
        editor.render();
      });
    }

    // ref 放置物「可阻挡跳跃」：写入 collision.jumpBlock（运行时随动态碰撞体透传给跳跃探针）
    const refJumpBlock = document.getElementById('editor-ref-jump-block');
    if (refJumpBlock && obj.type === 'ref') {
      refJumpBlock.addEventListener('change', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          this.updateObjectProperties();
          return;
        }
        if (!obj.collision) return;
        editor.history?.saveHistory?.();
        if (refJumpBlock.checked) obj.collision.jumpBlock = true;
        else delete obj.collision.jumpBlock;
        editor.render();
      });
    }

    const triggerPicker = document.getElementById('editor-trigger-picker');
    if (triggerPicker && obj.type === 'trigger') {
      triggerPicker.addEventListener('change', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          this.updateObjectProperties();
          return;
        }
        this._commitTriggerId(obj, triggerPicker.value);
      });
    }

    // 图片对象：切换稳定 imageId，或替换当前 ID 对应的文件。
    const imageSrcInput = document.getElementById('editor-image-src');
    const imageIdSelect = document.getElementById('editor-image-id');
    if (imageSrcInput && editor.selectedObjects.length === 1 && editor.selectedObjects[0].type === 'image') {
      const imgObj = editor.selectedObjects[0];
      void this._hydrateImageObjectManifestPreview(panel, imgObj);
      if (imageIdSelect) {
        imageIdSelect.addEventListener('change', () => {
          if (!isObjectEditable()) {
            this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
            this.updateObjectProperties();
            return;
          }
          const nextId = imageIdSelect.value;
          if (!nextId || nextId === imgObj.imageId) return;
          editor.history?.saveHistory?.();
          imgObj.imageId = nextId;
          editor.layers.updateLayerList();
          editor.render();
          this.updateObjectProperties();
          this.showToast(`已切换图片资源：${nextId}`);
        });
      }
      // 初次显示时异步查询文件大小
      this._fetchImageFileSize(imageSrcInput.value);
      imageSrcInput.addEventListener('change', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          this.updateObjectProperties();
          return;
        }
        const newSrc = imageSrcInput.value.trim();
        if (!editor.sceneData.imageAssets) editor.sceneData.imageAssets = {};
        if (!editor.sceneData.imageAssets[imgObj.imageId]) {
          editor.sceneData.imageAssets[imgObj.imageId] = { src: newSrc };
        } else {
          editor.sceneData.imageAssets[imgObj.imageId].src = newSrc;
        }
        // 替换图片文件：穿透缓存重载 + 按新图自然尺寸同步对象宽高（获取最新属性）
        const previous = editor.loadedImages.get(imgObj.imageId);
        const previousWidth = Number.isFinite(previous?.naturalWidth) ? previous.naturalWidth : null;
        this._reloadSceneImageAsset(imgObj).then(image => {
          if (!image) {
            this.showToast('图片加载失败: ' + newSrc, 'error');
            return;
          }
          editor.history?.saveHistory?.();
          if (!Number.isFinite(imgObj.width) || !Number.isFinite(imgObj.height) || imgObj.width === previousWidth) {
            imgObj.width = image.naturalWidth;
            imgObj.height = image.naturalHeight;
          }
          this.updateObjectProperties();
          this._fetchImageFileSize(newSrc);
          editor.render();
          this.showToast(`图片已更新：${image.naturalWidth}×${image.naturalHeight}，对象宽高已同步`);
        });
      });

      // 刷新图片按钮：源文件被外部修改后穿透缓存重载并同步对象宽高
      const imgRefreshBtn = document.getElementById('editor-image-refresh-btn');
      if (imgRefreshBtn) {
        imgRefreshBtn.addEventListener('click', async () => {
          if (!isObjectEditable()) {
            this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
            return;
          }
          imgRefreshBtn.disabled = true;
          try {
            const image = await this._reloadSceneImageAsset(imgObj);
            if (!image) {
              this.showToast('图片加载失败，请检查路径', 'error');
              return;
            }
            editor.history?.saveHistory?.();
            imgObj.width = image.naturalWidth;
            imgObj.height = image.naturalHeight;
            this.updateObjectProperties();
            editor.render();
            this.showToast(`图片已刷新：${image.naturalWidth}×${image.naturalHeight}，对象宽高已同步`);
          } finally {
            imgRefreshBtn.disabled = false;
          }
        });
      }

      // 编辑按钮：弹窗编辑图片属性
      const imgEditBtn = document.getElementById('editor-image-edit-btn');
      if (imgEditBtn) {
        imgEditBtn.addEventListener('click', () => this._openImageEditorModal(imgObj));
      }

      // 删除按钮：删除图片对象及其资源引用
      const imgDelBtn = document.getElementById('editor-image-delete-btn');
      if (imgDelBtn) {
        imgDelBtn.addEventListener('click', () => {
          if (!confirm('确定删除该图片对象吗？')) return;
          this.deleteSelectedObjects();
        });
      }
    }

    // 加载图片按钮：手动按当前路径重新加载填充图（改图文件后点此生效）
    const loadImgBtn = document.getElementById('editor-load-fill-image');
    if (loadImgBtn) {
      loadImgBtn.addEventListener('click', () => {
        const src = String(obj.imageSrc || '').trim();
        if (!src) return;
        // 编辑器页面在 /editor/ 下，裸相对路径会被解析到 /editor/assets/… 而 404，
        // 必须经项目根解析成 /example/<game>/assets/… 再加载
        const url = this._resolveSceneAssetUrl(src);
        const img = new Image();
        img.onload = () => {
          editor.loadedImages.set(src, img);
          if (obj.imageId) editor.loadedImages.set(obj.imageId, img);
          editor.render();
          this.showToast('图片已加载');
        };
        img.onerror = () => this.showToast('图片加载失败: ' + url, 'error');
        img.src = url;
        void this._adoptFillImageId(obj);
      });
    }

    // 椭圆：用选中切片填充
    const applySliceBtn = document.getElementById('editor-ellipse-apply-slice');
    if (applySliceBtn) {
      applySliceBtn.addEventListener('click', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          return;
        }
        if (!editor.selectedSlice) {
          this.showToast('请先在左侧资源库选中一个切片', 'error');
          return;
        }
        obj.atlasId = editor.selectedSlice.atlasId;
        obj.sliceKey = editor.selectedSlice.sliceKey;
        obj.decoKey = null;
        editor.render();
        this.updateObjectProperties();
        this.showToast('已应用切片: ' + obj.sliceKey);
      });
    }

    this._bindObjectRelationshipControls(panel, obj, isObjectEditable);

    document.getElementById('editor-delete-obj').addEventListener('click', () => this.deleteSelectedObjects());

    // 🎯 拾取目标按钮（触发器关联）
    const pickBtn = document.getElementById('editor-pick-target');
    if (pickBtn && editor.selectedObjects.length === 1 && editor.selectedObjects[0].type === 'trigger') {
      pickBtn.addEventListener('click', () => {
        if (!isObjectEditable()) {
          this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
          return;
        }
        editor.interactionModule.startPickTarget(editor.selectedObjects[0]);
      });
    }
    const editTriggerBtn = document.getElementById('editor-edit-trigger');
    if (editTriggerBtn) editTriggerBtn.addEventListener('click', () => editor.options.openTriggerEditor?.(obj.triggerId));
    const previewTriggerBtn = document.getElementById('editor-preview-trigger');
    if (previewTriggerBtn) previewTriggerBtn.addEventListener('click', () => {
      editor.options.previewTrigger?.(obj, editor.getProjectTrigger?.(obj.triggerId));
    });
  }

  /**
   * 构建内容库放置引用（type:'ref'）的属性 HTML。
   * 明细在内容库定义里；这里只编辑放置相关：组名 group（供 spawnGroup 触发器整批激活）。
  /**
   * Buff 多边形属性面板
   * @private
   */
  _buildBuffZoneProperties(obj) {
    const eff = obj.effect || {};
    const isTerrain = eff.kind === 'terrainCombat';
    let html = '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"><label style="color:#c080ff;font-weight:bold;">Buff 多边形</label></div>';
    html += `<div class="property-row"><label>名称:</label><input type="text" value="${obj.name || ''}" data-prop="name"></div>`;
    html += `<div class="property-row"><label>顶点数:</label><input type="number" value="${(obj.points || []).length}" min="3" max="100" data-prop="_vertexCount" title="修改后重新生成正多边形"></div>`;
    html += `<div class="property-row"><label>填充色:</label><input type="text" value="${obj.fillColor || 'rgba(100,0,200,0.2)'}" data-prop="fillColor" style="font-size:10px;"></div>`;
    html += `<div class="property-row"><label>边框色:</label><input type="text" value="${obj.borderColor || 'rgba(100,0,200,0.5)'}" data-prop="borderColor" style="font-size:10px;"></div>`;
    html += `<div class="property-row"><label>游戏中可见:</label><input type="checkbox" ${obj.visible !== false ? 'checked' : ''} data-prop="visible"></div>`;
    html += '<div class="property-row" style="border-top:1px solid #444;margin-top:4px;padding-top:4px;"><label style="color:#a060d0;">效果设置</label></div>';
    html += `<div class="property-row"><label>效果类别:</label><select data-prop="effect.kind">
      <option value="" ${isTerrain ? '' : 'selected'}>时序效果（进入/周期/延迟）</option>
      <option value="terrainCombat" ${isTerrain ? 'selected' : ''}>地势战斗（terrainCombat）</option>
    </select></div>`;
    if (isTerrain) return html + this._buildTerrainCombatFields(eff);
    html += `<div class="property-row"><label>效果类型:</label><select data-prop="effect.effectType">
      <option value="instant" ${eff.effectType === 'instant' ? 'selected' : ''}>即时</option>
      <option value="periodic" ${eff.effectType === 'periodic' ? 'selected' : ''}>周期</option>
      <option value="delayed" ${eff.effectType === 'delayed' ? 'selected' : ''}>延迟</option>
    </select></div>`;
    html += `<div class="property-row"><label>目标属性:</label><select data-prop="effect.stat">
      <option value="hp" ${eff.stat === 'hp' ? 'selected' : ''}>生命 hp</option>
      <option value="mp" ${eff.stat === 'mp' ? 'selected' : ''}>法力 mp</option>
      <option value="attack" ${eff.stat === 'attack' ? 'selected' : ''}>攻击</option>
      <option value="defense" ${eff.stat === 'defense' ? 'selected' : ''}>防御</option>
      <option value="speed" ${eff.stat === 'speed' ? 'selected' : ''}>速度</option>
    </select></div>`;
    html += `<div class="property-row"><label>数值:</label><input type="number" value="${eff.value || 0}" data-prop="effect.value"></div>`;
    html += `<div class="property-row"><label>周期(秒):</label><input type="number" value="${eff.interval || 2}" step="0.5" min="0.1" data-prop="effect.interval"></div>`;
    html += `<div class="property-row"><label>延迟(秒):</label><input type="number" value="${eff.delay || 10}" step="1" min="1" data-prop="effect.delay"></div>`;
    html += `<div class="property-row"><label>离开行为:</label><select data-prop="effect.onLeave">
      <option value="remove" ${eff.onLeave === 'remove' ? 'selected' : ''}>立即消失</option>
      <option value="countdown" ${eff.onLeave === 'countdown' ? 'selected' : ''}>倒计时消失</option>
      <option value="continue" ${eff.onLeave === 'continue' ? 'selected' : ''}>永久保留</option>
    </select></div>`;
    html += `<div class="property-row"><label>离开倒计时:</label><input type="number" value="${eff.leaveDuration || 5}" step="1" min="0" data-prop="effect.leaveDuration"> 秒</div>`;
    html += `<div class="property-row"><label>作用目标:</label><select data-prop="effect.target">
      <option value="player" ${eff.target === 'player' ? 'selected' : ''}>玩家</option>
      <option value="enemy" ${eff.target === 'enemy' ? 'selected' : ''}>敌人</option>
      <option value="all" ${eff.target === 'all' ? 'selected' : ''}>所有</option>
    </select></div>`;
    return html;
  }

  /**
   * 地势战斗（terrainCombat）表单：只编辑 effect.tags / side / unitTypeFilter / modifiers。
   * @private
   */
  _buildTerrainCombatFields(eff) {
    const tag = Array.isArray(eff.tags) ? String(eff.tags[0] || '') : '';
    const modifiers = eff.modifiers && typeof eff.modifiers === 'object' ? eff.modifiers : {};
    const side = eff.side || 'any';
    const unitFilter = Array.isArray(eff.unitTypeFilter) ? eff.unitTypeFilter.join(', ') : '';
    const options = Object.entries(TERRAIN_COMBAT_PRESETS)
      .map(([key, preset]) => `<option value="${key}" ${tag === key ? 'selected' : ''}>${preset.label}</option>`)
      .join('');
    let html = `<div class="property-row"><label>地势类型:</label><select data-prop="effect.tags">
      <option value="" ${tag ? '' : 'selected'}>未指定</option>
      ${options}
    </select></div>`;
    html += `<div class="property-row"><label>作用方:</label><select data-prop="effect.side">
      <option value="any" ${side === 'any' ? 'selected' : ''}>双方</option>
      <option value="attacker" ${side === 'attacker' ? 'selected' : ''}>攻方</option>
      <option value="defender" ${side === 'defender' ? 'selected' : ''}>守方</option>
    </select></div>`;
    html += `<div class="property-row"><label>兵种过滤:</label><input type="text" value="${escapeHtml(unitFilter)}" data-prop="effect.unitTypeFilter" placeholder="留空=全部；逗号分隔兵种 id" style="font-size:10px;"></div>`;
    for (const field of TERRAIN_COMBAT_MODIFIER_FIELDS) {
      const value = Number.isFinite(Number(modifiers[field.key])) ? modifiers[field.key] : '';
      html += `<div class="property-row"><label>${field.label}:</label><input type="number" step="0.05" value="${value}" data-prop="effect.modifiers.${field.key}" placeholder="1"></div>`;
    }
    html += '<div class="property-row"><label></label><span style="font-size:10px;color:#888;">倍率留空=不修正，1=不变；范围为多边形覆盖区</span></div>';
    return html;
  }

  /**
   * 特效区域多边形属性面板
   * @private
   */
  _buildEffectZoneProperties(obj) {
    let html = '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"><label style="color:#ff9944;font-weight:bold;">特效区域</label></div>';
    html += `<div class="property-row"><label>名称:</label><input type="text" value="${obj.name || ''}" data-prop="name"></div>`;
    html += `<div class="property-row"><label>语义角色:</label><input type="text" value="${obj.semanticRole || ''}" data-prop="semanticRole" placeholder="如 battlefieldFire / poisonSmoke"></div>`;
    html += `<div class="property-row"><label>视觉说明:</label><textarea data-prop="visualDescription" rows="3" placeholder="说明特效在场景中代表什么">${obj.visualDescription || ''}</textarea></div>`;
    html += `<div class="property-row"><label>顶点数:</label><input type="number" value="${(obj.points || []).length}" min="3" max="100" data-prop="_vertexCount" title="修改后重新生成正多边形"></div>`;
    html += `<div class="property-row"><label>特效类型:</label><select data-prop="effectType">
      <option value="fire" ${obj.effectType === 'fire' ? 'selected' : ''}>🔥 火焰</option>
      <option value="water" ${obj.effectType === 'water' ? 'selected' : ''}>💧 流水</option>
      <option value="lake" ${obj.effectType === 'lake' ? 'selected' : ''}>🌊 湖面</option>
      <option value="ice" ${obj.effectType === 'ice' ? 'selected' : ''}>❄ 冰面</option>
      <option value="smoke" ${obj.effectType === 'smoke' ? 'selected' : ''}>💨 烟雾</option>
      <option value="sparkle" ${obj.effectType === 'sparkle' ? 'selected' : ''}>✨ 光粒</option>
    </select></div>`;
    html += '<div class="property-row" style="border-top:1px solid #444;margin-top:4px;padding-top:4px;"><label style="color:#ffbb66;">粒子参数</label></div>';
    html += `<div class="property-row"><label>生成速率:</label><input type="number" value="${obj.particleRate || 12}" min="1" max="200" data-prop="particleRate" title="每秒生成粒子数"></div>`;
    html += `<div class="property-row"><label>生命(秒):</label><input type="number" value="${obj.particleLife || 1.2}" step="0.1" min="0.1" max="10" data-prop="particleLife"></div>`;
    html += `<div class="property-row"><label>大小:</label><input type="number" value="${obj.particleSize || 6}" min="1" max="50" data-prop="particleSize"></div>`;
    html += `<div class="property-row"><label>速度:</label><input type="number" value="${obj.particleSpeed || 40}" min="0" max="500" data-prop="particleSpeed"></div>`;
    html += `<div class="property-row"><label>主色:</label><input type="color" value="${obj.particleColor || '#ff6622'}" data-prop="particleColor"></div>`;
    html += `<div class="property-row"><label>透明度:</label><input type="number" value="${obj.particleAlpha || 0.8}" step="0.05" min="0" max="1" data-prop="particleAlpha"></div>`;
    html += `<div class="property-row"><label title="与实体按脚底基线共同排序，而不是固定覆盖所有角色">世界深度:</label><input type="checkbox" ${obj.depthSort === true ? 'checked' : ''} data-prop="depthSort"></div>`;
    html += `<div class="property-row"><label title="特效区域的脚底排序 Y；默认使用区域底边">排序基线Y:</label><input type="number" value="${Number.isFinite(obj.sortY) ? obj.sortY : (obj.y || 0) + (obj.height || 0)}" data-prop="sortY"></div>`;
    html += '<div class="property-row" style="border-top:1px solid #444;margin-top:4px;padding-top:4px;"><label style="color:#ffbb66;">编辑器预览</label></div>';
    html += `<div class="property-row"><label>填充色:</label><input type="text" value="${obj.fillColor || 'rgba(255,120,30,0.15)'}" data-prop="fillColor" style="font-size:10px;"></div>`;
    html += `<div class="property-row"><label>边框色:</label><input type="text" value="${obj.borderColor || 'rgba(255,140,40,0.7)'}" data-prop="borderColor" style="font-size:10px;"></div>`;
    return html;
  }

  /**
   * 扫描引用该放置点（按组名或对象 ID）的项目触发器动作。
   * 覆盖 spawnPlacements/despawnPlacements（selector.group/id）与旧式 spawnGroup/spawnWave（params.group）。
   * @private
   */
  _collectPlacementTriggerReferences(obj) {
    const triggers = this.editor?.getProjectTriggers?.() || [];
    const id = obj?.id || '';
    const group = obj?.group || '';
    if (!id && !group) return [];
    const references = [];
    for (const trigger of triggers) {
      if (!trigger?.id || !Array.isArray(trigger.do)) continue;
      for (const action of trigger.do) {
        const act = action?.action || '';
        const params = action?.params || {};
        let kind = null;
        if ((act === 'spawnPlacements' || act === 'despawnPlacements') && params.selector && typeof params.selector === 'object') {
          if (group && params.selector.group === group) kind = act;
          else if (id && (params.selector.id === id || params.selector.placementId === id)) kind = act;
        } else if ((act === 'spawnGroup' || act === 'spawnWave') && group && params.group === group) {
          kind = act;
        }
        if (kind) {
          references.push({ triggerId: trigger.id, action: kind });
          break; // 每个触发器只列一次
        }
      }
    }
    return references;
  }

  /**
   * 放置引用对象属性面板
   * @private
   */
  _buildRefProperties(obj) {
    const tags = Array.isArray(obj.tags) ? obj.tags.join(', ') : String(obj.tags || '');
    let html = '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"></div>';
    html += `<div class="property-row"><label>类型:</label><input value="${obj.kind || ''}" disabled></div>`;
    html += `<div class="property-row"><label>引用定义ID:</label><input value="${obj.ref || ''}" disabled title="明细在内容库中编辑"></div>`;
    if (obj.kind === 'item') {
      html += '<div class="property-row"><label>物品属性:</label><span style="color:#9ab;font-size:11px;">组合图层等定义级属性在顶部「内容存库」编辑该定义（如熄灭的火堆）</span></div>';
    }
    const collision = obj.collision && typeof obj.collision === 'object' ? obj.collision : null;
    const collisionMode = collision?.mode === 'walkable' ? 'walkable' : (collision?.mode === 'block' ? 'block' : 'none');
    html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"><label style="color:#ffb36b;font-weight:bold;" title="碰撞多边形相对物体脚底锚点保存，移动物体时会自动跟随">地形属性</label></div>';
    html += `<div class="property-row"><label>碰撞:</label><select id="editor-ref-collision-mode" title="可碰撞阻挡移动；可落脚优先放行重叠阻挡区域"><option value="none" ${collisionMode === 'none' ? 'selected' : ''}>无</option><option value="block" ${collisionMode === 'block' ? 'selected' : ''}>可碰撞</option><option value="walkable" ${collisionMode === 'walkable' ? 'selected' : ''}>可落脚</option></select></div>`;
    if (collisionMode !== 'none') {
      html += `<div class="property-row"><label>形状:</label><input value="五点多边形（${Array.isArray(collision?.points) ? collision.points.length : 0} 点）" disabled title="拖动画布上的方形手柄可调整顶点；右键顶点或边可插入、删除顶点"></div>`;
      html += '<div class="property-row"><label>编辑:</label><span style="color:#9ab;font-size:11px;">顶点相对脚底锚点；拖动手柄调整，右键可增删（至少 3 点）</span></div>';
      if (collisionMode === 'block') {
        html += `<div class="property-row"><label>可阻挡跳跃:</label><input type="checkbox" id="editor-ref-jump-block" ${collision?.jumpBlock ? 'checked' : ''} title="跳跃（滞空）碰到该物体碰撞区直接撞墙弹回（如城墙/围栏）"></div>`;
      }
    }
    html += `<div class="property-row"><label>名称:</label><input value="${obj.name || ''}" disabled></div>`;
    html += `<div class="property-row"><label title="触发器可按组名批量放置同组物品">组名:</label><input type="text" value="${obj.group || ''}" data-prop="group" placeholder="如 act1_pickups"></div>`;
    html += `<div class="property-row"><label title="多个标签用英文逗号分隔；触发器可按标签批量放置物品">标签:</label><input type="text" value="${tags}" data-prop="tags" placeholder="如 教程, 食物"></div>`;

    // ── 批量刷出数量：敌人/NPC/士兵只放一个，运行时按数量实例化 N 个（环形散布、避碰撞）
    if (BATCHABLE_PLACEMENT_KINDS.has(obj.kind)) {
      const rawCount = obj.count;
      const dynamicCount = rawCount != null && typeof rawCount === 'object';
      const countValue = rawCount != null && !dynamicCount
        ? Math.min(MAX_PLACEMENT_INSTANCE_COUNT, Math.max(1, Math.floor(Number(rawCount) || 1)))
        : '';
      html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
        '<label style="color:#7cf;font-weight:bold;" title="只放一个刷怪点，运行时按数量生成 N 个；重进场景/读档按实例 id 恢复，不会翻倍">批量刷出</label></div>';
      html += `<div class="property-row"><label title="1=单个（默认，不写字段）；大于 1 时以本点为中心环形散布（半径 70px 起，黄金角错开），自动避开碰撞体与最小间距。上限 ${MAX_PLACEMENT_INSTANCE_COUNT}：引擎同屏实体上限 2000，单点最多占 10%，避免一个刷怪点挤占整屏预算">数量:</label>` +
        `<input type="number" min="1" max="${MAX_PLACEMENT_INSTANCE_COUNT}" step="1" value="${countValue}" data-prop="count" placeholder="${dynamicCount ? '动态（黑板）' : '1=单个'}"></div>`;
      if (dynamicCount) {
        html += `<div class="property-row"><label>说明:</label><span style="color:#9ab;font-size:11px;flex:1;">当前数量由剧情黑板动态读取（${escapeHtml(JSON.stringify(rawCount))}）；输入数字将改为固定数量</span></div>`;
      } else if (countValue > 1) {
        html += `<div class="property-row"><label>预览:</label><span style="color:#7cf;font-size:11px;flex:1;">×${countValue} 个（画布显示散布圈）</span></div>`;
      }
    }

    // ── 生成模式：常驻（无条件进场景即生成）/ 条件门控（spawnWhen）/ 剧情生成（触发器权威生成 + 生成账本）
    const sw = obj.spawnWhen && typeof obj.spawnWhen === 'object' ? obj.spawnWhen : null;
    const isSimpleGate = sw && sw.equals === true && typeof sw.path === 'string' && (sw.blackboardKey === undefined || sw.blackboardKey === 'storyState');
    const spawnMode = obj.spawnMode === 'story' ? 'story' : (sw ? 'condition' : 'always');
    html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"><label style="color:#7cf;font-weight:bold;" title="决定该对象在游戏内何时出现">生成模式</label></div>';
    html += `<div class="property-row"><label>模式:</label><select data-prop="spawnMode">
      <option value="always" ${spawnMode === 'always' ? 'selected' : ''}>常驻（进场景即生成）</option>
      <option value="condition" ${spawnMode === 'condition' ? 'selected' : ''}>条件门控（条件满足才生成）</option>
      <option value="story" ${spawnMode === 'story' ? 'selected' : ''}>剧情生成（触发器触发）</option>
    </select></div>`;
    if (spawnMode === 'condition') {
      if (isSimpleGate) {
        html += `<div class="property-row"><label title="storyState 下的布尔事实路径；留空 = 暂不设门（等同常驻）">出生条件:</label><input type="text" value="${escapeHtml(sw.path)}" data-prop="spawnWhenPath" placeholder="如 s01Survival.campfireLit"></div>`;
      } else {
        html += `<div class="property-row"><label>出生条件:</label><textarea rows="2" disabled style="font-size:10px;color:#9ab;" title="复合出生条件需手动编辑场景 JSON 或经任务编辑器联动改写">${escapeHtml(JSON.stringify(sw))}</textarea></div>`;
      }
    } else if (spawnMode === 'story') {
      html += `<div class="property-row"><label>说明:</label><span style="color:#9ab;font-size:11px;flex:1;" title="由触发器 spawnPlacements 权威生成并记入生成账本；存档重载按账本恢复，despawn/移除后不复活（账本被墓碑压住）">由下方引用触发器生成；重载按账本恢复</span></div>`;
    }
    const references = this._collectPlacementTriggerReferences(obj);
    const refButtons = references.map(reference =>
      `<button type="button" data-open-trigger="${escapeHtml(reference.triggerId)}" title="在触发器编辑器中打开">⚔ ${escapeHtml(reference.triggerId)} · ${escapeHtml(reference.action)}</button>`
    ).join(' ');
    html += `<div class="property-row"><label title="项目中引用该对象（按组名/ID）的触发器动作，点击直接跳转编辑">引用触发器:</label><span style="flex:1;display:flex;flex-wrap:wrap;gap:4px;">${refButtons || '<span style="color:#9ab;font-size:11px;">无</span>'}</span></div>`;

    // 放置点级覆盖：同一库定义在不同场景可挂不同交互（如张角在第二幕给符水、第三幕给铜钱剑）
    // 留空 = 沿用内容库定义
    if (obj.kind === 'npc') {
      const ov = obj.overrides || {};
      const ovIt = ov.interaction || {};
      html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
        '<label style="color:#7cf;font-weight:bold;" title="仅覆盖本放置点，不改内容库定义。留空则沿用库定义">本处覆盖</label></div>';
      html += `<div class="property-row"><label>对话ID:</label><input type="text" value="${ov.dialogueId || ''}" data-prop="overrides.dialogueId" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label>商店ID:</label><input type="text" value="${ov.shopId || ''}" data-prop="overrides.shopId" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label>交互半径:</label><input type="number" value="${ovIt.radius != null ? ovIt.radius : ''}" min="0" data-prop="overrides.interaction.radius" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label>交互方式:</label><select data-prop="overrides.interaction.trigger">
        <option value="" ${!ovIt.trigger ? 'selected' : ''}>（用库定义）</option>
        <option value="interact" ${ovIt.trigger === 'interact' ? 'selected' : ''}>按键 E</option>
        <option value="approach" ${ovIt.trigger === 'approach' ? 'selected' : ''}>靠近自动</option>
      </select></div>`;
    }
    if (obj.kind === 'resourceNode') {
      const ov = obj.overrides || {};
      html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
        '<label style="color:#7cf;font-weight:bold;" title="仅覆盖本处资源节点；动态耗尽和刷新进度不会写入场景 JSON">本处资源规则</label></div>';
      html += `<div class="property-row"><label>当前数量:</label><input type="number" value="${ov.remaining != null ? ov.remaining : ''}" min="0" data-prop="overrides.remaining" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label>最大数量:</label><input type="number" value="${ov.maxRemaining != null ? ov.maxRemaining : ''}" min="0" data-prop="overrides.maxRemaining" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label>单次产量:</label><input type="number" value="${ov.yieldPerGather != null ? ov.yieldPerGather : ''}" min="1" data-prop="overrides.yieldPerGather" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label>刷新规则:</label><select data-prop="overrides.refreshMode">
        <option value="" ${!ov.refreshMode ? 'selected' : ''}>（用库定义）</option>
        <option value="none" ${ov.refreshMode === 'none' ? 'selected' : ''}>不可刷新</option>
        <option value="timed" ${ov.refreshMode === 'timed' ? 'selected' : ''}>定时刷新</option>
      </select></div>`;
      html += `<div class="property-row"><label>刷新间隔(秒):</label><input type="number" value="${ov.refreshIntervalSeconds != null ? ov.refreshIntervalSeconds : ''}" min="0.1" step="0.1" data-prop="overrides.refreshIntervalSeconds" placeholder="留空=用库定义"></div>`;
    }
    if (obj.kind === 'army') {
      const libDef = this._getCachedLibraryDef(obj.ref);
      if (!libDef && obj.ref) this._loadLibraryDefAsync(obj.ref);
      // 摊平主口径：整队 units[]；旧 squads[] 弃用兼容读（装载期自动摊平）
      const unitRows = Array.isArray(libDef?.units) ? libDef.units
        : (Array.isArray(libDef?.squads) ? libDef.squads.flatMap(squad => squad?.units || []) : []);
      const unitSummary = unitRows.length
        ? `${unitRows.map(unit => `${unit.ref}×${Number(unit?.count) || 0}`).join('、')}（共 ${unitRows.reduce((total, unit) => total + (Number(unit?.count) || 0), 0)} 人）`
        : '（定义未加载或无编制）';
      html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
        '<label style="color:#7cf;font-weight:bold;" title="军队出兵点：运行时按 armies 定义整队 units[] 展开，数量构成单一来源归定义">军队编制</label></div>';
      html += `<div class="property-row"><label title="留空=友军（运行时默认 ally）">阵营:</label><select data-prop="faction">
        <option value="" ${!obj.faction ? 'selected' : ''}>（默认友军）</option>
        <option value="ally" ${obj.faction === 'ally' ? 'selected' : ''}>友军 ally</option>
        <option value="enemy" ${obj.faction === 'enemy' ? 'selected' : ''}>敌军 enemy</option>
      </select></div>`;
      html += `<div class="property-row"><label>编制构成:</label><span style="color:#9ab;font-size:11px;flex:1;" title="在左侧「军队」列表点击此定义编辑 units（整队摊平口径，无分队层）">${escapeHtml(unitSummary)}</span></div>`;
    }
    if (obj.kind === 'enemy') {
      const ovAi = obj.overrides?.ai && typeof obj.overrides.ai === 'object' ? obj.overrides.ai : {};
      const patrol = ovAi.patrol && typeof ovAi.patrol === 'object' ? ovAi.patrol : {};
      const patrolPoints = Array.isArray(patrol.points) ? patrol.points.length : 0;
      const editingPatrol = this._editingPatrolRoute === true;
      html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
        '<label style="color:#7cf;font-weight:bold;" title="仅覆盖本放置点；留空沿用内容库定义的 ai 块。运行时：进警戒圈索敌，追击超出追击圈自动回家，无战斗时沿巡逻路线走">AI 行为（本处覆盖）</label></div>';
      html += `<div class="property-row"><label title="玩家进入该半径（黄圈）即被索敌">警戒范围:</label><input type="number" value="${ovAi.detectionRange != null ? ovAi.detectionRange : ''}" min="0" data-prop="overrides.ai.detectionRange" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label title="追击最远距离（相对出生点，红圈），超出放弃追击并回家">追击范围:</label><input type="number" value="${ovAi.pursuitRange != null ? ovAi.pursuitRange : ''}" min="0" data-prop="overrides.ai.pursuitRange" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label title="无战斗时离出生点最远距离（灰圈），超出自动回家">回家距离:</label><input type="number" value="${ovAi.leashRange != null ? ovAi.leashRange : ''}" min="0" data-prop="overrides.ai.leashRange" placeholder="留空=用库定义"></div>`;
      html += `<div class="property-row"><label title="勾选后无战斗时沿巡逻路线移动">巡逻:</label><input type="checkbox" ${patrol.enabled === true ? 'checked' : ''} data-prop="overrides.ai.patrol.enabled"></div>`;
      html += `<div class="property-row"><label>巡逻方式:</label><select data-prop="overrides.ai.patrol.mode">
        <option value="" ${!patrol.mode ? 'selected' : ''}>（用库定义）</option>
        <option value="loop" ${patrol.mode === 'loop' ? 'selected' : ''}>循环</option>
        <option value="pingpong" ${patrol.mode === 'pingpong' ? 'selected' : ''}>往返</option>
      </select></div>`;
      html += `<div class="property-row"><label>巡逻路线:</label><input value="路径点（${patrolPoints} 点）" disabled title="路径点相对物体锚点保存，移动物体时路线自动跟随"></div>`;
      html += `<div class="property-row"><label>编辑:</label><button data-patrol-toggle style="${editingPatrol ? 'background:#2a6;background:#2a6a4a;' : ''}flex:1;">${editingPatrol ? '完成路线编辑' : '编辑巡逻路线'}</button><span style="color:#9ab;font-size:11px;"> 勾选巡逻后：画布拖动蓝色圆点调整，右键路线增删点</span></div>`;

      // 掉落与攻击编排摘要：库定义只读展示（在内容库 NPC 页编辑），技能范围可本处覆盖
      const libDef = this._getCachedLibraryDef(obj.ref);
      if (!libDef && obj.ref) this._loadLibraryDefAsync(obj.ref);
      const lootTable = Array.isArray(libDef?.lootTable) ? libDef.lootTable : [];
      const lootText = lootTable.length
        ? lootTable.map(entry => `${entry.itemId || '?'} ×${entry.min ?? 1}~${entry.max ?? 1}（${Math.round((Number(entry.chance) || 0) * 100)}%）`).join('；')
        : '无';
      html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
        '<label style="color:#ffb36b;font-weight:bold;" title="掉落表在内容库 NPC 页编辑；此处只读展示">掉落与攻击编排</label></div>';
      html += `<div class="property-row"><label>掉落表:</label><span style="color:#9ab;font-size:11px;flex:1;" title="库定义 lootTable">${escapeHtml(lootText)}</span></div>`;

      // 有效编排：本处覆盖优先，否则沿用库定义 ai.attackActions
      const ovActions = Array.isArray(ovAi.attackActions) ? ovAi.attackActions : null;
      const libActions = Array.isArray(libDef?.ai?.attackActions) ? libDef.ai.attackActions : [];
      const effectiveActions = ovActions || libActions;
      const skillActions = effectiveActions.filter(action => action && action.type === 'skill');
      if (skillActions.length === 0) {
        html += '<div class="property-row"><label>攻击编排:</label><span style="color:#9ab;font-size:11px;flex:1;">未配置技能动作（在内容库 NPC 页为该 NPC 添加攻击编排）</span></div>';
      }
      for (const action of effectiveActions) {
        if (!action) continue;
        const actionIndex = effectiveActions.indexOf(action);
        if (action.type === 'basic') {
          html += `<div class="property-row"><label>普攻:</label><span style="color:#9ab;font-size:11px;flex:1;">间隔 ${Number(action.intervalSeconds) || 0} 秒</span></div>`;
          continue;
        }
        const radius = Number(action.paramsOverride?.radius) > 0 ? Number(action.paramsOverride.radius) : null;
        const editingThis = this._editingSkillRange === actionIndex;
        html += `<div class="property-row"><label>${escapeHtml(action.skillId || '技能')}:</label>` +
          `<span style="color:#9ab;font-size:11px;flex:1;">间隔 ${Number(action.intervalSeconds) || 0} 秒 · 范围 ${radius != null ? radius : '库默认'}</span>` +
          `<button type="button" data-skillrange-toggle="${actionIndex}"${editingThis ? ' style="background:#2f7a52;"' : ''}>${editingThis ? '完成范围编辑' : '编辑技能范围'}</button></div>`;
      }
      if (skillActions.length > 0) {
        html += '<div class="property-row"><label>编辑:</label><span style="color:#9ab;font-size:11px;flex:1;">点「编辑技能范围」后画布出现虚线圆与五边形手柄，拖动顶点调整技能半径（写入本处覆盖）</span></div>';
      }
    }

    // ── 阴影（所有引用类型通用）：默认全开；取消勾选写入本处覆盖 overrides.shadow
    const ovShadow = obj.overrides?.shadow && typeof obj.overrides.shadow === 'object' ? obj.overrides.shadow : {};
    html += '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;">' +
      '<label style="color:#7cf;font-weight:bold;" title="默认全开。取消勾选写入本处覆盖（overrides.shadow），运行时实体按此投影">阴影</label></div>';
    html += `<div class="property-row"><label title="贴地椭圆基础影（跟随全局光照方向）">基础阴影:</label><input type="checkbox" ${ovShadow.ground !== false ? 'checked' : ''} data-prop="overrides.shadow.ground"></div>`;
    html += `<div class="property-row"><label title="靠近营火等点光源时背光拉出的长影">点光源长影:</label><input type="checkbox" ${ovShadow.long !== false ? 'checked' : ''} data-prop="overrides.shadow.long"></div>`;
    html += `<div class="property-row"><label title="贴地影大小倍率，1=默认（按精灵尺寸推导），0.5=减半，2=翻倍">大小倍率:</label><input type="number" step="0.1" min="0.1" value="${ovShadow.scale != null ? ovShadow.scale : ''}" data-prop="overrides.shadow.scale" placeholder="1=默认"></div>`;
    html += `<div class="property-row"><label title="贴地影横半径（px）：设置后覆盖按精灵尺寸的自动推导，纵半径按椭圆扁率跟随；留空=自动">基础半径:</label><input type="number" step="2" min="4" value="${ovShadow.radius != null ? ovShadow.radius : ''}" data-prop="overrides.shadow.radius" placeholder="自动"></div>`;
    html += `<div class="property-row"><label title="贴地影向上偏移的像素值；留空=角色贴脚、物品/采集点默认上移 1/3 影高；填写后按像素上移（对角色也生效）">上移像素:</label><input type="number" step="1" min="0" value="${ovShadow.liftPx != null ? ovShadow.liftPx : ''}" data-prop="overrides.shadow.liftPx" placeholder="留空=默认"></div>`;
    html += `<div class="property-row"><label title="基础阴影水平平移像素：正数左移、负数右移（点光源长影请用下方单独参数）">左移像素:</label><input type="number" step="1" value="${ovShadow.shiftPx != null ? ovShadow.shiftPx : ''}" data-prop="overrides.shadow.shiftPx" placeholder="留空=不偏移"></div>`;
    html += `<div class="property-row"><label title="点光源长影垂直于光-人连线方向的偏移（人物在光源右侧水平站立时=屏幕上下，正=上）。任意方位自动随光源旋转，幅度按基础影椭圆方向半径缩放">点光源长影上移:</label><input type="number" step="1" value="${ovShadow.longLiftPx != null ? ovShadow.longLiftPx : ''}" data-prop="overrides.shadow.longLiftPx" placeholder="留空=不偏移"></div>`;
    html += `<div class="property-row"><label title="点光源长影沿光-人连线方向的偏移（人物在光源右侧水平站立时标定，正=朝光源）。任意方位自动随光源旋转，幅度按基础影椭圆方向半径缩放">点光源长影左移:</label><input type="number" step="1" value="${ovShadow.longShiftPx != null ? ovShadow.longShiftPx : ''}" data-prop="overrides.shadow.longShiftPx" placeholder="留空=不偏移"></div>`;
    return html;
  }

  /**
   * 同步取缓存的库定义（掉落/编排摘要用）；未命中时用 _loadLibraryDefAsync 异步加载。
   * @private
   */
  _getCachedLibraryDef(refId) {
    if (!refId || !this._libraryDefCache || this._libraryDefCache.id !== refId) return null;
    return this._libraryDefCache.def;
  }

  /** 异步加载库定义（npcs/enemies/armies 合并查找），加载完成后若仍选中同一条目则刷新面板。 */
  async _loadLibraryDefAsync(refId) {
    if (!refId || this._libraryDefLoadingId === refId) return;
    this._libraryDefLoadingId = refId;
    try {
      const library = await this.editor.assets?._ensureContentLibrary?.();
      if (!library || this._libraryDefLoadingId !== refId) return;
      const pool = [
        ...(library.items || []),
        ...(library.enemies || []),
        ...(library.npcs || []),
        ...(library.armies || [])
      ];
      const def = pool.find(entry => entry && entry.id === refId) || null;
      this._libraryDefCache = { id: refId, def };
      const selected = this.editor.selectedObjects?.[0];
      if (selected && selected.ref === refId) {
        this.updateObjectProperties();
        this.editor.render();
      }
    } catch (error) {
      console.warn('SceneEditorUI: 读取内容库定义失败', error);
    } finally {
      if (this._libraryDefLoadingId === refId) this._libraryDefLoadingId = null;
    }
  }

  /**
   * 进入技能范围编辑前，把有效编排落成本处覆盖（overrides.ai.attackActions）。
   * 直接改库定义数组的下标会因覆盖合并整体替换，因此整组落盘，编辑就地改半径。
   * @private
   */
  _ensureSkillRangeOverride(obj, index) {
    const ovAi = obj.overrides?.ai && typeof obj.overrides.ai === 'object' ? obj.overrides.ai : null;
    const ovActions = ovAi && Array.isArray(ovAi.attackActions) ? ovAi.attackActions : null;
    if (ovActions && ovActions[index]) return true;
    const libDef = this._getCachedLibraryDef(obj.ref);
    const libActions = Array.isArray(libDef?.ai?.attackActions) ? libDef.ai.attackActions : [];
    if (libActions.length === 0) {
      this.showToast('该敌怪未配置攻击编排，请先在内容库 NPC 页添加', 'warn');
      return false;
    }
    obj.overrides = obj.overrides || {};
    obj.overrides.ai = obj.overrides.ai && typeof obj.overrides.ai === 'object' ? obj.overrides.ai : {};
    obj.overrides.ai.attackActions = JSON.parse(JSON.stringify(libActions));
    return true;
  }

  /**
   * 「可攀爬」通用属性面板（非 shape 类型）：勾选后该物件成为可攀爬面——
   * 跳跃进入攀爬、攀爬中按跳跃随时脱离。
   * 控制区域为三个五点多边形（相对物件锚点存储）：脚下=进入和跌落区、中间=攀爬区、顶上=离开区；
   * 通过「编辑」按钮切换激活区，画布上拖动顶点调整，右键顶点/边可增删（与地形属性多边形一致）。
   * 旧数据兼容：semanticRole:'climbSurface' 的物件视为已勾选；未生成区域时运行时回落到本体范围。
   * @private
   */
  _buildClimbProperties(obj) {
    const isClimbable = obj.climbable === true || obj.semanticRole === 'climbSurface';
    let html = '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"><label style="color:#7ce0a8;font-weight:bold;" title="勾选后跳跃进入攀爬，攀爬中按跳跃随时脱离">可攀爬</label></div>';
    html += `<div class="property-row"><label>可攀爬:</label><input type="checkbox" ${isClimbable ? 'checked' : ''} data-prop="climbable"></div>`;
    if (!isClimbable || obj.type === 'decoration') return html;
    const zones = obj.climbZones || {};
    const zoneRow = (key, label) => {
      const points = zones[key];
      const active = (this._activeClimbZone || 'climb') === key;
      const count = Array.isArray(points) ? points.length : 0;
      return `<div class="property-row"><label>${label}:</label>` +
        `<span style="color:#9ab;font-size:11px;flex:1;">${count >= 3 ? `五点多边形（${count} 点）` : '未生成'}</span>` +
        `<button type="button" data-climb-zone="${key}"${active ? ' style="background:#2f7a52;"' : ''}>${active ? '编辑中' : '编辑'}</button></div>`;
    };
    html += zoneRow('enter', '进入/跌落区(脚下)');
    html += zoneRow('climb', '攀爬区(中间)');
    // 离开区默认不生成：不勾选 = 攀爬中按跳跃随时脱离（处处皆出口）；
    // 勾选后生成顶部离开区，受控攀爬抵达离开区才可从出口结束（如剧情转场）。
    const exitEnabled = Array.isArray(zones.exit) && zones.exit.length >= 3;
    html += `<div class="property-row"><label>离开区(顶上):</label>` +
      `<input type="checkbox" ${exitEnabled ? 'checked' : ''} data-prop="climbExitZone" title="勾选后生成顶部离开区：受控攀爬抵达离开区才算抵达出口；不勾选=按跳跃随时脱离">` +
      (exitEnabled
        ? `<span style="color:#9ab;font-size:11px;flex:1;">五点多边形（${zones.exit.length} 点）</span>` +
          `<button type="button" data-climb-zone="exit"${(this._activeClimbZone || 'climb') === 'exit' ? ' style="background:#2f7a52;"' : ''}>${(this._activeClimbZone || 'climb') === 'exit' ? '编辑中' : '编辑'}</button>`
        : '') +
      `</div>`;
    html += `<div class="property-row"><button type="button" data-climb-gen-zones>生成默认区域</button>` +
      `<span style="color:#9ab;font-size:11px;">选中区在画布拖动顶点调整；右键顶点/边可增删（至少 3 点）</span></div>`;
    const mode = obj.climbMode === 'controlled' ? 'controlled' : 'traverse';
    html += `<div class="property-row"><label>攀爬模式:</label><select data-prop="climbMode">
      <option value="traverse" ${mode === 'traverse' ? 'selected' : ''} title="起点到目标定时插值，自动结束">自动攀爬</option>
      <option value="controlled" ${mode === 'controlled' ? 'selected' : ''} title="玩家在攀爬区域内沿输入轴自由移动">受控攀爬</option>
    </select></div>`;
    html += `<div class="property-row"><label>攀爬速度:</label><input type="number" value="${obj.climbSpeed || 84}" min="1" step="1" data-prop="climbSpeed" title="受控攀爬时沿输入轴的移动速度（像素/秒）"></div>`;
    html += `<div class="property-row"><label>攀爬提示:</label><input type="text" value="${obj.prompt || ''}" data-prop="prompt" placeholder="如 {jump}攀爬"></div>`;
    return html;
  }

  /**
   * 可攀爬物件的本体包围盒（相对锚点偏移 + 尺寸），作为三区默认生成的基准。
   * 锚点规则：
   *   1. decoration/ref → 脚底锚点（x 居中、y 为脚底）；ref 优先用 resolvePlacementVisual
   *      的可视包围盒（与选中框同源，避免内容库轴心/偏移导致区域错位）；
   *   2. 其余矩形类类型（image/slice/fill/rect/ellipse 等）→ 锚点即左上角，直接用自身宽高。
   * @private
   */
  _climbBodyBox(obj) {
    let left;
    let top;
    let width;
    let height;
    const isFeetAnchor = obj.type === 'decoration' || obj.type === 'ref';
    if (!isFeetAnchor) {
      width = Math.max(1, Number(obj.width) || 64);
      height = Math.max(1, Number(obj.height) || 64);
      left = 0;
      top = 0;
    } else {
      const visualBounds = this.editor?.assets?.resolvePlacementVisual?.(obj)?.bounds;
      if (visualBounds && Number(visualBounds.width) > 0 && Number(visualBounds.height) > 0) {
        width = Number(visualBounds.width);
        height = Number(visualBounds.height);
        left = Number(visualBounds.x) - Number(obj.x);
        top = Number(visualBounds.y) - Number(obj.y);
      } else {
        width = Math.max(1, Number(obj.width) || 64);
        height = Math.max(1, Number(obj.height) || 64);
        left = -width / 2;
        top = -height;
      }
    }
    // 诊断日志：确认三区生成使用的包围盒来源与偏移（排查错位时看控制台）
    console.info('[ClimbZones] 生成区域', {
      id: obj.id, type: obj.type,
      source: isFeetAnchor
        ? (this.editor?.assets?.resolvePlacementVisual?.(obj)?.bounds ? 'visualBounds' : 'feetFallback')
        : 'topLeft',
      anchor: { x: obj.x, y: obj.y },
      offset: { left: Math.round(left), top: Math.round(top) },
      size: { width: Math.round(width), height: Math.round(height) }
    });
    return { left, top, width, height };
  }

  /** 在本体包围盒内生成一个五点横向条带（第 5 点在下边中点，可拖出突出形状）。 */
  _climbBand(obj, y0, y1) {
    const box = this._climbBodyBox(obj);
    return [
      [Math.round(box.left), Math.round(y0)],
      [Math.round(box.left + box.width), Math.round(y0)],
      [Math.round(box.left + box.width), Math.round(y1)],
      [Math.round(box.left + box.width / 2), Math.round(y1)],
      [Math.round(box.left), Math.round(y1)]
    ];
  }

  /**
   * 生成默认两区多边形（相对物件锚点）：中 1/3=攀爬区、脚底 1/3=进入/跌落区。
   * 离开区默认不生成（勾选「离开区」后由 _generateExitBand 单独生成）。
   * @private
   */
  _generateDefaultClimbZones(obj) {
    const box = this._climbBodyBox(obj);
    return {
      climb: this._climbBand(obj, box.top + box.height / 3, box.top + box.height * 2 / 3),
      enter: this._climbBand(obj, box.top + box.height * 2 / 3, box.top + box.height)
    };
  }

  /** 生成顶部 1/3 离开区（勾选「离开区」勾选框时调用）。 */
  _generateExitBand(obj) {
    const box = this._climbBodyBox(obj);
    return this._climbBand(obj, box.top, box.top + box.height / 3);
  }

  /**
   * 递归删除对象中的空子对象（供 overrides 清理，保持场景 JSON 干净）
   * @private
   */
  _pruneEmptyObjects(node) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        this._pruneEmptyObjects(v);
        if (Object.keys(v).length === 0) delete node[key];
      }
    }
  }

  /**
   * 内容库定义编辑器：物品使用字段化类型和 Manifest 图片选择，其余扩展属性仍以 JSON 编辑。
   * 应用只修改内存草稿，用户再点「💾 保存库」经共享 CanonicalEditorSession 持久化。
   */
  showContentDefinitionEditor(catKey, def, { isNew = false } = {}) {
    let modal = document.getElementById('content-def-editor');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'content-def-editor';
      modal.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);' +
        'width:460px;max-height:70vh;overflow:auto;background:#0d1326;border:1px solid #2a3a5e;' +
        'border-radius:8px;padding:16px;z-index:100001;box-shadow:0 8px 32px rgba(0,0,0,0.6);color:#fff;';
      document.body.appendChild(modal);
    }

    const isItem = catKey === 'items';
    const isFenceStyle = catKey === 'fenceStyles';
    const managedKeys = new Set(isItem
      ? ['id', 'name', 'type', 'imageId', 'assetId']
      : (isFenceStyle
        ? ['id', 'name', 'imageId', 'gateImageId', 'gateOpenImageId', 'width', 'height', 'segmentLength', 'thickness', 'maxHp']
        : ['id', 'name']));
    const rest = {};
    for (const key of Object.keys(def)) {
      if (!managedKeys.has(key)) rest[key] = def[key];
    }
    const modalGeneration = String(++this._contentDefinitionModalGeneration);
    modal.dataset.contentDefinitionGeneration = modalGeneration;
    const idControl = isNew
      ? `<div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">稳定 ID</label>
          <input id="cde-id" type="text" value="${escapeHtml(def.id || '')}" placeholder="如 resource.wood" style="width:100%;box-sizing:border-box;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;"></div>`
      : `<div style="margin-bottom:8px;color:#9ab;font-size:12px;">稳定 ID：<code>${escapeHtml(def.id)}</code></div>`;
    const itemControls = isItem ? `
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">物品类型</label>
        <select id="cde-item-type" style="width:100%;box-sizing:border-box;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;"></select></div>
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">图片资源 ID</label>
        <select id="cde-image-id" disabled style="width:100%;box-sizing:border-box;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;"><option>正在读取 Manifest…</option></select></div>
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">图片路径（Manifest，读取专用）</label>
        <input id="cde-image-path" type="text" readonly value="正在读取 Manifest…" style="width:100%;box-sizing:border-box;background:#11182d;color:#b9c7e6;border:1px solid #2a3a5e;border-radius:3px;padding:6px;"></div>
      <div style="margin-bottom:10px;display:flex;gap:10px;align-items:center;">
        <div style="width:72px;height:72px;border:1px solid #2a3a5e;border-radius:4px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#080d1a;flex:none;"><img id="cde-image-preview" alt="物品图片预览" style="display:none;width:100%;height:100%;object-fit:contain;"><span id="cde-image-empty" style="padding:6px;text-align:center;color:#ff9a9a;font-size:11px;">未选择图片资源</span></div>
        <small id="cde-image-status" style="color:#9ab;font-size:11px;line-height:1.45;">物品只保存稳定 imageId/assetId；路径由 Manifest 派生。</small>
      </div>` : '';
    const fenceFieldStyle = 'width:100%;box-sizing:border-box;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;';
    const fenceSelectStyle = 'width:100%;box-sizing:border-box;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;';
    const fenceNumberField = (id, label, value) => `
      <div><label style="font-size:11px;color:#9ab;">${label}</label>
        <input id="${id}" type="number" min="1" step="1" value="${escapeHtml(String(value ?? ''))}" style="${fenceFieldStyle}"></div>`;
    const fenceControls = isFenceStyle ? `
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">墙段图片资源 ID（imageId）</label>
        <select id="cde-fence-image-id" disabled style="${fenceSelectStyle}"><option>正在读取 Manifest…</option></select></div>
      <div style="margin-bottom:8px;display:flex;gap:10px;align-items:center;">
        <div style="width:60px;height:60px;border:1px solid #2a3a5e;border-radius:4px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#080d1a;flex:none;"><img id="cde-fence-image-preview" alt="墙段贴图预览" style="display:none;width:100%;height:100%;object-fit:contain;"><span id="cde-fence-image-empty" style="padding:4px;text-align:center;color:#ff9a9a;font-size:10px;">未选择</span></div>
        <small id="cde-fence-image-status" style="color:#9ab;font-size:11px;line-height:1.45;">墙段贴图（只保存稳定 imageId，路径由 Manifest 派生）。</small>
      </div>
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">营门（关闭）图片资源 ID（gateImageId）</label>
        <select id="cde-fence-gate-image-id" disabled style="${fenceSelectStyle}"><option>正在读取 Manifest…</option></select></div>
      <div style="margin-bottom:8px;display:flex;gap:10px;align-items:center;">
        <div style="width:60px;height:60px;border:1px solid #2a3a5e;border-radius:4px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#080d1a;flex:none;"><img id="cde-fence-gate-image-preview" alt="营门关闭贴图预览" style="display:none;width:100%;height:100%;object-fit:contain;"><span id="cde-fence-gate-image-empty" style="padding:4px;text-align:center;color:#ff9a9a;font-size:10px;">未选择</span></div>
        <small id="cde-fence-gate-image-status" style="color:#9ab;font-size:11px;line-height:1.45;">营门关闭贴图（只保存稳定 gateImageId，路径由 Manifest 派生）。</small>
      </div>
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">营门（打开）图片资源 ID（gateOpenImageId）</label>
        <select id="cde-fence-gate-open-image-id" disabled style="${fenceSelectStyle}"><option>正在读取 Manifest…</option></select></div>
      <div style="margin-bottom:8px;display:flex;gap:10px;align-items:center;">
        <div style="width:60px;height:60px;border:1px solid #2a3a5e;border-radius:4px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#080d1a;flex:none;"><img id="cde-fence-gate-open-image-preview" alt="营门打开贴图预览" style="display:none;width:100%;height:100%;object-fit:contain;"><span id="cde-fence-gate-open-image-empty" style="padding:4px;text-align:center;color:#ff9a9a;font-size:10px;">未选择</span></div>
        <small id="cde-fence-gate-open-image-status" style="color:#9ab;font-size:11px;line-height:1.45;">营门打开贴图（只保存稳定 gateOpenImageId，路径由 Manifest 派生；与关闭贴图同画布尺寸）。</small>
      </div>
      <div style="margin-bottom:8px;display:grid;grid-template-columns:repeat(2,1fr);gap:8px;">
        ${fenceNumberField('cde-fence-width', '渲染宽 width', def.width ?? 150)}
        ${fenceNumberField('cde-fence-height', '渲染高 height', def.height ?? 100)}
        ${fenceNumberField('cde-fence-segment-length', '段长 segmentLength', def.segmentLength ?? 110)}
        ${fenceNumberField('cde-fence-thickness', '厚度 thickness', def.thickness ?? 12)}
        ${fenceNumberField('cde-fence-max-hp', '单块血量 maxHp', def.maxHp ?? 120)}
      </div>` : '';
    modal.innerHTML = `
      <div style="font-weight:bold;margin-bottom:10px;color:#7cf;">编辑定义（${escapeHtml(catKey)}）</div>
      ${idControl}
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">名称</label>
        <input id="cde-name" type="text" value="${escapeHtml(def.name || '')}" style="width:100%;box-sizing:border-box;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;"></div>
      ${itemControls}
      ${fenceControls}
      <div style="margin-bottom:8px;"><label style="font-size:12px;color:#9ab;">专属属性(JSON)</label>
        <textarea id="cde-props" style="width:100%;box-sizing:border-box;min-height:180px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;padding:6px;font-family:monospace;font-size:12px;">${escapeHtml(JSON.stringify(rest, null, 2))}</textarea></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button id="cde-cancel" style="padding:6px 14px;background:#3a4a7e;border:none;border-radius:4px;color:#fff;cursor:pointer;">取消</button>
        <button id="cde-apply" style="padding:6px 14px;background:#4CAF50;border:none;border-radius:4px;color:#000;font-weight:bold;cursor:pointer;">应用并保存</button>
      </div>
      <div style="margin-top:6px;color:#89a;font-size:11px;">应用会立即保存到工程；资源库「💾 保存库」可用于重新提交当前内容库。</div>
    `;
    modal.style.display = 'block';

    const idInput = modal.querySelector('#cde-id');
    const nameInput = modal.querySelector('#cde-name');
    const propsInput = modal.querySelector('#cde-props');
    const typeSelect = modal.querySelector('#cde-item-type');
    const imageSelect = modal.querySelector('#cde-image-id');
    const imagePathInput = modal.querySelector('#cde-image-path');
    const imagePreview = modal.querySelector('#cde-image-preview');
    const imageEmpty = modal.querySelector('#cde-image-empty');
    const imageStatus = modal.querySelector('#cde-image-status');
    const fenceImageSelect = modal.querySelector('#cde-fence-image-id');
    const fenceImagePreview = modal.querySelector('#cde-fence-image-preview');
    const fenceImageEmpty = modal.querySelector('#cde-fence-image-empty');
    const fenceImageStatus = modal.querySelector('#cde-fence-image-status');
    const fenceGateImageSelect = modal.querySelector('#cde-fence-gate-image-id');
    const fenceGateImagePreview = modal.querySelector('#cde-fence-gate-image-preview');
    const fenceGateImageEmpty = modal.querySelector('#cde-fence-gate-image-empty');
    const fenceGateImageStatus = modal.querySelector('#cde-fence-gate-image-status');
    const fenceGateOpenImageSelect = modal.querySelector('#cde-fence-gate-open-image-id');
    const fenceGateOpenImagePreview = modal.querySelector('#cde-fence-gate-open-image-preview');
    const fenceGateOpenImageEmpty = modal.querySelector('#cde-fence-gate-open-image-empty');
    const fenceGateOpenImageStatus = modal.querySelector('#cde-fence-gate-open-image-status');
    let imageOptions = [];

    if (isItem && typeSelect) {
      const itemTypes = this.editor.assets.getItemTypeOptions?.() || ['material'];
      const selectedType = String(def.type || 'material').trim() || 'material';
      if (!itemTypes.includes(selectedType)) itemTypes.push(selectedType);
      typeSelect.innerHTML = itemTypes
        .sort((left, right) => left.localeCompare(right, 'en'))
        .map(type => `<option value="${escapeHtml(type)}" ${type === selectedType ? 'selected' : ''}>${escapeHtml(type)}</option>`)
        .join('');
    }

    const updateImagePreview = () => {
      if (!isItem || !imageSelect || !imagePathInput || !imagePreview || !imageEmpty || !imageStatus) return;
      const selected = imageOptions.find(option => option.imageId === imageSelect.value) || null;
      imagePathInput.value = selected?.path || (imageOptions.length ? '请选择图片资源' : '没有可用的 Manifest 图片资源');
      if (selected?.url) {
        imagePreview.src = selected.url;
        imagePreview.style.display = 'block';
        imageEmpty.style.display = 'none';
        imageStatus.textContent = `稳定 ID：${selected.imageId}${selected.status ? ` · ${selected.status}` : ''}`;
      } else {
        imagePreview.removeAttribute('src');
        imagePreview.style.display = 'none';
        imageEmpty.style.display = '';
        imageStatus.textContent = selected
          ? '该 Manifest 条目缺少可预览的运行时 PNG 路径。'
          : '物品只保存稳定 imageId/assetId；路径由 Manifest 派生。';
      }
    };

    if (isItem && imageSelect) {
      const requestedImageId = String(def.imageId || def.assetId || '').trim();
      imageSelect.addEventListener('change', updateImagePreview);
      void this.editor.assets.getManifestImageOptions()
        .then(options => {
          if (modal.dataset.contentDefinitionGeneration !== modalGeneration) return;
          imageOptions = options.filter(option => option.path && option.url);
          imageSelect.innerHTML = `<option value="">选择 Manifest 图片资源</option>${imageOptions
            .map(option => `<option value="${escapeHtml(option.imageId)}">${option.mode === 'skeleton' ? '[骨骼] ' : ''}${escapeHtml(option.imageId)} · ${escapeHtml(option.path)}</option>`)
            .join('')}`;
          imageSelect.disabled = imageOptions.length === 0;
          if (imageOptions.some(option => option.imageId === requestedImageId)) imageSelect.value = requestedImageId;
          updateImagePreview();
        })
        .catch(error => {
          if (modal.dataset.contentDefinitionGeneration !== modalGeneration) return;
          imageSelect.innerHTML = '<option value="">Manifest 读取失败</option>';
          imageSelect.disabled = true;
          imagePathInput.value = '无法读取 Manifest';
          imageStatus.textContent = `图片资源读取失败：${error.message}`;
          updateImagePreview();
        });
    }

    const updateFenceThumb = (select, preview, empty, status, label) => {
      if (!select || !preview || !empty || !status) return;
      const selected = imageOptions.find(option => option.imageId === select.value) || null;
      if (selected?.url) {
        preview.src = selected.url;
        preview.style.display = 'block';
        empty.style.display = 'none';
        status.textContent = `${label}：${selected.imageId}${selected.path ? ` · ${selected.path}` : ''}`;
      } else {
        preview.removeAttribute('src');
        preview.style.display = 'none';
        empty.style.display = '';
        status.textContent = selected
          ? `${label}资源缺少可预览路径。`
          : `请选择${label}的 Manifest 图片资源（只保存稳定 imageId）。`;
      }
    };
    const updateFencePreviews = () => {
      updateFenceThumb(fenceImageSelect, fenceImagePreview, fenceImageEmpty, fenceImageStatus, '墙段');
      updateFenceThumb(fenceGateImageSelect, fenceGateImagePreview, fenceGateImageEmpty, fenceGateImageStatus, '营门关闭');
      updateFenceThumb(fenceGateOpenImageSelect, fenceGateOpenImagePreview, fenceGateOpenImageEmpty, fenceGateOpenImageStatus, '营门打开');
    };
    const fillFenceImageSelect = (select, selectedId) => {
      if (!select) return;
      select.innerHTML = `<option value="">选择 Manifest 图片资源</option>${imageOptions
        .map(option => `<option value="${escapeHtml(option.imageId)}">${option.mode === 'skeleton' ? '[骨骼] ' : ''}${escapeHtml(option.imageId)} · ${escapeHtml(option.path)}</option>`)
        .join('')}`;
      select.disabled = imageOptions.length === 0;
      if (imageOptions.some(option => option.imageId === selectedId)) select.value = selectedId;
    };

    if (isFenceStyle && fenceImageSelect && fenceGateImageSelect && fenceGateOpenImageSelect) {
      const requestedWallImage = String(def.imageId || '').trim();
      const requestedGateImage = String(def.gateImageId || '').trim();
      const requestedGateOpenImage = String(def.gateOpenImageId || '').trim();
      fenceImageSelect.addEventListener('change', updateFencePreviews);
      fenceGateImageSelect.addEventListener('change', updateFencePreviews);
      fenceGateOpenImageSelect.addEventListener('change', updateFencePreviews);
      void this.editor.assets.getManifestImageOptions()
        .then(options => {
          if (modal.dataset.contentDefinitionGeneration !== modalGeneration) return;
          // 栅栏材质只接受静态贴图资源（过滤音频/骨骼等非贴图 Manifest 条目）
          imageOptions = options.filter(option => (
            option.path && option.url && option.mode !== 'skeleton'
            && /\.(svg|png|jpe?g|webp|gif)$/i.test(option.path)
          ));
          fillFenceImageSelect(fenceImageSelect, requestedWallImage);
          fillFenceImageSelect(fenceGateImageSelect, requestedGateImage);
          fillFenceImageSelect(fenceGateOpenImageSelect, requestedGateOpenImage);
          updateFencePreviews();
        })
        .catch(error => {
          if (modal.dataset.contentDefinitionGeneration !== modalGeneration) return;
          fenceImageSelect.innerHTML = '<option value="">Manifest 读取失败</option>';
          fenceGateImageSelect.innerHTML = '<option value="">Manifest 读取失败</option>';
          fenceGateOpenImageSelect.innerHTML = '<option value="">Manifest 读取失败</option>';
          fenceImageSelect.disabled = true;
          fenceGateImageSelect.disabled = true;
          fenceGateOpenImageSelect.disabled = true;
          fenceImageStatus.textContent = `图片资源读取失败：${error.message}`;
          fenceGateImageStatus.textContent = `图片资源读取失败：${error.message}`;
          fenceGateOpenImageStatus.textContent = `图片资源读取失败：${error.message}`;
        });
    }

    modal.querySelector('#cde-cancel').onclick = () => {
      if (isNew) this.editor.assets.discardContentDefinition?.(catKey, def);
      modal.style.display = 'none';
    };
    modal.querySelector('#cde-apply').onclick = async () => {
      const nextId = isNew ? String(idInput?.value || '').trim() : def.id;
      if (isNew && !STABLE_CONTENT_ID_PATTERN.test(nextId)) {
        this.showToast('稳定 ID 必须以字母开头，且只能使用字母、数字、点、下划线或短横线', 'error');
        return;
      }
      if (isNew && !this.editor.assets.isContentDefinitionIdAvailable?.(catKey, nextId, def)) {
        this.showToast(`稳定 ID 已存在：${nextId}`, 'error');
        return;
      }
      const nextName = String(nameInput?.value || '').trim();
      if (!nextName) {
        this.showToast('名称不能为空', 'error');
        return;
      }
      let parsed = {};
      try {
        parsed = JSON.parse(propsInput?.value || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new TypeError('专属属性必须是 JSON 对象');
        }
      } catch (error) {
        this.showToast('JSON 格式错误: ' + error.message, 'error');
        return;
      }
      for (const key of managedKeys) delete parsed[key];

      let nextType = '';
      let nextImage = '';
      if (isItem) {
        nextType = String(typeSelect?.value || '').trim();
        nextImage = String(imageSelect?.value || '').trim();
        if (!nextType) {
          this.showToast('请选择物品类型', 'error');
          return;
        }
        if (!imageOptions.some(option => option.imageId === nextImage)) {
          this.showToast('请选择有效的 Manifest 图片资源', 'error');
          return;
        }
      }
      let nextFence = null;
      if (isFenceStyle) {
        const nextWallImage = String(fenceImageSelect?.value || '').trim();
        const nextGateImage = String(fenceGateImageSelect?.value || '').trim();
        const nextGateOpenImage = String(fenceGateOpenImageSelect?.value || '').trim();
        if (!imageOptions.some(option => option.imageId === nextWallImage)) {
          this.showToast('请选择有效的墙段 Manifest 图片资源', 'error');
          return;
        }
        if (!imageOptions.some(option => option.imageId === nextGateImage)) {
          this.showToast('请选择有效的营门（关闭）Manifest 图片资源', 'error');
          return;
        }
        if (!imageOptions.some(option => option.imageId === nextGateOpenImage)) {
          this.showToast('请选择有效的营门（打开）Manifest 图片资源', 'error');
          return;
        }
        const numberFields = [
          ['width', '#cde-fence-width', '渲染宽 width'],
          ['height', '#cde-fence-height', '渲染高 height'],
          ['segmentLength', '#cde-fence-segment-length', '段长 segmentLength'],
          ['thickness', '#cde-fence-thickness', '厚度 thickness'],
          ['maxHp', '#cde-fence-max-hp', '单块血量 maxHp']
        ];
        nextFence = { imageId: nextWallImage, gateImageId: nextGateImage, gateOpenImageId: nextGateOpenImage };
        for (const [key, selector, label] of numberFields) {
          const raw = Number(modal.querySelector(selector)?.value);
          if (!Number.isFinite(raw) || raw <= 0) {
            this.showToast(`${label} 必须为正数`, 'error');
            return;
          }
          nextFence[key] = Math.round(raw);
        }
      }

      for (const key of Object.keys(def)) {
        if (!managedKeys.has(key)) delete def[key];
      }
      Object.assign(def, parsed);
      def.id = nextId;
      def.name = nextName;
      /* 火堆内容定义保存链路排障日志：
      if (def.id === 'story.s01.campfire') {
        console.info('[SceneEditorUI][ContentDefinitionApply] campfire-draft-applied', {
          id: def.id,
          campfirePresentation: structuredClone(def.campfirePresentation?.presentation || null)
        });
      }
      */

      if (isItem) {
        def.type = nextType;
        def.imageId = nextImage;
        def.assetId = nextImage;
      }
      if (isFenceStyle && nextFence) {
        Object.assign(def, nextFence);
      }
      modal.style.display = 'none';
      this.editor.assets.updateContentList?.();
      void this.editor.assets.refreshPlacementVisuals?.();
      // 栅栏材质改动后立即重绘画布（栅栏环预览贴图/段长同源刷新）
      if (isFenceStyle) this.editor.render?.();
      /* 火堆内容定义保存链路排障日志：
      console.info('[SceneEditorUI][ContentDefinitionApply] canonical-save-request', {
        id: def.id,
        campfirePresentation: def.id === 'story.s01.campfire'
          ? structuredClone(def.campfirePresentation?.presentation || null)
          : null
      });
      */
      const saveResult = await this.editor.assets.saveContentLibrary?.();
      if (saveResult?.ok === true && saveResult.committed === true) {
        this.showToast('定义已应用并保存到工程', 'success');
      }
    };
  }

  _commitTriggerId(obj, value) {
    const editor = this.editor;
    if (!editor.layers.isObjectEditableFor(obj)) {
      this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
      return false;
    }
    const nextTriggerId = String(value || '').trim();
    if (nextTriggerId === String(obj.triggerId || '').trim()) return false;

    editor.history?.saveHistory?.();
    obj.triggerId = nextTriggerId;
    const definition = editor.getProjectTrigger?.(nextTriggerId);
    if (definition) {
      obj.event = definition.when?.type || obj.event || 'interact';
      obj.name = obj.name || definition.id;
    }
    // 全 Trigger 化：不再写 flowGroupId / sceneEventId 死字段。
    delete obj.flowGroupId;
    delete obj.sceneEventId;
    this.updateObjectProperties();
    editor.eventFilter?.rebuild({ preserveSelection: true, notify: true });
    return true;
  }

  /**
   * 返回场景中每个对象及其所属图层，供编辑器关联面板复用。
   * @private
   */
  _getSceneObjectEntries() {
    return (this.editor.sceneData.layers || []).flatMap((layer, layerIndex) =>
      (layer.objects || []).filter(Boolean).map(object => ({ object, layerIndex }))
    );
  }

  /**
   * 解析当前对象被哪些空间 Trigger selector 命中。
   * 这里与画布连线、拾取目标和运行时共享 SceneObjectSelector 规则。
   * @private
   */
  _getReverseTriggerBindings(obj) {
    if (!obj?.id) return [];
    return this._getSceneObjectEntries().filter(({ object: trigger }) =>
      trigger.type === 'trigger'
      && sceneObjectMatchesSelector(obj, {
        mode: trigger.targetMode || 'auto',
        value: trigger.target
      })
    );
  }

  /**
   * 读取编辑器专用的关联对象 ID；该字段不参与运行时业务状态。
   * @private
   */
  _getEditorRelatedObjectIds(obj) {
    const ids = obj?.editor?.relatedObjectIds;
    return Array.isArray(ids)
      ? [...new Set(ids.map(id => String(id || '').trim()).filter(Boolean))]
      : [];
  }

  /**
   * 汇总关联对象可直接替换的稳定表现 ID。
   * @private
   */
  _describeRelatedObject(object) {
    const visual = object?.type === 'ref'
      ? this.editor.assets?.resolvePlacementVisual?.(object)
      : null;
    const definition = visual?.definition || visual || null;
    const imageId = String(
      object?.imageId
      || object?.assetId
      || definition?.imageId
      || definition?.assetId
      || ''
    ).trim();
    const reference = object?.type === 'ref' ? String(object.ref || '').trim() : '';
    return { imageId, reference };
  }

  /**
   * 构建任意场景对象的反向 Trigger 与表现对象关联区块。
   * @private
   */
  _buildObjectRelationshipProperties(obj) {
    if (!obj?.id) return '';

    const objectEntries = this._getSceneObjectEntries();
    const objectsById = new Map(objectEntries.map(entry => [entry.object.id, entry]));
    const relatedIds = this._getEditorRelatedObjectIds(obj);
    const relatedObjects = relatedIds.map(id => ({ id, entry: objectsById.get(id) }));
    // 参与流程（全闭包）：binding 直接目标 + 动作 selector（spawnPlacements 组等）。
    // 事件筛选器缺席时退回旧逻辑（仅 binding 直接目标）。
    const flows = this.editor.eventFilter?.getFlowsForObject
      ? this.editor.eventFilter.getFlowsForObject(obj)
      : this._getReverseTriggerBindings(obj).map(({ object: trigger }) => ({
        bindingId: trigger.id,
        triggerId: String(trigger.triggerId || '').trim(),
        name: this._getSceneObjectDisplayName(trigger),
        definitionName: '',
        enabled: trigger.enabled !== false,
        quest: null
      }));
    // 同一 Trigger 多个 binding 指向同一对象时合并展示
    const flowsByTrigger = new Map();
    for (const flow of flows) {
      const key = flow.triggerId || flow.bindingId;
      if (!flowsByTrigger.has(key)) flowsByTrigger.set(key, { ...flow, bindingIds: [flow.bindingId] });
      else flowsByTrigger.get(key).bindingIds.push(flow.bindingId);
    }
    const flowEntries = [...flowsByTrigger.values()];
    const triggerRows = flowEntries.length
      ? flowEntries.map(flow => {
        const status = flow.enabled ? '' : ' · 已禁用';
        const questLine = flow.quest
          ? `<small style="display:block;color:#ffe7ad;">任务：${escapeHtml(flow.quest.questTitle)} · ${escapeHtml(flow.quest.stepTitle)}</small>`
          : '<small style="display:block;color:#8ea4c9;">场景级 / 未归属任务</small>';
        const title = [flow.triggerId || '未绑定项目行为', flow.definitionName,
          `bindings: ${flow.bindingIds.join(', ')}`].filter(Boolean).join('\n');
        const focusButton = flow.triggerId
          ? `<button type="button" data-editor-focus-trigger="${escapeHtml(flow.triggerId)}" title="聚焦该流程：画布压暗/隔离无关对象，只看参与对象" style="margin:2px 0;padding:4px 8px;flex:0 0 auto;">◎ 聚焦</button>`
          : '';
        return `<div style="display:flex;align-items:stretch;gap:4px;margin:2px 0;">
            <button type="button" data-editor-select-object-id="${escapeHtml(flow.bindingIds[0])}" title="${escapeHtml(title)}" style="flex:1;min-width:0;margin:2px 0;padding:4px 6px;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">↗ ${escapeHtml(flow.name)} · ${escapeHtml(flow.triggerId || '未绑定')}${escapeHtml(status)}</button>
            ${focusButton}
          </div>${questLine}`;
      }).join('')
      : '<small style="color:#8ea4c9;">没有场景 Trigger 以当前 selector 规则指向此对象。</small>';
    const relatedRows = relatedObjects.length
      ? relatedObjects.map(({ id, entry }) => {
        if (!entry) {
          return `<div style="margin:2px 0;color:#ef8f8f;">⚠ ${escapeHtml(id)}（当前场景未找到）</div>`;
        }
        const related = entry.object;
        const { imageId, reference } = this._describeRelatedObject(related);
        const details = [
          related.id,
          reference ? `内容库：${reference}` : '',
          imageId ? `图片 ID：${imageId}` : ''
        ].filter(Boolean).join(' · ');
        const imagePreview = imageId
          ? `<div data-related-image-card data-related-image-id="${escapeHtml(imageId)}" style="display:flex;align-items:center;gap:6px;margin:3px 0;padding:4px;background:#172440;border:1px solid #344d7f;border-radius:4px;">
              <img data-related-image-preview alt="${escapeHtml(this._getSceneObjectDisplayName(related))}" style="display:none;width:56px;height:44px;object-fit:contain;flex:0 0 auto;background:#0b1224;border-radius:3px;">
              <small data-related-image-details style="color:#aebddd;line-height:1.35;word-break:break-all;">正在读取图片资源…</small>
            </div>`
          : '';
        return `<div style="margin:3px 0;">${imagePreview}<button type="button" data-editor-select-object-id="${escapeHtml(related.id)}" title="${escapeHtml(details)}" style="width:100%;padding:4px 6px;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">↗ ${escapeHtml(this._getSceneObjectDisplayName(related))}<small style="display:block;color:#aebddd;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(details)}</small></button></div>`;
      }).join('')
      : '<small style="color:#8ea4c9;">未登记关联对象。逻辑区域可在这里关联施工前视觉与完成后的放置点。</small>';

    return `
      <div class="property-row" style="border-top:1px solid #4a5a8e;margin-top:8px;padding-top:7px;"><label style="width:auto;color:#e8c46a;font-weight:bold;">编辑器关联</label></div>
      <div class="property-row" style="display:block;"><label style="display:block;width:auto;margin-bottom:3px;">参与流程（${flowEntries.length}）</label>${triggerRows}</div>
      <div class="property-row"><label style="width:72px;">关联对象 ID:</label><input id="editor-related-object-ids" value="${escapeHtml(relatedIds.join(', '))}" placeholder="以逗号分隔场景对象 ID" title="关联施工前视觉、完成后放置点或其他编排对象；仅保存到 editor.relatedObjectIds"></div>
      <div class="property-row"><small style="color:#8ea4c9;">保存时会校验对象存在、去重且不允许关联自身；点击条目可定位到对象所在图层。</small></div>
      <div class="property-row" style="display:block;"><label style="display:block;width:auto;margin-bottom:3px;">关联表现对象（${relatedObjects.length}）</label>${relatedRows}</div>`;
  }

  /**
   * 绑定关联对象编辑与只读跳转操作。
   * @private
   */
  _bindObjectRelationshipControls(panel, obj, isObjectEditable) {
    panel.querySelectorAll('button[data-editor-select-object-id]').forEach(button => {
      button.addEventListener('click', () => {
        this._selectSceneObjectById(button.dataset.editorSelectObjectId);
      });
    });
    // 参与流程 → 聚焦：切换事件视图到该 Trigger 并压暗/隔离无关对象
    panel.querySelectorAll('button[data-editor-focus-trigger]').forEach(button => {
      button.addEventListener('click', () => {
        const triggerId = button.dataset.editorFocusTrigger;
        if (!triggerId) return;
        this.editor.eventFilter?.selectTrigger(triggerId);
        this.showToast(`已聚焦流程：${triggerId}`, 'success');
      });
    });

    void this._hydrateRelatedImageCards(panel);

    const relatedIdsInput = panel.querySelector('#editor-related-object-ids');
    if (!relatedIdsInput) return;
    relatedIdsInput.addEventListener('change', () => {
      if (!isObjectEditable()) {
        this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
        this.updateObjectProperties();
        return;
      }
      const relatedIds = [...new Set(String(relatedIdsInput.value || '').split(',')
        .map(id => id.trim()).filter(Boolean))];
      if (relatedIds.includes(obj.id)) {
        this.showToast('关联对象不能包含自身', 'error');
        relatedIdsInput.value = this._getEditorRelatedObjectIds(obj).join(', ');
        return;
      }
      const objectsById = new Map(this._getSceneObjectEntries().map(entry => [entry.object.id, entry.object]));
      const missingIds = relatedIds.filter(id => !objectsById.has(id));
      if (missingIds.length) {
        this.showToast(`当前场景找不到关联对象：${missingIds.join(', ')}`, 'error');
        relatedIdsInput.value = this._getEditorRelatedObjectIds(obj).join(', ');
        return;
      }
      const currentIds = this._getEditorRelatedObjectIds(obj);
      if (relatedIds.length === currentIds.length && relatedIds.every((id, index) => id === currentIds[index])) return;

      this.editor.history?.saveHistory?.();
      const nextEditorState = obj.editor && typeof obj.editor === 'object' && !Array.isArray(obj.editor)
        ? { ...obj.editor }
        : {};
      if (relatedIds.length) nextEditorState.relatedObjectIds = relatedIds;
      else delete nextEditorState.relatedObjectIds;
      if (Object.keys(nextEditorState).length) obj.editor = nextEditorState;
      else delete obj.editor;

      this.editor.layers.updateLayerList();
      this.editor.render();
      this.updateObjectProperties();
      this.showToast('已更新关联对象', 'success');
    });
  }

  /**
   * 用 SceneEditorAssets 的 Manifest 投影填充关联表现对象的预览和路径。
   * @private
   */
  async _hydrateRelatedImageCards(panel) {
    const cards = [...panel.querySelectorAll('[data-related-image-card]')];
    if (!cards.length) return;

    let imageOptions;
    try {
      imageOptions = await this.editor.assets?.getManifestImageOptions?.();
    } catch {
      imageOptions = null;
    }
    const optionsById = new Map((imageOptions || []).map(option => [option.imageId, option]));
    for (const card of cards) {
      if (!card.isConnected) continue;
      const imageId = String(card.dataset.relatedImageId || '').trim();
      const image = card.querySelector('[data-related-image-preview]');
      const details = card.querySelector('[data-related-image-details]');
      const option = optionsById.get(imageId);
      if (!option?.url) {
        if (details) {
          details.textContent = option
            ? `图片 ID：${imageId}；Manifest 未提供可预览路径`
            : `图片 ID：${imageId}；当前 Manifest 未找到该资源`;
        }
        continue;
      }
      if (details) {
        details.textContent = `图片 ID：${imageId}\n资源路径：${option.path || '未提供'}${option.status ? `\n资源状态：${option.status}` : ''}`;
        details.style.whiteSpace = 'pre-line';
      }
      if (image) {
        image.onload = () => {
          if (image.isConnected) image.style.display = 'block';
        };
        image.onerror = () => {
          if (image.isConnected && details) details.textContent = `图片 ID：${imageId}\n资源路径：${option.path || '未提供'}\n图片加载失败`;
        };
        image.src = option.url;
      }
    }
  }

  /**
   * 为图片对象属性面板展示稳定图片 ID 对应的 Manifest 路径与缩略图。
   * @private
   */
  async _hydrateImageObjectManifestPreview(panel, imgObj) {
    const pathInput = panel.querySelector('#editor-image-manifest-path');
    const preview = panel.querySelector('#editor-image-manifest-preview');
    const status = panel.querySelector('#editor-image-manifest-status');
    if (!pathInput || !preview || !status || !imgObj?.imageId) return;

    const isCurrentImageObject = () => {
      const selected = this.editor.selectedObjects[0];
      return selected === imgObj || (
        selected?.type === 'image'
        && selected?.id === imgObj.id
        && selected?.imageId === imgObj.imageId
      );
    };

    let imageOptions;
    try {
      imageOptions = await this.editor.assets?.getManifestImageOptions?.();
    } catch {
      imageOptions = null;
    }
    if (!panel.isConnected || !isCurrentImageObject()) return;

    const option = (imageOptions || []).find(candidate => candidate.imageId === imgObj.imageId);
    if (!option?.url) {
      pathInput.value = option?.path || '当前 Manifest 未找到该资源';
      status.textContent = option
        ? 'Manifest 未提供可预览路径'
        : `未找到稳定图片 ID：${imgObj.imageId}`;
      return;
    }
    pathInput.value = option.path || '未提供';
    status.textContent = option.status ? `资源状态：${option.status}` : '正在加载图片…';
    const commitPreview = () => {
      if (!preview.isConnected) return;
      this.editor.loadedImages.set(imgObj.imageId, preview);
      if (isCurrentImageObject()) {
        const dimensions = panel.querySelector('#editor-image-dim');
        if (dimensions) {
          dimensions.value = `${preview.naturalWidth || preview.width}×${preview.naturalHeight || preview.height}`;
        }
        preview.style.display = 'block';
        status.style.display = 'none';
      }
      this.editor.render();
    };
    preview.onload = commitPreview;
    preview.onerror = () => {
      if (preview.isConnected) status.textContent = '图片加载失败，请检查 Manifest 路径';
    };
    preview.src = option.url;
    if (preview.complete && preview.naturalWidth > 0) commitPreview();
  }

  /**
   * 将关联条目定位到其对象及所属图层。
   * @private
   */
  _selectSceneObjectById(objectId) {
    const entry = this._getSceneObjectEntries().find(candidate => candidate.object.id === objectId);
    if (!entry) {
      this.showToast(`当前场景找不到对象：${objectId}`, 'error');
      return;
    }
    this.editor.activeLayerIndex = entry.layerIndex;
    this.editor.selectedObjects = [entry.object];
    this.editor.layers.updateLayerList();
    this.updateObjectProperties();
    this.editor.render();
  }

  _getSceneObjectDisplayName(object) {
    if (!object) return '未命名对象';
    const definitionName = object.type === 'ref'
      ? this.editor.assets?.resolvePlacementVisual?.(object)?.definition?.name
      : '';
    const explicitName = String(object.name || '').trim();
    const preferredName = String(definitionName || '').trim() || explicitName;
    if (preferredName) return preferredName;

    if (object.type === 'spawn' && object.ref === 'player') return '玩家出生点';
    const kindLabels = {
      item: '物品',
      equipment: '装备',
      npc: 'NPC',
      enemy: '敌人',
      resourceNode: '资源节点',
      shop: '商店',
      vehicle: '载具',
      building: '建筑'
    };
    const typeLabels = {
      region: '区域',
      spawn: '刷怪点',
      portal: '传送门',
      npc: 'NPC',
      trigger: '触发器',
      buffZone: '效果区域',
      effectZone: '特效区域',
      image: '图片',
      slice: '切片',
      shape: '形状',
      ellipse: '椭圆'
    };
    return kindLabels[object.kind] || typeLabels[object.type] || '未命名对象';
  }

  /**
   * 构建传送点（travel）去向/来源场景选择字段。
   * 选择场景时自动写入该场景的 id 与名称；清空表示不是传送点。
   * @private
   */
  _buildTravelFields(obj, escapeHtml) {
    const travel = (obj.travel && typeof obj.travel === 'object') ? obj.travel : {};
    const scenes = this._getProjectSceneOptions();
    const sceneOptions = selectedId => {
      let options = '<option value="">-- 未设置 --</option>';
      for (const scene of scenes) {
        const selected = scene.id === selectedId ? 'selected' : '';
        options += `<option value="${escapeHtml(scene.id)}" data-scene-name="${escapeHtml(scene.name || scene.id)}" ${selected}>${escapeHtml(scene.name || scene.id)} · ${escapeHtml(scene.id)}</option>`;
      }
      if (selectedId && !scenes.some(scene => scene.id === selectedId)) {
        options += `<option value="${escapeHtml(selectedId)}" selected>${escapeHtml(selectedId)}（项目未找到）</option>`;
      }
      return options;
    };
    const marked = travel.toSceneId || travel.fromSceneId;
    return `
      <div class="property-row" style="border-top:1px dashed #333;margin-top:4px;padding-top:4px;"><label style="color:#7ec8ff;">传送去向:</label><select data-prop="travel.toSceneId" style="min-width:0;flex:1;" title="交互后传送到的场景；保存时自动写入场景 id 与名称">${sceneOptions(travel.toSceneId)}</select></div>
      <div class="property-row"><label style="color:#7ec8ff;">传送来源:</label><select data-prop="travel.fromSceneId" style="min-width:0;flex:1;" title="本传送点的来源/返回场景（通常保持为当前场景）">${sceneOptions(travel.fromSceneId)}</select></div>
      <div class="property-row"><small style="color:#7ea8c9;">${marked ? '该交互点是传送点：画布与运行时地面都会显示传送圆环。' : '设置去向或来源后，该交互点成为传送点，画布与运行时地面显示传送圆环。'}</small></div>`;
  }

  /** @private 项目场景列表（id+name），用于传送点去向/来源选择。 */
  _getProjectSceneOptions() {
    let scenes = null;
    try {
      scenes = typeof this.editor.options?.getSceneList === 'function'
        ? this.editor.options.getSceneList()
        : null;
    } catch (error) {
      console.warn('SceneEditorUI: 获取项目场景列表失败', error);
    }
    return Array.isArray(scenes) ? scenes.filter(scene => scene?.id) : [];
  }

  _buildUnifiedTriggerProperties(obj) {
    const escapeHtml = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const project = this.editor.getProjectDefinitions?.() || null;
    const triggers = (this.editor.getProjectTriggers?.() || [])
      .filter(trigger => isSpatialTriggerEvent(trigger?.when?.type, project) || trigger?.id === obj.triggerId);
    const definition = this.editor.getProjectTrigger?.(obj.triggerId);
    const triggerLabel = definition
      ? (definition.name || definition.id)
      : (obj.triggerId ? '未找到定义' : '未绑定 Trigger');
    const dangling = !!obj.triggerId && !definition;
    const invalidSpatialEvent = !!definition && !isSpatialTriggerEvent(definition.when?.type, project);
    let triggerOptions = `<option value="" ${obj.triggerId ? '' : 'selected'}>-- 未绑定项目行为 --</option>`;
    for (const trigger of triggers) {
      const summary = this.editor.getTriggerSummary?.(trigger.id) || '';
      const selected = trigger.id === obj.triggerId ? 'selected' : '';
      const displayName = trigger.name || trigger.id;
      triggerOptions += `<option value="${escapeHtml(trigger.id)}" ${selected} title="${escapeHtml(summary)}">${escapeHtml(displayName)} · ${escapeHtml(trigger.id)}</option>`;
    }
    if (dangling) {
      triggerOptions += `<option value="${escapeHtml(obj.triggerId)}" selected>${escapeHtml(obj.triggerId)}（悬空引用）</option>`;
    }

    const selectorModeLabels = {
      id: '对象 ID',
      group: '对象组',
      tag: '标签组',
      name: '对象名称',
      type: '对象类型',
      ref: '内容/语义引用'
    };
    const targetMode = SCENE_OBJECT_SELECTOR_MODES.includes(obj.targetMode) ? obj.targetMode : 'auto';
    let targetModeOptions = SCENE_OBJECT_SELECTOR_MODES.map(mode =>
      `<option value="${mode}" ${targetMode === mode ? 'selected' : ''}>${selectorModeLabels[mode]}</option>`
    ).join('');
    if (targetMode === 'auto') {
      targetModeOptions = '<option value="auto" selected>旧数据自动匹配（请迁移）</option>' + targetModeOptions;
    }

    const candidates = new Map();
    for (const layer of this.editor.sceneData.layers || []) {
      for (const candidate of layer.objects || []) {
        if (!candidate || candidate === obj) continue;
        for (const value of sceneObjectSelectorValues(candidate, targetMode)) {
          const existing = candidates.get(value);
          if (existing) {
            existing.count++;
            existing.objects.push(candidate);
          } else {
            candidates.set(value, { object: candidate, objects: [candidate], count: 1 });
          }
        }
      }
    }
    const currentTarget = String(obj.target || '');
    let targetOptions = '<option value="">-- 不关联场景对象 --</option>';
    const sortedCandidates = [...candidates.entries()].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'));
    for (const [value, entry] of sortedCandidates) {
      const candidate = entry.object;
      const displayNames = [...new Set(entry.objects
        .map(item => this._getSceneObjectDisplayName(item))
        .map(item => String(item || '').trim())
        .filter(Boolean))];
      const displayName = displayNames.slice(0, 3).join(' / ') || '未命名对象';
      const remainingNames = displayNames.length > 3 ? ` 等${displayNames.length}种` : '';
      const count = entry.count > 1 ? ` · ${entry.count}个对象` : '';
      const stableValue = displayName === value ? '' : ` · ${value}`;
      const label = `${displayName}${remainingNames}${stableValue} [${candidate.type || 'unknown'}]${count}`;
      targetOptions += `<option value="${escapeHtml(value)}" ${value === currentTarget ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    }
    const targetMissing = !!currentTarget && !candidates.has(currentTarget);
    if (targetMissing) {
      targetOptions += `<option value="${escapeHtml(currentTarget)}" selected>${escapeHtml(currentTarget)}（当前场景未找到）</option>`;
    }

    const eventType = definition?.when?.type || obj.event || '';
    const summary = definition ? this.editor.getTriggerSummary?.(definition.id) : '未找到项目行为定义';
    const legacyFields = ['actionType', 'actionParams', 'conditions', 'once', 'cooldown'].filter(key => obj[key] !== undefined);
    return `
      <div class="property-row"><label>名称:</label><input type="text" value="${escapeHtml(obj.name || '')}" data-prop="name"></div>
      <div class="property-row"><label>是否显示:</label><input type="checkbox" data-prop="enabled" ${obj.enabled !== false ? 'checked' : ''} title="关闭后运行时不显示提示，也不执行该事件"></div>
      <div class="property-row"><label>项目行为:</label><select id="editor-trigger-picker" style="min-width:0;flex:1;" title="界面显示中文名称，保存和运行时使用稳定英文 Trigger ID">${triggerOptions}</select></div>
      <div class="property-row"><label>英文 Trigger ID:</label><input type="text" value="${escapeHtml(obj.triggerId || '')}" data-prop="triggerId" autocomplete="off" placeholder="可直接输入或清空稳定英文 ID" title="canonical binding.triggerId 与运行时执行使用此稳定英文 ID"></div>
      <div class="property-row"><label>绑定 Trigger:</label><input type="text" value="${escapeHtml(triggerLabel)}" disabled title="项目 Trigger 的中文名称；英文 ID 见上一项"></div>
      <div class="property-row"><label>行为摘要:</label><textarea rows="2" disabled style="width:100%;color:${dangling ? '#ef5350' : '#c9d4ef'}">${escapeHtml(summary)}</textarea></div>
      ${dangling ? '<div class="property-row"><small style="color:#ef5350;">⚠ triggerId 在 game.project.json 中不存在，运行时不会执行。</small></div>' : ''}
      ${invalidSpatialEvent ? `<div class="property-row"><small style="color:#ef5350;">⚠ ${escapeHtml(eventType)} 不是空间事件，请在 TriggerEditor 中改为 interact/approach/enter/leave，或删除此场景 binding。</small></div>` : ''}
      ${targetMode === 'auto' ? '<div class="property-row"><small style="color:#e8a24a;">旧 binding 正在跨字段自动匹配；请选择一种明确的目标方式。</small></div>' : ''}
      ${targetMissing ? `<div class="property-row"><small style="color:#ef5350;">⚠ 当前 ${escapeHtml(selectorModeLabels[targetMode] || '自动')} 值“${escapeHtml(currentTarget)}”在场景中不存在，运行时会拒绝执行。</small></div>` : ''}
      <div class="property-row"><label>空间事件:</label><input type="text" value="${escapeHtml(eventType)}" disabled title="由项目行为 when.type 决定"></div>
      <div class="property-row"><label>目标方式:</label><select data-prop="targetMode">${targetModeOptions}</select></div>
      <div class="property-row"><label>目标对象:</label><select data-prop="target" style="min-width:0;flex:1;" title="界面优先显示中文名称，保存和运行时使用目标方式对应的稳定值">${targetOptions}</select><button id="editor-pick-target" title="按当前目标方式点击场景对象拾取">🎯</button></div>
      <div class="property-row"><label>交互范围:</label><input type="number" value="${obj.pointerRadius != null ? obj.pointerRadius : (obj.radius != null ? obj.radius : 60)}" min="0" data-prop="radius" title="运行时交互检测范围；修改会同步写入 pointerRadius，确保实际生效"></div>
      ${obj.pointerRadius != null && obj.pointerRadius !== obj.radius ? '<div class="property-row"><small style="color:#e8a24a;">该对象存在独立的 pointerRadius 值，已显示为当前实际范围；修改将同步两者。</small></div>' : ''}
      <div class="property-row"><label>操作提示:</label><input type="text" value="${escapeHtml(obj.prompt || '')}" data-prop="prompt" placeholder="如 {interact}点燃"></div>
      ${this._buildTravelFields(obj, escapeHtml)}
      <div class="property-row"><label>生效条件 activeWhen:</label><textarea rows="5" data-prop="activeWhen" placeholder='如 {"blackboardKey":"storyState","path":"s01Survival.berriesGathered","equals":true}' style="width:100%;font-family:monospace;">${obj.activeWhen ? escapeHtml(JSON.stringify(obj.activeWhen, null, 2)) : ''}</textarea></div>
      <div class="property-row"><small style="color:#8ea4c9;">留空表示始终生效；仅接受 JSON 对象，支持 all/any/not 与 blackboardKey/path/exists/equals/gte/lte/in。</small></div>
      <div class="property-row"><button id="editor-edit-trigger" ${obj.triggerId ? '' : 'disabled'}>编辑行为</button><button id="editor-preview-trigger" ${definition ? '' : 'disabled'}>预演摘要</button></div>
      ${legacyFields.length ? `<div class="property-row"><small style="color:#e8a24a;">旧场景内行为字段已降级为只读兼容数据：${legacyFields.join(', ')}；保存新行为请使用“编辑行为”。</small></div>` : ''}`;
  }

  /**
   * 构建逻辑对象（region/spawn/portal/npc）的属性 HTML（P2-1）
   * 这些字段直接作为 obj 的属性，走通用 data-prop 绑定（obj[prop]=value）。
   * @private
   */
  _buildLogicProperties(obj) {
    const editor = this.editor;
    let html = '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"></div>';
    // 场景 trigger 始终只编辑空间 binding；项目中暂时没有行为时也不得回退为第二套动作入口。
    if (obj.type === 'trigger') {
      return html + this._buildUnifiedTriggerProperties(obj);
    }
    html += `<div class="property-row"><label>名称:</label><input type="text" value="${obj.name || ''}" data-prop="name"></div>`;
    if (obj.type === 'region') {
      html += `<div class="property-row"><label>区域ID:</label><input type="text" value="${obj.regionId || ''}" data-prop="regionId" placeholder="供触发器 enterRegion 引用"></div>`;
    } else if (obj.type === 'spawn') {
      html += `<div class="property-row"><label>刷怪ID:</label><input type="text" value="${obj.spawnId || ''}" data-prop="spawnId"></div>`;
      html += `<div class="property-row"><label>敌人库ID:</label><input type="text" value="${obj.enemyRef || ''}" data-prop="enemyRef" placeholder="library.enemies 的 id"></div>`;
      html += `<div class="property-row"><label>数量:</label><input type="number" value="${obj.count != null ? obj.count : 1}" min="1" data-prop="count"></div>`;
      html += `<div class="property-row"><label>波次:</label><input type="number" value="${obj.wave != null ? obj.wave : 0}" min="0" data-prop="wave"></div>`;
      html += `<div class="property-row"><label>半径:</label><input type="number" value="${obj.radius != null ? obj.radius : 0}" min="0" data-prop="radius" title="0=单点，>0 在半径内随机散布"></div>`;
    } else if (obj.type === 'portal') {
      html += `<div class="property-row"><label>传送门ID:</label><input type="text" value="${obj.portalId || ''}" data-prop="portalId"></div>`;
      html += `<div class="property-row"><label>目标场景:</label><input type="text" value="${obj.targetScene || ''}" data-prop="targetScene" placeholder="目标 scene id"></div>`;
      html += `<div class="property-row"><label>目标出生点:</label><input type="text" value="${obj.targetSpawn || ''}" data-prop="targetSpawn" placeholder="目标 spawn id"></div>`;
    } else if (obj.type === 'npc') {
      html += `<div class="property-row"><label>NPC库ID:</label><input type="text" value="${obj.npcRef || ''}" data-prop="npcRef" placeholder="library.npcs 的 id"></div>`;
    } else if (obj.type === 'anchor') {
      // 场景锚点（map-scene-mapping-design.md §5-①）：anchorId 是大地图 ref 引用键
      html += `<div class="property-row"><label>锚点ID:</label><input type="text" value="${obj.anchorId || ''}" data-prop="anchorId" placeholder="如 anchor.s09.city（大地图 ref 引用键）"></div>`;
      const kindValue = obj.kind || 'city';
      const kinds = ['city', 'pass', 'bridge', 'road', 'ferry', 'fort', 'granary', 'field', 'junction', 'entry', 'exit', 'custom'];
      const kindOptions = kinds.map(k => `<option value="${k}" ${k === kindValue ? 'selected' : ''}>${k}</option>`).join('');
      html += `<div class="property-row"><label>类别:</label><select data-prop="kind">${kindOptions}</select></div>`;
      html += `<div class="property-row"><small style="color:#8ea4c9;">隐形标记物：运行时不渲染；大地图标记通过 ref={sceneId, anchorId} 引用本锚点位置做双向对账。</small></div>`;
    } else if (obj.type === 'roadSegment') {
      // 路段多边形（map-scene-mapping-design.md §5-③）：全局路的场景内实现
      html += `<div class="property-row"><label>全局路ID:</label><input type="text" value="${obj.roadId || ''}" data-prop="roadId" placeholder="worldLogic.roads 的 id（如 road.s09_s03）"></div>`;
      const roadTypeValue = obj.roadType || 'dirt';
      const roadTypes = [['stone', '石头路'], ['dirt', '荒路'], ['mud', '泥路'], ['mountain', '山间小路']];
      const roadTypeOptions = roadTypes.map(([v, label]) => `<option value="${v}" ${v === roadTypeValue ? 'selected' : ''}>${label}</option>`).join('');
      html += `<div class="property-row"><label>路面类型:</label><select data-prop="roadType">${roadTypeOptions}</select></div>`;
      html += `<div class="property-row"><label>入口锚点:</label><input type="text" value="${obj.entry || ''}" data-prop="entry" placeholder="场景锚点 anchorId"></div>`;
      html += `<div class="property-row"><label>出口锚点:</label><input type="text" value="${obj.exit || ''}" data-prop="exit" placeholder="场景锚点 anchorId"></div>`;
      html += `<div class="property-row"><label>区域参数:</label><textarea rows="4" data-prop="zoneParams" placeholder='如 {"hazards":[{"kind":"fire","damagePerTick":2}]}' style="width:100%;font-family:monospace;">${obj.zoneParams ? escapeHtml(JSON.stringify(obj.zoneParams, null, 2)) : ''}</textarea></div>`;
      html += `<div class="property-row"><small style="color:#8ea4c9;">hazards：fire（灼烧伤害）/ water（减速/溺水）；行军/踩踏结算读本参数。</small></div>`;
    }
    return html;
  }

  /**
   * 构建椭圆对象的属性 HTML
   * @private
   */
  _buildEllipseProperties(obj) {
    const mode = obj.fillMode || 'color';
    let html = '';
    html += `<div class="property-row"><label>名称:</label><input type="text" value="${obj.name || ''}" data-prop="name" placeholder="椭圆名称"></div>`;
    html += `<div class="property-row"><label>填充模式:</label><select data-prop="fillMode">
      <option value="color" ${mode === 'color' ? 'selected' : ''}>纯色</option>
      <option value="image" ${mode === 'image' ? 'selected' : ''}>图片</option>
      <option value="slice" ${mode === 'slice' ? 'selected' : ''}>切片</option>
    </select></div>`;

    if (mode === 'color') {
      html += `<div class="property-row"><label>填充色:</label><input type="color" value="${obj.fill || '#3a5a2a'}" data-prop="fill"></div>`;
    } else if (mode === 'image') {
      html += `<div class="property-row"><label>图片路径:</label><input type="text" value="${obj.imageSrc || ''}" data-prop="imageSrc" placeholder="输入图片URL"></div>`;
      html += `<div class="property-row"><label>显示模式:</label><select data-prop="imageMode">
        <option value="cover" ${obj.imageMode === 'cover' || !obj.imageMode ? 'selected' : ''}>覆盖</option>
        <option value="stretch" ${obj.imageMode === 'stretch' ? 'selected' : ''}>拉伸</option>
        <option value="contain" ${obj.imageMode === 'contain' ? 'selected' : ''}>包含</option>
        <option value="tile" ${obj.imageMode === 'tile' ? 'selected' : ''}>平铺</option>
      </select></div>`;
      html += `<div class="property-row"><button id="editor-load-fill-image">加载图片</button></div>`;
    } else if (mode === 'slice') {
      const label = obj.decoKey ? obj.decoKey : (obj.sliceKey ? `${obj.atlasId || ''} / ${obj.sliceKey}` : '未设置');
      html += `<div class="property-row"><label>当前切片:</label><input value="${label}" disabled style="color:#FFD700;"></div>`;
      html += `<div class="property-row"><label>平铺模式:</label><select data-prop="sliceMode">
        <option value="tile" ${obj.sliceMode === 'tile' || !obj.sliceMode ? 'selected' : ''}>平铺</option>
        <option value="stretch" ${obj.sliceMode === 'stretch' ? 'selected' : ''}>拉伸</option>
      </select></div>`;
      html += `<div class="property-row"><button id="editor-ellipse-apply-slice" title="先在左侧资源库选中一个切片，再点此填充">用选中切片填充</button></div>`;
    }

    html += `<div class="property-row"><label>透明度:</label><input type="number" value="${obj.opacity !== undefined ? obj.opacity : 1}" step="0.1" min="0" max="1" data-prop="opacity"></div>`;
    // 边缘淡化特效
    html += `<div class="property-row"><label>边缘淡化:</label><input type="number" value="${obj.edgeFade || 0}" step="0.05" min="0" max="1" data-prop="edgeFade" title="0=无，1=从中心开始淡化"></div>`;
    html += `<div class="property-row"><label>边框色:</label><input type="color" value="${obj.stroke || '#5a8a4a'}" data-prop="stroke"></div>`;
    html += `<div class="property-row"><label>边框宽:</label><input type="number" value="${obj.strokeWidth || 0}" min="0" step="1" data-prop="strokeWidth"></div>`;
    html += `<div class="property-row"><label>半径X:</label><input value="${Math.round(obj.width / 2)}" disabled title="宽度/2"></div>`;
    html += `<div class="property-row"><label>半径Y:</label><input value="${Math.round(obj.height / 2)}" disabled title="高度/2"></div>`;
    return html;
  }

  /**
   * 构建统一 shape 对象的属性 HTML（含填充模式/边缘淡化/碰撞）
   * @private
   */
  _buildShapeProperties(obj) {
    const mode = obj.fillMode || 'color';
    let html = '';
    html += `<div class="property-row"><label>名称:</label><input type="text" value="${obj.name || ''}" data-prop="name" placeholder="形状名称"></div>`;
    html += `<div class="property-row"><label>语义角色:</label><input type="text" value="${obj.semanticRole || ''}" data-prop="semanticRole" placeholder="如 travelRoute / collisionBoundary"></div>`;
    html += `<div class="property-row"><label>视觉说明:</label><textarea data-prop="visualDescription" rows="3" placeholder="说明此图形代表的地貌、建筑或玩法区域">${obj.visualDescription || ''}</textarea></div>`;
    html += `<div class="property-row"><label>填充模式:</label><select data-prop="fillMode">
      <option value="color" ${mode === 'color' ? 'selected' : ''}>纯色</option>
      <option value="gradient" ${mode === 'gradient' ? 'selected' : ''}>渐变</option>
      <option value="image" ${mode === 'image' ? 'selected' : ''}>图片</option>
      <option value="slice" ${mode === 'slice' ? 'selected' : ''}>切片</option>
      <option value="pattern" ${mode === 'pattern' ? 'selected' : ''}>图案</option>
    </select></div>`;

    if (mode === 'color') {
      html += `<div class="property-row"><label>填充色:</label><input type="color" value="${obj.fill || '#3a5a2a'}" data-prop="fill"></div>`;
    } else if (mode === 'gradient') {
      html += `<div class="property-row"><label>渐变类型:</label><select data-prop="gradientType">
        <option value="linear" ${obj.gradientType !== 'radial' ? 'selected' : ''}>线性</option>
        <option value="radial" ${obj.gradientType === 'radial' ? 'selected' : ''}>径向</option>
      </select></div>`;
      html += `<div class="property-row"><label>角度:</label><input type="number" value="${obj.gradientAngle || 0}" data-prop="gradientAngle"></div>`;
      html += `<div class="property-row"><label>起始色:</label><input type="color" value="${(obj.gradientStops && obj.gradientStops[0]?.color) || '#000000'}" data-prop="gradientColor0"></div>`;
      html += `<div class="property-row"><label>结束色:</label><input type="color" value="${(obj.gradientStops && obj.gradientStops[1]?.color) || '#333333'}" data-prop="gradientColor1"></div>`;
    } else if (mode === 'image') {
      html += `<div class="property-row"><label>图片路径:</label><input type="text" value="${obj.imageSrc || ''}" data-prop="imageSrc" placeholder="输入图片URL"></div>`;
      html += `<div class="property-row"><label>显示模式:</label><select data-prop="imageMode">
        <option value="cover" ${obj.imageMode === 'cover' || !obj.imageMode ? 'selected' : ''}>覆盖</option>
        <option value="stretch" ${obj.imageMode === 'stretch' ? 'selected' : ''}>拉伸</option>
        <option value="contain" ${obj.imageMode === 'contain' ? 'selected' : ''}>包含</option>
        <option value="tile" ${obj.imageMode === 'tile' ? 'selected' : ''}>平铺</option>
      </select></div>`;
      html += `<div class="property-row"><button id="editor-load-fill-image">加载图片</button></div>`;
    } else if (mode === 'slice') {
      const label = obj.decoKey ? obj.decoKey : (obj.sliceKey ? `${obj.atlasId || ''} / ${obj.sliceKey}` : '未设置');
      html += `<div class="property-row"><label>当前切片:</label><input value="${label}" disabled style="color:#FFD700;"></div>`;
      html += `<div class="property-row"><label>平铺模式:</label><select data-prop="sliceMode">
        <option value="tile" ${obj.sliceMode === 'tile' || !obj.sliceMode ? 'selected' : ''}>平铺</option>
        <option value="stretch" ${obj.sliceMode === 'stretch' ? 'selected' : ''}>拉伸</option>
      </select></div>`;
      html += `<div class="property-row"><button id="editor-ellipse-apply-slice" title="先在左侧资源库选中切片，再点此填充">用选中切片填充</button></div>`;
    } else if (mode === 'pattern') {
      html += `<div class="property-row"><label>图案类型:</label><select data-prop="patternType">
        <option value="grid" ${obj.patternType === 'grid' || !obj.patternType ? 'selected' : ''}>网格</option>
        <option value="dots" ${obj.patternType === 'dots' ? 'selected' : ''}>圆点</option>
        <option value="diagonal" ${obj.patternType === 'diagonal' ? 'selected' : ''}>斜线</option>
        <option value="crosshatch" ${obj.patternType === 'crosshatch' ? 'selected' : ''}>交叉线</option>
      </select></div>`;
      html += `<div class="property-row"><label>图案色:</label><input type="color" value="${obj.patternColor || '#444444'}" data-prop="patternColor"></div>`;
      html += `<div class="property-row"><label>底色:</label><input type="color" value="${obj.patternBg || '#222222'}" data-prop="patternBg"></div>`;
      html += `<div class="property-row"><label>图案大小:</label><input type="number" value="${obj.patternSize || 32}" data-prop="patternSize"></div>`;
    }

    html += `<div class="property-row"><label>透明度:</label><input type="number" value="${obj.opacity !== undefined ? obj.opacity : 1}" step="0.1" min="0" max="1" data-prop="opacity"></div>`;
    html += `<div class="property-row"><label>边缘淡化:</label><input type="number" value="${obj.edgeFade || 0}" step="0.05" min="0" max="1" data-prop="edgeFade"></div>`;
    html += `<div class="property-row"><label>边框色:</label><input type="color" value="${obj.stroke || '#5a8a4a'}" data-prop="stroke"></div>`;
    html += `<div class="property-row"><label>边框宽:</label><input type="number" value="${obj.strokeWidth || 0}" min="0" step="1" data-prop="strokeWidth"></div>`;
    html += `<div class="property-row"><label>可碰撞:</label><input type="checkbox" ${obj.collide ? 'checked' : ''} data-prop="collide" title="不可通行区域（与'可落脚'/'可攀爬'互斥）"></div>`;
    html += `<div class="property-row"><label>可阻挡跳跃:</label><input type="checkbox" ${obj.jumpBlock ? 'checked' : ''} data-prop="jumpBlock" title="跳跃（滞空）碰到该区域直接撞墙弹回；通常与'可碰撞'同用（如城墙/围栏），也可单独勾选仅拦跳跃不拦行走"></div>`;
    html += `<div class="property-row"><label>可落脚:</label><input type="checkbox" ${obj.walkable ? 'checked' : ''} data-prop="walkable" title="可行走区域（与'可碰撞'/'可攀爬'互斥）"></div>`;
    html += `<div class="property-row"><label>可攀爬:</label><input type="checkbox" ${obj.climbable ? 'checked' : ''} data-prop="climbable" title="可攀爬区域：跳跃进入受控攀爬，攀爬中按跳跃随时脱离（与'可碰撞'/'可落脚'互斥）"></div>`;
    if (obj.climbable) {
      html += `<div class="property-row"><label>攀爬速度:</label><input type="number" value="${obj.climbSpeed || 84}" min="1" step="1" data-prop="climbSpeed" title="攀爬中沿输入轴的移动速度（像素/秒）"></div>`;
    }

    // 区域视觉特效（shape.fx）：预设下拉 + 参数表单（schema 驱动，所见即所得）。
    // 参数只在偏离默认值时落盘，保持场景 JSON 干净；运行时 coerceParams 兜底默认值。
    const fxPresetId = obj.fx?.preset || '';
    const fxOptions = ['<option value="">无</option>']
      .concat(ZoneFXPresets.list().map((p) => `<option value="${p.id}"${p.id === fxPresetId ? ' selected' : ''}>${p.name}</option>`))
      .join('');
    html += `<div class="property-row" style="margin-top:8px;"><label>特效:</label><select data-prop="fx.preset" title="区域视觉特效（河流/水面等），画在 shape 填充之上；顶点用现有多边形编辑">${fxOptions}</select></div>`;
    if (fxPresetId) {
      const fxPreset = ZoneFXPresets.get(fxPresetId);
      if (fxPreset) {
        const fxParams = { ...ZoneFXPresets.getDefaults(fxPresetId), ...(obj.fx?.params || {}) };
        for (const field of fxPreset.schema) {
          const v = fxParams[field.key];
          if (field.type === 'checkbox') {
            html += `<div class="property-row"><label>${field.label}:</label><input type="checkbox" ${v ? 'checked' : ''} data-prop="fx.${field.key}"></div>`;
          } else if (field.type === 'color') {
            html += `<div class="property-row"><label>${field.label}:</label><input type="color" value="${v}" data-prop="fx.${field.key}"></div>`;
          } else if (field.type === 'select') {
            // select：痕迹样式等枚举参数（options 为 [value, label] 二元组）
            const opts = (field.options || [])
              .map(([val, label]) => `<option value="${val}"${v === val ? ' selected' : ''}>${label}</option>`)
              .join('');
            html += `<div class="property-row"><label>${field.label}:</label><select data-prop="fx.${field.key}">${opts}</select></div>`;
          } else if (field.type === 'multiselect') {
            // multiselect：复选框组（多选枚举——勾选组参与随机散布，单选便于调试看效果；
            // 存储逗号分隔值，change 时由全局 handler 收集同 prop 勾选项合并）
            const selected = String(v || '').split(',').filter((s) => s !== '');
            const boxes = (field.options || [])
              .map(([val, label]) => `<label style="display:inline-flex;align-items:center;gap:4px;margin-right:10px;white-space:nowrap;font-size:11px;cursor:pointer;"><input type="checkbox" data-prop="fx.${field.key}" data-value="${val}"${selected.includes(val) ? ' checked' : ''}>${label}</label>`)
              .join('');
            html += `<div class="property-row"><label>${field.label}:</label><span>${boxes}</span></div>`;
          } else if (field.type === 'densityRow') {
            // densityRow：勾选 + 数量同行（效果开关 + 出现密度 0-100）；
            // 存储逗号分隔 'on,qty'，change 由全局 handler 收集同 prop 合并
            const parts = String(v || '0,0').split(',');
            const on = parts[0]?.trim() === '1';
            const qty = parts[1] ?? '0';
            html += `<div class="property-row"><label>${field.label}:</label><span style="display:inline-flex;align-items:center;gap:6px;">` +
              `<input type="checkbox" data-prop="fx.${field.key}" data-role="on"${on ? ' checked' : ''}>` +
              `<input type="number" min="0" max="100" step="1" value="${qty}" data-prop="fx.${field.key}" data-role="qty" style="width:56px;" title="出现密度 0-100"></span></div>`;
          } else if (field.type === 'image') {
            // image：贴图类参数（水面/浪花）——地址输入框 + 32×32 缩略图 + 点击看大图
            //（用户裁定：不要下拉列表）。输入框显示图片路径，可粘贴路径修改
            //（change 时反查 manifest imageId，找不到原样存储，运行时缺图降级程序化）；
            // 存储值仍是稳定 imageId，场景 JSON 保持干净。
            const known = this._fxTextureOptions || [];
            const current = known.find((o) => o.imageId === v);
            const display = v ? (current ? current.path : v) : '';
            html += `<div class="property-row"><label>${field.label}:</label><span style="display:flex;align-items:center;gap:6px;min-width:0;">`
              + `<img data-fx-thumb="${field.key}" alt="" style="width:32px;height:32px;flex:none;object-fit:contain;background:#141b2b;border:1px solid #3a4560;cursor:zoom-in;" title="点击查看大图"/>`
              + `<input type="text" value="${display}" data-prop="fx.${field.key}" placeholder="留空=程序化" style="flex:1;min-width:0;font-size:11px;">`
              + `</span></div>`;
          } else {
            html += `<div class="property-row"><label>${field.label}:</label><input type="number" value="${v}"${Number.isFinite(field.min) ? ` min="${field.min}"` : ''}${Number.isFinite(field.max) ? ` max="${field.max}"` : ''} step="${field.step ?? 1}" data-prop="fx.${field.key}"></div>`;
          }
        }
      } else {
        html += `<div class="property-row"><label>特效:</label><span style="color:#f88;">未注册的预设 "${fxPresetId}"</span></div>`;
      }
    }
    return html;
  }

  /**
   * 物体摆动属性组（M3 SwayFX，schema 参数表单，模式与 shape 的「特效」组一致——
   * 参数只在偏离默认值时落盘，运行时 coerceParams 兜底）。
   * @param {Object} obj 场景对象
   * @param {string} [pathPrefix] 数据路径：'sway'（deco/slice 直存 obj.sway）|
   *   'overrides.sway'（ref/resourceNode 存 obj.overrides.sway，随 spawn 合并进定义）
   * @returns {string} 属性面板 HTML
   */
  _buildSwayProperties(obj, pathPrefix = 'sway') {
    const holder = pathPrefix === 'sway' ? obj.sway : obj.overrides?.sway;
    let html = '<div class="property-row" style="border-top:1px solid #333;margin-top:6px;padding-top:6px;"><label style="color:#88cc88;font-weight:bold;">摆动</label></div>';
    const swayPresetId = holder?.preset || '';
    const options = ['<option value="">无</option>']
      .concat(SwayFXPresets.list().map((p) => `<option value="${p.id}"${p.id === swayPresetId ? ' selected' : ''}>${p.name}</option>`))
      .join('');
    html += `<div class="property-row"><label>摆动:</label><select data-prop="${pathPrefix}.preset" title="物体随风摆动（树/草/灌木），画布实时预览；幅度随运行时天气风强调制">${options}</select></div>`;
    if (swayPresetId) {
      const preset = SwayFXPresets.get(swayPresetId);
      if (preset) {
        const params = { ...SwayFXPresets.getDefaults(swayPresetId), ...(holder?.params || {}) };
        for (const field of preset.schema) {
          const v = params[field.key];
          if (field.type === 'checkbox') {
            html += `<div class="property-row"><label>${field.label}:</label><input type="checkbox" ${v ? 'checked' : ''} data-prop="${pathPrefix}.${field.key}"></div>`;
          } else {
            html += `<div class="property-row"><label>${field.label}:</label><input type="number" value="${v}"${Number.isFinite(field.min) ? ` min="${field.min}"` : ''}${Number.isFinite(field.max) ? ` max="${field.max}"` : ''} step="${field.step ?? 1}" data-prop="${pathPrefix}.${field.key}"></div>`;
          }
        }
      } else {
        html += `<div class="property-row"><label>摆动:</label><span style="color:#f88;">未注册的预设 "${swayPresetId}"</span></div>`;
      }
    }
    return html;
  }

  /** 贴图地址 → manifest imageId 反查：路径/id 精确命中 → 唯一后缀命中（找不到返回 null） */
  _resolveFxImagePath(input) {
    const options = this._fxTextureOptions || [];
    const text = String(input || '').trim();
    if (!text) return '';
    const byExact = options.find((o) => o.path === text || o.imageId === text);
    if (byExact) return byExact.imageId;
    const suffixHits = options.filter((o) => o.path && o.path.endsWith(text));
    return suffixHits.length === 1 ? suffixHits[0].imageId : null;
  }

  /**
   * 贴图参数行回填：32×32 缩略图 + 点击大图预览。
   * URL 三层回退（不依赖任何单一链路）：
   *   ① Manifest 选项缓存直取（buildManifestImageOptions 已解析同源 url）；
   *   ② 值是路径时按编辑器项目根拼同源 URL（静态服务根 = 仓库根，必达）；
   *   ③ id 形态且无缓存时走 manifest 反查（SceneEditorAssets）。
   * 面板重建后调用（img 元素随 innerHTML 重建，监听器随之销毁无泄漏）。
   */
  _refreshFxThumbnails(panel) {
    const thumbs = panel.querySelectorAll('img[data-fx-thumb]');
    if (thumbs.length === 0) return;
    const obj = this.editor.selectedObjects[0];
    const options = this._fxTextureOptions || [];
    // 编辑器项目根（如 example/sanguo_zhangjiao）：路径值拼同源 URL 用
    const projectRoot = String(this.editor.options?.getProjectPath?.() || this.editor.projectPath || '')
      .replace(/\\/g, '/')
      .replace(/game\.project\.json.*$/, '')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    const rootPrefix = projectRoot ? `/${projectRoot}/` : '/';
    for (const img of thumbs) {
      const key = img.dataset.fxThumb;
      let v = String(obj?.fx?.params?.[key] || '').trim();
      if (!v) { img.style.visibility = 'hidden'; continue; }
      // 自动规范化：历史数据里存成路径的值反查回稳定 imageId（显示仍是路径，存储归位）
      if (v.includes('/')) {
        const resolvedId = this._resolveFxImagePath(v);
        if (resolvedId && resolvedId !== v) {
          obj.fx.params[key] = resolvedId;
          v = resolvedId;
        }
      }
      img.style.visibility = 'visible';
      // 主选：选项缓存直取；值是路径时按项目根拼 URL（服务根 = 仓库根）
      const opt = options.find((o) => o.imageId === v);
      let url = opt?.url || '';
      if (!url && v.includes('/')) {
        url = `${rootPrefix}${v.replace(/^\/+/, '')}`;
      }
      if (url) {
        img.src = url;
      } else if (this.editor.assets?.getManifestImageEntry) {
        // id 形态且缓存缺失：manifest 反查兜底
        this.editor.assets.getManifestImageEntry(v)
          .then(({ url }) => { if (url) img.src = url; })
          .catch(() => { /* manifest 不可用时缩略图隐藏（输入框仍可编辑） */ });
      }
      img.addEventListener('click', () => this._showFxImagePreview(img.src));
    }
  }

  /** 贴图大图预览：全屏浮层（点击任意处关闭），pixelated 保持像素画锐利 */
  _showFxImagePreview(src) {
    if (!src) return;
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.72);z-index:99999;'
      + 'display:flex;align-items:center;justify-content:center;cursor:zoom-out;';
    const img = document.createElement('img');
    img.src = src;
    img.alt = '贴图预览';
    img.style.cssText = 'max-width:80vw;max-height:80vh;image-rendering:pixelated;'
      + 'border:2px solid #c49a52;background:#1a2233;';
    overlay.appendChild(img);
    overlay.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
  }

  /**
   * 构建图片对象（type:'image'）的属性 HTML：路径/URL、图片尺寸、文件大小
   * 图片路径存于 sceneData.imageAssets[imageId].src，不是 obj 上，故用独立 id 绑定。
   * @private
   */
  _buildImageProperties(obj) {
    const editor = this.editor;
    const assets = editor.sceneData.imageAssets || {};
    const asset = assets[obj.imageId];
    const src = asset?.src || '';
    const img = editor.loadedImages.get(obj.imageId);
    const dim = img ? `${img.naturalWidth || img.width}×${img.naturalHeight || img.height}` : '未加载';
    const escapeHtml = value => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const ids = Object.keys(assets).sort();
    if (obj.imageId && !ids.includes(obj.imageId)) ids.unshift(obj.imageId);
    const imageOptions = ids.map(id => {
      const label = assets[id]?.name ? `${id} · ${assets[id].name}` : id;
      return `<option value="${escapeHtml(id)}"${id === obj.imageId ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    }).join('');

    let html = '';
    html += `<div class="property-row"><label>对象名称:</label><input type="text" value="${escapeHtml(obj.name || asset?.name || obj.imageId || '')}" data-prop="name" placeholder="画布与图层中显示的名称"></div>`;
    html += `<div class="property-row"><label>语义角色:</label><input type="text" value="${escapeHtml(obj.semanticRole || '')}" data-prop="semanticRole" placeholder="如 sceneBackground / cityGate"></div>`;
    html += `<div class="property-row"><label>表现状态:</label><input type="text" value="${escapeHtml(obj.state || '')}" data-prop="state" placeholder="如 intact / damaged / burning"></div>`;
    html += `<div class="property-row"><label>视觉说明:</label><textarea data-prop="visualDescription" rows="3" placeholder="说明地貌、建筑、朝向和替换时必须保留的构图">${escapeHtml(obj.visualDescription || '')}</textarea></div>`;
    html += `<div class="property-row"><label title="切换到另一个已登记的稳定图片资源">图片ID:</label><select id="editor-image-id" style="flex:1;">${imageOptions}</select></div>`;
    html += `<div class="property-row"><label>Manifest路径:</label><input id="editor-image-manifest-path" value="读取中…" disabled style="flex:1;color:#88ccff;" title="由稳定图片 ID 从 Manifest 解析；不写入场景 JSON"></div>`;
    html += `<div class="property-row" style="align-items:flex-start;"><label>图片预览:</label><div style="width:96px;height:64px;padding:2px;background:#0b1224;border:1px solid #344d7f;border-radius:4px;"><img id="editor-image-manifest-preview" alt="${escapeHtml(obj.name || obj.imageId || '图片预览')}" style="display:none;width:100%;height:100%;object-fit:contain;"><small id="editor-image-manifest-status" style="display:block;padding:5px;color:#8ea4c9;line-height:1.3;">正在读取 Manifest…</small></div></div>`;
    html += `<div class="property-row"><label title="替换当前 ID 对应的图片文件，所有引用保持不变">替换文件:</label><input type="text" id="editor-image-src" value="${escapeHtml(src)}" style="flex:1;"></div>`;
    html += `<div class="property-row"><label>图片尺寸:</label><input id="editor-image-dim" value="${dim}" disabled style="color:#88ccff;"></div>`;
    html += `<div class="property-row"><label title="源图片文件被外部修改后，穿透缓存重载并按新图自然尺寸同步对象宽高">刷新图片:</label><button id="editor-image-refresh-btn" style="flex:1;padding:4px;cursor:pointer;">🔄 刷新图片</button></div>`;
    html += `<div class="property-row"><label>文件大小:</label><input id="editor-image-filesize" value="计算中…" disabled style="color:#88ccff;"></div>`;
    html += `<div class="property-row"><label title="与实体按脚底 Y 共同排序；关闭时图片固定在地面层">实体遮挡:</label><input type="checkbox" ${obj.depthSort === true ? 'checked' : ''} data-prop="depthSort"></div>`;
    html += `<div class="property-row"><label title="图片脚底排序 Y；默认使用图片底边">排序基线Y:</label><input type="number" value="${Number.isFinite(obj.sortY) ? obj.sortY : (obj.y || 0) + (obj.height || 0)}" data-prop="sortY"></div>`;
    html += `<div class="property-row" style="margin-top:8px;"><button id="editor-image-edit-btn" style="flex:1;padding:5px;cursor:pointer;">编辑</button><button id="editor-image-delete-btn" style="flex:1;padding:5px;cursor:pointer;color:#f88;">删除</button></div>`;
    return html;
  }

  /**
   * 通过 dev server /api/file-size 查询图片文件大小并显示（人类可读）
   * @private
   */
  async _fetchImageFileSize(src) {
    const el = document.getElementById('editor-image-filesize');
    if (!el) return;
    if (!src) { el.value = '无路径'; return; }
    // 只有相对路径（本地文件）才能查；http(s)/data URL 直接标注
    if (/^(https?:|data:)/i.test(src)) { el.value = '外部资源'; return; }
    // 编辑器路径（如 ../example/xxx）转为相对仓库根路径
    const relPath = src.replace(/^(\.\.\/)+/, '');
    try {
      const res = await fetch('/api/file-size?path=' + encodeURIComponent(relPath));
      const data = await res.json();
      if (data && data.ok) {
        const bytes = data.size;
        el.value = bytes < 1024 ? `${bytes} B`
          : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB`
          : `${(bytes / 1024 / 1024).toFixed(2)} MB`;
      } else {
        el.value = '未找到文件';
      }
    } catch (e) {
      el.value = '查询失败';
    }
  }

  /**
   * 穿透缓存重载图片对象的源图（外部修改文件后取最新内容）。
   * @returns {Promise<HTMLImageElement|null>}
   */
  async _reloadSceneImageAsset(imgObj) {
    const editor = this.editor;
    const rawSrc = editor.sceneData.imageAssets?.[imgObj.imageId]?.src || '';
    if (!rawSrc) return null;
    // 规范相对路径按项目根解析（编辑器页面在 /editor/ 下，裸 assets/… 会 404）
    const src = this._resolveSceneAssetUrl(rawSrc);
    const bustSrc = /^(https?:|data:)/i.test(src)
      ? src
      : `${src}${src.includes('?') ? '&' : '?'}imgRefresh=${Date.now()}`;
    try {
      const image = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('图片加载失败'));
        img.src = bustSrc;
      });
      editor.loadedImages.set(imgObj.imageId, image);
      return image;
    } catch {
      return null;
    }
  }

  /**
   * 打开图片编辑弹窗：展示图片预览，可更换路径、调整尺寸
   * @private
   */
  _openImageEditorModal(imgObj) {
    const editor = this.editor;
    if (!editor.layers.isObjectEditableFor(imgObj)) {
      this.showToast('此对象已隐藏或锁定，无法编辑图片', 'warn');
      return;
    }
    const asset = editor.sceneData.imageAssets?.[imgObj.imageId];
    const src = asset?.src || '';
    const img = editor.loadedImages.get(imgObj.imageId);

    const overlay = document.createElement('div');
    overlay.id = 'slice-editor-overlay';
    overlay.innerHTML = `
      <div id="slice-editor-modal">
        <div class="slice-modal-header">
          <span>图片编辑 - ${imgObj.id || imgObj.imageId}</span>
          <button id="slice-modal-close" title="关闭">✕</button>
        </div>
        <div class="slice-modal-body">
          <div class="slice-modal-canvas-wrap">
            <canvas id="img-modal-canvas"></canvas>
            ${!img ? '<div style="padding:20px;color:#f88;font-size:12px;">图片未加载，请设置正确路径</div>' : ''}
          </div>
          <div class="slice-modal-params">
            <div class="smp-row"><label>图片路径:</label><input type="text" id="imp-path" value="${src}" style="min-width:180px;"></div>
            <div class="smp-row"><label>图片宽:</label><input type="number" id="imp-nat-w" value="${img ? img.naturalWidth : 0}" disabled style="color:#88ccff;"></div>
            <div class="smp-row"><label>图片高:</label><input type="number" id="imp-nat-h" value="${img ? img.naturalHeight : 0}" disabled style="color:#88ccff;"></div>
            <div class="smp-row"><label>对象宽:</label><input type="number" id="imp-width" value="${Math.round(imgObj.width)}"></div>
            <div class="smp-row"><label>对象高:</label><input type="number" id="imp-height" value="${Math.round(imgObj.height)}"></div>
            <div class="smp-row"><label>旋转:</label><input type="number" id="imp-rotation" value="${imgObj.rotation || 0}"></div>
            <div class="smp-row" style="margin-top:6px;">
              <button id="imp-reload" style="flex:1;">刷新图片</button>
              <button id="imp-fit" style="flex:1;">适应原始尺寸</button>
            </div>
            <div class="smp-row" style="margin-top:12px;">
              <button id="imp-confirm" style="flex:1;">确定</button>
              <button id="imp-cancel" style="flex:1;">取消</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    // 绘制图片预览
    const canvas = document.getElementById('img-modal-canvas');
    const drawImg = () => {
      const curImg = editor.loadedImages.get(imgObj.imageId);
      if (!curImg || !canvas) return;
      const maxCW = Math.min(600, window.innerWidth - 320);
      const maxCH = Math.min(450, window.innerHeight - 160);
      const scale = Math.min(maxCW / curImg.naturalWidth, maxCH / curImg.naturalHeight, 2);
      canvas.width = Math.round(curImg.naturalWidth * scale);
      canvas.height = Math.round(curImg.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(curImg, 0, 0, canvas.width, canvas.height);
    };
    drawImg();

    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    document.getElementById('slice-modal-close').addEventListener('click', close);
    document.getElementById('imp-cancel').addEventListener('click', close);

    // 刷新图片
    document.getElementById('imp-reload').addEventListener('click', () => {
      const newPath = document.getElementById('imp-path').value.trim();
      if (!newPath) return;
      const newImg = new Image();
      newImg.onload = () => {
        editor.loadedImages.set(imgObj.imageId, newImg);
        document.getElementById('imp-nat-w').value = newImg.naturalWidth;
        document.getElementById('imp-nat-h').value = newImg.naturalHeight;
        drawImg();
      };
      newImg.onerror = () => this.showToast('图片加载失败: ' + newPath, 'error');
      newImg.src = newPath;
    });

    // 适应原始尺寸
    document.getElementById('imp-fit').addEventListener('click', () => {
      const curImg = editor.loadedImages.get(imgObj.imageId);
      if (curImg) {
        document.getElementById('imp-width').value = curImg.naturalWidth;
        document.getElementById('imp-height').value = curImg.naturalHeight;
      }
    });

    // 确定
    document.getElementById('imp-confirm').addEventListener('click', () => {
      if (!editor.layers.isObjectEditableFor(imgObj)) {
        this.showToast('此对象已隐藏或锁定，无法修改', 'warn');
        close();
        return;
      }
      const newPath = document.getElementById('imp-path').value.trim();
      if (newPath && newPath !== src) {
        if (!editor.sceneData.imageAssets) editor.sceneData.imageAssets = {};
        if (!editor.sceneData.imageAssets[imgObj.imageId]) {
          editor.sceneData.imageAssets[imgObj.imageId] = { src: newPath };
        } else {
          editor.sceneData.imageAssets[imgObj.imageId].src = newPath;
        }
        // 重新加载
        const reImg = new Image();
        reImg.onload = () => { editor.loadedImages.set(imgObj.imageId, reImg); editor.render(); };
        reImg.src = newPath;
      }
      imgObj.width = parseInt(document.getElementById('imp-width').value) || imgObj.width;
      imgObj.height = parseInt(document.getElementById('imp-height').value) || imgObj.height;
      imgObj.rotation = parseInt(document.getElementById('imp-rotation').value) || 0;
      this.updateObjectProperties();
      editor.render();
      close();
    });
  }

  /**
   * 把场景对象里的相对资源路径解析为可加载 URL：编辑器页面在 /editor/ 下，
   * 裸相对路径（assets/…）会被浏览器解析到 /editor/assets/… 而 404。
   * 旧数据 '../example/<game>/assets/…' 前缀取 assets/ 段落兜底；
   * 绝对地址（http/data/blob/根路径）原样返回。
   */
  _resolveSceneAssetUrl(src) {
    const value = String(src || '').trim();
    if (!value) return '';
    if (/^(https?:|data:|blob:)/i.test(value)) return value;
    if (value.startsWith('/')) return value;
    const idx = value.lastIndexOf('assets/');
    const rel = idx >= 0 ? value.slice(idx) : value.replace(/^(\.\.\/)+/, '');
    const projectPath = this.editor.options?.getProjectPath?.() || this.editor.projectPath || '';
    try {
      return resolveManifestImageUrl({ sourceFile: rel }, projectPath);
    } catch (error) {
      return rel;
    }
  }

  /**
   * 图片路径变更后校正形状填充的 imageId：imageId 是 Manifest 稳定 ID，
   * 渲染查找与运行时预载都优先它——若它仍指向别的文件，会一直盖住新路径。
   * 按 sourceFile/runtime2D.path 匹配 Manifest 条目换绑；无匹配则清除 imageId
   * （imageSrc 成为唯一来源；运行时按相对路径自行加载，无需登记也能生效）。
   */
  async _adoptFillImageId(obj) {
    const normalize = value => String(value || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
    const src = normalize(obj.imageSrc);
    if (!src) return;
    try {
      await this.editor.assets?._ensureAssetManifest?.();
      const entries = this.editor.assets?._manifestEntriesById;
      let matched = null;
      if (entries) {
        for (const entry of entries.values()) {
          if (normalize(entry?.sourceFile) === src || normalize(entry?.runtime2D?.path) === src) {
            matched = entry;
            break;
          }
        }
      }
      const nextId = matched?.assetId || null;
      if (nextId) {
        if (obj.imageId !== nextId) obj.imageId = nextId;
      } else if (obj.imageId) {
        delete obj.imageId;
      }
    } catch (error) {
      /* Manifest 不可用时保持现有 imageId 原样 */
    }
  }

  /**
   * 构建背景填充对象的属性 HTML
   * @private
   */
  _buildFillProperties(obj) {
    let html = '';
    html += `<div class="property-row"><label>透明度:</label><input type="number" value="${obj.opacity !== undefined ? obj.opacity : 1}" step="0.1" min="0" max="1" data-prop="opacity"></div>`;
    html += `<div class="property-row"><label>填充模式:</label><select id="fill-mode-select" data-prop="fillMode">
      <option value="color" ${obj.fillMode === 'color' || !obj.fillMode ? 'selected' : ''}>纯色</option>
      <option value="gradient" ${obj.fillMode === 'gradient' ? 'selected' : ''}>渐变</option>
      <option value="image" ${obj.fillMode === 'image' ? 'selected' : ''}>图片</option>
      <option value="pattern" ${obj.fillMode === 'pattern' ? 'selected' : ''}>图案材质</option>
    </select></div>`;

    if (obj.fillMode === 'color' || !obj.fillMode) {
      html += `<div class="property-row"><label>颜色:</label><input type="color" value="${obj.fillColor || '#333333'}" data-prop="fillColor"></div>`;
    } else if (obj.fillMode === 'gradient') {
      html += `<div class="property-row"><label>渐变类型:</label><select data-prop="gradientType">
        <option value="linear" ${obj.gradientType !== 'radial' ? 'selected' : ''}>线性</option>
        <option value="radial" ${obj.gradientType === 'radial' ? 'selected' : ''}>径向</option>
      </select></div>`;
      html += `<div class="property-row"><label>角度:</label><input type="number" value="${obj.gradientAngle || 0}" data-prop="gradientAngle"></div>`;
      html += `<div class="property-row"><label>起始色:</label><input type="color" value="${(obj.gradientStops && obj.gradientStops[0]?.color) || '#000000'}" data-prop="gradientColor0"></div>`;
      html += `<div class="property-row"><label>结束色:</label><input type="color" value="${(obj.gradientStops && obj.gradientStops[1]?.color) || '#333333'}" data-prop="gradientColor1"></div>`;
    } else if (obj.fillMode === 'image') {
      html += `<div class="property-row"><label>图片路径:</label><input type="text" value="${obj.imageSrc || ''}" data-prop="imageSrc" placeholder="输入图片URL"></div>`;
      html += `<div class="property-row"><label>显示模式:</label><select data-prop="imageMode">
        <option value="stretch" ${obj.imageMode === 'stretch' || !obj.imageMode ? 'selected' : ''}>拉伸</option>
        <option value="cover" ${obj.imageMode === 'cover' ? 'selected' : ''}>覆盖</option>
        <option value="contain" ${obj.imageMode === 'contain' ? 'selected' : ''}>包含</option>
        <option value="tile" ${obj.imageMode === 'tile' ? 'selected' : ''}>平铺</option>
      </select></div>`;
      html += `<div class="property-row"><button id="editor-load-fill-image">加载图片</button></div>`;
    } else if (obj.fillMode === 'pattern') {
      html += `<div class="property-row"><label>图案类型:</label><select data-prop="patternType">
        <option value="grid" ${obj.patternType === 'grid' || !obj.patternType ? 'selected' : ''}>网格</option>
        <option value="dots" ${obj.patternType === 'dots' ? 'selected' : ''}>圆点</option>
        <option value="diagonal" ${obj.patternType === 'diagonal' ? 'selected' : ''}>斜线</option>
        <option value="crosshatch" ${obj.patternType === 'crosshatch' ? 'selected' : ''}>交叉线</option>
      </select></div>`;
      html += `<div class="property-row"><label>图案颜色:</label><input type="color" value="${obj.patternColor || '#444444'}" data-prop="patternColor"></div>`;
      html += `<div class="property-row"><label>底色:</label><input type="color" value="${obj.patternBg || '#222222'}" data-prop="patternBg"></div>`;
      html += `<div class="property-row"><label>图案大小:</label><input type="number" value="${obj.patternSize || 32}" data-prop="patternSize"></div>`;
    }

    return html;
  }

  /**
   * 显示提示消息
   */
  showToast(message, type = 'success') {
    let toast = document.getElementById('editor-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'editor-toast';
      toast.style.cssText = 'position:fixed;top:70px;left:50%;transform:translateX(-50%);padding:10px 24px;border-radius:6px;color:#fff;font-size:14px;z-index:99999;transition:opacity 0.3s;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
      document.body.appendChild(toast);
    }
    toast.style.background = type === 'success' ? '#4CAF50' : '#e53935';
    toast.textContent = message;
    toast.style.opacity = '1';

    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { toast.style.opacity = '0'; }, 1800);
  }
}
