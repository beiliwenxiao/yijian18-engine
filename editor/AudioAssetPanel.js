/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-01
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

/** 本地 HTML 转义（EditorShared 未导出 escapeHtml，独立实现避免跨模块耦合）。 */
const esc = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/**
 * AudioAssetPanel - 音乐音效管理面板（系统编辑器承载）。
 *
 * 全宽单行布局：每条音频一行（ID / 文件路径 / 轨道 / 试听 / 编辑），不再多列瓦片。
 * 能力：扫描磁盘 → 登记 Manifest → 行内改名（级联更新引用）与改指向文件 → 轨道切换
 * → 事件音效映射（项目级 audio.events，canonical 项目事务）。
 *
 * 只管「音乐出现在哪」，不编辑音频本身；试听为编辑器本地 HTMLAudio。
 */

const AUDIO_PATH_REFERENCE_PATTERN = /(\/|\\)|\.(mp3|ogg|wav|m4a|aac|flac|webm)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|ogg|wav|m4a|aac|flac|webm)$/i;

/** 事件音效默认映射（与 SanguoCombatSfxCoordinator.DEFAULT_EVENT_CUES 同源同值）。 */
const DEFAULT_EVENT_CUES = Object.freeze({
  swing: { id: 'audio.sfx.swing', volume: 0.7, pitchJitter: 0.12 },
  hit: { id: 'audio.sfx.hit', volume: 0.9, pitchJitter: 0.12 },
  hurt: { id: 'audio.sfx.hurt', volume: 0.8, pitchJitter: 0.08 },
  death: { id: 'audio.sfx.death', volume: 0.85, pitchJitter: 0.08 },
  jump: { id: 'audio.sfx.jump', volume: 0.5, pitchJitter: 0.1 },
  land: { id: 'audio.sfx.land', volume: 0.6, pitchJitter: 0.08 },
  skill: {
    rules: [
      { match: '寒冰|ice', id: 'audio.sfx.skill.ice', volume: 0.8 },
      { match: '烈焰|flame', id: 'audio.sfx.skill.flame', volume: 0.9 },
      { match: '火焰|火|fire', id: 'audio.sfx.skill.fire', volume: 0.9 }
    ],
    default: { id: 'audio.sfx.skill.fire', volume: 0.9 }
  }
});

const EVENT_CUE_LABELS = Object.freeze({
  swing: '挥砍', hit: '命中', hurt: '受击', death: '死亡', jump: '起跳', land: '落地'
});

export class AudioAssetPanel {
  /**
   * @param {Object} options
   * @param {HTMLElement} options.container - 面板挂载容器
   * @param {string} options.gameId - 游戏 ID（projectRoot = example/<gameId>）
   * @param {Object|null} options.canonicalSession - 共享 canonical 项目会话（事件映射保存 + 重命名级联）
   * @param {function(message, type?): void} [options.showToast]
   */
  constructor({ container, gameId, canonicalSession = null, showToast = null } = {}) {
    this.container = container;
    this.gameId = gameId;
    this.projectRoot = `example/${gameId}`;
    this.projectPath = `${this.projectRoot}/game.project.json`;
    this.canonicalSession = canonicalSession;
    this._showToast = typeof showToast === 'function' ? showToast : (() => {});
    this._manifestEntriesById = new Map();
    this._manifestLoaded = false;
    this._auditioningAudio = null;
    this._auditioningButton = null;
  }

  _toast(message, type = 'info') {
    this._showToast(message, type);
  }

  async _fetchJson(url) {
    const safeUrl = url.split('/').map((part, index) => index === 0 ? part : encodeURIComponent(part)).join('/');
    const response = await fetch(safeUrl);
    if (!response.ok) throw new Error(`加载 ${url} 失败: HTTP ${response.status}`);
    return response.json();
  }

  async _ensureManifestIndex() {
    if (this._manifestLoaded) return this._manifestEntriesById;
    const manifest = await this._fetchJson(`/${this.projectRoot}/assets/manifests/assets.json`);
    this._manifestEntriesById = new Map();
    for (const entry of Array.isArray(manifest?.assets) ? manifest.assets : []) {
      if (entry?.assetId) this._manifestEntriesById.set(entry.assetId, entry);
    }
    this._manifestLoaded = true;
    return this._manifestEntriesById;
  }

  _audioEntryUrl(entry) {
    return `/${this.projectRoot}/${String(entry?.runtime2D?.path || entry?.sourceFile || '').replace(/^\//, '')}`;
  }

  async getAudioAssetOptions() {
    await this._ensureManifestIndex();
    return [...new Set([...this._manifestEntriesById.values()]
      .filter(entry => entry?.runtime2D?.mode === 'audio' && entry?.assetId))]
      .map(entry => ({
        id: entry.assetId,
        kind: entry.audio?.kind === 'sfx' ? 'sfx' : 'music',
        path: String(entry.runtime2D?.path || '').replace(/^\//, ''),
        url: this._audioEntryUrl(entry)
      }))
      .sort((left, right) => left.id.localeCompare(right.id, 'en'));
  }

  async _listFilesRecursive(root, accept) {
    const result = [];
    const visit = async dir => {
      const response = await fetch(`/api/list-files?path=${encodeURIComponent(dir)}`);
      if (!response.ok) throw new Error(`列出 ${dir} 失败: HTTP ${response.status}`);
      const data = await response.json();
      if (!data.ok || !Array.isArray(data.files)) throw new Error(data.error || `列出 ${dir} 失败`);
      await Promise.all(data.files.map(async entry => {
        const filePath = `${dir}/${entry.name}`.replace(/\\/g, '/');
        if (entry.isDir) await visit(filePath);
        else if (!accept || accept(filePath)) result.push(filePath);
      }));
    };
    await visit(root);
    return result.sort();
  }

  /** 渲染整面板：扫描/登记 + 一行一条的音频列表 + 事件音效映射（折叠）。 */
  async render() {
    let options = [];
    try {
      options = await this.getAudioAssetOptions();
    } catch (error) {
      this.container.innerHTML = `<div style="color:#d86b6b;font-size:12px;">音频清单加载失败: ${esc(error.message)}</div>`;
      return;
    }
    this.container.innerHTML = `
      <div style="display:flex;gap:8px;margin:10px 0;">
        <button id="aap-scan" style="padding:6px 14px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">🔄 扫描磁盘（assets/audio/ 未登记文件）</button>
        <button id="aap-register" style="padding:6px 14px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">📥 登记未登记项</button>
      </div>
      <div id="aap-scan-result" style="color:#9aa7bd;font-size:12px;margin-bottom:10px;"></div>
      <div id="aap-list">${this._renderRows(options)}</div>
      <details id="aap-events" style="margin-top:16px;border-top:1px solid #333;padding-top:10px;">
        <summary style="cursor:pointer;color:#4CAF50;">事件音效映射（项目级，写 game.project.json audio.events）</summary>
        <div id="aap-events-body" style="margin-top:10px;"></div>
      </details>`;

    this.container.querySelector('#aap-scan').addEventListener('click', () => this.scanDisk());
    this.container.querySelector('#aap-register').addEventListener('click', () => this.registerDisk());
    this._bindListEvents();
    const eventsPanel = this.container.querySelector('#aap-events');
    eventsPanel.addEventListener('toggle', () => {
      if (eventsPanel.open) this.renderEventMapping();
    });
  }

  /** 一行一条（全宽行）：ID / 文件路径 / 轨道 / 试听 / 编辑。 */
  _renderRows(options) {
    if (!options.length) {
      return '<div style="color:#66708a;font-size:12px;padding:8px 0;">尚未登记任何音频——把音频文件放入 assets/audio/ 后点「扫描磁盘」登记。</div>';
    }
    return options.map(option => `
      <div class="aap-row" data-audio-id="${esc(option.id)}" data-audio-url="${esc(option.url)}"
           style="display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) 92px 40px 40px;gap:8px;align-items:center;padding:7px 10px;margin:4px 0;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);border-radius:6px;">
        <div style="min-width:0;word-break:break-all;">
          <div style="color:#e8c46a;font-size:13px;">${esc(option.id)}</div>
          <small style="display:block;color:#8a94a8;font-size:10px;">轨道切换需重启游戏生效</small>
        </div>
        <div style="min-width:0;word-break:break-all;color:#b9c7e6;font-size:11px;" class="aap-path-text">${esc(option.path)}</div>
        <select class="aap-kind" title="music=BGM 轨（默认循环）/ sfx=音效轨（默认单次、可重叠）"
                style="padding:3px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:11px;">
          <option value="music"${option.kind === 'music' ? ' selected' : ''}>BGM</option>
          <option value="sfx"${option.kind === 'sfx' ? ' selected' : ''}>音效</option>
        </select>
        <button type="button" class="aap-audition" title="试听"
                style="padding:4px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">▶</button>
        <button type="button" class="aap-edit" title="改名 / 改指向文件"
                style="padding:4px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">✏</button>
      </div>`).join('');
  }

  _bindListEvents() {
    this.container.querySelectorAll('.aap-audition').forEach(button => {
      button.addEventListener('click', event => {
        event.stopPropagation();
        const row = button.closest('.aap-row');
        this._toggleAudition(row?.dataset.audioId, row?.dataset.audioUrl, button);
      });
    });
    this.container.querySelectorAll('.aap-kind').forEach(select => {
      select.addEventListener('change', event => {
        this.setKind(select.closest('.aap-row')?.dataset.audioId, event.target.value);
      });
    });
    this.container.querySelectorAll('.aap-edit').forEach(button => {
      button.addEventListener('click', event => {
        event.stopPropagation();
        this._enterEditMode(button.closest('.aap-row'));
      });
    });
  }

  /** 行内编辑：改资产 ID（重命名级联）与指向文件；全宽表单，一行一件事。 */
  _enterEditMode(row) {
    if (!row) return;
    const audioId = row.dataset.audioId || '';
    const path = String(row.dataset.audioUrl || '').replace(/^\/[^/]+\/[^/]+\//, 'assets/audio/');
    row.innerHTML = `
      <div style="grid-column:1 / -1;display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr) auto auto;gap:8px;align-items:center;">
        <span style="color:#e8c46a;">✏</span>
        <label style="min-width:0;"><small style="display:block;color:#8a94a8;font-size:10px;">资产 ID（改名会级联更新引用）</small>
          <input type="text" class="aap-edit-id" value="${esc(audioId)}" autocomplete="off" spellcheck="false"
                 style="width:100%;padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;">
        </label>
        <label style="min-width:0;"><small style="display:block;color:#8a94a8;font-size:10px;">文件路径（assets/audio/…）</small>
          <input type="text" class="aap-edit-path" value="${esc(path)}" autocomplete="off" spellcheck="false"
                 style="width:100%;padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;">
        </label>
        <button type="button" class="aap-edit-save" title="保存"
                style="padding:5px 10px;background:#2d5a2d;border:1px solid #4CAF50;color:#fff;border-radius:4px;cursor:pointer;">✔</button>
        <button type="button" class="aap-edit-cancel" title="取消"
                style="padding:5px 10px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">✕</button>
      </div>`;
    row.querySelector('.aap-edit-cancel').addEventListener('click', () => this.render());
    row.querySelector('.aap-edit-save').addEventListener('click', async () => {
      const newId = row.querySelector('.aap-edit-id')?.value.trim() || '';
      const newPath = row.querySelector('.aap-edit-path')?.value.trim() || '';
      if (!newId || !newPath) { this._toast('资产 ID 与文件路径不能为空', 'error'); return; }
      const renamed = newId !== audioId;
      try {
        const data = await this._postTransaction([{
          audioId: newId,
          previousId: renamed ? audioId : undefined,
          runtimePath: newPath
        }]);
        const entry = (data.manifest?.assets || []).find(candidate => candidate?.assetId === newId);
        if (entry) this._manifestEntriesById.set(newId, entry);
        if (renamed) this._manifestEntriesById.delete(audioId);
        let cascadeNote = '';
        if (renamed) {
          const cascade = await this._renameReferences(audioId, newId);
          const total = (cascade?.scenes || 0) + (cascade?.events || 0) + (cascade?.triggers || 0);
          cascadeNote = total > 0 ? `，已级联更新引用 ${total} 处` : '';
        }
        this._toast(`音频已保存：${newId}${renamed ? `（原 ${audioId}）` : ''}${cascadeNote}`, 'success');
        this.render();
      } catch (error) {
        this._toast(error.message, 'error');
      }
    });
  }

  async _postTransaction(audioAssets) {
    const res = await fetch('/api/scene-audio-asset-transaction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath: this.projectPath, audioAssets })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok !== true || data?.committed !== true) {
      throw new Error(data.error || `音频事务失败（HTTP ${res.status}）`);
    }
    for (const entry of data.manifest?.assets || []) {
      if (entry?.assetId) this._manifestEntriesById.set(entry.assetId, entry);
    }
    return data;
  }

  /** 轨道切换（music/sfx）：loop 跟随轨道默认语义，显式设置过则保留。 */
  async setKind(audioId, kind) {
    if (!audioId || !['music', 'sfx'].includes(kind)) return;
    const entry = this._manifestEntriesById.get(audioId);
    const runtimePath = entry?.runtime2D?.path || entry?.sourceFile;
    if (!entry || !runtimePath) { this._toast(`未找到音频条目: ${audioId}`, 'error'); return; }
    const explicitLoop = entry.audio?.loop !== undefined;
    try {
      await this._postTransaction([{
        audioId,
        runtimePath,
        kind,
        loop: explicitLoop ? entry.audio.loop === true : kind === 'music'
      }]);
      this._toast(`${audioId} → ${kind === 'sfx' ? '音效轨' : 'BGM 轨'}（重启游戏生效）`, 'success');
    } catch (error) {
      this._toast(error.message, 'error');
      this.render();
    }
  }

  /** 扫描 assets/audio/，标记未登记文件（登记需真实文件，不做二进制上传）。 */
  async scanDisk() {
    const resultEl = this.container.querySelector('#aap-scan-result');
    try {
      const [diskFiles, options] = await Promise.all([
        this._listFilesRecursive(`${this.projectRoot}/assets/audio`, file => AUDIO_EXTENSIONS.test(file)),
        this.getAudioAssetOptions()
      ]);
      const registeredPaths = new Set([...this._manifestEntriesById.values()]
        .filter(entry => entry?.runtime2D?.mode === 'audio')
        .map(entry => String(entry.runtime2D?.path || entry.sourceFile || '').replace(/\\/g, '/')));
      const unregistered = diskFiles
        .map(file => file.slice(this.projectRoot.length + 1))
        .filter(filePath => !registeredPaths.has(filePath));
      this._diskScan = { unregistered, diskCount: diskFiles.length };
      if (resultEl) {
        resultEl.textContent = `磁盘音频 ${diskFiles.length} 个 · 已登记 ${options.length} 个 · 未登记 ${unregistered.length} 个`
          + (unregistered.length ? '（点「登记未登记项」写入 Manifest）' : '');
      }
      this._toast(`扫描完成：未登记 ${unregistered.length} 个`, unregistered.length ? 'warn' : 'success');
    } catch (error) {
      if (resultEl) resultEl.textContent = `扫描失败: ${error.message}`;
      this._toast(`音频扫描失败: ${error.message}`, 'error');
    }
  }

  /** 登记未登记音频（默认 music 轨；登记后在行内可切 sfx）。 */
  async registerDisk() {
    const scan = this._diskScan;
    if (!scan?.unregistered?.length) { this._toast('没有待登记的音频；请先「扫描磁盘」', 'warn'); return; }
    const audioAssets = scan.unregistered.map(filePath => {
      const fileName = filePath.split('/').pop() || '';
      const stem = fileName.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]/g, '-');
      return { audioId: `audio.${stem}`, runtimePath: filePath, kind: 'music' };
    });
    this._toast(`正在登记 ${audioAssets.length} 个音频…`);
    try {
      await this._postTransaction(audioAssets);
      this._diskScan = null;
      const resultEl = this.container.querySelector('#aap-scan-result');
      if (resultEl) resultEl.textContent = '';
      this._toast(`已登记 ${audioAssets.length} 个音频（运行时经 AssetManager 注册进 AudioManager）`, 'success');
      this.render();
    } catch (error) {
      this._toast(error.message, 'error');
    }
  }

  /** 编辑器本地试听（HTMLAudio，与运行时 AudioManager 无关）；再次点击停止。 */
  _toggleAudition(audioId, url, button) {
    if (this._auditioningAudio) {
      try { this._auditioningAudio.pause(); } catch { /* ignore */ }
      const previousButton = this._auditioningAudio._button;
      if (previousButton) previousButton.textContent = '▶';
      this._auditioningAudio = null;
      if (this._auditioningButton === button) return;
    }
    try {
      const audio = new Audio(url);
      audio.volume = 0.7;
      audio.addEventListener('ended', () => {
        if (this._auditioningAudio === audio) {
          this._auditioningAudio = null;
          this._auditioningButton = null;
        }
        button.textContent = '▶';
      });
      audio.play().then(() => {
        this._auditioningAudio = audio;
        audio._button = button;
        this._auditioningButton = button;
        button.textContent = '■';
      }).catch(error => this._toast(`试听失败: ${error.message}`, 'error'));
    } catch (error) {
      this._toast(`试听失败: ${error.message}`, 'error');
    }
  }

  /* ---------- 事件音效映射（项目级 audio.events） ---------- */

  async renderEventMapping() {
    const body = this.container.querySelector('#aap-events-body');
    if (!body) return;
    let mapping = null;
    try {
      mapping = structuredClone(this.canonicalSession?.getValue('audio')?.events || null);
    } catch (error) {
      console.warn('[AudioAssetPanel] 事件音效映射读取失败，显示内置默认', error);
    }
    const source = mapping && typeof mapping === 'object' ? mapping : DEFAULT_EVENT_CUES;
    const skill = source.skill || {};
    const rules = Array.isArray(skill.rules) ? skill.rules : [];

    const eventRow = (key, cue) => `
      <div class="aap-event-row" data-event="${esc(key)}"
           style="display:grid;grid-template-columns:70px minmax(0,1.2fr) 70px 70px 50px;gap:8px;align-items:center;margin:5px 0;">
        <span style="color:#e8c46a;font-size:12px;">${esc(EVENT_CUE_LABELS[key] || key)}</span>
        <input type="text" class="ae-id" value="${esc(cue?.id || '')}" placeholder="路径或资产 ID" autocomplete="off" spellcheck="false"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;min-width:0;">
        <input type="number" class="ae-volume" value="${cue?.volume ?? 0.8}" min="0" max="1" step="0.05" title="音量(0-1)"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;">
        <input type="number" class="ae-jitter" value="${cue?.pitchJitter ?? 0}" min="0" max="0.5" step="0.01" title="音高抖动(0-0.5)"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;">
        <button type="button" class="ae-audition" title="试听"
                style="padding:4px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">▶</button>
      </div>`;
    const ruleRow = rule => `
      <div class="aap-skill-rule" style="display:grid;grid-template-columns:minmax(0,0.8fr) minmax(0,1.2fr) 70px 50px 36px;gap:8px;align-items:center;margin:5px 0;">
        <input type="text" class="sr-match" value="${esc(rule?.match || '')}" placeholder="正则（技能名/id）"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;min-width:0;">
        <input type="text" class="sr-id" value="${esc(rule?.id || '')}" placeholder="路径或资产 ID"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;min-width:0;">
        <input type="number" class="sr-volume" value="${rule?.volume ?? 0.9}" min="0" max="1" step="0.05" title="音量(0-1)"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;">
        <button type="button" class="sr-audition" title="试听"
                style="padding:4px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">▶</button>
        <button type="button" class="sr-del" title="删除规则"
                style="padding:4px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">✕</button>
      </div>`;

    body.innerHTML = `
      <div style="color:#8a94a8;font-size:12px;margin-bottom:5px;">固定事件（音量 0~1 / 抖动 0~0.5，路径或资产 ID）</div>
      ${Object.keys(EVENT_CUE_LABELS).map(key => eventRow(key, source[key])).join('')}
      <div style="color:#8a94a8;font-size:12px;margin:12px 0 5px;">技能施放规则（按顺序正则匹配技能名/id，命中即用）</div>
      <div id="aap-skill-rules">${rules.map(rule => ruleRow(rule)).join('')}</div>
      <div style="display:grid;grid-template-columns:70px minmax(0,1.2fr) 70px 50px;gap:8px;align-items:center;margin:5px 0;">
        <span style="color:#8a94a8;font-size:12px;">默认</span>
        <input type="text" class="aap-skill-default-id" value="${esc(skill.default?.id || '')}" placeholder="路径或资产 ID"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;min-width:0;">
        <input type="number" class="aap-skill-default-volume" value="${skill.default?.volume ?? 0.9}" min="0" max="1" step="0.05" title="音量(0-1)"
               style="padding:4px;background:#0a1020;color:#fff;border:1px solid #2a3a5e;border-radius:3px;font-size:12px;">
        <button type="button" class="aap-skill-default-audition" title="试听"
                style="padding:4px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">▶</button>
      </div>
      <div style="display:flex;gap:8px;margin-top:10px;">
        <button type="button" id="aap-skill-add" style="padding:5px 12px;background:#1a2a3a;border:1px solid #333;color:#ccc;border-radius:4px;cursor:pointer;">+ 添加技能规则</button>
        <button type="button" id="aap-events-save" style="padding:5px 16px;background:#4CAF50;border:none;color:#fff;border-radius:4px;cursor:pointer;">💾 保存映射</button>
      </div>
      <small style="display:block;margin-top:6px;color:#8a94a8;font-size:11px;">保存写入 game.project.json audio.events；重启游戏生效。</small>`;

    body.querySelectorAll('.ae-audition').forEach(button => {
      button.addEventListener('click', async () => {
        const row = button.closest('.aap-event-row');
        const value = row?.querySelector('.ae-id')?.value || '';
        await this._auditionValue(value, button);
      });
    });
    body.querySelectorAll('.sr-audition').forEach(button => {
      button.addEventListener('click', async () => {
        const row = button.closest('.aap-skill-rule');
        await this._auditionValue(row?.querySelector('.sr-id')?.value || '', button);
      });
    });
    body.querySelector('.aap-skill-default-audition')?.addEventListener('click', async () => {
      await this._auditionValue(body.querySelector('.aap-skill-default-id')?.value || '', body.querySelector('.aap-skill-default-audition'));
    });
    body.querySelectorAll('.sr-del').forEach(button => {
      button.addEventListener('click', () => button.closest('.aap-skill-rule')?.remove());
    });
    body.querySelector('#aap-skill-add')?.addEventListener('click', () => {
      const rulesEl = body.querySelector('#aap-skill-rules');
      rulesEl?.insertAdjacentHTML('beforeend', ruleRow({ match: '', id: '', volume: 0.9 }));
      const lastRow = rulesEl?.lastElementChild;
      lastRow?.querySelector('.sr-del')?.addEventListener('click', () => lastRow.remove());
      lastRow?.querySelector('.sr-audition')?.addEventListener('click', async event => {
        await this._auditionValue(lastRow.querySelector('.sr-id')?.value || '', event.target);
      });
    });
    body.querySelector('#aap-events-save')?.addEventListener('click', () => this.saveEventMapping());
  }

  async _auditionValue(value, button) {
    const raw = String(value || '').trim();
    if (!raw) return;
    let url = null;
    if (AUDIO_PATH_REFERENCE_PATTERN.test(raw)) {
      url = `/${this.projectRoot}/${raw.replace(/^\//, '')}`;
    } else {
      try {
        const options = await this.getAudioAssetOptions();
        url = options.find(option => option.id === raw)?.url || null;
      } catch { /* ignore */ }
    }
    if (!url) { this._toast(`未找到音频文件: ${raw}`, 'error'); return; }
    this._toggleAudition(raw, url, button);
  }

  _collectEventMapping() {
    const body = this.container.querySelector('#aap-events-body');
    if (!body) return null;
    const num = selector => {
      const raw = parseFloat(body.querySelector(selector)?.value);
      return Number.isFinite(raw) ? raw : 0;
    };
    const events = {};
    for (const key of Object.keys(EVENT_CUE_LABELS)) {
      const row = body.querySelector(`.aap-event-row[data-event="${key}"]`);
      const id = row?.querySelector('.ae-id')?.value.trim() || '';
      if (!id) continue; // 空 id = 该事件静默
      events[key] = { id, volume: num(`.aap-event-row[data-event="${key}"] .ae-volume`), pitchJitter: num(`.aap-event-row[data-event="${key}"] .ae-jitter`) };
    }
    const rules = [];
    body.querySelectorAll('.aap-skill-rule').forEach(row => {
      const match = row.querySelector('.sr-match')?.value.trim() || '';
      const id = row.querySelector('.sr-id')?.value.trim() || '';
      if (!match || !id) return;
      rules.push({ match, id, volume: parseFloat(row.querySelector('.sr-volume')?.value) || 0 });
    });
    const skill = { rules };
    const defaultId = body.querySelector('.aap-skill-default-id')?.value.trim() || '';
    if (defaultId) skill.default = { id: defaultId, volume: num('.aap-skill-default-volume') };
    events.skill = skill;
    return events;
  }

  async saveEventMapping() {
    if (!this.canonicalSession) { this._toast('保存失败: 未接入 canonical 项目会话', 'error'); return; }
    const events = this._collectEventMapping();
    if (!events) { this._toast('保存失败: 映射面板未初始化', 'error'); return; }
    try {
      const existing = structuredClone(this.canonicalSession.getValue('audio') || {});
      this.canonicalSession.patch('audio', { ...existing, events });
      const result = await this.canonicalSession.save();
      if (result?.ok !== true || result.committed !== true) {
        const detail = result?.errors?.[0]?.message || result?.error?.message || 'canonical 提交失败';
        throw new Error(detail);
      }
      this._toast('事件音效映射已保存到 game.project.json（重启游戏生效）', 'success');
    } catch (error) {
      this._toast(`保存失败: ${error.message}`, 'error');
    }
  }

  /**
   * 音频资产重命名的引用级联：场景 audio.bgm / audio.events id / 触发器 playSound·playBgm。
   * 直接修改共享候选（场景文档 + 触发器 + audio），按受影响根路径一次 canonical 提交。
   */
  async _renameReferences(previousId, newId) {
    const counts = { scenes: 0, events: 0, triggers: 0 };
    const rootPaths = new Set();
    if (!this.canonicalSession) return counts;
    const candidate = this.canonicalSession.model.getCandidate();

    const events = candidate.project?.audio?.events;
    if (events && typeof events === 'object') {
      let changed = 0;
      for (const key of Object.keys(events)) {
        const cue = events[key];
        if (cue && typeof cue === 'object' && cue.id === previousId) { cue.id = newId; changed++; }
      }
      if (Array.isArray(events.skill?.rules)) {
        for (const rule of events.skill.rules) {
          if (rule?.id === previousId) { rule.id = newId; changed++; }
        }
      }
      if (events.skill?.default?.id === previousId) { events.skill.default.id = newId; changed++; }
      if (changed > 0) { counts.events = changed; rootPaths.add('project.audio'); }
    }

    const walkTriggers = steps => (steps || []).forEach(action => {
      if (['playSound', 'playBgm'].includes(action?.action) && action?.params?.id === previousId) {
        action.params.id = newId;
        counts.triggers++;
      }
      if (Array.isArray(action?.branch)) action.branch.forEach(branch => walkTriggers(branch?.do));
    });
    walkTriggers(candidate.project?.triggers);
    if (counts.triggers > 0) rootPaths.add('project.triggers');

    for (const [sceneId, scene] of Object.entries(candidate.scenes || {})) {
      if (scene?.audio?.bgm === previousId) {
        scene.audio.bgm = newId;
        counts.scenes++;
        rootPaths.add(`scenes.${sceneId}`);
      }
    }

    if (rootPaths.size === 0) return counts;
    const result = await this.canonicalSession.save({ rootPaths: [...rootPaths] });
    if (result?.ok !== true || result.committed !== true) {
      const detail = result?.errors?.[0]?.message || result?.error?.message || '音频引用级联提交失败';
      throw new Error(detail);
    }
    return counts;
  }
}

export default AudioAssetPanel;
