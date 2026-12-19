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

/**
 * SkeletonEditor - 骨骼动画编辑器（独立页面）
 *
 * 布局：左（骨骼树 + 槽位） / 中（画布 gizmo + 附件预览） / 右（属性检查器） / 底（关键帧时间轴）。
 * 编辑模型：this.doc 为骨骼 JSON 文档（authoring 形态）；预览与 gizmo 使用
 * parseSkeletonAsset + evaluateSkeletonPose（与游戏运行时同一套采样代码）。
 * gizmo 拖拽语义：骨骼有轨道 → 实时 upsert 播放头处的关键帧；无轨道 → 编辑静止姿态。
 * 保存：/api/skeleton-asset-transaction 原子事务（骨骼 JSON + Manifest）。
 */

import { parseSkeletonAsset } from '../src/animation/SkeletonAsset.js';
import {
  SKELETON_DIRECTION_KEYS,
  SKELETON_DIRECTION_LABELS,
  resolveHeadSlotVisibility,
  SKELETON_DIAGONAL_FALLBACK,
  SKELETON_DIRECTION_ARROWS
} from '../src/animation/SkeletonDirection.js';
import { stripFormSuffix } from '../src/animation/AnimationActionResolver.js';
import { evaluateSkeletonPose } from '../src/animation/SkeletonPose.js';
import { applyIkConstraints } from '../src/animation/SkeletonIk.js';
import { applyTransformConstraints } from '../src/animation/SkeletonConstraint.js';
import { buildPartRegistry } from '../src/animation/SkeletonPartResolver.js';
import { validateSkeletonAsset } from '../src/core/validation/SkeletonAssetValidator.js';
import { SkeletonEditorCommandService } from './SkeletonEditorCommandService.js';
import { SkeletonEditorHistory } from './SkeletonEditorHistory.js';
import { upsertKey, appendLoopTieKey } from './SkeletonEditorKeyframes.js';
import { followScale, followDrawScale, boneLengthTipWorld, anchorWorldForOffset } from './SkeletonEditorGeometry.js';
import { buildIkChain, defaultIkTarget, collectIkRotations } from './SkeletonEditorIk.js';
import {
  findFollowerConstraint,
  listConstraintsTargeting,
  addFollowerConstraint,
  updateFollowerConstraint,
  removeFollowerConstraint,
  renameSlotConstraintRefs,
  pruneSlotConstraints
} from './SkeletonEditorConstraints.js';
import {
  CURVE_PROPERTIES,
  HANDLE_PRESETS,
  listPropertyKeys,
  computeValueRange,
  keyHandlePoints,
  applyHandleDrag,
  applyOutPreset,
  sampleCurvePolyline
} from './SkeletonEditorCurve.js';

const DEG2RAD = Math.PI / 180;

/** 骨骼继承模式选项（Spine Transform Mode 等价）：本骨骼如何继承父级变换。 */
const INHERIT_MODE_OPTIONS = [
  { value: 'normal', label: '正常（继承位移+旋转+缩放）', hint: '父级的旋转与缩放会传递到本骨骼及其子骨骼' },
  { value: 'noScale', label: '不继承父级缩放', hint: '父级缩放不再改变本骨骼尺寸与子骨间距（挂图尺寸另由「跟随缩放」控制）' },
  { value: 'noRotation', label: '不继承父级旋转', hint: '本骨骼朝向独立于父级（父级只带位置与缩放）' },
  { value: 'translationOnly', label: '只继承父级位移', hint: '本骨骼位置只跟随父级平移，旋转与缩放都独立' }
];

/** 槽位跟随模式选项：挂图是否跟随所在骨骼的缩放。 */
const SLOT_FOLLOW_OPTIONS = [
  { value: 'noScale', label: '不跟随骨骼缩放（图片不变形）', hint: '拖骨骼缩放只改变骨架尺寸，绑定图片保持原大小' },
  { value: 'bone', label: '跟随骨骼缩放（按形变强度）', hint: 'squash & stretch 用：图片随骨骼缩放变形，强度由下方「形变强度」滑杆控制（100%=完全跟随，25%=只变形一点点）' }
];

/** 骨骼树上的继承模式短标记（非 normal 才显示）。 */
const INHERIT_BADGE_TEXT = { noScale: '无缩', noRotation: '无转', translationOnly: '仅位' };

/** 引擎内置骨架模板（assets/skeletons/templates/<id>.json，tpl.* 约定前缀；生成脚本 scripts/generate-skeleton-templates.mjs）。 */
const SKELETON_TEMPLATES = [
  'tpl.humanoid', 'tpl.wolf', 'tpl.horse', 'tpl.mounted',
  'tpl.siege_ram', 'tpl.siege_catapult', 'tpl.siege_tower'
];

export class SkeletonEditor {
  constructor(container, { gameId, projectPath }) {
    this.container = container;
    this.gameId = gameId;
    this.projectPath = projectPath;
    this.gameRoot = projectPath.replace(/\/game\.project\.json$/, '');
    this.commands = new SkeletonEditorCommandService();

    // 文档与运行时
    this.doc = null;              // 骨骼 JSON 文档（authoring）
    this.runtime = null;          // parseSkeletonAsset 产物（预览/gizmo）
    this.dirty = false;
    this.imageCatalog = new Map();   // assetId -> { entry, url, element|null }
    this.partCatalog = new Map();    // partId -> skeletonPart 定义（内容库 skeletonParts）
    this._selectedImageId = '';      // 图片库当前选中
    this._selectedPartId = '';       // 部件库当前选中
    this.skeletonEntries = [];       // manifest 中 mode==='skeleton' 的条目

    // 选择与预览状态（多选集合先于 selectedBone/selectedSlot 初始化——后者 setter 会同步集合）
    this.selectedBones = new Set();
    this.selectedSlots = new Set();
    this._selectedBoneId = null;
    this._selectedSlotId = null;
    this.selectedBone = null;
    this.selectedSlot = null;
    this.selectedKey = null;         // { bone, index }
    this._multiSelectedKeys = new Map(); // 时间线关键帧多选：boneId -> Set(index)
    this.currentClip = null;
    // 底部时间线视图模式：skeletal=骨骼轨道时间线（默认）| frames=序列帧面板（整帧模式资产自动选中）
    this.animMode = 'skeletal';
    this._frDir = null;            // 序列帧面板当前方向（meta.clipFrames 的 dirs 键）
    this._staticFrameIndex = null; // 暂停时点选帧格的静止帧下标（播放时置空走时钟）
    this._framesStrip = null;      // 帧格元素缓存（播放高亮用）
    this._framesStripKey = null;   // 帧条重建签名（剪辑|方向|帧数|fps）
    this._framesStripRetry = null; // 帧图未就绪时的延迟重建定时器
    this.previewTime = 0;
    this.playing = false;
    this._lastFrameAt = 0;
    // 曲线编辑面板（会话态）：open=面板开关，field=当前查看的属性分轨（x/y/rot/scaleX/scaleY）
    this._curvePanel = { open: false, field: 'rot' };
    this._curveView = null;  // 曲线画布坐标映射缓存（渲染时写入，命中测试读取）

    // 画布视图
    this.view = { scale: 1, ox: 0, oy: 0 };
    this._drag = null;               // 拖拽态：{ kind: 'move'|'attach-move'|'attach-scale'|'bone-scale'|'object-rotate'|'tip-length'|'pan'|'marquee'|'ik-target', ... }
    // IK 工具态（编辑器本地，不入资产）：{ type, chain:[boneIds], target:{x,y}, mix, offsetAngle }
    // 拖动目标点 → 实时求解 → 直接写回 FK（关键帧 rot / 静止姿态），即「用 IK 摆姿势并烘焙成 FK」。
    this._ikTool = null;
    this._mirrorPreview = false;     // 镜像预览：沿角色中轴翻转画布（模拟 sprite.flipX 左向渲染）
    this._hideWeaponSlots = false;   // 武器装备预览开关：true=编辑器画布隐藏手持+背挂武器（纯预览，不写数据）
    this._hideDirGhosts = false;     // 辅助线开关：true=隐藏方向幽灵预览框（正/侧/背虚线框），侧背视图调试时降噪
    this._libDrag = null;            // 库条目拖入画布的组合预览态：{ partId, assetId, mx, my, dropWorld, hoverBone }
    this._bindPending = null;        // 虚线绑定模式态：{ assetId, hoverBoneId, mx, my }——虚线连鼠标指向最近骨骼，左键点击完成绑定
    this._partCheckResult = null;    // 部件体检结果（会话态）：{ rows, at }
    this._alphaBoundsCache = new Map(); // 附件 alpha 信息缓存：{ bounds, mask, sw, sh }（key: assetId|srcRect）
    this._alphaSampleCanvas = null;     // alpha 扫描离屏画布
    // 图层式编辑辅助（会话态，不写入骨骼 JSON）：
    //   隐藏=仅编辑器预览不画（对齐场景编辑器物品级 👁 语义）；锁定=画布点选/拖拽跳过（防误触）。
    //   骨骼级按钮级联作用于子孙骨骼。
    this._hiddenSlots = new Set();
    this._lockedSlots = new Set();
    this._hiddenBones = new Set();
    this._lockedBones = new Set();
    // 骨骼树折叠状态（会话态，不写入骨骼 JSON）
    this._collapsedBones = new Set();
    // 编辑模式（会话态）：'animate' 动画（骨骼驱动图片+实时打关键帧）| 'setup' 装配（改静止姿态：移动骨骼带动挂图，拖图片改绑定偏移）
    // 默认装配（绑定态）：先绑骨骼/挂图，再切动画录制——Spine 式工作流
    this.editMode = 'setup';
    // 方向预览（会话态）：'down'|'side'|'up'——按运行时 HEAD_SLOTS 规则切头部三态槽位预览可见性
    this.previewDirection = 'down';
    // 显示模式（会话态）：'all' 图片+骨架 | 'bones' 仅骨架（调动作） | 'images' 仅图片（查外观）
    this.displayMode = 'all';
    // 统一手势状态（取代移动/旋转/缩放模式切换）：
    // _rotPivot：用户点选的小方框（旋转圆心）{ targetId, handleKey }；_hoverRotCorner：悬停的角手柄（画旋转箭头）
    this._rotPivot = null;
    this._hoverRotCorner = null;
    // 编辑操作状态：抓手平移模式（开启后左键拖动画布）与挂件复制剪贴板
    this._panMode = false;
    // 锁定选中（会话态）：开启后画布左/右键不再切换选中对象，右键固定操作当前选中
    this._selectionLocked = false;
    this._clipboard = null;
    /** 关键帧剪贴板：{ anchorT, frames: [{ boneId, deltaT, keyData }] }（复制/粘贴关键帧用） */
    this._keyClipboard = null;
    // 模板编辑态：true=当前打开的是 tpl.* 模板文档（保存写回 templates/，不动 Manifest）
    this.editingTemplate = false;
    // 动作模板索引（anim-presets/index.json，懒加载）与拓扑骨集缓存
    this.presetIndex = null;
    this._tplBoneSets = null;
    // 撤销/重做：doc JSON 快照栈（编辑器会话内，最多 50 步）
    this._history = new SkeletonEditorHistory({ maxDepth: 50 });
    this._contextMenuCloser = null;
    // 半自动装配：切件模式（在整图上拖框切片 → slice 附件挂骨骼，零文件 IO）
    this._sliceMode = null;      // { assetId, width, height, rect:{x,y,w,h}|null }
    this._sliceSelecting = null; // { startX, startY } 屏幕坐标
    this._slicePanel = null;
    // 绑骨（会话态，不入文件）：源图 → 图上点关节 → 服务端切图生成槽位。
    //   assetId=源图；pxPerUnit=源图像素/骨骼单位；joints=骨名→源图像素坐标；pendingBone=待拾取骨
    this._bindState = { assetId: '', pxPerUnit: 0, headCutoff: null, atlasWidth: 512, pendingBone: null, joints: {} };
    this._bindAnchorCache = null;   // { key, point } 源图内容底边中心（画布映射的唯一基准）
    this._bindRunning = false;      // 生成中（防重复提交）
    this._libTab = 'parts';         // 左栏当前标签（会话态：parts|assets|presets|bind）
  }

  /* ---------------- 初始化 ---------------- */

  // 主选中 getter/setter：直接赋值 = 单选语义（同步多选集合），兼容既有代码
  get selectedBone() { return this._selectedBoneId; }
  set selectedBone(id) {
    this._selectedBoneId = id || null;
    this.selectedBones = id ? new Set([id]) : new Set();
  }
  get selectedSlot() { return this._selectedSlotId; }
  set selectedSlot(id) {
    this._selectedSlotId = id || null;
    this.selectedSlots = id ? new Set([id]) : new Set();
  }

  /** Ctrl 加选/减选骨骼（返回是否新选中）。 */
  _toggleBoneInSelection(id) {
    if (this.selectedBones.has(id)) {
      this.selectedBones.delete(id);
      if (this._selectedBoneId === id) this._selectedBoneId = [...this.selectedBones].at(-1) || null;
      return false;
    }
    this.selectedBones.add(id);
    this._selectedBoneId = id;
    return true;
  }

  /** Ctrl 加选/减选槽位。 */
  _toggleSlotInSelection(id) {
    if (this.selectedSlots.has(id)) {
      this.selectedSlots.delete(id);
      if (this._selectedSlotId === id) this._selectedSlotId = [...this.selectedSlots].at(-1) || null;
      return false;
    }
    this.selectedSlots.add(id);
    this._selectedSlotId = id;
    return true;
  }

  /** 清空多选集合与主选中。 */
  _clearSelection() {
    this.selectedBones.clear();
    this.selectedSlots.clear();
    this._selectedBoneId = null;
    this._selectedSlotId = null;
    this._rotPivot = null;
    this._hoverRotCorner = null;
    if (this._selectionLocked) this._setSelectionLocked(false);
  }

  async init() {
    this._bindDom();
    await this._loadManifest();
    this._newDoc();
    this._refreshAssetSelect();
    this._refreshTemplateSelect();
    this._loop();
    // 初始化按钮高亮状态
    this._refreshModeButtons();
    this._applyModeChrome(); // 默认装配模式：底部只留绑定关系，无帧概念
    this._refreshDirectionButtons();
    this._setLibTab('parts'); // 默认显示部件库
  }

  _bindDom() {
    const $ = id => document.getElementById(id);
    this.el = {
      assetSelect: $('se-asset-select'), skeletonId: $('se-skeleton-id'),
      templateSelect: $('se-template-select'),
      metaWidth: $('se-meta-width'), metaHeight: $('se-meta-height'),
      dirty: $('se-dirty'), toast: $('se-toast'), save: $('se-save'), assetInfo: $('se-asset-info'),
      boneTree: $('se-bone-tree'), slotList: $('se-slot-list'),
      inspectorTitle: $('se-inspector-title'), inspectorBody: $('se-inspector-body'),
      canvas: $('se-canvas'),
      clipSelect: $('se-clip-select'), clipDuration: $('se-clip-duration'), clipLoop: $('se-clip-loop'),
      tlBody: $('se-tl-body'), trackBoneSelect: $('se-track-bone-select'),
      curvePanel: $('se-curve-panel'), curveCanvas: $('se-curve-canvas'),
      curveBone: $('se-curve-bone'), curveProps: $('se-curve-props'),
      curvePresets: $('se-curve-presets'), curveHint: $('se-curve-hint'),
      lockSelection: $('se-lock-selection')
    };

    this.el.assetSelect.addEventListener('change', () => this._onAssetSelect());
    this.el.templateSelect.addEventListener('change', () => {
      // 选中模板即直接打开模板文档（可编辑，保存写回 templates/，改模板不影响已创建对象）
      if (this.el.templateSelect.value) this._onTemplateSelect();
      else this._refreshAssetSelect();
    });
    $('se-new-from-template').addEventListener('click', () => this._newFromTemplate());
    this.el.skeletonId.addEventListener('change', () => {
      if (!this.doc) return;
      this.doc.skeletonId = this.el.skeletonId.value.trim() || this.doc.skeletonId;
      this._markDirty();
      this._refreshAssetInfo();
    });
    // 资产信息条：点击片段复制对应文本（ID / JSON 路径）
    this.el.assetInfo.addEventListener('click', event => {
      const chip = event.target.closest('[data-copy]');
      if (!chip) return;
      const text = chip.dataset.copy;
      navigator.clipboard?.writeText(text).then(
        () => this._toast(`已复制 ${text}`),
        () => this._toast('复制失败（剪贴板不可用）', true)
      );
    });
    for (const [key, field] of [['metaWidth', 'width'], ['metaHeight', 'height']]) {
      this.el[key].addEventListener('change', () => {
        if (!this.doc) return;
        this.doc.meta[field] = Math.max(8, Number(this.el[key].value) || 8);
        this._fitView();
        this._markDirty();
      });
    }
    this.el.save.addEventListener('click', () => this._save());
    $('se-bone-add').addEventListener('click', () => this._addBone());
    $('se-bone-del').addEventListener('click', () => this._deleteBone());
    $('se-bone-template').addEventListener('click', () => this._applyHumanoidTemplate());
    $('se-image-import').addEventListener('click', () => $('se-image-import-file').click());
    // 部件库 / 素材 Tab 切换
    $('se-tab-parts').addEventListener('click', () => this._setLibTab('parts'));
    $('se-tab-assets').addEventListener('click', () => this._setLibTab('assets'));
    $('se-tab-presets').addEventListener('click', () => this._setLibTab('presets'));
    $('se-tab-bind').addEventListener('click', () => this._setLibTab('bind'));
    // 绑骨面板：源图选择/导入、关节列表、参数、生成（全部会话态，不改既有 tab 逻辑）
    $('se-bind-import').addEventListener('click', () => $('se-bind-import-file').click());
    $('se-bind-import-file').addEventListener('change', event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      this._importImageFromFile(file, {
        after: imageId => {
          this._bindState.assetId = imageId;
          this._bindAnchorCache = null;
          this._renderBindLib();
          this._autoBindPxPerUnit();
        }
      });
    });
    $('se-bind-source').addEventListener('change', event => {
      this._bindState.assetId = event.target.value || '';
      this._bindAnchorCache = null;
      this._renderBindLib();
      this._autoBindPxPerUnit();
    });
    $('se-bind-pxperunit').addEventListener('change', event => {
      this._bindState.pxPerUnit = Math.max(0.01, Number(event.target.value) || 0);
      this._renderBindLib();
    });
    $('se-bind-atlas-width').addEventListener('change', event => {
      this._bindState.atlasWidth = Math.max(64, Math.round(Number(event.target.value) || 512));
    });
    $('se-bind-head-cutoff').addEventListener('change', event => {
      const value = Number(event.target.value);
      this._bindState.headCutoff = Number.isFinite(value) && event.target.value !== '' ? value : null;
    });
    $('se-bind-run').addEventListener('click', () => this._generateBoundParts());
    $('se-image-import-file').addEventListener('change', event => {
      const file = event.target.files?.[0];
      event.target.value = ''; // 允许重复导入同一文件
      if (file) this._importImageFromFile(file);
    });
    $('se-slot-add').addEventListener('click', () => this._addSlot());
    $('se-slot-del').addEventListener('click', () => this._deleteSlot());

    this.el.clipSelect.addEventListener('change', () => this._selectClip(this.el.clipSelect.value));
    $('se-clip-add').addEventListener('click', () => this._addClip());
    $('se-clip-del').addEventListener('click', () => this._deleteClip());
    this.el.clipDuration.addEventListener('change', () => this._setClipDuration());
    this.el.clipLoop.addEventListener('change', () => this._setClipLoop());
    $('se-play').addEventListener('click', () => this._togglePlay());
    $('se-rewind').addEventListener('click', () => { this.previewTime = 0; this._renderTimeline(); });
    // 动画类型切换：骨骼轨道时间线 ↔ 序列帧面板（整帧资产自动选中序列帧）
    $('se-anim-mode').addEventListener('change', e => this._setAnimMode(e.target.value));
    $('se-fr-clip').addEventListener('change', e => {
      this.currentClip = e.target.value;
      this._frDir = null;
      this._staticFrameIndex = null;
      this._renderFramesPanel();
    });
    $('se-fr-dir').addEventListener('change', e => {
      this._frDir = e.target.value;
      const map = { down: 'down', left: 'side', right: 'side', up: 'up', SE: 'SE', SW: 'SW', NE: 'NE', NW: 'NW' };
      if (map[this._frDir]) this.previewDirection = map[this._frDir];
      this._staticFrameIndex = null;
      this._renderFramesPanel();
    });
    $('se-fr-fps').addEventListener('change', e => this._setFramesClipFps(parseFloat(e.target.value)));
    // 帧模式：挂点快速切换——选中挂点后属性面板/画布聚焦该挂点
    $('se-fr-slot')?.addEventListener('change', event => {
      const slotId = event.target.value;
      const slot = slotId ? this._slotById(slotId) : null;
      if (!slot) return;
      this.selectedSlot = slot.id;
      this.selectedBone = slot.bone;
      this._renderBoneTree();
      this._renderSlotList();
      this._renderInspector();
      this._draw();
      this._toast(`已聚焦挂点 ${slot.id}`);
    });
    // 帧模式：帧图切换（写入 meta.frameAssetId）——帧条重建签名不含 assetId，显式失效缓存
    $('se-fr-frame-asset')?.addEventListener('change', event => {
      if (!this.doc) return;
      this.doc.meta = this.doc.meta || {};
      if (event.target.value) this.doc.meta.frameAssetId = event.target.value;
      else delete this.doc.meta.frameAssetId;
      this._framesStripKey = null;
      this._markDirty();
      this._afterDocChange();
      this._renderFramesPanel();
      this._draw();
    });
    // 帧模式：按路径改帧图——源文件路径匹配图片库（未登记提示先导入）
    $('se-fr-frame-path')?.addEventListener('change', event => {
      const hit = this._findAssetIdBySourceFile(event.target.value);
      if (!hit) {
        this._toast('路径未登记：请先在「图片库」导入该图，或从「帧图」下拉选择已登记图', true);
        return;
      }
      if (!this.doc) return;
      this.doc.meta = this.doc.meta || {};
      this.doc.meta.frameAssetId = hit;
      this._framesStripKey = null;
      this._markDirty();
      this._afterDocChange();
      this._renderFramesPanel();
      this._draw();
      this._toast(`帧图已切换：${hit}`);
    });
    // 动作覆盖条点击直达：亮绿徽章=该方向有实现，点击切换到对应剪辑/帧表
    for (const id of ['se-action-coverage', 'se-fr-coverage']) {
      document.getElementById(id)?.addEventListener('click', event => {
        const name = event.target?.dataset?.clip;
        if (!name) return;
        if (this.animMode === 'frames') {
          this.currentClip = name;
          this._frDir = null;
          this._staticFrameIndex = null;
          this._renderFramesPanel();
        } else {
          this._selectClip(name);
        }
        this._draw();
      });
    }
    $('se-fr-play').addEventListener('click', () => this._togglePlay());
    $('se-fr-rewind').addEventListener('click', () => {
      this._previewClock = 0;
      this._staticFrameIndex = null;
      this._updateFramesStripHighlight();
    });
    $('se-mode-setup').addEventListener('click', () => this._setEditMode('setup'));
    $('se-mode-animate').addEventListener('click', () => this._setEditMode('animate'));
    this._refreshModeButtons(); // 初始高亮与默认编辑模式（setup）一致
    $('se-dir-down').addEventListener('click', () => this._setPreviewDirection('down'));
    $('se-dir-side').addEventListener('click', () => this._setPreviewDirection('side'));
    $('se-dir-up').addEventListener('click', () => this._setPreviewDirection('up'));
    $('se-dir-SE').addEventListener('click', () => this._setPreviewDirection('SE'));
    $('se-dir-SW').addEventListener('click', () => this._setPreviewDirection('SW'));
    $('se-dir-NE').addEventListener('click', () => this._setPreviewDirection('NE'));
    $('se-dir-NW').addEventListener('click', () => this._setPreviewDirection('NW'));
    $('se-disp-all').addEventListener('click', () => this._setDisplayMode('all'));
    $('se-disp-bones').addEventListener('click', () => this._setDisplayMode('bones'));
    $('se-disp-images').addEventListener('click', () => this._setDisplayMode('images'));
    // 编辑操作按钮组（对齐场景编辑器）：全选/复制/粘贴/撤销/重做/适配视图/抓手
    $('se-select-all').addEventListener('click', () => this._selectAll());
    $('se-copy').addEventListener('click', () => this._copySelection());
    $('se-paste').addEventListener('click', () => this._pasteSelection());
    $('se-undo').addEventListener('click', () => this._undo());
    $('se-redo').addEventListener('click', () => this._redo());
    $('se-fit').addEventListener('click', () => this._fitView());
    // 工具模式（对齐场景编辑器）：↖ 选择（默认）与 🖐️ 抓手平移互斥
    $('se-select').addEventListener('click', () => this._setPanMode(false));
    $('se-pan').addEventListener('click', () => this._setPanMode(!this._panMode));
    this._refreshToolButtons();
    this.el.lockSelection?.addEventListener('click', () => this._toggleSelectionLock());
    this._refreshSelectionLockButton();
    $('se-align-ground').addEventListener('click', () => this._alignFeetToGround());
    $('se-reload-data').addEventListener('click', () => this._reloadDocFromDisk());
    $('se-apply-setup').addEventListener('click', () => this._applySetupToAllClips());
    // 镜像预览：换算层翻转（_worldToScreen/_screenToWorld），绘制/手柄/命中自动跟随
    $('se-mirror-preview').addEventListener('click', () => {
      this._mirrorPreview = !this._mirrorPreview;
      const button = $('se-mirror-preview');
      button.style.background = this._mirrorPreview ? '#2a4a3e' : '';
      button.style.borderColor = this._mirrorPreview ? '#3fbf7f' : '';
      this._draw();
    });
    // 武器装备预览开关：编辑器画布隐藏/显示手持+背挂武器（纯预览，不影响骨骼数据）
    $('se-disp-weapons').addEventListener('click', () => {
      this._hideWeaponSlots = !this._hideWeaponSlots;
      const button = $('se-disp-weapons');
      button.style.background = this._hideWeaponSlots ? '#4a3a2a' : '';
      button.style.borderColor = this._hideWeaponSlots ? '#bf8f3f' : '';
      button.style.textDecoration = this._hideWeaponSlots ? 'line-through' : '';
      this._draw();
    });
    // 辅助线开关：隐藏方向幽灵预览框（正/侧/背虚线框）——侧面/背面视图虚线过多时降噪
    $('se-aux-lines').addEventListener('click', () => {
      this._hideDirGhosts = !this._hideDirGhosts;
      const button = $('se-aux-lines');
      button.style.background = this._hideDirGhosts ? '#4a3a2a' : '';
      button.style.borderColor = this._hideDirGhosts ? '#bf8f3f' : '';
      button.style.textDecoration = this._hideDirGhosts ? 'line-through' : '';
      this._draw();
    });
    // 逐帧步进（步长 = 剪辑时长 / 12）：单击走一帧；按住 300ms 后连续逐帧播放。
    // 步进会暂停自动播放，否则 previewTime 被播放循环每帧覆盖、步进无效。
    this._bindFrameStepper($('se-frame-prev'), -1);
    this._bindFrameStepper($('se-frame-next'), +1);
    $('se-time-input').addEventListener('change', event => {
      this.previewTime = Math.max(0, Math.min(this._clipDuration(), Number(event.target.value) || 0));
      this._renderTimeline();
    });
    $('se-keyframe').addEventListener('click', () => this._keySelectedBone());
    $('se-loop-tie').addEventListener('click', () => this._appendLoopTieKeys());
    $('se-key-del').addEventListener('click', () => this._deleteSelectedKey());
    $('se-track-add').addEventListener('click', () => this._addTrack());
    $('se-track-del').addEventListener('click', () => this._removeTrack());
    // 曲线编辑面板：开关 + 画布拖拽交互（手柄/键值/扫动）
    $('se-curve-toggle').addEventListener('click', () => {
      this._curvePanel.open = !this._curvePanel.open;
      this._renderCurvePanel();
    });
    $('se-curve-close').addEventListener('click', () => {
      this._curvePanel.open = false;
      this._renderCurvePanel();
    });
    this._bindCurveCanvasEvents();

    // 检查器输入开始编辑前记录历史快照（focusin 冒泡委托，innerHTML 重建不影响）。
    // 快照采用延迟提交（见 _pushHistory）：点进输入框却没改值时不会占用撤销步。
    this.el.inspectorBody.addEventListener('focusin', () => this._pushHistory());

    const canvas = this.el.canvas;
    canvas.addEventListener('mousedown', event => this._onCanvasDown(event));
    window.addEventListener('mousemove', event => this._onCanvasMove(event));
    window.addEventListener('mouseup', event => this._onCanvasUp(event));
    // 拖拽防呆：窗口失焦（拖拽中切窗口导致 mouseup 丢失）时释放拖拽/选区状态
    window.addEventListener('blur', () => {
      this._drag = null;
      this._sliceSelecting = null;
      this._libDrag = null;
    });
    window.addEventListener('keydown', event => this._onKeyDown(event));
    canvas.addEventListener('wheel', event => this._onCanvasWheel(event), { passive: false });
    // 右键画布：命中图片附件或骨骼 → 选中并弹出右键菜单（模式切换 + 图片操作，对齐场景编辑器交互）
    canvas.addEventListener('contextmenu', event => {
      event.preventDefault();
      this._removeContextMenu();
      if (!this.runtime) return;
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const world = this._boneWorldTransforms();
      // 锁定选中：画布右键固定作用于当前选中对象，不按鼠标位置重选（被遮挡的部件如背裙不再跳选）
      // 未锁定：与左键同口径（选中件可见像素内优先，否则取最上层附件）
      const hitSlotId = this._selectionLocked
        ? (this.selectedSlot && this._slotById(this.selectedSlot) ? this.selectedSlot : null)
        : (this._hitSelectedSlots(mx, my, world) || this._hitAttachment(mx, my, world));
      const hitBone = hitSlotId ? null : (
        this._selectionLocked
          ? (this.selectedBone ? this._boneById(this.selectedBone) : null)
          : this._pickBone(mx, my, world)
      );
      if (!hitSlotId && !hitBone) return;
      if (hitSlotId) {
        const slot = this._slotById(hitSlotId);
        if (!slot) return;
        const assetId = slot.attachment?.assetId || slot.attachment?.spriteSheet || '';
        if (!this._selectionLocked) {
          this.selectedSlot = hitSlotId;
          this._renderBoneTree();
          this._renderSlotList();
          this._renderInspector();
        }
        this._showContextMenu(
          event,
          this._buildSlotContextMenuItems(hitSlotId),
          assetId && this.imageCatalog.has(assetId) ? this._imageEntryPath(assetId) : slot.id
        );
        return;
      }
      // 右键骨骼：仅选中（变换已统一为直接手势：拖=移动/方框=缩放/角外圈=旋转，无菜单项）
      if (this._selectionLocked) return;
      this.selectedBone = hitBone.id;
      this.selectedSlot = null;
      this._rotPivot = null;
      this._renderBoneTree();
      this._renderSlotList();
      this._renderInspector();
    });

    // 拖拽组合：库条目拖入画布 → ghost 预览跟随鼠标 + 最近骨骼吸附高亮，松手即组合（落点=挂点位置）
    canvas.addEventListener('dragover', event => {
      if (!this._libDrag) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      const rect = canvas.getBoundingClientRect();
      this._libDrag.mx = event.clientX - rect.left;
      this._libDrag.my = event.clientY - rect.top;
      this._libDrag.dropWorld = this._screenToWorld(this._libDrag.mx, this._libDrag.my);
      this._libDrag.hoverBone = this._pickBoneOrigin(this._libDrag.mx, this._libDrag.my, this._boneWorldTransforms(), 64)
        || this.selectedBone
        || this.doc.bones?.[0]?.id
        || null;
    });
    canvas.addEventListener('drop', event => {
      const drag = this._libDrag;
      this._libDrag = null;
      if (!drag) return;
      event.preventDefault();
      const boneId = drag.hoverBone || this.selectedBone || this.doc.bones?.[0]?.id;
      if (!boneId) { this._toast('画布上没有骨骼可挂', true); return; }
      const partId = event.dataTransfer.getData('text/se-part');
      if (partId && this.partCatalog.has(partId)) {
        this._bindPartAt(partId, boneId, drag.dropWorld);
        return;
      }
      const assetId = drag.assetId || event.dataTransfer.getData('text/se-asset');
      if (assetId) this._bindAssetAt(assetId, boneId, drag.dropWorld);
    });
    canvas.addEventListener('dragleave', () => { this._libDrag = null; });

    // 悬浮变换工具条（Spine 式）：选中骨骼时显示 X/Y/旋转 精确输入
    const overlayBar = document.createElement('div');
    overlayBar.id = 'se-overlay-bar';
    canvas.parentElement.style.position = 'relative';
    overlayBar.style.cssText = 'position:absolute;left:50%;bottom:12px;transform:translateX(-50%);'
      + 'display:none;align-items:center;gap:6px;padding:6px 12px;background:rgba(16,24,48,0.92);'
      + 'border:1px solid #3a4a7e;border-radius:6px;font-size:12px;color:#e0e0e0;z-index:20;white-space:nowrap;';
    overlayBar.innerHTML = '<span id="se-ov-bone" style="color:#ffd479;font-weight:bold;"></span>'
      + '<label style="color:#9aa5c0;">X</label><input type="number" id="se-ov-x" step="1" style="width:64px;">'
      + '<label style="color:#9aa5c0;">Y</label><input type="number" id="se-ov-y" step="1" style="width:64px;">'
      + '<label style="color:#9aa5c0;">旋转°</label><input type="number" id="se-ov-rot" step="1" style="width:64px;">'
      + '<label style="color:#5a6a90;">缩放</label><span id="se-ov-scale" style="font-family:monospace;color:#9aa5c0;"></span>'
      + '<span id="se-ov-hint" style="color:#5a6a90;font-size:10px;">Enter 应用（自动打关键帧）</span>';
    canvas.parentElement.appendChild(overlayBar);
    for (const [field, axis] of [['se-ov-x', 'x'], ['se-ov-y', 'y'], ['se-ov-rot', 'rot']]) {
      overlayBar.querySelector(`#${field}`).addEventListener('change', event => {
        const boneId = this.selectedBone;
        if (!boneId) return;
        this._pushHistory();
        const value = Math.round((Number(event.target.value) || 0) * 10) / 10;
        if (this.editMode === 'setup') {
          // 绑定态：Enter 改骨骼静止姿态（与面板/拖拽同语义）；挂图随骨骼一起移动
          const bone = this._boneById(boneId);
          if (!bone) return;
          this._writeBoneRest(bone, { [axis]: value });
          this._markDirty();
          this.runtime = parseSkeletonAsset(this.doc);
          this._renderTimeline();
          return;
        }
        // 动画态：Enter 打关键帧
        if (!this._clip()) { this._hintAnimateNeedsClip(); return; }
        const partial = {};
        partial[axis] = value;
        this._ensureTrackAndKey(boneId, this._clip(), partial);
        this._markDirty();
        this._renderTimeline();
      });
    }

    window.addEventListener('keydown', event => {
      // 焦点在输入控件时不响应快捷键（避免输入空格/删除键误触发编辑器动作）；Esc 例外：先失焦再走取消逻辑
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
        if (event.key !== 'Escape') return;
        document.activeElement.blur?.();
      }
      // 撤销 / 重做（Blender 惯例：Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y）
      if ((event.ctrlKey || event.metaKey) && (event.key === 'z' || event.key === 'Z')) {
        event.preventDefault();
        if (event.shiftKey) this._redo();
        else this._undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === 'y' || event.key === 'Y')) {
        event.preventDefault();
        this._redo();
        return;
      }
      // Ctrl+C / Ctrl+V：挂件复制粘贴（对齐场景编辑器快捷键习惯）
      if ((event.ctrlKey || event.metaKey) && (event.key === 'c' || event.key === 'C')) {
        this._copySelection();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === 'v' || event.key === 'V')) {
        this._pasteSelection();
        return;
      }
      if (event.key === 'Escape' && this._sliceMode) {
        this._exitSliceMode();
        return;
      }
      // Esc 退出虚线绑定模式（取消绑定）
      if (event.key === 'Escape' && this._bindPending) {
        this._cancelBindPending();
        return;
      }
      // Esc 退出抓手平移模式（回到选择）
      if (event.key === 'Escape' && this._panMode) {
        this._setPanMode(false);
        return;
      }
      // Esc 取消进行中的拖拽（附件跟随中按 Esc 立即放手）
      if (event.key === 'Escape' && this._drag) {
        this._drag = null;
        return;
      }
      if (event.key === 'k' || event.key === 'K') this._keySelectedBone();
      if (event.key === ' ') { event.preventDefault(); this._togglePlay(); }
      // Delete/Backspace 统一由 _onKeyDown 处理（含关键帧优先与多选），避免双重触发
    });
    window.addEventListener('resize', () => this._fitView());
  }

  async _loadManifest() {
    try {
      const [manifest, library] = await Promise.all([
        this.commands.fetchManifest(this.gameRoot),
        this.commands.fetchLibrary(this.gameRoot).catch(() => null) // 内容库缺失不阻塞
      ]);
      this.partCatalog = buildPartRegistry(library?.skeletonParts || []);
      this.skeletonEntries.length = 0;   // 可重入（刷新数据时重建清单），防重复累积
      const entries = Array.isArray(manifest?.assets) ? manifest.assets : [];
      for (const entry of entries) {
        const mode = entry?.runtime2D?.mode;
        const path = entry?.runtime2D?.path;
        if (!path) continue;
        if (mode === 'image') {
          this.imageCatalog.set(entry.imageId || entry.assetId, {
            entry, url: `/${this.gameRoot}/${path}`, element: null
          });
        } else if (mode === 'skeleton') {
          this.skeletonEntries.push(entry);
        }
      }
      this._refreshAssetSelect();
      this._refreshAssetInfo(); // 清单重建后当前资产的落盘路径可能就绪/变化
      this._renderPartLib();
      this._renderImageLib();
    } catch (error) {
      this._toast(`Manifest 读取失败：${error.message}`, true);
    }
  }

  _refreshAssetSelect() {
    const select = this.el.assetSelect;
    const current = select.value;
    select.innerHTML = '<option value="">➕ 新建骨骼…</option>'
      + this.skeletonEntries.map(entry => {
        const id = entry.imageId || entry.assetId;
        return `<option value="${id}">${id}</option>`;
      }).join('')
      + '<optgroup label="骨架模板（tpl.*，可编辑）">'
      + SKELETON_TEMPLATES.map(id => `<option value="${id}">${id}</option>`).join('')
      + '</optgroup>';
    if (current && [...select.options].some(option => option.value === current)) select.value = current;
  }

  /**
   * 保存按钮旁的资产信息条：ID + JSON 路径，点击片段即复制——
   * 方便把骨骼资产引用直接粘贴到 placement / 代码里。
   * 已保存资产显示真实落盘路径；新建/模板显示「未保存」提示片。
   */
  _refreshAssetInfo() {
    const el = this.el.assetInfo;
    if (!el) return;
    const skeletonId = this.doc?.skeletonId || '';
    if (!skeletonId) { el.style.display = 'none'; el.innerHTML = ''; return; }
    el.style.display = 'inline-flex';
    const entry = this.skeletonEntries.find(candidate => (candidate.imageId || candidate.assetId) === skeletonId);
    const jsonPath = entry?.runtime2D?.path || '';
    el.innerHTML =
      `<span class="se-asset-chip" data-copy="${skeletonId}" title="点击复制骨骼资产 ID">ID ${skeletonId}</span>`
      + (jsonPath
        ? `<span class="se-asset-chip" data-copy="${jsonPath}" title="点击复制 JSON 路径">JSON ${jsonPath}</span>`
        : '<span class="se-asset-chip se-asset-chip-muted" title="保存后生成 JSON 路径">未保存（新建）</span>');
  }

  /* ---------------- 骨架模板（tpl.*：纯便利起点，使用即深拷贝，零数据关联） ---------------- */

  /** 模板下拉（与资产下拉同列表，独立高亮）。 */
  _refreshTemplateSelect() {
    const select = this.el.templateSelect;
    select.innerHTML = '<option value="">选择模板…</option>'
      + SKELETON_TEMPLATES.map(id => `<option value="${id}">${id}</option>`).join('');
  }

  /** 拉取模板 JSON。 */
  async _fetchTemplate(templateId) {
    const response = await fetch(`/${this.gameRoot}/assets/skeletons/templates/${templateId}.json`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  /** 资产下拉选中 tpl.* → 打开模板文档（直接编辑模板本身）。 */
  async _onTemplateSelect() {
    const templateId = this.el.templateSelect.value;
    if (this.dirty && !confirm('当前骨骼未保存，切换将丢失修改，确定？')) {
      this._refreshTemplateSelect();
      return;
    }
    if (!templateId) return;
    try {
      const doc = await this._fetchTemplate(templateId);
      this._adoptDoc(doc, { template: true });
      this._toast(`已打开模板 ${templateId}（可编辑；保存写回模板文件，不影响已创建的骨骼）`);
    } catch (error) {
      this._toast(`模板读取失败：${error.message}`, true);
    }
  }

  /** 「＋新建自模板」：模板深拷贝 → 改新 ID → 标脏待保存（保存后才落盘为新资产）。 */
  async _newFromTemplate() {
    if (this.dirty && !confirm('当前骨骼未保存，切换将丢失修改，确定？')) return;
    const templateId = this.el.templateSelect.value;
    if (!templateId) {
      this._toast('请先在上拉框选择一个骨架模板', true);
      return;
    }
    let template;
    try {
      template = await this._fetchTemplate(templateId);
    } catch (error) {
      this._toast(`模板读取失败：${error.message}`, true);
      return;
    }
    const suggested = `skeleton.${templateId.replace(/^tpl\./, '')}`;
    const newId = (prompt('新骨骼资产 ID（保存后即文件名）：', suggested) || '').trim();
    if (!newId) return;
    if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(newId)) {
      this._toast('ID 只能包含字母、数字、点、下划线、短横线，且以字母开头', true);
      return;
    }
    if (newId === templateId) {
      this._toast('新 ID 不能与模板 ID 相同', true);
      return;
    }
    // 使用即深拷贝：此后 doc 与模板无任何引用/关联
    const doc = structuredClone(template);
    doc.skeletonId = newId;
    this._adoptDoc(doc, { newId });
    this.dirty = true;
    if (this.el.dirty) this.el.dirty.style.display = '';
    this._toast(`已从模板 ${templateId} 创建 ${newId}（深拷贝，与模板无关联）——点「保存」落盘`);
  }

  /** 文档接管统一入口：重置选择/播放态，刷新面板与输入框。options.template=模板编辑态。 */
  _adoptDoc(doc, { template = false, newId = null } = {}) {
    this.doc = doc;
    this.editingTemplate = template;
    // 换文档 = 换资产/模板：撤销栈必须清空，否则 Ctrl+Z 会把上一个资产的
    // 文档快照恢复到当前编辑器里（跨文档撤销）。
    this._history.reset();
    this._clearSelection();
    this.selectedBone = doc.bones?.[0]?.id || null;
    this._selectedBoneId = this.selectedBone;
    this.selectedSlot = null;
    this.selectedKey = null;
    this.currentClip = doc.defaultClip || doc.clips?.[0]?.name || null;
    this.previewTime = 0;
    this.playing = false;
    this.dirty = false;
    if (this.el.dirty) this.el.dirty.style.display = 'none';
    if (newId) this.doc.skeletonId = newId;
    this._afterDocChange();
    // 换文档后按模式刷新底部面板装饰（装配态隐藏动画控件，只留绑定关系）
    this._applyModeChrome();
    // 整帧模式资产自动切到序列帧面板（骨骼资产保持骨骼时间线；下拉可手动切换）
    this._setAnimMode(this.doc?.meta?.frameMode === true ? 'frames' : 'skeletal');
    this.el.skeletonId.value = this.doc.skeletonId || '';
    this.el.metaWidth.value = this.doc.meta?.width ?? 100;
    this.el.metaHeight.value = this.doc.meta?.height ?? 160;
    this.el.skeletonId.disabled = !newId; // 保存过/模板：ID 固定（文件名即 ID）；新资产可改
  }

  /* ---------------- 文档管理 ---------------- */

  _newDoc() {
    this.editingTemplate = false;
    this.doc = {
      schemaVersion: 1,
      skeletonId: 'skeleton.new',
      meta: { width: 100, height: 160 },
      defaultClip: 'idle',
      bones: [{ id: 'root', parent: null, x: 0, y: 0, rot: 0, scaleX: 1, scaleY: 1, length: 30 }],
      slots: [],
      clips: [{
        name: 'idle', durationMs: 1000, loop: true,
        tracks: [{ bone: 'root', keys: [{ t: 0, x: 0, y: 0, rot: 0, scaleX: null, scaleY: null, ease: 'linear' }] }]
      }]
    };
    this.selectedBone = 'root';
    this.selectedSlot = null;
    this.selectedKey = null;
    this.currentClip = 'idle';
    this.previewTime = 0;
    this.playing = false;
    this.dirty = false;
    this._afterDocChange();
    this.el.skeletonId.value = this.doc.skeletonId;
    this.el.metaWidth.value = this.doc.meta.width;
    this.el.metaHeight.value = this.doc.meta.height;
    this.el.skeletonId.disabled = false;
  }

  async _loadDoc(skeletonId) {
    const entry = this.skeletonEntries.find(candidate => (candidate.imageId || candidate.assetId) === skeletonId);
    if (!entry) return;
    try {
      const doc = await this.commands.fetchSkeletonDocument(`/${this.gameRoot}/${entry.runtime2D.path}`);
      this._adoptDoc(doc); // 普通资产：非模板编辑态
      this._toast(`已加载 ${skeletonId}`);
    } catch (error) {
      this._toast(`骨骼资产读取失败：${error.message}`, true);
    }
  }

  /**
   * 从磁盘重新加载当前骨骼资产（绕过浏览器缓存），丢弃本地未保存修改。
   * 场景：外部脚本改动骨骼 JSON 后，点此立即生效，无需硬刷新页面。
   */
  async _reloadDocFromDisk() {
    if (!this.doc?.skeletonId) { this._toast('当前没有骨骼文档可刷新', true); return; }
    const entry = this.skeletonEntries.find(candidate => (candidate.imageId || candidate.assetId) === this.doc.skeletonId);
    if (!entry) { this._toast('当前文档不是已保存的资产（模板/新建），无法刷新', true); return; }
    if (this.dirty && !confirm('当前有未保存修改，刷新数据将被磁盘内容覆盖，确定？')) return;
    try {
      await this._loadManifest();   // 同步重建图片/部件/骨骼清单（外部新增的资产登记一并生效）
      const response = await fetch(`/${this.gameRoot}/${entry.runtime2D.path}?t=${Date.now()}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const doc = await response.json();
      this._adoptDoc(doc); // 内部已重置 dirty / 撤销栈语义并全面板刷新
      this._toast(`已从磁盘刷新 ${this.doc.skeletonId}`);
    } catch (error) {
      this._toast(`刷新数据失败：${error.message}`, true);
    }
  }

  _onAssetSelect() {
    const value = this.el.assetSelect.value;
    if (this.dirty && !confirm('当前骨骼未保存，切换将丢失修改，确定？')) {
      this._refreshAssetSelect();
      return;
    }
    if (value.startsWith('tpl.')) {
      this.el.templateSelect.value = value; // 两处下拉联动
      this._onTemplateSelect();
    } else if (value) {
      this._loadDoc(value);
    } else {
      this._newDoc();
    }
  }

  /** 文档任何变更后的统一入口：重建运行时 + 刷新面板。 */
  _afterDocChange() {
    this.el.save.disabled = !this.doc; // 有文档即可保存（修复初始 disabled 死锁）
    this.runtime = parseSkeletonAsset(this.doc);
    if (this.currentClip && !this.runtime?.clips.has(this.currentClip)) {
      this.currentClip = this.runtime?.defaultClip || null;
    }
    this.previewTime = Math.max(0, Math.min(this.previewTime, this._clipDuration()));
    if (!this._sliceMode) this._fitView(); // 切件模式保持源图视图
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    this._refreshClipToolbar();
    this._renderTimeline();
    this._refreshAssetInfo(); // 保存按钮旁的资产信息条跟随文档（ID 改名/新建/加载同步刷新）
    // 绑骨会话：骨骼树变化后丢弃已不存在骨的关节，待拾取骨失效则清除
    if (this._bindState) {
      const boneIds = new Set((this.doc.bones || []).map(bone => bone.id));
      for (const key of Object.keys(this._bindState.joints || {})) {
        if (!boneIds.has(key)) delete this._bindState.joints[key];
      }
      if (this._bindState.pendingBone && !boneIds.has(this._bindState.pendingBone)) this._bindState.pendingBone = null;
      if (this._libTab === 'bind') this._renderBindLib();
    }
  }

  _markDirty() {
    this.dirty = true;
    this.el.dirty.style.display = '';
  }

  /* ---------------- 撤销 / 重做 ---------------- */

  /**
   * 推入当前 doc 快照（在交互开始/破坏性操作前调用；redo 栈清空）。
   * 委托给 SkeletonEditorHistory —— 采用「延迟提交」语义：本次调用只暂存快照，
   * 下次调用时才比对是否真的改动过文档，未改动则丢弃（空操作不占撤销步）。
   */
  _pushHistory() {
    this._history.push(this.doc);
  }

  /** 拖拽首次产生移动时才快照历史（纯点击不入撤销栈，撤销不再被无效点击塞满）。 */
  _ensureDragHistory() {
    if (!this._drag || this._drag.historyPushed) return;
    this._drag.historyPushed = true;
    this._pushHistory();
  }

  /**
   * 装配应用到所有动作（2026-12-18 用户裁定）：剪辑关键帧钉的是「绝对局部坐标」——
   * 装配态挪动骨骼静止姿态（rest）后，仍钉在旧坐标的键不会跟着走，动作关节脱节。
   * 本按钮把全部剪辑中「仍钉在旧装配基线」的键按 rest 差量整体平移（动作形状不变），
   * 并把基线推进到当前装配（存 meta.restBaseline，跨保存/撤销/重载一致）。
   * 判定口径（逐轨道）：存在距「新 rest」≤0.45 的 x/y 键 → 已按新装配重打，跳过该轨道；
   * 键缺 x/y（rot-only）时不平移位置（运行时自动跟随 rest），仅 rest rot 变化时平移 rot。
   * 首次点击无基线：只记录当前装配为基线，不改关键帧。
   */
  _applySetupToAllClips() {
    if (!this.doc || !Array.isArray(this.doc.bones)) return;
    const captureBaseline = () => Object.fromEntries(
      this.doc.bones.map(bone => [bone.id, { x: bone.x ?? 0, y: bone.y ?? 0, rot: bone.rot ?? 0 }])
    );
    const baseline = this.doc.meta?.restBaseline || null;
    if (!baseline || typeof baseline !== 'object') {
      this.doc.meta = this.doc.meta || {};
      this.doc.meta.restBaseline = captureBaseline();
      this._markDirty();
      this._toast('已记录当前装配为基线——之后挪动骨骼静止姿态，再点本按钮即可同步所有动作');
      return;
    }
    const changes = [];
    for (const bone of this.doc.bones) {
      const before = baseline[bone.id];
      if (!before) continue;
      const dx = (bone.x ?? 0) - (before.x ?? 0);
      const dy = (bone.y ?? 0) - (before.y ?? 0);
      const drot = (bone.rot ?? 0) - (before.rot ?? 0);
      if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(drot) < 1e-6) continue;
      changes.push({ boneId: bone.id, newX: bone.x ?? 0, newY: bone.y ?? 0, dx, dy, drot });
    }
    if (changes.length === 0) { this._toast('装配相对基线无变化，无需应用'); return; }
    this._pushHistory();
    const EPSILON = 0.45;
    let shiftedTracks = 0;
    let skippedTracks = 0;
    for (const change of changes) {
      for (const clip of this.doc.clips || []) {
        for (const track of clip.tracks || []) {
          if (track.bone !== change.boneId) continue;
          const keys = Array.isArray(track.keys) ? track.keys : [];
          const rekeyed = keys.some(key => key.x !== undefined && key.y !== undefined
            && Math.abs(key.x - change.newX) <= EPSILON
            && Math.abs(key.y - change.newY) <= EPSILON);
          if (rekeyed) { skippedTracks += 1; continue; }
          for (const key of keys) {
            if (key.x !== undefined) key.x += change.dx;
            if (key.y !== undefined) key.y += change.dy;
            if (change.drot !== 0 && key.rot !== undefined) key.rot += change.drot;
          }
          shiftedTracks += 1;
        }
      }
    }
    this.doc.meta = this.doc.meta || {};
    this.doc.meta.restBaseline = captureBaseline();
    this._markDirty();
    this._afterDocChange();
    this._toast(`装配已应用到全部动作：平移 ${shiftedTracks} 条轨道（跳过已重打 ${skippedTracks} 条），基线已更新——保存后写入资产`);
  }

  _restoreHistory(json) {
    this.doc = JSON.parse(json);
    if (this.selectedBone && !this._boneById(this.selectedBone)) {
      this.selectedBone = this.doc.bones?.[0]?.id || null;
    }
    if (this.selectedSlot && !this._slotById(this.selectedSlot)) this.selectedSlot = null;
    this.selectedKey = null;
    // 关键帧多选以「轨道内 index」记录，文档回滚后 index 指向的帧已改变——
    // 必须清空，否则撤销后按 Delete 会删掉错误的关键帧。
    this._multiSelectedKeys.clear();
    this.dirty = true;
    this.el.dirty.style.display = '';
    this._afterDocChange();
  }

  _undo() {
    // 先结算待提交快照：最后一次操作若真的改了文档，它也得能被撤销
    const snapshot = this._history.undo(this.doc);
    if (snapshot === null) { this._toast('没有可撤销的操作'); return; }
    this._restoreHistory(snapshot);
    this._toast('已撤销');
  }

  _redo() {
    const snapshot = this._history.redo(this.doc);
    if (snapshot === null) { this._toast('没有可重做的操作'); return; }
    this._restoreHistory(snapshot);
    this._toast('已重做');
  }

  /* ---------------- 编辑操作（对齐场景编辑器）：全选 / 复制 / 粘贴 / 抓手 ---------------- */

  /** 全选：所有未锁定未隐藏骨骼 + 可交互可见挂件槽位。 */
  _selectAll() {
    if (!this.doc) return;
    const bones = (this.doc.bones || [])
      .filter(bone => !this._isBoneLocked(bone.id) && !this._isBoneHidden(bone.id));
    this.selectedBones = new Set(bones.map(bone => bone.id));
    this._selectedBoneId = bones[0]?.id || null;
    const slots = (this.runtime?.slots || []).filter(slot => {
      const attachment = slot.attachment;
      if (!attachment || attachment.type === 'empty' || attachment.visible === false) return false;
      return !this._isSlotInteractiveLocked(slot.id, slot.bone) && !this._isSlotPreviewHidden(slot.id, slot.bone);
    });
    this.selectedSlots = new Set(slots.map(slot => slot.id));
    this._selectedSlotId = slots[0]?.id || null;
    this._rotPivot = null;
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    this._toast(`已全选 ${this.selectedBones.size} 根骨骼、${this.selectedSlots.size} 个挂件`);
  }

  /** 复制选中挂件槽位（深拷贝 attachment 与绑定信息到内部剪贴板）。 */
  _copySelection() {
    const slots = [...this.selectedSlots]
      .map(id => this._slotById(id))
      .filter(slot => slot?.attachment && slot.attachment.type !== 'empty');
    if (!slots.length) { this._toast('请先选中要复制的挂件', true); return; }
    this._clipboard = {
      kind: 'slots',
      items: slots.map(slot => ({
        id: slot.id,
        bone: slot.bone,
        z: slot.z ?? 0,
        attachment: structuredClone(slot.attachment)
      }))
    };
    this._toast(`已复制 ${slots.length} 个挂件（粘贴到当前选中骨骼）`);
  }

  /** 粘贴：挂件挂到当前选中骨骼（无选中则原骨骼），偏移 +6px 防重叠，槽位 ID 与 z 自动去重。 */
  _pasteSelection() {
    if (!this.doc || this._clipboard?.kind !== 'slots' || !this._clipboard.items.length) {
      this._toast('剪贴板没有可粘贴的挂件', true);
      return;
    }
    this._pushHistory();
    const bones = this.doc.bones || [];
    const slots = this.doc.slots || [];
    let maxZ = slots.reduce((z, slot) => Math.max(z, slot.z ?? 0), 0);
    const existing = new Set(slots.map(slot => slot.id));
    const targetBone = this.selectedBone || this._clipboard.items[0].bone;
    if (!bones.some(bone => bone.id === targetBone)) { this._toast('粘贴目标骨骼不存在', true); return; }
    let index = 1;
    for (const item of this._clipboard.items) {
      let newId = `${item.id}_copy${index > 1 ? index : ''}`;
      while (existing.has(newId)) newId = `${item.id}_copy${++index}`;
      existing.add(newId);
      const attachment = structuredClone(item.attachment);
      attachment.x = Math.round(((attachment.x || 0) + 6) * 10) / 10;
      attachment.y = Math.round(((attachment.y || 0) + 6) * 10) / 10;
      slots.push({
        id: newId,
        bone: targetBone,
        z: ++maxZ,
        attachment
      });
      index++;
    }
    this._markDirty();
    this.selectedSlots = new Set(slots.slice(-this._clipboard.items.length).map(slot => slot.id));
    this._selectedSlotId = slots[slots.length - 1]?.id || null;
    this._afterDocChange();
    this._toast(`已粘贴 ${this._clipboard.items.length} 个挂件到 ${SkeletonEditor._displayName(targetBone)}`);
  }

  /** 工具模式切换：select（默认，点选/拖动骨骼与挂件）与 pan（抓手平移）互斥，两按钮同步高亮。 */
  _setPanMode(active) {
    this._panMode = active === true;
    this._refreshToolButtons();
    this.el.canvas.style.cursor = this._panMode ? 'grab' : '';
    this._toast(this._panMode ? '抓手模式：左键拖动画布平移' : '选择模式：点选/拖动骨骼与挂件');
  }

  /** 选择/抓手按钮高亮同步（与场景编辑器工具组同款式）。 */
  _refreshToolButtons() {
    const selectButton = document.getElementById('se-select');
    const panButton = document.getElementById('se-pan');
    if (selectButton) {
      selectButton.style.background = this._panMode ? '' : '#2a4a3e';
      selectButton.style.borderColor = this._panMode ? '' : '#3fbf7f';
    }
    if (panButton) {
      panButton.style.background = this._panMode ? '#2a4a3e' : '';
      panButton.style.borderColor = this._panMode ? '#3fbf7f' : '';
    }
  }

  /** 切换「锁定选中」（会话态）：开启后画布左/右键不再换选，右键固定操作当前选中。 */
  _toggleSelectionLock() {
    if (!this._selectionLocked && !this.selectedSlot && !this.selectedBone) {
      this._toast('先在左侧选中一个部件或骨骼，再锁定选中', true);
      return;
    }
    this._setSelectionLocked(!this._selectionLocked);
    this._toast(this._selectionLocked
      ? '已锁定选中：画布左键/右键不再切换选中对象，画布右键固定操作当前选中（再点一次解除）'
      : '已解除锁定选中：画布恢复正常点选');
  }

  /** 设置锁定选中状态并同步按钮高亮（绿色=已锁定）。 */
  _setSelectionLocked(locked) {
    this._selectionLocked = locked === true;
    this._refreshSelectionLockButton();
  }

  /** 锁定选中按钮高亮（绿色）；按钮存在时才更新。 */
  _refreshSelectionLockButton() {
    const button = this.el?.lockSelection;
    if (!button) return;
    button.classList.toggle('active', this._selectionLocked);
  }

  /** 左侧列表/树点选其他对象时自动解除「锁定选中」（同对象保持锁定）。 */
  _releaseSelectionLockOnSelect(nextSlotId = null, nextBoneId = null) {
    if (!this._selectionLocked) return;
    const sameSlot = (nextSlotId || null) === (this.selectedSlot || null);
    const sameBone = (nextBoneId || null) === (this.selectedBone || null);
    if (sameSlot && sameBone) return;
    this._setSelectionLocked(false);
  }

  _toast(message, isError = false) {
    this.el.toast.textContent = message;
    this.el.toast.style.color = isError ? '#ff7a7a' : '#ffd479';
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this.el.toast.textContent = ''; }, 4000);
  }

  /* ---------------- 骨骼操作 ---------------- */

  _boneById(id) {
    return this.doc.bones.find(bone => bone.id === id) || null;
  }

  /** 骨骼（或其祖先）是否被隐藏预览：隐藏骨骼级联隐藏子孙骨骼上的附件。 */
  _isBoneHidden(boneId) {
    let cursor = boneId || null;
    while (cursor) {
      if (this._hiddenBones.has(cursor)) return true;
      cursor = this._boneById(cursor)?.parent || null;
    }
    return false;
  }

  /** 骨骼（或其祖先）是否被锁定：画布点选/拖拽跳过。 */
  _isBoneLocked(boneId) {
    let cursor = boneId || null;
    while (cursor) {
      if (this._lockedBones.has(cursor)) return true;
      cursor = this._boneById(cursor)?.parent || null;
    }
    return false;
  }

  /** 槽位预览是否被隐藏（槽位级隐藏 或 所属骨骼链被隐藏）。 */
  _isSlotPreviewHidden(slotId, boneId) {
    // 武器装备预览开关：手持武器（id 以 weapon 开头）+ 背挂武器（挂 back 骨骼）可整体隐藏，
    // 纯编辑器预览态，不写骨骼数据、不影响游戏实际显示（运行时由 mapper 按背包/装备驱动）
    if (this._hideWeaponSlots && (slotId.startsWith('weapon') || boneId === 'back')) return true;
    return this._hiddenSlots.has(slotId) || this._isBoneHidden(boneId);
  }

  /** 槽位是否被锁定不可点选（槽位级锁定 或 所属骨骼链被锁定）。 */
  _isSlotInteractiveLocked(slotId, boneId) {
    return this._lockedSlots.has(slotId) || this._isBoneLocked(boneId);
  }

  /** flat bones → 树节点数组 [{ bone, children }]，保持 bones 数组内的相对顺序。 */
  _buildBoneTree() {
    const nodes = new Map();
    const roots = [];
    for (const bone of this.doc.bones || []) nodes.set(bone.id, { bone, children: [] });
    for (const bone of this.doc.bones || []) {
      const node = nodes.get(bone.id);
      const parentNode = bone.parent ? nodes.get(bone.parent) : null;
      if (parentNode) parentNode.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  /** 骨骼有效状态：自身 + 祖先继承（树面板级联图标用）。 */
  _boneEffectiveState(boneId) {
    const selfHidden = this._hiddenBones.has(boneId);
    const selfLocked = this._lockedBones.has(boneId);
    let inheritedHiddenFrom = '';
    let inheritedLockedFrom = '';
    let cursor = this._boneById(boneId)?.parent || null;
    while (cursor) {
      if (!inheritedHiddenFrom && this._hiddenBones.has(cursor)) inheritedHiddenFrom = cursor;
      if (!inheritedLockedFrom && this._lockedBones.has(cursor)) inheritedLockedFrom = cursor;
      cursor = this._boneById(cursor)?.parent || null;
    }
    return {
      selfHidden, selfLocked,
      hidden: selfHidden || !!inheritedHiddenFrom,
      locked: selfLocked || !!inheritedLockedFrom,
      inheritedHiddenFrom, inheritedLockedFrom
    };
  }

  _addBone() {
    if (this._blockedInAnimate('新增骨骼属装配结构，')) return;
    this._pushHistory();
    const parent = this.selectedBone || this.doc.bones[0]?.id;
    if (!parent) { this._toast('请先选择父骨骼', true); return; }
    let index = 1;
    while (this._boneById(`bone_${index}`)) index += 1;
    const bone = { id: `bone_${index}`, parent, x: 0, y: -30, rot: 0, scaleX: 1, scaleY: 1, length: 24 };
    this.doc.bones.push(bone);
    this.selectedBone = bone.id;
    this._markDirty();
    this._afterDocChange();
  }

  _deleteBone() {
    const id = this.selectedBone;
    if (!id) return;
    if (this._blockedInAnimate('删除骨骼属装配结构，')) return;
    this._pushHistory();
    if (id === this.doc.bones[0]?.id) { this._toast('根骨骼不可删除', true); return; }
    // 子骨骼提升为被删骨骼的父；引用清理
    const bone = this._boneById(id);
    for (const other of this.doc.bones) {
      if (other.parent === id) other.parent = bone.parent;
    }
    for (const slot of this.doc.slots) {
      if (slot.bone === id) slot.bone = bone.parent;
    }
    for (const clip of this.doc.clips) {
      clip.tracks = (clip.tracks || []).filter(track => track.bone !== id);
    }
    this.doc.bones = this.doc.bones.filter(candidate => candidate.id !== id);
    this.selectedBone = bone.parent;
    this._markDirty();
    this._afterDocChange();
  }

  _renameBone(oldId, newId) {
    if (!newId || oldId === newId || this._boneById(newId)) return;
    const bone = this._boneById(oldId);
    if (!bone) return;
    bone.id = newId;
    for (const other of this.doc.bones) {
      if (other.parent === oldId) other.parent = newId;
    }
    for (const slot of this.doc.slots) {
      if (slot.bone === oldId) slot.bone = newId;
    }
    for (const clip of this.doc.clips) {
      for (const track of clip.tracks || []) {
        if (track.bone === oldId) track.bone = newId;
      }
    }
    if (this.selectedBone === oldId) this.selectedBone = newId;
    this._markDirty();
    this._afterDocChange();
  }

  /* ---------------- 槽位操作 ---------------- */

  _slotById(id) {
    return this.doc.slots.find(slot => slot.id === id) || null;
  }

  _addSlot() {
    if (this._blockedInAnimate('新增槽位属装配结构，')) return;
    this._pushHistory();
    const bone = this.selectedBone || this.doc.bones[0]?.id;
    if (!bone) { this._toast('请先选择骨骼', true); return; }
    let index = 1;
    while (this._slotById(`slot_${index}`)) index += 1;
    const slot = { id: `slot_${index}`, bone, z: this.doc.slots.length, attachment: { type: 'empty', x: 0, y: 0, rot: 0 } };
    this.doc.slots.push(slot);
    this.selectedSlot = slot.id;
    this.selectedBone = bone;
    this._markDirty();
    this._afterDocChange();
  }

  _deleteSlot() {
    if (!this.selectedSlot) return;
    if (this._blockedInAnimate('删除槽位属装配结构，')) return;
    this._pushHistory();
    const removed = this._slotById(this.selectedSlot);
    this.doc.slots = this.doc.slots.filter(slot => slot.id !== this.selectedSlot);
    // 引用完整性：清掉以该槽位为跟随者/目标的约束
    const pruned = pruneSlotConstraints(this.doc, this.selectedSlot);
    this.selectedSlot = null;
    this._markDirty();
    this._afterDocChange();
    if (removed) {
      this._toast(`已删除槽位 ${removed.id}（不保存即可恢复）${pruned > 0 ? `，同步清理 ${pruned} 条跟随约束` : ''}`);
    }
  }

  /* ---------------- 剪辑 / 轨道 / 关键帧 ---------------- */

  _clip() {
    return this.doc.clips?.find(clip => clip.name === this.currentClip) || null;
  }

  _clipDuration() {
    return this._clip()?.durationMs || 1000;
  }

  _selectClip(name) {
    this.currentClip = name;
    this.previewTime = 0;
    this.selectedKey = null;
    // 剪辑名带方向后缀（walk_down 等）→ 联动方向预览，美术所见 = 运行时所得
    const dir = this._directionFromClip(name);
    if (dir) this._setPreviewDirection(dir);
    this._refreshClipToolbar();
    this._renderTimeline();
  }

  _addClip() {
    this._pushHistory();
    // 命名约定 = 运行时动作×方向解析契约：动作为主键、方向为次键
    const name = prompt('剪辑名称（动作为主、方向为次：\n  多方向动作_形态，如 walk_down / walk_side / attack_side\n  单方向动作裸名，如 attack / death / climb_back）：');
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (this.doc.clips.some(clip => clip.name === trimmed)) { this._toast('剪辑名已存在', true); return; }
    this.doc.clips.push({ name: trimmed, durationMs: 1000, loop: true, tracks: [] });
    this.currentClip = trimmed;
    this.previewTime = 0;
    this._markDirty();
    this._afterDocChange();
  }

  _deleteClip() {
    if (!this.currentClip) return;
    this._pushHistory();
    if (this.doc.clips.length <= 1) { this._toast('至少保留一个剪辑', true); return; }
    this.doc.clips = this.doc.clips.filter(clip => clip.name !== this.currentClip);
    this.currentClip = this.doc.clips[0].name;
    this._markDirty();
    this._afterDocChange();
  }

  _setClipDuration() {
    this._pushHistory();
    const clip = this._clip();
    if (!clip) return;
    clip.durationMs = Math.max(50, Number(this.el.clipDuration.value) || 1000);
    for (const track of clip.tracks || []) {
      for (const key of track.keys || []) key.t = Math.min(key.t, clip.durationMs);
    }
    this.previewTime = Math.min(this.previewTime, clip.durationMs);
    this._markDirty();
    this._afterDocChange();
  }

  _setClipLoop() {
    const clip = this._clip();
    if (!clip) return;
    clip.loop = this.el.clipLoop.checked;
    this._markDirty();
  }

  _refreshClipToolbar() {
    const select = this.el.clipSelect;
    // 动作为主键、方向为次键：一级组=动作（剥离方向后缀），组内按方向顺序排列——
    // 策划一眼看清每个动作有哪些方向变体、缺哪个形态
    const clips = this.doc.clips || [];
    const groups = new Map();
    for (const clip of clips) {
      const action = stripFormSuffix(clip.name);
      if (!groups.has(action)) groups.set(action, []);
      groups.get(action).push(clip);
    }
    const dirOrder = ['down', 'up', 'side', 'SE', 'SW', 'NE', 'NW'];
    select.innerHTML = [...groups.entries()].map(([action, list]) => {
      list.sort((a, b) => {
        const da = this._directionFromClip(a.name);
        const db = this._directionFromClip(b.name);
        return (da ? dirOrder.indexOf(da) : -1) - (db ? dirOrder.indexOf(db) : -1);
      });
      const isDirectional = list.some(clip => this._directionFromClip(clip.name));
      const label = isDirectional ? SkeletonEditor._displayName(action) : `${SkeletonEditor._displayName(action)}（单方向）`;
      return `<optgroup label="${label}">`
        + list.map(clip => `<option value="${clip.name}">${SkeletonEditor._displayName(clip.name)}</option>`).join('')
        + '</optgroup>';
    }).join('');
    if (this.currentClip) select.value = this.currentClip;
    const clip = this._clip();
    this.el.clipDuration.value = clip?.durationMs ?? 1000;
    this.el.clipLoop.checked = clip?.loop !== false;
    // 动作覆盖条：当前动作的方向变体覆盖 + 回退链 + 实现标识
    this._renderActionCoverage('se-action-coverage', {
      has: name => clips.some(candidate => candidate.name === name),
      currentClipName: this.currentClip,
      implLabel: '骨骼剪辑'
    });
    // 轨道骨骼下拉：所有骨骼
    this.el.trackBoneSelect.innerHTML = (this.doc.bones || [])
      .map(bone => `<option value="${bone.id}">${SkeletonEditor._displayName(bone.id)}</option>`).join('');
    // 左侧剪辑列表：与下拉同一分组/同步口径（选择、增删、方向联动都经本方法刷新）
    this._renderClipList();
  }

  /**
   * 左侧剪辑列表（2026-12-18 用户裁定）：按动作分组的快捷选择菜单——免去逐次下拉。
   * 与底部剪辑 select 双向联动：点击列表项 = _selectClip（联动方向预览/时间轴/下拉）；
   * 下拉/方向联动/覆盖条点击切换剪辑时，经 _refreshClipToolbar 走到这里刷新高亮。
   * 内容签名变化（增删剪辑/换资产）才重建 DOM；其余只更新选中高亮（拖关键帧高频路径零重建）。
   */
  _renderClipList() {
    const container = document.getElementById('se-clip-list');
    if (!container || !this.doc) return;
    const clips = this.doc.clips || [];
    const escape = value => String(value)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
    const signature = clips.map(clip => clip.name).join('|');
    if (this._clipListSignature !== signature) {
      this._clipListSignature = signature;
      const groups = new Map();
      for (const clip of clips) {
        const action = stripFormSuffix(clip.name);
        if (!groups.has(action)) groups.set(action, []);
        groups.get(action).push(clip);
      }
      const dirOrder = ['down', 'up', 'side', 'SE', 'SW', 'NE', 'NW'];
      const html = [];
      for (const [action, list] of groups.entries()) {
        list.sort((a, b) => {
          const da = this._directionFromClip(a.name);
          const db = this._directionFromClip(b.name);
          return (da ? dirOrder.indexOf(da) : -1) - (db ? dirOrder.indexOf(db) : -1);
        });
        const isDirectional = list.some(clip => this._directionFromClip(clip.name));
        html.push(`<div class="se-clip-group">${escape(SkeletonEditor._displayName(action))}${isDirectional ? '' : '（单方向）'}</div>`);
        for (const clip of list) {
          html.push(`<div class="se-clip-item" data-clip="${escape(clip.name)}" title="${escape(clip.name)}">${escape(SkeletonEditor._displayName(clip.name))}</div>`);
        }
      }
      container.innerHTML = html.join('') || '<div class="se-empty">无剪辑</div>';
      container.querySelectorAll('.se-clip-item').forEach(item => {
        item.addEventListener('click', () => this._selectClip(item.dataset.clip));
      });
      const count = document.getElementById('se-clip-count');
      if (count) count.textContent = `${clips.length}`;
    }
    container.querySelectorAll('.se-clip-item').forEach(item => {
      item.classList.toggle('selected', item.dataset.clip === this.currentClip);
    });
  }

  /**
   * 动作×方向覆盖条：把「动作（主键）→ 方向（次键）→ 实现」的关系可视化。
   * 与运行时 AnimationActionResolver 同一语义（stripFormSuffix/SKELETON_DIAGONAL_FALLBACK）：
   *   - 亮绿徽章 = 该方向有实现（可点击直达该剪辑/帧表）
   *   - 灰徽章（SE→down）= 缺失但运行时按回退链命中目标形态
   *   - 暗红徽章 = 完全缺失且无回退目标
   *   - 仅裸剪辑（attack/death 这类单方向动作）= 「单方向」提示
   * @param {string} elId - 覆盖条容器 id（骨骼模式 se-action-coverage / 帧模式 se-fr-coverage）
   * @param {{has:(name:string)=>boolean, currentClipName:string, implLabel:string}} opts
   */
  _renderActionCoverage(elId, { has, currentClipName, implLabel }) {
    const bar = document.getElementById(elId);
    if (!bar) return;
    const base = stripFormSuffix(String(currentClipName || ''));
    if (!base || !this.doc) { bar.innerHTML = ''; return; }
    const FORMS = ['down', 'side', 'up', 'SE', 'SW', 'NE', 'NW'];
    // 斜向显示用箭头（↘↙↗↖），正面/侧面/背面保持文字
    const labelOf = form => SKELETON_DIRECTION_ARROWS[form] || form;
    const bare = has(base);
    const directionalForms = FORMS.filter(form => has(`${base}_${form}`));
    const ok = 'background:#2a4a3e;color:#9fe6b8;border:1px solid #3d6b52;';
    const fallback = 'background:#1a2238;color:#5a6a90;border:1px solid #26355c;';
    const missing = 'background:#2a1a1a;color:#a05a5a;border:1px solid #5a3232;';
    const pill = (text, style, clipName) => clipName
      ? `<span data-clip="${clipName}" style="cursor:pointer;border-radius:10px;padding:1px 8px;font-size:11px;${style}">${text}</span>`
      : `<span style="border-radius:10px;padding:1px 8px;font-size:11px;${style}">${text}</span>`;
    const badges = [];
    // 通用（裸动作）：单方向动作的载体；多方向动作缺失裸版时运行时不会用到，标灰即可
    badges.push(pill(directionalForms.length ? '通用' : '单方向', bare ? ok : fallback, bare ? base : null));
    for (const form of FORMS) {
      const name = `${base}_${form}`;
      if (has(name)) { badges.push(pill(labelOf(form), ok, name)); continue; }
      const fb = SKELETON_DIAGONAL_FALLBACK[form];
      if (fb && has(`${base}_${fb}`)) { badges.push(pill(`${labelOf(form)}→${labelOf(fb)}`, fallback, null)); continue; }
      if (!fb && bare) { badges.push(pill(`${labelOf(form)}→通用`, fallback, null)); continue; }
      badges.push(pill(labelOf(form), missing, null));
    }
    const hint = directionalForms.length
      ? `缺斜向形态时运行时自动回退（↘/↙→正面、↗/↖→背面）`
      : `单方向动作：方向由镜像（flipX）或帧表表达，无需按形态拆分`;
    bar.innerHTML = `<span style="color:#9aa5c0;font-size:11px;">动作 <b style="color:#ffd479;">${base}</b></span>`
      + badges.join('')
      + `<span style="color:#5a6a90;font-size:10px;">${hint}</span>`
      + `<span style="margin-left:auto;color:#5a6a90;font-size:11px;">实现：${implLabel}</span>`;
  }

  _addTrack() {
    this._pushHistory();
    const clip = this._clip();
    const boneId = this.el.trackBoneSelect.value;
    if (!clip || !boneId) return;
    if ((clip.tracks || []).some(track => track.bone === boneId)) { this._toast('该骨骼已有轨道', true); return; }
    clip.tracks = clip.tracks || [];
    const rest = this._boneById(boneId) || {};
    clip.tracks.push({
      bone: boneId,
      keys: [{ t: 0, x: rest.x ?? 0, y: rest.y ?? 0, rot: rest.rot ?? 0, scaleX: null, scaleY: null, ease: 'linear' }]
    });
    this._markDirty();
    this._afterDocChange();
  }

  _removeTrack() {
    this._pushHistory();
    const clip = this._clip();
    const boneId = this.selectedKey?.bone || this.el.trackBoneSelect.value;
    if (!clip || !boneId) return;
    clip.tracks = (clip.tracks || []).filter(track => track.bone !== boneId);
    if (this.selectedKey?.bone === boneId) this.selectedKey = null;
    this._markDirty();
    this._afterDocChange();
  }

  /** 在当前时间 upsert 选中骨骼的关键帧（记录当前采样姿态）。 */
  _keySelectedBone() {
    if (this._isSetupBindMode()) {
      this._toast('装配模式（绑定态）不打关键帧——切「🎬 动画」后按 K 打帧');
      return;
    }
    this._pushHistory();
    const clip = this._clip();
    const boneId = this.selectedBone;
    if (!clip || !boneId) { this._toast('请先选择骨骼', true); return; }
    let track = (clip.tracks || []).find(candidate => candidate.bone === boneId);
    if (!track) {
      clip.tracks = clip.tracks || [];
      track = { bone: boneId, keys: [] };
      clip.tracks.push(track);
    }
    const rest = this._boneById(boneId) || {};
    const sampled = this._sampledBoneLocal(boneId);
    const key = {
      t: Math.round(this.previewTime),
      x: sampled?.x ?? rest.x ?? 0,
      y: sampled?.y ?? rest.y ?? 0,
      rot: sampled?.rot ?? rest.rot ?? 0,
      scaleX: null, scaleY: null
      // ease 不在此处写死：新帧由 _upsertKey 继承前一段插值风格，
      // 已有帧保留自身 ease（否则按 K 会把预设的 easeInOut 抹成 linear）。
    };
    this._upsertKey(track, key);
    this._multiSelectedKeys.clear(); // 结构变化：多选 index 失效，清空
    this._markDirty();
    this._afterDocChange();
  }

  _upsertKey(track, key) {
    const sampled = this._sampledBoneLocal(track.bone) || {};
    upsertKey(track, key, sampled);
  }

  /**
   * 补循环尾帧：在剪辑结尾（t=durationMs）为所有已有轨道补一帧循环闭合帧，
   * 姿态=各自首帧（运行时 sampleField 在末帧贴结尾时 hold 末帧 → 回绕首帧无跳变）。
   * 支撑完整循环动作结构（静止→迈左→交叉→迈右→交叉），替代「尾段隐式回插首帧」
   * 只能做出半步循环的限制；已有结尾帧的轨道跳过（±5ms 容差，不覆盖美术已调姿态）。
   */
  _appendLoopTieKeys() {
    const clip = this._clip();
    if (!clip) { this._toast('无剪辑', true); return; }
    if (clip.loop === false) { this._toast('当前剪辑未开启循环，先勾选「循环」', true); return; }
    const tracks = clip.tracks || [];
    if (!tracks.length) { this._toast('当前剪辑无轨道，先打关键帧建轨道', true); return; }
    const duration = clip.durationMs;
    this._pushHistory();
    let added = 0;
    let skipped = 0;
    for (const track of tracks) {
      if (appendLoopTieKey(track, duration)) added++;
      else skipped++;
    }
    this._markDirty();
    this._afterDocChange();
    this._toast(added > 0
      ? `已补循环尾帧（t=${duration}ms，姿态=首帧）：新增 ${added} 轨，跳过 ${skipped} 轨（已有结尾帧）`
      : '所有轨道已有结尾帧，无需补');
  }

  _deleteSelectedKey() {
    // 多选：一次删除整组关键帧（按 index 降序删避免位移）
    if (this._multiSelectedKeys.size > 0) {
      this._pushHistory();
      const clip = this._clip();
      let removed = 0;
      for (const [boneId, indices] of this._multiSelectedKeys.entries()) {
        const track = clip?.tracks?.find(candidate => candidate.bone === boneId);
        if (!track) continue;
        const doomed = [...indices].sort((left, right) => right - left)
          .filter(index => index >= 0 && index < track.keys.length);
        for (const index of doomed) {
          track.keys.splice(index, 1);
          removed += 1;
        }
        // 注意：只删关键帧，不删轨道/骨骼/槽位——轨道保留，方便后续继续打帧
      }
      this._multiSelectedKeys.clear();
      this.selectedKey = null;
      if (removed > 0) {
        this._markDirty();
        this._afterDocChange();
        this._toast(`已删除 ${removed} 个关键帧`);
      }
      return;
    }
    if (!this.selectedKey) return;
    this._pushHistory();
    const clip = this._clip();
    const track = clip?.tracks?.find(candidate => candidate.bone === this.selectedKey.bone);
    if (!track) return;
    track.keys = track.keys.filter((key, index) => index !== this.selectedKey.index);
    this.selectedKey = null;
    this._markDirty();
    this._afterDocChange();
    this._toast('已删除 1 个关键帧');
  }

  /**
   * 复制当前选中的关键帧（单/多选）到播放头：以选中锚点帧为基准整体平移，
   * 保持组内相对时序；目标位置 ±5ms 内已有帧则按 upsert 语义合并。
   */
  _copySelectedKeysToPlayhead() {
    const clip = this._clip();
    const duration = clip?.durationMs || 0;
    // 多选整组：以 selectedKey 为锚点计算偏移
    if (this._multiSelectedKeys.size > 0) {
      const anchorTrack = clip?.tracks?.find(candidate => candidate.bone === this.selectedKey?.bone);
      const anchorKey = anchorTrack?.keys?.[this.selectedKey?.index];
      if (!anchorKey) { this._toast('未选中锚点关键帧', true); return; }
      const delta = Math.round(this.previewTime) - anchorKey.t;
      if (delta === 0) { this._toast('播放头位于锚点关键帧上，请先移动播放头再复制', true); return; }
      this._pushHistory();
      const copies = [];
      for (const [boneId, indices] of this._multiSelectedKeys.entries()) {
        const track = clip?.tracks?.find(candidate => candidate.bone === boneId);
        if (!track) continue;
        for (const index of indices) {
          const source = track.keys[index];
          if (!source) continue;
          copies.push({ track, key: { ...source, t: Math.max(0, Math.min(duration, source.t + delta)) } });
        }
      }
      for (const copy of copies) this._upsertKey(copy.track, copy.key);
      this._multiSelectedKeys.clear();
      this.selectedKey = null;
      this._markDirty();
      this._afterDocChange();
      this._toast(`已复制 ${copies.length} 个关键帧到播放头`);
      return;
    }
    if (!this.selectedKey) return;
    const track = clip?.tracks?.find(candidate => candidate.bone === this.selectedKey.bone);
    const source = track?.keys?.[this.selectedKey.index];
    if (!source) return;
    const targetT = Math.round(this.previewTime);
    if (Math.abs(targetT - source.t) <= 5) {
      this._toast('播放头位于源关键帧上，请先移动播放头再复制', true);
      return;
    }
    this._pushHistory();
    this._upsertKey(track, { ...source, t: Math.max(0, Math.min(duration, targetT)) });
    this._markDirty();
    this._afterDocChange();
    this._toast(`已复制关键帧到 t=${targetT}ms`);
  }

  /**
   * 复制当前选中的关键帧（单/多选）到关键帧剪贴板：记录帧数据 + 相对锚点的时间偏移，
   * 供「粘贴」跨骨骼/跨时间恢复（组内相对时序保持）。
   */
  _copySelectedKeysToClipboard() {
    const clip = this._clip();
    if (this._multiSelectedKeys.size > 0) {
      const anchorTrack = clip?.tracks?.find(candidate => candidate.bone === this.selectedKey?.bone);
      const anchorKey = anchorTrack?.keys?.[this.selectedKey?.index];
      if (!anchorKey) { this._toast('未选中锚点关键帧', true); return; }
      const frames = [];
      for (const [boneId, indices] of this._multiSelectedKeys.entries()) {
        const track = clip?.tracks?.find(candidate => candidate.bone === boneId);
        if (!track) continue;
        for (const index of indices) {
          const source = track.keys[index];
          if (!source) continue;
          const { t, ...keyData } = source;
          frames.push({ boneId, deltaT: Math.round(t - anchorKey.t), keyData });
        }
      }
      if (!frames.length) { this._toast('没有可复制的关键帧', true); return; }
      this._keyClipboard = { anchorT: anchorKey.t, frames };
      this._toast(`已复制 ${frames.length} 个关键帧`);
      return;
    }
    if (!this.selectedKey) return;
    const track = clip?.tracks?.find(candidate => candidate.bone === this.selectedKey.bone);
    const source = track?.keys?.[this.selectedKey.index];
    if (!source) return;
    const { t, ...keyData } = source;
    this._keyClipboard = { anchorT: t, frames: [{ boneId: this.selectedKey.bone, deltaT: 0, keyData }] };
    this._toast('已复制 1 个关键帧');
  }

  /**
   * 粘贴关键帧剪贴板：目标骨骼 = 当前选中骨骼（未选中回退剪贴板锚骨骼，与挂件粘贴同语义）；
   * 锚帧落在播放头，组内相对时序保持；±5ms 内已有帧按 upsert 语义合并。
   * 目标骨骼需已有动画轨道（与「复制到播放头」同约束）。
   */
  _pasteKeysFromClipboard() {
    const clip = this._clip();
    const board = this._keyClipboard;
    if (!board?.frames?.length) { this._toast('剪贴板为空，请先复制关键帧', true); return; }
    if (!clip) { this._toast('无剪辑', true); return; }
    const targetBone = this.selectedBone || board.frames[0].boneId;
    const track = (clip.tracks || []).find(candidate => candidate.bone === targetBone);
    if (!track) {
      this._toast(`${SkeletonEditor._displayName(targetBone)} 无动画轨道（先打一帧关键帧建轨道）`, true);
      return;
    }
    const duration = clip.durationMs || 0;
    this._pushHistory();
    const anchorT = Math.max(0, Math.min(duration, Math.round(this.previewTime)));
    for (const frame of board.frames) {
      this._upsertKey(track, { ...frame.keyData, t: Math.max(0, Math.min(duration, anchorT + frame.deltaT)) });
    }
    // 选中粘贴出的锚点帧（upsert 后 keys 已重排，按时间找回）
    const pastedIndex = track.keys.findIndex(candidate => Math.abs(candidate.t - anchorT) <= 5);
    this.selectedKey = pastedIndex >= 0 ? { bone: targetBone, index: pastedIndex } : null;
    this._multiSelectedKeys.clear();
    this._markDirty();
    this._afterDocChange();
    this._toast(`已粘贴 ${board.frames.length} 个关键帧到 ${SkeletonEditor._displayName(targetBone)}`);
  }

  /* ---------------- 预览采样 ---------------- */

  _currentClipRuntime() {
    // 装配模式（绑定态）预览的是静止姿态：没有帧/时间概念，采样也不读剪辑
    if (this._isSetupBindMode()) return null;
    return this.runtime?.clips.get(this.currentClip) || null;
  }

  _sampledBoneLocal(boneId) {
    if (!this.runtime) return null;
    const { local } = evaluateSkeletonPose(this.runtime, this._currentClipRuntime(), this.previewTime, this.previewDirection);
    return local.get(boneId) || null;
  }

  /** 指定方向形态下的骨骼世界变换（预览、方向独立骨骼静止覆盖与按方向换绑换算共用）。 */
  _boneWorldTransformsFor(formKey) {
    if (!this.runtime) return new Map();
    return evaluateSkeletonPose(this.runtime, this._currentClipRuntime(), this.previewTime, formKey).world;
  }

  _boneWorldTransforms() {
    return this._boneWorldTransformsFor(this.previewDirection);
  }

  /**
   * 写当前预览方向的「形态图」（换图 assetId + 绘制尺寸）。
   * 只写 directionOverrides（方向形态层），不动正面基准；置空即回到基准图。
   * @param {Object} slot - 槽位
   * @param {Object} patch - { assetId?, width?, height? }
   */
  _writeDirectionForm(slot, patch = {}) {
    const attachment = slot?.attachment;
    if (!attachment || this.previewDirection === 'down') return;
    if (!attachment.directionOffsets) attachment.directionOffsets = {};
    const key = this.previewDirection;
    let override = attachment.directionOffsets[key];
    if (!override) {
      override = { x: attachment.x ?? 0, y: attachment.y ?? 0, rot: attachment.rot ?? 0 };
      attachment.directionOffsets[key] = override;
    }
    if (patch.assetId !== undefined) {
      if (patch.assetId) {
        override.assetId = patch.assetId;
      } else {
        delete override.assetId;
        delete override.width;
        delete override.height;
      }
    }
    if (patch.width !== undefined) {
      if (patch.width > 0) override.width = patch.width;
      else delete override.width;
    }
    if (patch.height !== undefined) {
      if (patch.height > 0) override.height = patch.height;
      else delete override.height;
    }
  }

  /** 当前预览方向的附件有效偏移：down=顶层基准；其余方向读 directionOffsets 覆盖（缺字段回退顶层）。 */
  _effectiveAttachmentOffset(attachment) {
    const override = attachment && this.previewDirection !== 'down'
      ? attachment.directionOffsets?.[this.previewDirection] : null;
    return {
      x: override?.x ?? attachment?.x ?? 0,
      y: override?.y ?? attachment?.y ?? 0,
      rot: override?.rot ?? attachment?.rot ?? 0,
      // 方向换图（身体三态）：side/up 覆盖可声明 assetId/width/height，整体替换部件图
      assetId: override?.assetId ?? null,
      width: override?.width ?? null,
      height: override?.height ?? null
    };
  }

  /** 预览方向下的有效附件：方向覆盖声明了换图或绘制宽高时返回合并后的附件（对齐运行时渲染）。 */
  _effectiveAttachment(attachment) {
    if (!attachment) return attachment;
    const offset = this._effectiveAttachmentOffset(attachment);
    const hasAsset = !!offset?.assetId;
    const hasWidth = offset?.width > 0;
    const hasHeight = offset?.height > 0;
    if (!hasAsset && !hasWidth && !hasHeight) return attachment;
    return {
      ...attachment,
      ...(hasAsset ? { assetId: offset.assetId } : {}),
      ...(hasWidth ? { width: offset.width } : {}),
      ...(hasHeight ? { height: offset.height } : {})
    };
  }

  /** 写当前预览方向的附件偏移：down 写顶层基准；side/up 写覆盖（首次以顶层基准初始化，美术从当前位置微调）。 */
  _writeAttachmentOffset(slot, { x = null, y = null, rot = null } = {}) {
    const attachment = slot?.attachment;
    if (!attachment) return;
    // 绑定态守卫：附件偏移是全帧共享的绑定数据——动画模式一律不允许写本体，
    // 否则「在关键帧改图片位置 = 所有帧都变」。正常路径已在调用方分流为骨骼关键帧，此处兜底。
    if (this.editMode === 'animate') {
      this._hintAnimateAttachFollowsBone();
      return;
    }
    const round10 = value => Math.round(value * 10) / 10;
    if (this.previewDirection === 'down') {
      if (x !== null) attachment.x = round10(x);
      if (y !== null) attachment.y = round10(y);
      if (rot !== null) attachment.rot = round10(rot);
      return;
    }
    if (!attachment.directionOffsets) attachment.directionOffsets = {};
    let override = attachment.directionOffsets[this.previewDirection];
    if (!override) {
      override = { x: attachment.x ?? 0, y: attachment.y ?? 0, rot: attachment.rot ?? 0 };
      attachment.directionOffsets[this.previewDirection] = override;
    }
    if (x !== null) override.x = round10(x);
    if (y !== null) override.y = round10(y);
    if (rot !== null) override.rot = round10(rot);
  }

  /** 当前预览方向的骨骼静止局部值：down=顶层基准；其余方向读 bone.directionOffsets 覆盖（缺字段回退顶层）。 */
  _effectiveBoneRest(bone) {
    const override = bone && this.previewDirection !== 'down'
      ? bone.directionOffsets?.[this.previewDirection] : null;
    return {
      x: override?.x ?? bone?.x ?? 0,
      y: override?.y ?? bone?.y ?? 0,
      rot: override?.rot ?? bone?.rot ?? 0,
      scaleX: override?.scaleX ?? bone?.scaleX ?? 1,
      scaleY: override?.scaleY ?? bone?.scaleY ?? 1
    };
  }

  /**
   * 写当前预览方向的骨骼静止变换：down 写顶层基准；side/up 等写方向覆盖，
   * 首次以顶层基准快照初始化（与附件方向偏移同语义）——改侧面骨骼不会影响正面基准。
   */
  _writeBoneRest(bone, patch = {}) {
    if (!bone) return;
    const fields = ['x', 'y', 'rot', 'scaleX', 'scaleY'];
    if (this.previewDirection === 'down') {
      for (const field of fields) {
        if (patch[field] !== undefined) bone[field] = patch[field];
      }
      return;
    }
    if (!bone.directionOffsets) bone.directionOffsets = {};
    let override = bone.directionOffsets[this.previewDirection];
    if (!override) {
      override = {
        x: bone.x ?? 0,
        y: bone.y ?? 0,
        rot: bone.rot ?? 0,
        scaleX: bone.scaleX ?? 1,
        scaleY: bone.scaleY ?? 1
      };
      bone.directionOffsets[this.previewDirection] = override;
    }
    for (const field of fields) {
      if (patch[field] !== undefined) override[field] = patch[field];
    }
  }

  /**
   * 挂图锚点/偏移跟随模式的缩放系数（与运行时 SkeletonRenderer 同一口径）：
   *   follow='bone'    —— 挂图跟随骨骼变换（含缩放）
   *   follow='noScale' —— 挂图只跟随骨骼位置与旋转，不跟随缩放（缺省；拖骨骼缩放不让图片变形）
   * 锚点/偏移永远按「全额」骨骼缩放——形变强度（followMix）只作用于绘制尺寸（_followDrawScale），
   * 不影响位置，保证动画任何时刻图片锚点与装配态对齐一致（相邻部件不互相漂移）。
   * @param {string} [follow] - 槽位跟随模式
   * @param {Object} boneWorld - 骨骼世界变换
   * @returns {{sx:number, sy:number}}
   */
  _followScale(follow, boneWorld) {
    return followScale(follow, boneWorld);
  }

  /** 挂图绘制尺寸的缩放系数：锚点全额跟随骨骼（_followScale），绘制尺寸按形变强度 followMix 部分跟随。 */
  _followDrawScale(follow, boneWorld, mix = 1) {
    return followDrawScale(follow, boneWorld, mix);
  }

  /**
   * 附件锚点世界坐标（与运行时 SkeletonRenderer 完全一致）：
   * 骨骼世界变换（平移+旋转+缩放）后应用挂点偏移。
   * 编辑器画布预览/命中/拖拽必须都用本方法，否则骨骼带旋转时图与游戏内对不上。
   * @param {Object} boneWorld - 骨骼世界变换
   * @param {Object} attachment - 附件
   * @param {string} [follow] - 槽位跟随模式（noScale 时挂点偏移也不被骨骼缩放放大；形变强度不影响锚点）
   */
  _attachmentAnchorWorld(boneWorld, attachment, follow) {
    return this._anchorWorldForOffset(boneWorld, this._effectiveAttachmentOffset(attachment), follow);
  }

  /** 按显式挂点偏移求世界锚点（_attachmentAnchorWorld 的可复用内核，供方向洋葱皮 ghosts 使用）。 */
  _anchorWorldForOffset(boneWorld, offset, follow) {
    return anchorWorldForOffset(boneWorld, offset, follow);
  }

  /**
   * 脚底贴地：按静止姿态（rest pose，与当前剪辑/播放头无关）测量所有可见挂件内容的
   * 最低非透明像素，移动 root 骨骼使其落在地平面 y=0——确立「原点=水平中心+脚底」锚点。
   * 只写 root 的静止 y（装配层数据），剪辑关键帧不动；Ctrl+Z 可撤销。
   */
  _alignFeetToGround() {
    if (!this.runtime) return;
    if (this._blockedInAnimate('脚底贴地会改 root 骨骼静止 y，')) return;
    if (this.displayMode === 'bones') { this._toast('仅骨架模式无法测量脚底，先切到「图片+骨架」', true); return; }
    const rest = evaluateSkeletonPose(this.runtime, null, 0, this.previewDirection).world;
    let maxBottom = null;
    for (const slot of this.runtime.slots) {
      const attachment = slot.attachment;
      if (!attachment || attachment.type === 'empty' || attachment.visible === false) continue;
      if (this._isHeadSlotVisibleInPreview(slot.id) === false) continue;
      if (this._isSlotPreviewHidden(slot.id, slot.bone)) continue;
      const boneWorld = rest.get(slot.bone);
      if (!boneWorld) continue;
      const effAttachment = this._effectiveAttachment(attachment);
      const source = this._attachmentSource(effAttachment);
      if (!source) continue;
      const box = this._attachmentHitBox(effAttachment, source);
      if (!box || !(box.hw > 0)) continue;
      // 锚点按全额骨骼缩放（位置钉在骨骼上）；源像素→绘制像素比例按形变强度部分跟随
      const slotScale = this._followScale(slot.follow, boneWorld);
      const drawScale = this._followDrawScale(slot.follow, boneWorld, slot.followMix ?? 1);
      const drawW = effAttachment.width > 0 ? effAttachment.width : source.sw;
      const drawH = effAttachment.height > 0 ? effAttachment.height : source.sh;
      const ux = drawScale.sx * (source.sw > 0 ? drawW / source.sw : 1);
      const uy = drawScale.sy * (source.sh > 0 ? drawH / source.sh : 1);
      // 挂点（当前预览方向的有效偏移）经骨骼旋转缩放落到世界
      const effOffset = this._effectiveAttachmentOffset(attachment);
      const cosB = Math.cos(boneWorld.rad);
      const sinB = Math.sin(boneWorld.rad);
      const sxB = slotScale.sx;
      const syB = slotScale.sy;
      const ax = boneWorld.x + ((effOffset.x || 0) * cosB - (effOffset.y || 0) * sinB) * sxB;
      const ay = boneWorld.y + ((effOffset.x || 0) * sinB + (effOffset.y || 0) * cosB) * syB;
      // 内容盒四角经「附件旋转 ⊕ 绘制缩放」变换，取世界 y 最大者（附件带旋转时底边斜置）
      const rad = boneWorld.rad + (effOffset.rot || 0) * DEG2RAD;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      for (const [cx, cy] of [
        [box.ox - box.hw, box.oy - box.hh], [box.ox + box.hw, box.oy - box.hh],
        [box.ox - box.hw, box.oy + box.hh], [box.ox + box.hw, box.oy + box.hh]
      ]) {
        const lx = cx * ux;
        const ly = cy * uy;
        const wy = ay + lx * sin + ly * cos;
        if (maxBottom === null || wy > maxBottom) maxBottom = wy;
      }
    }
    if (maxBottom === null) { this._toast('没有可测量的可见挂件', true); return; }
    const root = this._boneById(this.doc.bones?.[0]?.id);
    if (!root) return;
    const delta = -maxBottom; // 最低点目标 y=0
    if (Math.abs(delta) < 0.05) { this._toast('脚底已贴地（y=0），无需调整'); return; }
    this._pushHistory();
    const rootY = this._effectiveBoneRest(root).y;
    this._writeBoneRest(root, { y: Math.round((rootY + delta) * 10) / 10 });
    this._markDirty();
    this._afterDocChange();
    this._toast(`已${delta > 0 ? '下' : '上'}移 root ${Math.abs(delta).toFixed(1)}px，脚底贴地（y=0）；Ctrl+Z 可撤销`);
  }

  /**
   * 方向偏移洋葱皮预览：预览非正面方向且挂件存在 directionOffsets 时，
   * 把其他方向的有效偏移位置以「低透明图像 + 方向色虚线盒 + 角标」画出
   * （正面=基准蓝 / 侧面=绿 / 背面=紫），便于跨方向对齐背挂武器等挂件。
   * 背面 ghost 与实绘同样应用 spearBack 水平翻转，保证与运行时表现一致。
   */
  _drawDirectionOffsetGhosts(ctx, slot, attachment, boneWorld, source, drawW, drawH) {
    if (this.previewDirection === 'down') return;
    if (this._hideDirGhosts) return; // 辅助线开关：隐藏正/侧/背幽灵虚线框
    // 只画选中部件的辅助线（2026-12-18 用户裁定）：全部挂件都画会在侧/背视图叠成一团，
    // 洋葱皮是跨方向对齐工具——对齐谁就看谁（多选时选中件都画）。
    if (!this.selectedSlots.has(slot.id)) return;
    const overrides = attachment.directionOffsets;
    if (!overrides) return;
    const GHOSTS = [
      { key: 'down', label: '正', color: 'rgba(126,200,255,0.9)' },
      { key: 'side', label: '侧', color: 'rgba(120,255,180,0.9)' },
      { key: 'up', label: '背', color: 'rgba(200,160,255,0.9)' }
    ];
    for (const ghost of GHOSTS) {
      if (ghost.key === this.previewDirection) continue;
      const offset = ghost.key === 'down'
        ? { x: attachment.x ?? 0, y: attachment.y ?? 0, rot: attachment.rot ?? 0 }
        : overrides[ghost.key];
      if (!offset) continue;
      const anchorWorld = this._anchorWorldForOffset(boneWorld, offset, slot.follow);
      const anchor = this._worldToScreen(anchorWorld.x, anchorWorld.y);
      const previewFlipX = slot.id === 'spearBack' && ghost.key === 'up';
      const flipX = (attachment.flipX === true) !== previewFlipX ? -1 : 1;
      ctx.save();
      ctx.translate(anchor.x, anchor.y);
      ctx.rotate(boneWorld.rad + (offset.rot || 0) * DEG2RAD);
      if (flipX < 0) ctx.scale(-1, 1);
      if (source.element) {
        ctx.globalAlpha = 0.22;
        ctx.drawImage(source.element, source.sx, source.sy, source.sw, source.sh,
          -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = ghost.color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(-drawW / 2 - 2, -drawH / 2 - 2, drawW + 4, drawH + 4);
      ctx.setLineDash([]);
      ctx.fillStyle = ghost.color;
      ctx.font = '10px sans-serif';
      ctx.fillText(ghost.label, -drawW / 2 - 2, -drawH / 2 - 6);
      ctx.restore();
    }
  }

  _togglePlay() {
    if (this._isSetupBindMode()) {
      this._toast('装配模式（绑定态）不播放动画——切「🎬 动画」后播放');
      return;
    }
    this.playing = !this.playing;
    if (this.playing) this._staticFrameIndex = null;
    const clip = this._clip();
    if (this.playing && clip && this.previewTime >= clip.durationMs) this.previewTime = 0;
    this._syncPlayButtons();
  }

  /**
   * 逐帧步进按钮：单击走一帧；按住 300ms 后连续逐帧播放（松开即停）。
   * 步进前先暂停自动播放（否则 previewTime 被播放循环覆盖）。
   * @param {HTMLButtonElement} button - 步进按钮
   * @param {number} direction - +1 向后（时间正方向）/ -1 向前
   */
  _bindFrameStepper(button, direction) {
    if (!button) return;
    const stepOnce = () => {
      if (this.playing) {
        this.playing = false;
        const playButton = document.getElementById('se-play');
        if (playButton) playButton.textContent = '▶ 播放';
      }
      const duration = this._clipDuration();
      const frameStep = duration / 12;
      this.previewTime = Math.max(0, Math.min(duration, this.previewTime + direction * frameStep));
      this._renderTimeline();
    };
    let repeatTimer = null;
    let repeatInterval = null;
    let longPressed = false;
    const stopRepeat = () => {
      if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = null; }
      if (repeatInterval) { clearInterval(repeatInterval); repeatInterval = null; }
    };
    button.addEventListener('click', () => {
      if (!longPressed) stepOnce();
      longPressed = false;
      stopRepeat();
    });
    button.addEventListener('pointerdown', () => {
      longPressed = false;
      stopRepeat();
      repeatTimer = setTimeout(() => {
        longPressed = true;
        repeatInterval = setInterval(stepOnce, 90);
      }, 300);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(type => button.addEventListener(type, stopRepeat));
    window.addEventListener('blur', stopRepeat);
  }

  /* ---------------- 键盘 ---------------- */

  _onKeyDown(event) {
    // 输入框内不拦截
    if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'SELECT' || event.target.tagName === 'TEXTAREA')) return;
    const hasKeySelection = this.selectedKey != null || this._multiSelectedKeys.size > 0;
    const hasSelection = this.selectedBones.size > 0 || this.selectedSlots.size > 0 || hasKeySelection;
    if (!hasSelection && event.key !== 'Escape') return;

    switch (event.key) {
      case 'Escape':
        this._clearSelection();
        this.selectedKey = null;
        this._multiSelectedKeys.clear();
        this._drag = null;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
        this._renderTimeline();
        event.preventDefault();
        break;
      case 'Delete':
      case 'Backspace':
        // 关键帧优先：选中了关键帧（单/多选）时，Delete 只删关键帧，不动骨骼/槽位
        if (this.selectedKey || this._multiSelectedKeys.size > 0) {
          this._deleteSelectedKey();
          event.preventDefault();
          break;
        }
        this._pushHistory();
        // 多选删除：先删槽位再删骨骼
        for (const id of [...this.selectedSlots]) {
          this.doc.slots = (this.doc.slots || []).filter(slot => slot.id !== id);
        }
        const bonesToDel = [...this.selectedBones].filter(id => id !== this.doc.bones?.[0]?.id);
        for (const boneId of bonesToDel) {
          const bone = this._boneById(boneId);
          if (!bone) continue;
          for (const other of this.doc.bones) {
            if (other.parent === boneId) other.parent = bone.parent;
          }
          for (const slot of this.doc.slots) {
            if (slot.bone === boneId) slot.bone = bone.parent;
          }
          for (const clip of this.doc.clips) {
            clip.tracks = (clip.tracks || []).filter(track => track.bone !== boneId);
          }
        }
        this.doc.bones = this.doc.bones.filter(candidate => !bonesToDel.includes(candidate.id));
        this.selectedSlots.clear();
        for (const id of bonesToDel) this.selectedBones.delete(id);
        this._selectedSlotId = [...this.selectedSlots].at(-1) || null;
        this._selectedBoneId = [...this.selectedBones].at(-1) || null;
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
        this._renderTimeline();
        event.preventDefault();
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        const step = (event.shiftKey ? 10 : 1) / this.view.scale; // 屏幕像素 → 世界单位
        const dx = (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0);
        const dy = (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0);
        this._nudgeSelection(dx, dy);
        event.preventDefault();
        break;
      }
      default:
        break;
    }
  }

  /** 方向键微移：多选骨骼+槽位整体位移（装配模式直接改 rest；动画模式打关键帧）。 */
  _nudgeSelection(dx, dy) {
    this._pushHistory();
    const clip = this._clip();
    // 骨骼微移（装配模式：改静止姿态，绑定挂图随骨骼一起移动）
    const setupMoves = this.editMode === 'setup' ? [] : null;
    for (const boneId of this.selectedBones) {
      if (this._isBoneLocked(boneId)) continue;
      const bone = this._boneById(boneId);
      if (!bone) continue;
      const parent = this._parentWorldTransform(this._boneWorldTransforms(), bone);
      const cos = Math.cos(-parent.rad);
      const sin = Math.sin(-parent.rad);
      const localDx = (dx * cos - dy * sin) / (parent.sx || 1);
      const localDy = (dx * sin + dy * cos) / (parent.sy || 1);
      if (this.editMode === 'setup') {
        setupMoves.push({ bone, localDx, localDy });
      } else {
        const sampled = this._sampledBoneLocal(boneId) || bone;
        this._ensureTrackAndKey(boneId, clip, { x: sampled.x + localDx, y: sampled.y + localDy });
      }
    }
    if (setupMoves?.length) {
      for (const move of setupMoves) {
        const current = this._effectiveBoneRest(move.bone);
        this._writeBoneRest(move.bone, {
          x: Math.round((current.x + move.localDx) * 10) / 10,
          y: Math.round((current.y + move.localDy) * 10) / 10
        });
      }
      this._markDirty();
      this.runtime = parseSkeletonAsset(this.doc);
    }
    // 槽位微移：装配 = 写绑定偏移本体；动画 = 转为其骨骼位移关键帧（图片跟随骨骼）
    for (const slotId of this.selectedSlots) {
      const slot = this._slotById(slotId);
      if (!slot || this._isSlotInteractiveLocked(slot.id, slot.bone)) continue;
      if (this.editMode === 'animate') {
        const clip = this._clip();
        if (!clip) { this._hintAnimateNeedsClip(); continue; }
        this._animateSlotsAsBoneMove(slot, [], dx, dy, clip);
        continue;
      }
      const boneWorld = this._boneWorldTransforms().get(slot.bone);
      this._applyAttachMove(slot, boneWorld, this._effectiveAttachmentOffset(slot.attachment), dx, dy);
      this._markDirty();
    }
    this.runtime = parseSkeletonAsset(this.doc);
    this._renderInspector();
    this._renderTimeline();
  }

  /* ---------------- 画布 ---------------- */

  _fitView() {
    const canvas = this.el.canvas;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const meta = this.doc?.meta || { width: 100, height: 160 };
    const scale = Math.min((rect.width - 80) / meta.width, (rect.height - 80) / meta.height, 4);
    this.view.scale = Math.max(0.1, scale);
    this.view.ox = rect.width / 2;
    this.view.oy = (rect.height + meta.height * this.view.scale) / 2;
    this._sizeCanvas();
  }

  _sizeCanvas() {
    const canvas = this.el.canvas;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
  }

  _worldToScreen(x, y) {
    // 镜像预览：沿角色中轴（世界 x=0）水平翻转——模拟游戏里 sprite.flipX 左向渲染，
    // 调背挂武器/装备位置时所见即背面/左向所得；手柄与命中测试共用换算自动跟随
    const mx = this._mirrorPreview ? -x : x;
    return { x: this.view.ox + mx * this.view.scale, y: this.view.oy + y * this.view.scale };
  }

  _screenToWorld(x, y) {
    const sign = this._mirrorPreview ? -1 : 1;
    return { x: (sign * (x - this.view.ox)) / this.view.scale, y: (y - this.view.oy) / this.view.scale };
  }

  _imageElement(assetId) {
    const item = this.imageCatalog.get(assetId);
    if (!item) return null;
    if (item.element) return item.element.complete && item.element.naturalWidth > 0 ? item.element : null;
    const element = new Image();
    element.src = item.url;
    element.onload = () => { this.imageCatalog.get(assetId).width = element.naturalWidth; this.imageCatalog.get(assetId).height = element.naturalHeight; };
    item.element = element;
    return null;
  }

  _draw() {
    const ctx = this.el.canvas.getContext('2d');
    this._sizeCanvas();
    ctx.save();
    ctx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
    const rect = this.el.canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    // 切件模式：源图视图（不画骨骼/附件）
    if (this._sliceMode) {
      this._drawSliceMode(ctx, { x: 0, y: 0 });
      ctx.restore();
      return;
    }

    const meta = this.doc?.meta || { width: 100, height: 160 };
    const topLeft = this._worldToScreen(-meta.width / 2, -meta.height);
    // 设计盒
    ctx.strokeStyle = 'rgba(90,106,144,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(topLeft.x, topLeft.y, meta.width * this.view.scale, meta.height * this.view.scale);
    // 地面线 + 原点
    const origin = this._worldToScreen(0, 0);
    ctx.strokeStyle = 'rgba(76,175,80,0.7)';
    ctx.beginPath();
    ctx.moveTo(topLeft.x, origin.y);
    ctx.lineTo(topLeft.x + meta.width * this.view.scale, origin.y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,90,90,0.9)';
    ctx.beginPath();
    ctx.moveTo(origin.x - 6, origin.y);
    ctx.lineTo(origin.x + 6, origin.y);
    ctx.moveTo(origin.x, origin.y - 6);
    ctx.lineTo(origin.x, origin.y + 6);
    ctx.stroke();
    // 原点/地平面标注：确立「原点=水平中心+脚底、绿线=地平面 y=0」的可读性
    ctx.font = '10px sans-serif';
    ctx.fillStyle = 'rgba(255,90,90,0.85)';
    ctx.fillText('原点·脚底 (0,0)', origin.x + 9, origin.y + 12);
    ctx.fillStyle = 'rgba(76,175,80,0.85)';
    ctx.fillText('地平面 y=0', topLeft.x + 4, origin.y - 4);

    // 绑骨参考层：仅绑骨标签页绘制（半透明源图 + 关节标记），对其它模式的绘制流程零影响
    if (this._libTab === 'bind') this._drawBindReference(ctx);

    if (!this.runtime) { ctx.restore(); return; }
    const world = this._boneWorldTransforms();

    // transform 约束（挂件跟随挂件）：先算各槽位的锚点修正量，绘制时叠加
    const constraintFixes = this._computeConstraintFixes(world);
    // 槽位附件预览（z 顺序；隐藏/锁定的槽位不画；attachment.visible=false 不画——对齐运行时三方向切换语义）
    // 仅骨架模式（displayMode='bones'）：隐藏全部挂件，便于调骨骼动作
    // 绘制顺序按当前预览形态 + 当前剪辑的 z 序（clip.slotZ / directionOffsets[form].z
    // 覆盖时与运行时 SkeletonRenderer.getSlotOrder 同口径——编辑器所见=实机所得）
    const previewSlots = this.runtime.getSlotOrder
      ? this.runtime.getSlotOrder(this.previewDirection, this.currentClip)
      : this.runtime.slots;
    for (const slot of previewSlots) {
      if (this.displayMode === 'bones') break;
      const attachment = slot.attachment;
      if (!attachment || attachment.type === 'empty') continue;
      // 方向预览：三态头部槽位按 previewDirection 覆盖可见性（不覆写 JSON，对齐运行时 HEAD_SLOTS）
      const headVisible = this._isHeadSlotVisibleInPreview(slot.id);
      if (headVisible === false) continue;
      if (headVisible !== true && attachment.visible === false) continue;
      if (this._isSlotPreviewHidden(slot.id, slot.bone)) continue;
      const boneWorld = world.get(slot.bone);
      if (!boneWorld) continue;
      // 方向换图（身体三态）：side/up 预览用 offset.assetId 的部件图（对齐运行时渲染）
      const effAttachment = this._effectiveAttachment(attachment);
      const source = this._attachmentSource(effAttachment);
      if (!source) continue;
      const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, slot.follow);
      // transform 约束修正：跟随者的锚点被拉向目标锚点（位置 + 朝向）
      const fix = constraintFixes.get(slot.id);
      const anchor = this._worldToScreen(
        anchorWorld.x + (fix?.dx || 0),
        anchorWorld.y + (fix?.dy || 0)
      );
      // 绘制尺寸：跟随骨骼缩放按形变强度部分跟随（锚点另按全额缩放，见 _attachmentAnchorWorld）
      const slotScale = this._followDrawScale(slot.follow, boneWorld, slot.followMix ?? 1);
      const drawW = (effAttachment.width > 0 ? effAttachment.width : source.sw) * slotScale.sx * this.view.scale;
      const drawH = (effAttachment.height > 0 ? effAttachment.height : source.sh) * slotScale.sy * this.view.scale;
      ctx.save();
      ctx.translate(anchor.x, anchor.y);
      // 旋转用有效偏移 rot（side/up 方向覆盖），与运行时 SkeletonRenderer 的 directionOverride.rot 一致
      ctx.rotate(boneWorld.rad + (this._effectiveAttachmentOffset(attachment).rot || 0) * DEG2RAD + (fix?.dAngle || 0));
      // 背面预览：spearBack 槽位水平翻转（对齐运行时 PlayerSkeletonStateMapper 的 flipX 规则）
      const previewFlipX = slot.id === 'spearBack' && this.previewDirection === 'up';
      const flipX = (attachment.flipX === true) !== previewFlipX ? -1 : 1; // 数据翻转 ⊕ 预览翻转
      if (flipX < 0) ctx.scale(-1, 1);
      if (source.element) {
        ctx.drawImage(source.element, source.sx, source.sy, source.sw, source.sh,
          -drawW / 2, -drawH / 2, drawW, drawH);
      } else {
        ctx.fillStyle = 'rgba(126,200,255,0.25)';
        ctx.fillRect(-drawW / 2, -drawH / 2, drawW, drawH);
      }
      ctx.restore();
      // 方向偏移洋葱皮：其他方向的挂件偏移位置（虚线盒 + 低透明图）
      this._drawDirectionOffsetGhosts(ctx, slot, attachment, boneWorld, source, drawW, drawH);
    }

    // 骨骼骨形（Spine/火柴人式）：骨条画向子骨骼原点（叶子骨骼沿身体方向），首尾相接
    // 仅图片模式（displayMode='images'）：只画选中骨骼的细骨形（保持可见所选），其余隐藏
    for (const bone of this.doc.bones || []) {
      const boneWorld = world.get(bone.id);
      if (!boneWorld) continue;
      const isSelectedBone = this.selectedBones.has(bone.id);
      if (this.displayMode === 'images' && !isSelectedBone) continue;
      const tip = this._boneTip(bone, world);
      if (!tip) continue;
      const start = this._worldToScreen(boneWorld.x, boneWorld.y);
      const end = this._worldToScreen(tip.x, tip.y);
      const selected = isSelectedBone;
      const locked = this._isBoneLocked(bone.id);
      const hidden = this._isBoneHidden(bone.id);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lenPx = Math.hypot(dx, dy);
      if (lenPx > 2) {
        const ux = dx / lenPx;
        const uy = dy / lenPx;
        const nx = -uy;
        const ny = ux;
        const w0 = selected ? 4.5 : 3.5;
        const w1 = 0.6;
        ctx.beginPath();
        ctx.moveTo(start.x + nx * w0, start.y + ny * w0);
        ctx.lineTo(end.x + nx * w1, end.y + ny * w1);
        ctx.lineTo(end.x - nx * w1, end.y - ny * w1);
        ctx.lineTo(start.x - nx * w0, start.y - ny * w0);
        ctx.closePath();
        ctx.fillStyle = selected
          ? 'rgba(255,96,60,0.95)'
          : (hidden ? 'rgba(160,170,200,0.3)' : (locked ? 'rgba(200,160,255,0.75)' : 'rgba(214,224,248,0.9)'));
        ctx.fill();
      }
      // 起点关节环
      ctx.strokeStyle = selected ? '#ff603c' : (locked ? 'rgba(200,160,255,0.9)' : 'rgba(226,234,252,0.95)');
      ctx.lineWidth = selected ? 2.5 : 1.8;
      ctx.beginPath();
      ctx.arc(start.x, start.y, selected ? 6 : 5, 0, Math.PI * 2);
      ctx.stroke();
      // 末端小点
      ctx.fillStyle = selected ? '#ff603c' : 'rgba(226,234,252,0.85)';
      ctx.beginPath();
      ctx.arc(end.x, end.y, selected ? 3 : 2.5, 0, Math.PI * 2);
      ctx.fill();
      // 选中骨骼：长度柄（沿骨骼自身方向的黄点）——拖它只改骨条长度，挂图零变形
      if (selected) {
        const handle = this._boneLengthHandle(bone, world);
        if (handle) {
          ctx.strokeStyle = 'rgba(255,212,121,0.6)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(handle.x, handle.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#ffd479';
          ctx.beginPath();
          ctx.arc(handle.x, handle.y, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#1a1f36';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }

    // IK 工具 gizmo（目标点 + 链高亮）
    this._drawIkGizmo(ctx, world);

    // transform 约束 gizmo（跟随者 → 目标虚线；端点为约束修正后的最终锚点）
    this._drawConstraintGizmos(ctx, world, constraintFixes);

    // 仅骨架模式：骨骼名标注（骨条中点），方便按名字找骨调动
    if (this.displayMode === 'bones') {
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const bone of this.doc.bones || []) {
        const boneWorld = world.get(bone.id);
        if (!boneWorld) continue;
        const tip = this._boneTip(bone, world);
        if (!tip) continue;
        const start = this._worldToScreen(boneWorld.x, boneWorld.y);
        const end = this._worldToScreen(tip.x, tip.y);
        const selected = this.selectedBones.has(bone.id);
        ctx.fillStyle = selected ? '#ffd479' : 'rgba(154,165,192,0.95)';
        ctx.fillText(SkeletonEditor._displayName(bone.id), (start.x + end.x) / 2, (start.y + end.y) / 2 - 9);
      }
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    // 绑定关系常显虚线：每张已挂图的「骨骼原点 → 挂图中心」淡蓝虚线（绑定关系的可视化，
    // 绑定/解绑后立即反映；选中槽位的高亮线在下方块中叠加更亮版本）
    if (this.displayMode !== 'bones') {
      for (const runtimeSlot of this.runtime?.slots || []) {
        const attachment = runtimeSlot?.attachment;
        if (!attachment || attachment.type === 'empty') continue;
        const boneWorld = world.get(runtimeSlot.bone);
        if (!boneWorld || this._isSlotPreviewHidden(runtimeSlot.id, runtimeSlot.bone)) continue;
        const effectiveOffset = this._effectiveAttachmentOffset(attachment);
        if (Math.abs(effectiveOffset.x) + Math.abs(effectiveOffset.y) <= 0.5) continue; // 挂点在骨骼原点上无线可画
        const source = this._attachmentSource(attachment);
        if (!source) continue;
        const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, runtimeSlot.follow);
        const anchor = this._worldToScreen(anchorWorld.x, anchorWorld.y);
        const boneAnchor = this._worldToScreen(boneWorld.x, boneWorld.y);
        ctx.strokeStyle = this.selectedSlots.has(runtimeSlot.id)
          ? 'rgba(255,212,121,0.75)'
          : 'rgba(126,200,255,0.3)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(boneAnchor.x, boneAnchor.y);
        ctx.lineTo(anchor.x, anchor.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 多选槽位附件高亮：描边盒 + 骨骼原点→附件中心偏移连线（Spine 式挂点可视化）
    // 仅骨架模式下挂件不可见，高亮一并跳过
    if (this.displayMode !== 'bones') for (const slotId of this.selectedSlots) {
      const runtimeSlot = this.runtime?.slots.find(candidate => candidate.id === slotId);
      const attachment = runtimeSlot?.attachment;
      const boneWorld = runtimeSlot ? world.get(runtimeSlot.bone) : null;
      if (attachment && attachment.type !== 'empty' && boneWorld
        && !this._isSlotPreviewHidden(runtimeSlot.id, runtimeSlot.bone)) {
        const source = this._attachmentSource(attachment);
        if (source) {
          const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, runtimeSlot.follow);
          const anchor = this._worldToScreen(anchorWorld.x, anchorWorld.y);
          const highlightScale = this._followDrawScale(runtimeSlot.follow, boneWorld, runtimeSlot.followMix ?? 1);
          const drawW = (attachment.width > 0 ? attachment.width : source.sw) * highlightScale.sx * this.view.scale;
          const drawH = (attachment.height > 0 ? attachment.height : source.sh) * highlightScale.sy * this.view.scale;
          const angle = boneWorld.rad + this._effectiveAttachmentOffset(attachment).rot * DEG2RAD;
          ctx.save();
          ctx.translate(anchor.x, anchor.y);
          ctx.rotate(angle);
          ctx.strokeStyle = slotId === this.selectedSlot ? '#ffd479' : 'rgba(255,212,121,0.55)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(-drawW / 2 - 2, -drawH / 2 - 2, drawW + 4, drawH + 4);
          ctx.restore();
          // 偏移连线：骨骼原点 → 绑定点（未偏移时不画线，避免与骨骼点重叠干扰）
          const boneAnchor = this._worldToScreen(boneWorld.x, boneWorld.y);
          const effectiveOffset = this._effectiveAttachmentOffset(attachment);
          if (Math.abs(effectiveOffset.x) + Math.abs(effectiveOffset.y) > 0.5) {
            ctx.strokeStyle = 'rgba(255,212,121,0.75)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(boneAnchor.x, boneAnchor.y);
            ctx.lineTo(anchor.x, anchor.y);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          // 绑定点标记（黄菱形 = 图片与骨骼的连接点，拖动图片即调整它；常显）
          ctx.save();
          ctx.translate(anchor.x, anchor.y);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = slotId === this.selectedSlot ? '#ffd479' : 'rgba(255,212,121,0.55)';
          ctx.fillRect(-3.5, -3.5, 7, 7);
          ctx.strokeStyle = '#0d1226';
          ctx.lineWidth = 1;
          ctx.strokeRect(-3.5, -3.5, 7, 7);
          ctx.restore();
        }
      }
    }

    // 选中对象统一变换盒：虚线外框 + 8 方框手柄（4 角 + 4 边中点）+ 旋转圆心高亮 + 悬停角旋转箭头
    // 手势：按住小方框=缩放；点击小方框（不拖）=设为旋转圆心；按住角手柄外圈=绕圆心旋转
    const selBox = this._selectedObjectBox(world);
    if (selBox) {
      ctx.strokeStyle = '#7ec8ff';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 4]);
      ctx.save();
      ctx.translate(selBox.cx, selBox.cy);
      ctx.rotate(selBox.angle);
      ctx.strokeRect(-selBox.w / 2, -selBox.h / 2, selBox.w, selBox.h);
      ctx.restore();
      ctx.setLineDash([]);
      for (const handle of selBox.handles) {
        const isPivot = this._rotPivot?.targetId === selBox.id && this._rotPivot?.handleKey === handle.key;
        ctx.fillStyle = isPivot ? '#ffd479' : '#0d1226';
        ctx.fillRect(handle.x - 4, handle.y - 4, 8, 8);
        ctx.strokeStyle = isPivot ? '#ff9c3c' : '#7ec8ff';
        ctx.strokeRect(handle.x - 4, handle.y - 4, 8, 8);
      }
      // 悬停角手柄：外侧显示圆形旋转箭头（按住即绕圆心旋转）
      if (this._hoverRotCorner) {
        const corner = selBox.handles.find(handle => handle.key === this._hoverRotCorner.key) || this._hoverRotCorner;
        const dirX = corner.x - selBox.cx;
        const dirY = corner.y - selBox.cy;
        const dirLen = Math.hypot(dirX, dirY) || 1;
        const ax = corner.x + (dirX / dirLen) * 20;
        const ay = corner.y + (dirY / dirLen) * 20;
        ctx.strokeStyle = '#ffd479';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ax, ay, 7, 0.5 * Math.PI, 2.15 * Math.PI);
        ctx.stroke();
        const endX = ax + Math.cos(2.15 * Math.PI) * 7;
        const endY = ay + Math.sin(2.15 * Math.PI) * 7;
        ctx.fillStyle = '#ffd479';
        ctx.beginPath();
        ctx.moveTo(endX + 4, endY - 1);
        ctx.lineTo(endX - 2, endY - 4);
        ctx.lineTo(endX - 1, endY + 3);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 骨骼长度调整预览：沿骨骼自身方向的长度线 + 数值标注
    if (this._drag?.kind === 'tip-length') {
      const bone = this._boneById(this._drag.boneId);
      const boneWorld = world.get(this._drag.boneId);
      if (bone && boneWorld) {
        const origin = this._worldToScreen(boneWorld.x, boneWorld.y);
        const tipWorld = this._boneLengthTipWorld(bone, boneWorld);
        const tipPoint = this._worldToScreen(tipWorld.x, tipWorld.y);
        ctx.strokeStyle = '#ffd479';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(tipPoint.x, tipPoint.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffd479';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(`长度 ${bone.length}`, tipPoint.x + 10, tipPoint.y - 8);
      }
    }

    // 拖放换绑目标高亮：附件拖拽悬停在骨骼原点附近时提示「松手换绑」
    if (this._drag?.kind === 'attach-move' && this._drag.rebindTarget) {
      const targetWorld = world.get(this._drag.rebindTarget);
      if (targetWorld) {
        const anchor = this._worldToScreen(targetWorld.x, targetWorld.y);
        ctx.strokeStyle = '#ffd479';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffd479';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(`松手换绑 → ${this._drag.rebindTarget}`, anchor.x + 18, anchor.y - 10);
      }
    }

    // 虚线绑定模式：虚线一端连鼠标、另一端连最近骨骼原点（64px 内吸附高亮圈），左键点击即绑定
    if (this._bindPending && this._bindPending.mx != null) {
      const hoverBoneId = this._bindPending.hoverBoneId
        || this._pickBoneOrigin(this._bindPending.mx, this._bindPending.my, this._boneWorldTransforms(), 64);
      const boneWorld = hoverBoneId ? this._boneWorldTransforms().get(hoverBoneId) : null;
      const origin = boneWorld ? this._worldToScreen(boneWorld.x, boneWorld.y) : null;
      ctx.save();
      if (origin) {
        const snapped = this._bindPending.hoverBoneId != null
          && this._pickBoneOrigin(this._bindPending.mx, this._bindPending.my, this._boneWorldTransforms(), 64) === this._bindPending.hoverBoneId;
        // 虚线：骨骼原点 ↔ 鼠标（吸附半径内亮蓝 = 可松手，外围暗蓝 = 仍指向最近骨骼）
        ctx.strokeStyle = snapped ? 'rgba(126,200,255,0.95)' : 'rgba(126,200,255,0.5)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(this._bindPending.mx, this._bindPending.my);
        ctx.stroke();
        ctx.setLineDash([]);
        // 指向骨骼的高亮圈
        ctx.strokeStyle = snapped ? 'rgba(126,200,255,1)' : 'rgba(126,200,255,0.6)';
        ctx.lineWidth = snapped ? 2 : 1.5;
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, snapped ? 14 : 10, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 待绑定图片 ghost 跟随鼠标（半透明，所见即所得）
      const entry = this.imageCatalog.get(this._bindPending.assetId);
      if (entry?.element) {
        const scale = this.view.scale;
        const drawW = (entry.width || entry.element.naturalWidth || 64) * scale;
        const drawH = (entry.height || entry.element.naturalHeight || 64) * scale;
        ctx.globalAlpha = 0.55;
        ctx.drawImage(entry.element, this._bindPending.mx - drawW / 2, this._bindPending.my - drawH / 2, drawW, drawH);
      }
      ctx.restore();
    }

    // 拖拽组合预览：库条目拖入画布时 ghost 跟随鼠标，吸附骨骼高亮 + 挂点连线
    if (this._libDrag && this._libDrag.mx != null) {
      const entry = this.imageCatalog.get(this._libDrag.assetId);
      if (entry?.element) {
        const scale = this.view.scale;
        const drawW = (entry.width || entry.element.naturalWidth || 64) * scale;
        const drawH = (entry.height || entry.element.naturalHeight || 64) * scale;
        ctx.save();
        ctx.globalAlpha = 0.6;
        ctx.drawImage(entry.element, this._libDrag.mx - drawW / 2, this._libDrag.my - drawH / 2, drawW, drawH);
        ctx.globalAlpha = 1;
        if (this._libDrag.hoverBone) {
          const boneWorld = this._boneWorldTransforms().get(this._libDrag.hoverBone);
          if (boneWorld) {
            const origin = this._worldToScreen(boneWorld.x, boneWorld.y);
            ctx.strokeStyle = 'rgba(126,200,255,0.9)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(origin.x, origin.y);
            ctx.lineTo(this._libDrag.mx, this._libDrag.my);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(origin.x, origin.y, 10, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // 框选矩形（marquee）
    if (this._drag?.kind === 'marquee') {
      const x = Math.min(this._drag.startX, this._drag.currentX);
      const y = Math.min(this._drag.startY, this._drag.currentY);
      const w = Math.abs(this._drag.currentX - this._drag.startX);
      const h = Math.abs(this._drag.currentY - this._drag.startY);
      ctx.fillStyle = 'rgba(76,175,80,0.12)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#4CAF50';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  _attachmentSource(attachment) {
    const assetId = attachment.assetId || attachment.spriteSheet;
    if (!assetId || !this.imageCatalog.has(assetId)) return null;
    const element = this._imageElement(assetId);
    const item = this.imageCatalog.get(assetId);
    if (attachment.type === 'image') {
      const sw = element ? element.naturalWidth : (item.width || 64);
      const sh = element ? element.naturalHeight : (item.height || 64);
      return { element, sx: 0, sy: 0, sw, sh };
    }
    if (attachment.type === 'slice') {
      return { element, sx: attachment.sx, sy: attachment.sy, sw: attachment.sw, sh: attachment.sh };
    }
    if (attachment.type === 'sequence') {
      // 整帧模式（meta.clipFrames）：按当前剪辑 + 预览方向取帧表——编辑器与运行时共用同一事实源
      const clipFrames = this.runtime?.meta?.clipFrames || this.doc?.meta?.clipFrames || null;
      const clipEntry = clipFrames && this.currentClip ? clipFrames[this.currentClip] : null;
      if (clipEntry?.dirs) {
        const dirKey = this._lpcDirectionKey(this.previewDirection);
        const dirFrames = clipEntry.dirs[dirKey] || clipEntry.dirs.down || clipEntry.dirs.up;
        if (Array.isArray(dirFrames) && dirFrames.length > 0) {
          const slotFrame = this._sequenceFrameIndex(attachment);
          const rect = dirFrames[slotFrame % dirFrames.length];
          if (rect) return { element, sx: rect.sx, sy: rect.sy, sw: rect.sw, sh: rect.sh };
        }
      }
      let frames = attachment.frames || [];
      if (frames.length === 0) {
        // 运行时由状态映射器按方向行计算帧表：编辑器用 Manifest 网格兜底显示
        frames = this._fallbackSequenceFrames(assetId, item);
        if (frames.length === 0) return null;
      }
      const slotFrame = this._sequenceFrameIndex(attachment);
      const rect = frames[slotFrame % frames.length];
      return { element, sx: rect.sx, sy: rect.sy, sw: rect.sw, sh: rect.sh };
    }
    return null;
  }

  /** 编辑器 7 形态预览方向 → 整帧素材的 4 方向（side 不分左右，取 left）。 */
  _lpcDirectionKey(direction) {
    if (direction === 'up' || direction === 'NE' || direction === 'NW') return 'up';
    if (direction === 'side') return 'left';
    return 'down';
  }

  /** sequence 帧表为空时的显示兜底：Manifest grid 首格 → 整图。 */
  _fallbackSequenceFrames(assetId, item) {
    const grid = item?.entry?.grid;
    const element = this._imageElement(assetId);
    const naturalWidth = element?.naturalWidth || item?.width || 0;
    const naturalHeight = element?.naturalHeight || item?.height || 0;
    if (!naturalWidth || !naturalHeight) return [];
    if (grid?.columns > 0 && grid?.rows > 0) {
      const cellWidth = naturalWidth / grid.columns;
      const cellHeight = naturalHeight / grid.rows;
      return [{ sx: 0, sy: 0, sw: cellWidth, sh: cellHeight }];
    }
    return [{ sx: 0, sy: 0, sw: naturalWidth, sh: naturalHeight }];
  }

  // 序列帧预览帧游标：预览播放时按 fps 推进（编辑器内独立于运行时状态）
  _sequenceFrameIndex(attachment) {
    if (!this.playing) return this._staticFrameIndex ?? 0;
    const fps = this._framesClipFps() || (attachment.fps > 0 ? attachment.fps : 8);
    return Math.floor(this._previewClock / (1000 / fps));
  }

  /* ---------------- 序列帧面板（帧模式资产） ---------------- */

  /** 当前剪辑的帧表 fps（meta.clipFrames 权威，优先于槽位默认值）。 */
  _framesClipFps() {
    const clipFrames = this.doc?.meta?.clipFrames || this.runtime?.meta?.clipFrames || null;
    const entry = clipFrames && this.currentClip ? clipFrames[this.currentClip] : null;
    return Number(entry?.fps) > 0 ? Number(entry.fps) : null;
  }

  /** 切换底部时间线视图：skeletal=骨骼轨道时间线 | frames=序列帧面板。 */
  _setAnimMode(mode) {
    if (mode === 'frames' && this._isSetupBindMode()) {
      this._toast('装配模式（绑定态）只有「骨骼 ↔ 图片」绑定关系，没有帧——切「🎬 动画」后再看帧');
      mode = 'skeletal';
    }
    this.animMode = mode === 'frames' ? 'frames' : 'skeletal';
    const frames = this.animMode === 'frames';
    const skeletal = document.getElementById('se-skeletal-panel');
    const framesPanel = document.getElementById('se-frames-panel');
    if (skeletal) skeletal.style.display = frames ? 'none' : '';
    if (framesPanel) framesPanel.style.display = frames ? '' : 'none';
    const select = document.getElementById('se-anim-mode');
    if (select) select.value = this.animMode;
    if (this.playing && frames) this._staticFrameIndex = null;
    if (frames) this._renderFramesPanel();
  }

  /** 渲染序列帧面板：剪辑/方向下拉、fps、信息行与帧条。 */
  _renderFramesPanel() {
    const clipFrames = this.doc?.meta?.clipFrames || this.runtime?.meta?.clipFrames || null;
    const names = clipFrames ? Object.keys(clipFrames) : [];
    const clipSelect = document.getElementById('se-fr-clip');
    const dirSelect = document.getElementById('se-fr-dir');
    const fpsInput = document.getElementById('se-fr-fps');
    const info = document.getElementById('se-fr-info');
    const strip = document.getElementById('se-fr-strip');
    if (!clipSelect || !strip) return;
    if (names.length === 0) {
      clipSelect.innerHTML = '<option value="">（无序列帧数据）</option>';
      dirSelect.innerHTML = '';
      const emptyBar = document.getElementById('se-fr-coverage');
      if (emptyBar) emptyBar.innerHTML = '';
      document.getElementById('se-fr-slot')?.replaceChildren(new Option('（无序列帧挂点）', ''));
      document.getElementById('se-fr-frame-asset')?.replaceChildren(new Option('（未设置）', ''));
      const emptyPath = document.getElementById('se-fr-frame-path');
      if (emptyPath) emptyPath.value = '';
      if (info) info.textContent = '该资产没有 meta.clipFrames 帧表';
      strip.innerHTML = '<span style="color:#5a6a90;font-size:12px;">导入整帧素材后此处显示帧条</span>';
      return;
    }
    if (!this.currentClip || !names.includes(this.currentClip)) this.currentClip = names[0];
    // 剪辑下拉按动作分组（动作为主键、方向为次键——与骨骼模式同语义）
    const groups = new Map();
    for (const name of names) {
      const action = stripFormSuffix(name);
      if (!groups.has(action)) groups.set(action, []);
      groups.get(action).push(name);
    }
    clipSelect.innerHTML = [...groups.entries()].map(([action, list]) => {
      const isDirectional = list.some(name => name !== action);
      const label = isDirectional ? SkeletonEditor._displayName(action) : `${SkeletonEditor._displayName(action)}（单方向）`;
      return `<optgroup label="${label}">`
        + list.map(name => `<option value="${name}" ${name === this.currentClip ? 'selected' : ''}>${name}</option>`).join('')
        + '</optgroup>';
    }).join('');
    const entry = clipFrames[this.currentClip] || null;
    const dirKeys = entry?.dirs ? Object.keys(entry.dirs) : [];
    if (!this._frDir || !dirKeys.includes(this._frDir)) {
      const preferred = this._lpcDirectionKey(this.previewDirection);
      this._frDir = dirKeys.includes(preferred) ? preferred : (dirKeys[0] || '');
    }
    dirSelect.innerHTML = dirKeys
      .map(key => `<option value="${key}" ${key === this._frDir ? 'selected' : ''}>${SKELETON_DIRECTION_ARROWS[key] || key}</option>`)
      .join('');
    // 挂点快速切换：列出所有序列帧挂点，选中即聚焦属性面板/画布——
    // 不同挂点的序列帧无需在左侧列表里逐个翻找
    const seqSlots = (this.doc?.slots || []).filter(candidate => candidate.attachment?.type === 'sequence');
    const slotSelect = document.getElementById('se-fr-slot');
    if (slotSelect) {
      slotSelect.innerHTML = seqSlots.length
        ? seqSlots.map(candidate =>
          `<option value="${candidate.id}" ${candidate.id === this.selectedSlot ? 'selected' : ''}>${SkeletonEditor._displayName(candidate.id)}（${candidate.attachment.frames?.length || 0}帧）</option>`
        ).join('')
        : '<option value="">（无序列帧挂点）</option>';
    }
    // 帧图（meta.frameAssetId）：路径可见可改——下拉选已登记图 / 路径输入按路径匹配
    const firstSeqAssetId = seqSlots[0]?.attachment?.assetId || null;
    const effectiveFrameAssetId = this.doc?.meta?.frameAssetId
      || this.runtime?.meta?.frameAssetId || firstSeqAssetId || '';
    const frameAssetSelect = document.getElementById('se-fr-frame-asset');
    if (frameAssetSelect) {
      frameAssetSelect.innerHTML = '<option value="">（未设置）</option>'
        + [...this.imageCatalog.keys()].map(id =>
          `<option value="${id}" ${id === effectiveFrameAssetId ? 'selected' : ''}>${SkeletonEditor._displayName(id)}</option>`
        ).join('');
    }
    const framePathInput = document.getElementById('se-fr-frame-path');
    if (framePathInput) {
      framePathInput.value = effectiveFrameAssetId
        ? (this.imageCatalog.get(effectiveFrameAssetId)?.entry?.sourceFile || '') : '';
    }
    // 动作覆盖条：帧表实现下每个动作的方向帧表覆盖（dirs 键即方向）
    this._renderActionCoverage('se-fr-coverage', {
      has: name => Object.keys(clipFrames[name]?.dirs || {}).length > 0,
      currentClipName: this.currentClip,
      implLabel: '整帧帧表（meta.clipFrames）'
    });
    const dirFrames = entry?.dirs?.[this._frDir] || [];
    const fps = Number(entry?.fps) > 0 ? Number(entry.fps) : 8;
    if (document.activeElement !== fpsInput) fpsInput.value = fps;
    if (info) {
      info.textContent = `${dirFrames.length} 帧 · ${dirFrames[0] ? `${dirFrames[0].sw}×${dirFrames[0].sh}` : '-'} · 循环 ${Math.round(dirFrames.length / fps * 1000)}ms`;
    }
    this._renderFramesStrip(dirFrames, fps);
  }

  /** 渲染帧条（按签名缓存重建）：每帧一个缩略格，点击定格查看。 */
  _renderFramesStrip(dirFrames, fps) {
    const strip = document.getElementById('se-fr-strip');
    if (!strip) return;
    const key = `${this.currentClip}|${this._frDir}|${dirFrames.length}|${fps}`;
    if (this._framesStripKey === key && this._framesStrip) {
      this._updateFramesStripHighlight();
      return;
    }
    const assetId = this.doc?.meta?.frameAssetId || this.runtime?.meta?.frameAssetId
      || this.doc?.slots?.find(slot => slot.attachment?.type === 'sequence')?.attachment?.assetId || null;
    // 帧图元素可能仍在异步加载（_imageElement 首次创建时返回 null）：延迟重试，
    // 就绪前不消耗重建签名，避免同签名重入被缓存短路
    const element = assetId ? this._imageElement(assetId) : null;
    if (!element) {
      if (!this._framesStripRetry) {
        this._framesStripRetry = setTimeout(() => {
          this._framesStripRetry = null;
          if (this.animMode === 'frames') this._renderFramesPanel();
        }, 300);
      }
      return;
    }
    if (this._framesStripRetry) { clearTimeout(this._framesStripRetry); this._framesStripRetry = null; }
    this._framesStripKey = key;
    strip.innerHTML = '';
    this._framesStrip = [];
    const thumbH = 72;
    dirFrames.forEach((rect, index) => {
      const thumbW = Math.max(24, Math.round((rect.sw / Math.max(1, rect.sh)) * thumbH));
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;';
      const canvas = document.createElement('canvas');
      canvas.width = thumbW;
      canvas.height = thumbH;
      canvas.style.cssText = 'background:#0d1226;border:1px solid #26355c;border-radius:4px;';
      canvas.getContext('2d').drawImage(element, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, thumbW, thumbH);
      const label = document.createElement('span');
      label.style.cssText = 'font-size:10px;color:#5a6a90;';
      label.textContent = `#${index}`;
      wrap.appendChild(canvas);
      wrap.appendChild(label);
      wrap.title = `#${index} · sx=${rect.sx} sy=${rect.sy} ${rect.sw}×${rect.sh}`;
      wrap.addEventListener('click', () => {
        this._staticFrameIndex = index;
        if (this.playing) this._togglePlay();
        this._updateFramesStripHighlight();
      });
      strip.appendChild(wrap);
      this._framesStrip.push(wrap);
    });
    this._updateFramesStripHighlight();
  }

  /** 帧条高亮当前帧：播放时跟随时钟，暂停时跟随点选的定格帧。 */
  _updateFramesStripHighlight() {
    if (!this._framesStrip || this._framesStrip.length === 0) return;
    const fps = this._framesClipFps() || 8;
    const total = this._framesStrip.length;
    const index = this.playing
      ? Math.floor(this._previewClock / (1000 / fps)) % Math.max(1, total)
      : (this._staticFrameIndex != null ? Math.min(this._staticFrameIndex, total - 1) : -1);
    this._framesStrip.forEach((wrap, i) => {
      const on = i === index;
      const canvas = wrap.firstChild;
      if (canvas) {
        canvas.style.borderColor = on ? '#4CAF50' : '#26355c';
        canvas.style.outline = on ? '2px solid #4CAF50' : 'none';
      }
    });
  }

  /** 修改当前剪辑的帧表 fps（写入 meta.clipFrames，保存后游戏生效）。 */
  _setFramesClipFps(value) {
    const entry = this.doc?.meta?.clipFrames?.[this.currentClip];
    if (!entry || !(value > 0)) return;
    this._pushHistory();
    entry.fps = Math.max(1, Math.round(value));
    this._markDirty();
    this._staticFrameIndex = null;
    this._renderFramesPanel();
  }

  /** 播放按钮文案同步（骨骼时间线与序列帧面板共用播放态）。 */
  _syncPlayButtons() {
    const text = this.playing ? '⏸ 暂停' : '▶ 播放';
    for (const id of ['se-play', 'se-fr-play']) {
      const button = document.getElementById(id);
      if (button) button.textContent = text;
    }
  }

  /* ---------------- IK 工具（摆姿势 → 烘焙 FK） ---------------- */

  /** 从指定骨骼向上取 chainLength 根组成 IK 链（返回根→末顺序）。 */
  _ikChainForBone(boneId, chainLength) {
    return buildIkChain(this.doc?.bones, boneId, chainLength);
  }

  /** 启用 IK 工具：链 + 目标点（缺省目标取末骨正前方）。 */
  _enableIkTool(options = {}) {
    const boneId = options.boneId || this.selectedBone;
    if (!boneId) { this._toast('先选中一根骨骼', true); return; }
    const chain = Array.isArray(options.chain) && options.chain.length
      ? options.chain.slice()
      : this._ikChainForBone(boneId, options.chainLength ?? 2);
    const type = options.type === 'twoBone' && chain.length >= 2 ? 'twoBone' : 'aim';
    this._ikTool = {
      boneId,
      type,
      chain,
      target: options.target ? { ...options.target } : this._ikDefaultTarget(chain),
      mix: options.mix === undefined ? 1 : Math.max(0, Math.min(1, Number(options.mix) || 0)),
      offsetAngle: Number(options.offsetAngle) || 0
    };
    this._renderInspector();
  }

  /** 关闭 IK 工具（不影响已烘焙进 FK 的数据）。 */
  _disableIkTool() {
    this._ikTool = null;
    this._renderInspector();
  }

  /** IK 目标点默认位置：末骨沿自身朝向前方 30px。 */
  _ikDefaultTarget(chain) {
    const lastId = chain[chain.length - 1];
    const boneWorld = this._boneWorldTransforms().get(lastId);
    return defaultIkTarget(boneWorld, 30);
  }

  /** IK 目标点的屏幕坐标。 */
  _ikTargetScreen() {
    if (!this._ikTool) return null;
    return this._worldToScreen(this._ikTool.target.x, this._ikTool.target.y);
  }

  /**
   * 求解 IK 并写回 FK（烘焙）：
   * 装配模式 → 改静止姿态 rot；动画模式 → 打 rot 关键帧。
   * FK 基准与写回层一致（装配用静止姿态、动画用剪辑采样），保证所见即所得。
   */
  _solveIkAndBake() {
    const tool = this._ikTool;
    if (!tool || !this.runtime) return;
    const clip = this._clip();
    if (this.editMode === 'animate' && !clip) { this._hintAnimateNeedsClip(); return; }
    const useRest = this.editMode === 'setup';
    const { local, world } = evaluateSkeletonPose(this.runtime, useRest ? null : clip, this.previewTime, this.previewDirection);
    const solved = applyIkConstraints(this.runtime, local, world, [{
      type: tool.type,
      bones: tool.chain,
      target: tool.target,
      mix: tool.mix,
      offsetAngle: tool.offsetAngle
    }]);
    if (solved === local) return;
    const rotations = collectIkRotations(solved, tool.chain, boneId => (useRest
      ? (this._effectiveBoneRest(this._boneById(boneId)).rot ?? 0)
      : (this._sampledBoneLocal(boneId)?.rot ?? 0)));
    if (!rotations.size) return;
    for (const [boneId, rot] of rotations) {
      if (useRest) {
        const bone = this._boneById(boneId);
        if (!bone) continue;
        this._writeBoneRest(bone, { rot });
      } else {
        this._ensureTrackAndKey(boneId, clip, { rot });
      }
    }
    this.runtime = parseSkeletonAsset(this.doc);
    this._markDirty();
  }

  /**
   * 算「有附件槽位」的锚点原位（约束求解前的基准），供约束修正与 gizmo 共用。
   * 与运行时渲染器同一口径：锚点 = 骨骼世界变换 + 附件偏移。
   * @param {Map} world - 骨骼世界变换
   * @returns {Map<string, {x:number, y:number, angle:number}>}
   */
  _constraintSlotAnchors(world) {
    const origins = new Map();
    for (const slot of this.runtime?.slots || []) {
      const attachment = slot.attachment;
      if (!attachment || attachment.type === 'empty') continue;
      const boneWorld = world.get(slot.bone);
      if (!boneWorld) continue;
      const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, slot.follow);
      const angle = boneWorld.rad + (this._effectiveAttachmentOffset(attachment).rot || 0) * DEG2RAD;
      origins.set(slot.id, { x: anchorWorld.x, y: anchorWorld.y, angle });
    }
    return origins;
  }

  /**
   * 算 transform 约束（挂件跟随挂件）对各槽位锚点的修正量。
   * 复用运行时同一求解内核（SkeletonConstraint.applyTransformConstraints），
   * 这里返回「相对原锚点的差值」供绘制时叠加。
   * @param {Map} world - 骨骼世界变换
   * @returns {Map<string, {dx:number, dy:number, dAngle:number}>}
   */
  _computeConstraintFixes(world) {
    const fixes = new Map();
    const constraints = this.runtime?.constraints || [];
    if (!constraints.length) return fixes;
    const origins = this._constraintSlotAnchors(world);
    const list = [];
    for (const slot of this.runtime?.slots || []) {
      const origin = origins.get(slot.id);
      if (!origin) continue;
      list.push({ slot, x: origin.x, y: origin.y, angle: origin.angle });
    }
    applyTransformConstraints(list, constraints);
    for (const entry of list) {
      const origin = origins.get(entry.slot.id);
      if (!origin) continue;
      fixes.set(entry.slot.id, {
        dx: entry.x - origin.x,
        dy: entry.y - origin.y,
        dAngle: entry.angle - origin.angle
      });
    }
    return fixes;
  }

  /**
   * 画布绘制 transform 约束 gizmo：跟随者锚点 → 目标锚点的虚线 + 目标端标记。
   * 端点用「约束修正后」的最终锚点（与挂件实际绘制位置一致）；跟随者或目标被选中时高亮。
   * @param {CanvasRenderingContext2D} ctx
   * @param {Map} world - 骨骼世界变换
   * @param {Map<string, {dx:number, dy:number}>} constraintFixes - 约束修正量
   */
  _drawConstraintGizmos(ctx, world, constraintFixes) {
    if (this.displayMode === 'bones') return; // 骨架模式挂件隐藏，约束 gizmo 一并跳过
    const constraints = this.runtime?.constraints || [];
    if (!constraints.length) return;
    const origins = this._constraintSlotAnchors(world);
    const fixOf = slotId => {
      const fix = constraintFixes.get(slotId);
      const origin = origins.get(slotId);
      return origin ? { x: origin.x + (fix?.dx || 0), y: origin.y + (fix?.dy || 0) } : null;
    };
    for (const constraint of constraints) {
      const follower = fixOf(constraint.slot);
      const target = fixOf(constraint.target);
      if (!follower || !target) continue;
      const from = this._worldToScreen(follower.x, follower.y);
      const to = this._worldToScreen(target.x, target.y);
      const active = this.selectedSlot === constraint.slot || this.selectedSlot === constraint.target;
      ctx.strokeStyle = active ? 'rgba(126,200,255,0.95)' : 'rgba(126,200,255,0.4)';
      ctx.lineWidth = active ? 2 : 1.2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // 目标端标记：小圆环（约束作用点），跟随端画实心点
      ctx.beginPath();
      ctx.arc(to.x, to.y, active ? 6 : 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = active ? '#7ec8ff' : 'rgba(126,200,255,0.55)';
      ctx.beginPath();
      ctx.arc(from.x, from.y, 3, 0, Math.PI * 2);
      ctx.fill();
      if (active) {
        ctx.font = '10px sans-serif';
        ctx.fillStyle = 'rgba(126,200,255,0.95)';
        ctx.fillText(`mix ${constraint.mix ?? 1}`, (from.x + to.x) / 2 + 6, (from.y + to.y) / 2 - 5);
      }
    }
  }

  /** 画布绘制 IK gizmo：链骨高亮 + 末骨到目标的虚线 + 目标点（黄圈十字）。 */
  _drawIkGizmo(ctx, world) {
    const tool = this._ikTool;
    if (!tool) return;
    const target = this._worldToScreen(tool.target.x, tool.target.y);
    ctx.strokeStyle = 'rgba(255,212,121,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const boneId of tool.chain) {
      const boneWorld = world.get(boneId);
      if (!boneWorld) continue;
      const point = this._worldToScreen(boneWorld.x, boneWorld.y);
      if (boneId === tool.chain[0]) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    const lastWorld = world.get(tool.chain[tool.chain.length - 1]);
    if (lastWorld) {
      const from = this._worldToScreen(lastWorld.x, lastWorld.y);
      ctx.strokeStyle = 'rgba(255,212,121,0.55)';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#ffd479';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(target.x, target.y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(target.x - 14, target.y);
    ctx.lineTo(target.x + 14, target.y);
    ctx.moveTo(target.x, target.y - 14);
    ctx.lineTo(target.x, target.y + 14);
    ctx.stroke();
    ctx.fillStyle = '#ffd479';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('IK 目标', target.x + 16, target.y - 10);
  }

  /* ---------------- 画布交互 ---------------- */

  _onCanvasDown(event) {
    const rect = this.el.canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    // 虚线绑定模式：右键 = 取消；左键 = 绑定到虚线当前指向的骨骼（挂点=点击落点）
    if (this._bindPending) {
      if (event.button === 2) { this._cancelBindPending(); return; }
      if (event.button === 0) {
        const boneId = this._bindPending.hoverBoneId
          || this._pickBoneOrigin(mx, my, this._boneWorldTransforms(), 64);
        const assetId = this._bindPending.assetId;
        this._bindPending = null;
        this.el.canvas.style.cursor = '';
        if (!boneId) { this._toast('未指向任何骨骼——已取消绑定'); this._draw(); return; }
        this._bindAssetAt(assetId, boneId, this._screenToWorld(mx, my));
        this._draw();
      }
      return;
    }
    if (event.button === 1 || event.button === 2 || (event.button === 0 && this._panMode)) {
      this._drag = { kind: 'pan', startX: mx, startY: my, ox: this.view.ox, oy: this.view.oy };
      return;
    }
    // 切件模式：左键拖框选区
    if (this._sliceMode) {
      if (event.button !== 0) return;
      this._exitSlicePanel();
      const world = this._screenToWorld(mx, my);
      this._sliceSelecting = { startX: world.x, startY: world.y };
      this._sliceMode.rect = { x: world.x, y: world.y, w: 0, h: 0 };
      return;
    }
    // 绑骨拾取：在绑骨标签页且有待拾取骨时，左键直接把点写入关节像素坐标（不进入骨骼/图片手势）
    if (event.button === 0 && this._libTab === 'bind' && this._bindState.assetId && this._bindState.pendingBone) {
      if (this._bindPickJoint(mx, my)) return;
    }
    if (!this.runtime) return;
    // IK 目标点命中优先（启用 IK 工具时）：拖目标点 = 实时求解并烘焙 FK
    if (this._ikTool && event.button === 0 && !event.altKey) {
      const targetScreen = this._ikTargetScreen();
      if (targetScreen && Math.hypot(mx - targetScreen.x, my - targetScreen.y) <= 12) {
        this._drag = { kind: 'ik-target' };
        return;
      }
    }
    const world = this._boneWorldTransforms();
    const additive = event.ctrlKey || event.metaKey;
    // 锁定选中（会话态）：画布左键只操作当前选中对象（变换盒手柄/粘滞拖动），不换选、不框选；
    // 右键菜单固定针对当前选中对象（见 contextmenu 处理器）
    if (this._selectionLocked) {
      if (event.button === 0 && !additive) this._beginSelectedObjectGesture(mx, my, world, event);
      return;
    }
    // 统一手势（无模式），命中优先级对齐主流骨骼编辑器（Spine/DragonBones 式粘滞选中）：
    // ① 选中对象的变换盒：8 手柄=缩放，角外圈=旋转（骨骼盒的隐形旋转圈不抢图片拖动）
    // ② 粘滞选中挂件：当前选中挂件可见像素内按下 = 直接拖它，不被上层重叠件/骨点抢走
    // ③ 粘滞选中骨骼：仅未点中图片、或按在可见骨点关节环/长度柄（或「仅骨架」模式）时直接拖骨
    // ④ 挂件优先于骨骼：最上层附件像素命中 = 拖图片（拖骨点用 Alt 穿透，或「仅骨架」模式）
    // ⑤ 骨骼骨点/骨身 ⑥ 空白=框选
    if (!additive) {
      if (this._beginSelectedObjectGesture(mx, my, world, event)) return;
      // 命中槽位附件（像素级 alpha；Alt+点击穿透选骨骼）。
      // 按住拖动 = 移动（Shift+拖 = 允许拖放换绑，拖到目标骨骼原点附近松手重挂）
      if (!event.altKey) {
        const hitSlotId = this._hitAttachment(mx, my, world);
        if (hitSlotId) {
          this._beginAttachMove(hitSlotId, mx, my, world, event.shiftKey === true);
          return;
        }
      }
      // 命中骨骼骨点（10px 可靠抓点）/骨身（原点优先评分；锁定/隐藏跳过）。
      // 仅图片模式骨骼线不可见，不参与命中（Alt 穿透仍可选骨；已选骨骼走上面的粘滞分支）
      if (this.displayMode !== 'images' || event.altKey) {
        const originHit = this._pickBoneOrigin(mx, my, world, 10, null);
        const hit = (originHit && !this._isBoneHidden(originHit) ? this._boneById(originHit) : null)
          || this._pickBone(mx, my, world);
        if (hit) {
          this._beginBonePointer(hit, mx, my, world, event);
          return;
        }
      }
      // 空白：清空选择并框选
      this._clearSelection();
      this._drag = { kind: 'marquee', startX: mx, startY: my, currentX: mx, currentY: my, additive: false };
      this._renderBoneTree();
      this._renderSlotList();
      this._renderInspector();
      return;
    }
    // Ctrl/⌘ 点击：加选/减选（不开始拖拽；绕过粘滞，按最上层命中切换）
    if (!event.altKey) {
      const hitSlotId = this._hitAttachment(mx, my, world)
        || this._hitSelectedAnchorZone(mx, my, world);
      if (hitSlotId) {
        const slot = this._slotById(hitSlotId);
        this._toggleSlotInSelection(hitSlotId);
        this._selectedImageId = slot?.attachment?.assetId || this._selectedImageId;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
        this._renderImageLib();
        return;
      }
    }
    const hit = (this.displayMode !== 'images' || event.altKey) ? this._pickBone(mx, my, world) : null;
    if (hit) {
      this._toggleBoneInSelection(hit.id);
      this._renderBoneTree();
      this._renderSlotList();
      this._renderInspector();
      return;
    }
    // Ctrl+空白：保持现有多选并框选叠加
    this._drag = { kind: 'marquee', startX: mx, startY: my, currentX: mx, currentY: my, additive: true };
  }

  /**
   * 当前选中对象的直接手势：变换盒旋转/缩放手柄 + 粘滞拖动选中挂件/选中骨骼。
   * 命中并开始拖拽返回 true（画布正常点选与「锁定选中」共用同一口径）。
   * 图片优先于「被选中的骨骼」：选中骨骼后按在图片像素上 = 拖图片（图片不动骨骼），
   * 避免想移动肢体却把骨骼拖走；拖骨骼请按关节环/长度柄，或用 Alt 穿透/「仅骨架」模式。
   */
  _beginSelectedObjectGesture(mx, my, world, event) {
    if (event.altKey) return false;
    const attachmentHit = this.displayMode === 'bones' ? null : this._hitAttachment(mx, my, world);
    const box = this._selectedObjectBox(world);
    if (box) {
      const handleHit = this._hitBoxHandles(mx, my, box);
      if (handleHit) {
        this._beginHandleScale(box, handleHit, mx, my, world);
        return true;
      }
      // 旋转外圈是隐形热区：骨骼盒在图片上时不抢图片拖动（挂件盒仍优先，保持选中挂件可旋转）
      const rotHit = (box.kind === 'bone' && attachmentHit) ? null : this._hitRotateZone(mx, my, box);
      if (rotHit) {
        this._beginObjectRotate(box, mx, my, world);
        return true;
      }
    }
    // 粘滞选中：选中挂件在自己可见像素（或绑定点热区）内按下 → 直接拖它
    if (this.selectedSlots.size > 0) {
      const stickySlotId = this._hitSelectedSlots(mx, my, world)
        || this._hitSelectedAnchorZone(mx, my, world);
      if (stickySlotId) {
        this._beginAttachMove(stickySlotId, mx, my, world, event.shiftKey === true);
        return true;
      }
    }
    // 粘滞选中骨骼：主选中是骨骼时，仅「未点中图片」或点在骨点关节环/长度柄（可见控件）上才直接拖骨；
    // 按在图片像素上让位给图片拖动——否则选中骨骼后无法拖动被它覆盖的肢体（肢体不动、骨骼反复跑）。
    if (!this.selectedSlot && this.selectedBone) {
      let boneControlHit = this.displayMode === 'bones' || !attachmentHit;
      if (!boneControlHit) {
        const bone = this._boneById(this.selectedBone);
        const boneWorld = world.get(this.selectedBone);
        const originScreen = boneWorld ? this._worldToScreen(boneWorld.x, boneWorld.y) : null;
        const lengthHandle = bone ? this._boneLengthHandle(bone, world) : null;
        boneControlHit = (!!originScreen && Math.hypot(mx - originScreen.x, my - originScreen.y) <= 10)
          || (!!lengthHandle && Math.hypot(mx - lengthHandle.x, my - lengthHandle.y) <= 10);
      }
      if (boneControlHit) {
        const stickyBone = this._hitBoneById(this.selectedBone, mx, my, world);
        if (stickyBone) {
          this._beginBonePointer(stickyBone, mx, my, world, event);
          return true;
        }
      }
    }
    return false;
  }

  /** 骨骼按下处理（骨点/骨身共用）：长度柄优先，其次选中并开始移动（动画模式自动打关键帧）。 */
  _beginBonePointer(hit, mx, my, world, event) {
    // 长度柄命中（Spine 式）：骨骼自身方向末端 10px 内可拖，调整骨条长度（纯视觉，挂图零变形）
    const lengthHandle = this._boneLengthHandle(hit, world);
    const hitBoneWorld = world.get(hit.id);
    const originScreen = hitBoneWorld ? this._worldToScreen(hitBoneWorld.x, hitBoneWorld.y) : null;
    if (!event.altKey && lengthHandle && originScreen
      && Math.hypot(mx - lengthHandle.x, my - lengthHandle.y) <= 10
      && Math.hypot(mx - originScreen.x, my - originScreen.y) > 8) {
      if (!this.selectedBones.has(hit.id)) {
        this.selectedBone = hit.id;
        this.selectedSlot = null;
      }
      this._renderBoneTree();
      this._renderSlotList();
      this._renderInspector();
      this._drag = { kind: 'tip-length', boneId: hit.id };
      return;
    }
    if (!this.selectedBones.has(hit.id)) {
      this.selectedBone = hit.id;
      this.selectedSlot = null;
    }
    if (this._rotPivot?.targetId !== hit.id) this._rotPivot = null;
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    this._beginBoneMove(hit, mx, my, world);
  }

  /** 指定骨骼的指针命中（骨点 10px 或骨身 8px；锁定/隐藏骨骼不命中）——粘滞选中骨骼用。 */
  _hitBoneById(boneId, mx, my, world) {
    const bone = this._boneById(boneId);
    if (!bone || this._isBoneLocked(boneId) || this._isBoneHidden(boneId)) return null;
    const boneWorld = world.get(boneId);
    if (!boneWorld) return null;
    const start = this._worldToScreen(boneWorld.x, boneWorld.y);
    if (Math.hypot(mx - start.x, my - start.y) <= 10) return bone;
    const tip = this._boneTip(bone, world);
    if (!tip) return null;
    const end = this._worldToScreen(tip.x, tip.y);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? ((mx - start.x) * dx + (my - start.y) * dy) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    const distBody = Math.hypot(mx - (start.x + dx * t), my - (start.y + dy * t));
    return distBody <= 8 ? bone : null;
  }

  /** 开始骨骼移动拖拽（骨点/骨身共用）：动画模式写关键帧，装配模式改静止姿态；子孙骨骼与挂图一起跟随。 */
  _beginBoneMove(bone, mx, my, world) {
    const boneWorld = world.get(bone.id);
    if (!boneWorld) return;
    const anchor = this._worldToScreen(boneWorld.x, boneWorld.y);
    // 多选骨骼：记录集合内其余骨骼的初始姿态，拖动时整体位移
    const extraBones = [...this.selectedBones]
      .filter(id => id !== bone.id && !this._isBoneLocked(id))
      .map(id => {
        const candidate = this._boneById(id);
        return candidate
          ? { id, startLocal: { ...(this._sampledBoneLocal(id) || candidate) }, parent: this._parentWorldTransform(world, candidate) }
          : null;
      })
      .filter(Boolean);
    this._drag = {
      kind: 'move', // 按住骨点/骨身 = 位移（子骨骼树关节跟随）
      boneId: bone.id,
      startX: mx, startY: my,
      startLocal: { ...(this._sampledBoneLocal(bone.id) || bone) },
      startWorldRot: Math.atan2(my - anchor.y, mx - anchor.x),
      parent: this._parentWorldTransform(world, bone),
      extraBones
    };
  }

  /** 主选中槽位附件的 8 手柄变换框数据（屏幕坐标）。无有效附件返回 null。 */
  _attachmentHandles(world) {
    const slotId = this.selectedSlot;
    if (!slotId || this._sliceMode) return null;
    const runtimeSlot = this.runtime?.slots.find(candidate => candidate.id === slotId);
    const attachment = runtimeSlot?.attachment;
    const boneWorld = runtimeSlot ? world.get(runtimeSlot.bone) : null;
    if (!attachment || attachment.type === 'empty' || !boneWorld) return null;
    if (this._isSlotPreviewHidden(runtimeSlot.id, runtimeSlot.bone)) return null;
    if (this._isSlotInteractiveLocked(runtimeSlot.id, runtimeSlot.bone)) return null;
    const effAttachment = this._effectiveAttachment(attachment);
    const source = this._attachmentSource(effAttachment);
    if (!source) return null;
    const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, runtimeSlot.follow);
      const anchor = this._worldToScreen(anchorWorld.x, anchorWorld.y);
    const handleScale = this._followDrawScale(runtimeSlot.follow, boneWorld, runtimeSlot.followMix ?? 1);
    const drawW = (effAttachment.width > 0 ? effAttachment.width : source.sw) * handleScale.sx * this.view.scale;
    const drawH = (effAttachment.height > 0 ? effAttachment.height : source.sh) * handleScale.sy * this.view.scale;
    if (drawW < 2 || drawH < 2) return null;
    const angle = boneWorld.rad + (this._effectiveAttachmentOffset(attachment).rot || 0) * DEG2RAD;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const pt = (lx, ly) => ({ x: anchor.x + lx * cos - ly * sin, y: anchor.y + lx * sin + ly * cos });
    const hw = drawW / 2;
    const hh = drawH / 2;
    return {
      slotId, anchor, angle, drawW, drawH, boneWorld,
      handles: [
        { key: 'nw', ...pt(-hw, -hh) }, { key: 'n', ...pt(0, -hh) },
        { key: 'ne', ...pt(hw, -hh) }, { key: 'e', ...pt(hw, 0) },
        { key: 'se', ...pt(hw, hh) }, { key: 's', ...pt(0, hh) },
        { key: 'sw', ...pt(-hw, hh) }, { key: 'w', ...pt(-hw, 0) }
      ]
    };
  }

  /** 附件命中测试：从最上层槽位向下找鼠标点所在的附件（与 _draw 同变换）。
   *  像素级 alpha 命中（透明像素不挡下层），图片未就绪/跨域异常时退回内容包围盒。
   *  返回 doc 槽位 ID。 */
  _hitAttachment(mx, my, world) {
    // 仅骨架模式：挂件不可见也不可点（点击穿透到骨骼）
    if (this.displayMode === 'bones') return null;
    const slots = this.runtime?.slots || [];
    for (let index = slots.length - 1; index >= 0; index -= 1) {
      const hitSlotId = this._slotAttachmentHit(slots[index], mx, my, world);
      if (hitSlotId) return hitSlotId;
    }
    return null;
  }

  /** 选中槽位集合的内容命中（粘滞选中）：选中件在自己可见像素内优先于上层重叠件。 */
  _hitSelectedSlots(mx, my, world) {
    if (this.displayMode === 'bones' || this.selectedSlots.size === 0) return null;
    const slots = this.runtime?.slots || [];
    for (let index = slots.length - 1; index >= 0; index -= 1) {
      const runtimeSlot = slots[index];
      if (!this.selectedSlots.has(runtimeSlot.id)) continue;
      if (this._slotAttachmentHit(runtimeSlot, mx, my, world)) return runtimeSlot.id;
    }
    return null;
  }

  /** 单个槽位附件在鼠标点的命中判定（可见性/锁定/像素 alpha 与绘制同口径）。 */
  _slotAttachmentHit(runtimeSlot, mx, my, world) {
    const attachment = runtimeSlot.attachment;
    if (!attachment || attachment.type === 'empty') return null;
    // 隐藏（side/back 方向组或手动隐藏）/方向预览不可见/锁定的槽位不参与命中（所见即可点）
    // 三态头/发槽（head*/hair*）数据 visible=false 仅表示默认朝向不可见——
    // 以当前预览方向为准：预览中显示即可命中（对齐渲染逻辑），否则侧面/背面选不中侧发/背发
    const headVisible = this._isHeadSlotVisibleInPreview(runtimeSlot.id);
    if (headVisible === false) return null;
    if (headVisible !== true && attachment.visible === false) return null;
    if (this._isSlotPreviewHidden(runtimeSlot.id, runtimeSlot.bone)) return null;
    if (this._isSlotInteractiveLocked(runtimeSlot.id, runtimeSlot.bone)) return null;
    const boneWorld = world.get(runtimeSlot.bone);
    if (!boneWorld) return null;
    // 命中盒按预览方向的有效附件（方向换图后以 side/back 图计算，所见即可点）
    const effAttachment = this._effectiveAttachment(attachment);
    const source = this._attachmentSource(effAttachment);
    if (!source) return null;
    const hitScale = this._followDrawScale(runtimeSlot.follow, boneWorld, runtimeSlot.followMix ?? 1);
    const drawW = (effAttachment.width > 0 ? effAttachment.width : source.sw) * hitScale.sx * this.view.scale;
    const drawH = (effAttachment.height > 0 ? effAttachment.height : source.sh) * hitScale.sy * this.view.scale;
    if (drawW < 2 || drawH < 2) return null;
    const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, runtimeSlot.follow);
    const anchor = this._worldToScreen(anchorWorld.x, anchorWorld.y);
    const angle = boneWorld.rad + (this._effectiveAttachmentOffset(attachment).rot || 0) * DEG2RAD;
    const dx = mx - anchor.x;
    const dy = my - anchor.y;
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    let localX = dx * cos - dy * sin;
    const localY = dx * sin + dy * cos;
    // 绘制翻转（数据 flipX / 背面预览翻转）与 _draw 同口径：命中坐标镜像回源图
    const previewFlipX = runtimeSlot.id === 'spearBack' && this.previewDirection === 'up';
    if ((attachment.flipX === true) !== previewFlipX) localX = -localX;
    // 命中盒：附件盒（整图/帧）内非透明像素包围盒（局部单位=源像素）
    const box = this._attachmentHitBox(effAttachment, source);
    // 逻辑单位 → 源像素：图片把 source.sw/sh 个像素铺满 drawWorldW/H 逻辑单位
    // （4× 大图部件图源像素是逻辑单位的 4 倍；不换算会让命中盒/掩码取样放大数倍，点头部误命中下方裙摆）
    const drawWorldW = effAttachment.width > 0 ? effAttachment.width : source.sw;
    const drawWorldH = effAttachment.height > 0 ? effAttachment.height : source.sh;
    const pxPerUnitX = source.sw / drawWorldW;
    const pxPerUnitY = source.sh / drawWorldH;
    const unitX = hitScale.sx * this.view.scale;
    const unitY = hitScale.sy * this.view.scale;
    const lx = (localX / unitX) * pxPerUnitX; // 相对附件中心（源像素单位）
    const ly = (localY / unitY) * pxPerUnitY;
    if (Math.abs(lx - box.ox) > box.hw || Math.abs(ly - box.oy) > box.hh) return null;
    // 像素级命中：透明像素不挡（图片未就绪/跨域异常时退回内容包围盒）
    const alpha = this._alphaInfo(effAttachment, source);
    if (!alpha?.mask) return runtimeSlot.id;
    const px = Math.floor(lx + alpha.sw / 2);
    const py = Math.floor(ly + alpha.sh / 2);
    if (px < 0 || py < 0 || px >= alpha.sw || py >= alpha.sh) return null;
    const index = py * alpha.sw + px;
    return ((alpha.mask[index >> 3] >> (index & 7)) & 1) ? runtimeSlot.id : null;
  }

  /** 绑定点热区命中：主选中槽位锚点（黄菱形）8px 内即使图片像素透明也算命中。
   *  解决「图片几何中心是透明像素（如斧头中心）点不到」的问题——点绑定点=可靠抓图。 */
  _hitSelectedAnchorZone(mx, my, world) {
    const slotId = this.selectedSlot;
    if (!slotId || this._sliceMode) return null;
    const slot = this._slotById(slotId);
    const attachment = slot?.attachment;
    const boneWorld = slot ? world.get(slot.bone) : null;
    if (!attachment || attachment.type === 'empty' || !boneWorld) return null;
    if (this._isSlotInteractiveLocked(slot.id, slot.bone)) return null;
    if (this._isHeadSlotVisibleInPreview(slot.id) === false) return null;
    // 与绘制同口径（含骨骼旋转与方向覆盖偏移）——旧实现漏了旋转，骨骼带角度时热区偏离黄菱形
    const anchorWorld = this._attachmentAnchorWorld(boneWorld, attachment, slot.follow);
    const anchor = this._worldToScreen(anchorWorld.x, anchorWorld.y);
    return Math.hypot(mx - anchor.x, my - anchor.y) <= 8 ? slotId : null;
  }

  /** 开始附件拖拽：单选该槽位（或保留多选集合并整体拖动），记录初始偏移。 */
  _beginAttachMove(hitSlotId, mx, my, world, rebindEnabled = false) {
    const slot = this._slotById(hitSlotId);
    // 已处在多选集合中：保持集合整体拖动；否则单选
    if (!this.selectedSlots.has(hitSlotId)) this.selectedSlot = hitSlotId;
    this._selectedImageId = slot?.attachment?.assetId || this._selectedImageId;
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    this._renderImageLib();
    // 选中即开始拖拽：直接调整附件偏移/绑定点（所见即所得）；多选集合同步拖动。
    // rebindEnabled=true（Shift+拖）才会在拖到目标骨骼原点附近时换绑，默认关闭防误换绑
    this._drag = {
      kind: 'attach-move',
      slotId: hitSlotId,
      rebindEnabled,
      startX: mx, startY: my,
      startOffset: this._effectiveAttachmentOffset(slot?.attachment),
      boneWorld: world.get(slot?.bone) || null,
      // 动画模式拖图 = 移动骨骼打关键帧：按下时刻的骨骼本地采样快照（基线）。
      // 缺失会让 _animateSlotsAsBoneMove 每帧拿「刚写入的关键帧值」当基线再叠加
      // 按下起点的总位移——位移逐帧滚雪球，部件一拖就指数级飞出画布（2026-11-17 修复）
      startBoneSampled: new Map(
        [slot, ...[...this.selectedSlots].map(id => this._slotById(id))]
          .filter(candidate => candidate?.attachment)
          .map(candidate => [candidate.bone, this._sampledBoneLocal(candidate.bone)])
          .filter(([, sampled]) => sampled)
      ),
      extraSlots: [...this.selectedSlots]
        .filter(id => id !== hitSlotId)
        .map(id => {
          const candidate = this._slotById(id);
          return candidate && !this._isSlotInteractiveLocked(candidate.id, candidate.bone)
            ? { id, startOffset: this._effectiveAttachmentOffset(candidate.attachment), boneWorld: world.get(candidate.bone) || null }
            : null;
        })
        .filter(Boolean)
    };
  }

  /* ---------------- 统一手势：变换盒 / 缩放 / 旋转 ---------------- */

  /**
   * 当前选中对象的变换盒（统一手势数据源）：
   * - 选中图片槽位 → 附件盒（挂点中心、随骨骼旋转；仅骨架模式不显示）
   * - 选中骨骼 → 骨条盒（原点→末端方向对齐的细长盒）
   * 返回 { kind:'slot'|'bone', id, cx, cy, angle, w, h, handles:[{key,x,y}], ... } 或 null。
   */
  _selectedObjectBox(world) {
    if (this.displayMode !== 'bones') {
      const slotBox = this._attachmentHandles(world);
      if (slotBox) {
        return {
          kind: 'slot', id: slotBox.slotId,
          cx: slotBox.anchor.x, cy: slotBox.anchor.y,
          angle: slotBox.angle, w: slotBox.drawW, h: slotBox.drawH,
          anchor: slotBox.anchor, boneWorld: slotBox.boneWorld,
          handles: slotBox.handles
        };
      }
    }
    const boneId = this.selectedBone;
    if (!boneId || this._sliceMode) return null;
    const bone = this._boneById(boneId);
    const boneWorld = world.get(boneId);
    if (!bone || !boneWorld || this._isBoneLocked(boneId) || this._isBoneHidden(boneId)) return null;
    const tip = this._boneTip(bone, world);
    const o = this._worldToScreen(boneWorld.x, boneWorld.y);
    const t = tip ? this._worldToScreen(tip.x, tip.y) : o;
    const angle = Math.atan2(t.y - o.y, t.x - o.x);
    const w = Math.max(28, Math.hypot(t.x - o.x, t.y - o.y));
    const h = 26;
    const cx = (o.x + t.x) / 2;
    const cy = (o.y + t.y) / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const pt = (lx, ly) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
    const hw = w / 2;
    const hh = h / 2;
    return {
      kind: 'bone', id: boneId, cx, cy, angle, w, h, origin: o, tip: t, bone, boneWorld,
      handles: [
        { key: 'nw', ...pt(-hw, -hh) }, { key: 'n', ...pt(0, -hh) },
        { key: 'ne', ...pt(hw, -hh) }, { key: 'e', ...pt(hw, 0) },
        { key: 'se', ...pt(hw, hh) }, { key: 's', ...pt(0, hh) },
        { key: 'sw', ...pt(-hw, hh) }, { key: 'w', ...pt(-hw, 0) }
      ]
    };
  }

  /** 角手柄外圈旋转区命中（仅 4 角；只认「远离盒心」的外侧半边环带，内侧留给骨点/骨身移动）。 */
  _hitRotateZone(mx, my, box) {
    for (const handle of box.handles) {
      if (handle.key.length !== 2) continue; // 只看 4 角
      const d = Math.hypot(mx - handle.x, my - handle.y);
      if (d <= 7 || d > 20) continue;
      const outX = handle.x - box.cx;
      const outY = handle.y - box.cy;
      if ((mx - handle.x) * outX + (my - handle.y) * outY > 0) return { corner: handle };
    }
    return null;
  }

  /** 8 方框手柄命中（6px 半径：手柄本身 8×8，小半径避免小部件整个被手柄吞掉、拖不动主体）。 */
  _hitBoxHandles(mx, my, box) {
    for (const handle of box.handles) {
      if (Math.hypot(mx - handle.x, my - handle.y) <= 6) return { handle };
    }
    return null;
  }

  /** 开始旋转拖拽：骨骼 = 绕自身关节（原点）纯旋转；图片 = 圆心（已点选的小方框或盒中心）。 */
  _beginObjectRotate(box, mx, my, world) {
    if (box.kind === 'bone') {
      // 骨骼旋转固定绕自身关节：原点不动、只写 rot——肘/膝关节不飘移，
      // 父骨条（画向子骨骼原点）长度稳定，避免整条手臂视觉伸缩
      const bone = box.bone;
      this._drag = {
        kind: 'object-rotate',
        boxKind: 'bone',
        id: box.id,
        pivotX: box.origin.x, pivotY: box.origin.y,
        startAngle: Math.atan2(my - box.origin.y, mx - box.origin.x),
        moved: false,
        startRot: (this._sampledBoneLocal(box.id) || bone).rot || 0
      };
      return;
    }
    const pivotHandle = this._rotPivot?.targetId === box.id
      ? box.handles.find(handle => handle.key === this._rotPivot.handleKey)
      : null;
    const pivot = pivotHandle || { x: box.cx, y: box.cy };
    const slot = this._slotById(box.id);
    const attachment = slot?.attachment;
    if (!attachment) return;
    this._drag = {
      kind: 'object-rotate',
      boxKind: box.kind,
      id: box.id,
      pivotX: pivot.x, pivotY: pivot.y,
      startAngle: Math.atan2(my - pivot.y, mx - pivot.x),
      moved: false,
      startRot: this._effectiveAttachmentOffset(attachment).rot || 0,
      // 动画模式旋转挂图 = 旋转其骨骼打 rot 关键帧：按下时刻骨骼 rot 快照（基线）。
      // 缺失会让 move 分支每帧拿「刚写入的关键帧 rot」当基线再叠加按下起点的总角度——
      // 角度逐帧滚雪球，部件一转就飞速打转（与拖拽飞出同根因，2026-11-17 修复）
      startBoneRot: (this._sampledBoneLocal(slot.bone) || { rot: 0 }).rot || 0,
      startAnchorWorld: this._attachmentAnchorWorld(box.boneWorld, attachment, slot.follow),
      boneWorld: box.boneWorld
    };
  }

  /** 开始手柄缩放：图片 → 8 手柄改宽高；骨骼 → 距原点比例改 scaleX/Y（角=等比，边=单轴）。 */
  _beginHandleScale(box, handleHit, mx, my, world) {
    if (box.kind === 'slot') {
      const slot = this._slotById(box.id);
      const attachment = slot?.attachment;
      if (!attachment) return;
      const effAttachment = this._effectiveAttachment(attachment);
      const source = this._attachmentSource(effAttachment);
      this._drag = {
        kind: 'attach-scale',
        slotId: box.id,
        handle: handleHit.handle.key,
        startX: mx, startY: my,
        startW: effAttachment.width > 0 ? effAttachment.width : (source?.sw || 1),
        startH: effAttachment.height > 0 ? effAttachment.height : (source?.sh || 1),
        angle: box.angle,
        boneWorld: box.boneWorld
      };
      return;
    }
    const sampled = this._sampledBoneLocal(box.id) || box.bone;
    const key = handleHit.handle.key;
    this._drag = {
      kind: 'bone-scale',
      boneId: box.id,
      handle: key,
      anchorX: box.origin.x, anchorY: box.origin.y,
      clickX: mx, clickY: my,
      startDist: Math.max(8, Math.hypot(mx - box.origin.x, my - box.origin.y)),
      startScaleX: sampled.sx ?? box.bone.scaleX ?? 1,
      startScaleY: sampled.sy ?? box.bone.scaleY ?? 1,
      axis: key.length === 2 ? 'uniform' : ((key.includes('e') || key.includes('w')) ? 'x' : 'y')
    };
  }

  /** 附件内容命中盒（相对附件中心的偏移与半宽/高，单位=源像素）。 */
  _attachmentHitBox(attachment, source) {
    const bounds = this._alphaBounds(attachment, source);
    if (!bounds) return { ox: 0, oy: 0, hw: source.sw / 2, hh: source.sh / 2 };
    return {
      // bounds 是帧内局部坐标（_alphaInfo 从 (0,0) 起画帧），相对中心只需减 sw/2；
      // 旧实现多减了 source.sx，切片附件（sx≠0）命中盒整体偏移
      ox: (bounds.x0 + bounds.x1) / 2 - source.sw / 2,
      oy: (bounds.y0 + bounds.y1) / 2 - source.sh / 2,
      hw: Math.max(1, (bounds.x1 - bounds.x0) / 2),
      hh: Math.max(1, (bounds.y1 - bounds.y0) / 2)
    };
  }

  /** 附件非透明像素包围盒（按附件+源矩形缓存；图片未加载返回 null）。 */
  _alphaBounds(attachment, source) {
    return this._alphaInfo(attachment, source)?.bounds || null;
  }

  /**
   * 附件 alpha 数据（非透明包围盒 + 像素位掩码）：点选按真实像素判定，透明区域不遮挡下层部件。
   * 按附件+源矩形缓存（位掩码 1 bit/像素）；图片未加载或跨域异常返回 null（调用方退回包围盒）。
   */
  _alphaInfo(attachment, source) {
    const assetId = attachment.assetId || attachment.spriteSheet || '';
    const key = `${assetId}|${source.sx}|${source.sy}|${source.sw}|${source.sh}`;
    if (this._alphaBoundsCache.has(key)) return this._alphaBoundsCache.get(key);
    const element = source.element;
    let info = null;
    const sw = Math.max(1, Math.round(source.sw));
    const sh = Math.max(1, Math.round(source.sh));
    if (element && source.sw > 0 && source.sh > 0) {
      try {
        const sampler = this._alphaSampleCanvas || (this._alphaSampleCanvas = document.createElement('canvas'));
        sampler.width = sw;
        sampler.height = sh;
        const sctx = sampler.getContext('2d', { willReadFrequently: true });
        sctx.clearRect(0, 0, sw, sh);
        sctx.drawImage(element, source.sx, source.sy, source.sw, source.sh, 0, 0, sw, sh);
        const data = sctx.getImageData(0, 0, sw, sh).data;
        const mask = new Uint8Array(Math.ceil((sw * sh) / 8));
        let x0 = sw, y0 = sh, x1 = -1, y1 = -1;
        for (let y = 0; y < sh; y += 1) {
          const row = y * sw;
          for (let x = 0; x < sw; x += 1) {
            if (data[(row + x) * 4 + 3] > 8) {
              if (x < x0) x0 = x;
              if (y < y0) y0 = y;
              if (x > x1) x1 = x;
              if (y > y1) y1 = y;
              const index = row + x;
              mask[index >> 3] |= 1 << (index & 7);
            }
          }
        }
        info = {
          bounds: x1 >= 0 ? { x0, y0, x1: x1 + 1, y1: y1 + 1 } : null,
          mask, sw, sh
        };
      } catch {
        info = null; // 跨域污染等异常：兜底整盒
      }
    }
    this._alphaBoundsCache.set(key, info);
    return info;
  }

  /**
   * 骨骼长度末端世界坐标（Spine 式）：沿骨骼自身方向（世界 rot）的 length 末端。
   * length 只影响骨条视觉长度，不进入任何变换矩阵——拖它不会让挂图变形。
   */
  _boneLengthTipWorld(bone, boneWorld) {
    return boneLengthTipWorld(bone, boneWorld);
  }

  /** 骨骼长度柄的屏幕坐标（沿骨骼自身方向末端）。 */
  _boneLengthHandle(bone, world) {
    const boneWorld = world.get(bone.id);
    if (!boneWorld) return null;
    const tip = this._boneLengthTipWorld(bone, boneWorld);
    return this._worldToScreen(tip.x, tip.y);
  }

  /** 骨形端点（火柴人视觉，纯绘制层——不改动画数据）：
   *  有子骨骼 → 画向第一个子骨骼原点（骨条首尾相接）；
   *  叶子骨骼 → rest 末端绕原点 +90°（腿/臂/头等沿身体方向延伸）。 */
  _boneTip(bone, world) {
    const boneWorld = world.get(bone.id);
    if (!boneWorld) return null;
    const child = this.doc.bones.find(candidate => candidate.parent === bone.id);
    if (child) {
      const childWorld = world.get(child.id);
      if (childWorld) return { x: childWorld.x, y: childWorld.y };
    }
    const rad = boneWorld.rad + Math.PI / 2;
    return {
      x: boneWorld.x + Math.cos(rad) * (bone.length || 0) * boneWorld.sx,
      y: boneWorld.y + Math.sin(rad) * (bone.length || 0) * boneWorld.sy
    };
  }

  /** 骨骼拾取（Spine 式）：骨身（点到骨条线段距离）或起点关节环均可命中，优先近者。
   *  骨形端点与 _draw 一致（_boneTip 火柴人骨链）。 */
  _pickBone(mx, my, world) {
    let hit = null;
    let best = 8; // 屏幕像素阈值
    for (const bone of this.doc.bones || []) {
      if (this._isBoneLocked(bone.id)) continue;
      const boneWorld = world.get(bone.id);
      if (!boneWorld) continue;
      const tip = this._boneTip(bone, world);
      if (!tip) continue;
      const start = this._worldToScreen(boneWorld.x, boneWorld.y);
      const end = this._worldToScreen(tip.x, tip.y);
      const distOrigin = Math.hypot(mx - start.x, my - start.y);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((mx - start.x) * dx + (my - start.y) * dy) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const distBody = Math.hypot(mx - (start.x + dx * t), my - (start.y + dy * t));
      const score = Math.min(distOrigin, Math.max(distBody - 2, 0)); // 关节环略优先
      if (score < best) { hit = bone; best = score; }
    }
    return hit;
  }

  _parentWorldTransform(world, bone) {
    if (!bone.parent) return { x: 0, y: 0, rad: 0, sx: 1, sy: 1, rot: 0 };
    return world.get(bone.parent) || { x: 0, y: 0, rad: 0, sx: 1, sy: 1, rot: 0 };
  }

  _onCanvasMove(event) {
    // 虚线绑定模式：更新鼠标位置与虚线指向的最近骨骼（吸附半径 64px 内高亮，虚线始终连最近骨骼）
    if (this._bindPending) {
      const rect = this.el.canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      this._bindPending.mx = mx;
      this._bindPending.my = my;
      this._bindPending.hoverBoneId = this._pickBoneOrigin(mx, my, this._boneWorldTransforms(), 64)
        || this._nearestBoneId(mx, my);
      this._draw();
      return;
    }
    // 切件模式：更新选区矩形
    if (this._sliceMode && this._sliceSelecting) {
      const rect = this.el.canvas.getBoundingClientRect();
      const world = this._screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
      const startX = this._sliceSelecting.startX;
      const startY = this._sliceSelecting.startY;
      this._sliceMode.rect = {
        x: Math.min(startX, world.x),
        y: Math.min(startY, world.y),
        w: Math.abs(world.x - startX),
        h: Math.abs(world.y - startY)
      };
      return;
    }
    const rect = this.el.canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    // 无拖拽：更新悬停状态（角手柄外圈 → 旋转箭头图标+grab 光标；手柄 → 缩放光标）
    if (!this._drag) {
      this._hoverRotCorner = null;
      let cursor = '';
      if (this.runtime && !this._sliceMode) {
        const hoverWorld = this._boneWorldTransforms();
        const hoverBox = this._selectedObjectBox(hoverWorld);
        if (hoverBox) {
          const rotHit = this._hitRotateZone(mx, my, hoverBox);
          if (rotHit) {
            this._hoverRotCorner = rotHit.corner;
            cursor = 'grab';
          } else if (this._hitBoxHandles(mx, my, hoverBox)) {
            cursor = 'nwse-resize';
          }
        }
      }
      if (this.el.canvas.style.cursor !== cursor) this.el.canvas.style.cursor = cursor;
      return;
    }
    // 拖拽首次实际移动才入历史（纯点击不污染撤销栈）；pan/marquee 不改文档不入栈
    if (this._drag.kind !== 'pan' && this._drag.kind !== 'marquee') this._ensureDragHistory();
    // IK 目标拖动：更新目标点 → 实时求解 → 写回 FK（关键帧 rot / 静止姿态）
    if (this._drag.kind === 'ik-target') {
      if (!this._ikTool) { this._drag = null; return; }
      const worldPos = this._screenToWorld(mx, my);
      this._ikTool.target.x = worldPos.x;
      this._ikTool.target.y = worldPos.y;
      this._solveIkAndBake();
      this._renderInspector();
      this._renderTimeline();
      return;
    }
    // 骨骼长度调整：叶子骨骼末端拖动 = 鼠标世界位置到骨骼原点的距离，沿骨骼自身方向投影
    // Shift+拖 = 沿骨骼轴平移骨骼本身（scale 不变，挂图零拉伸；length 同步保持骨条视觉一致）
    if (this._drag.kind === 'tip-length') {
      const bone = this._boneById(this._drag.boneId);
      const boneWorld = this._boneWorldTransforms().get(this._drag.boneId);
      if (!bone || !boneWorld) return;
      const mouseWorld = this._screenToWorld(mx, my);
      const dx = mouseWorld.x - boneWorld.x;
      const dy = mouseWorld.y - boneWorld.y;
      const cos = Math.cos(-boneWorld.rad);
      const sin = Math.sin(-boneWorld.rad);
      const along = dx * cos - dy * sin; // 骨骼自身 x 轴分量
      if (event.shiftKey) {
        // 旧实现 bone.scaleX = along/length 会沿骨骼方向拉伸子树及挂图——
        // 即"调整骨骼长度导致图片变形"的根因。改为平移骨骼：setup 模式直接改 rest（挂图随骨骼移动）；
        // 动画模式打关键帧。
        const currentLenWorld = Math.max(1, (bone.length || 0) * (boneWorld.sx || 1));
        const deltaWorld = along - currentLenWorld;
        if (Math.abs(deltaWorld) > 0.5) {
          const rad = boneWorld.rad;
          const wx = Math.cos(rad) * deltaWorld;
          const wy = Math.sin(rad) * deltaWorld;
          const parentWorld = bone.parent ? this._boneWorldTransforms().get(bone.parent) : null;
          if (parentWorld) {
            const pCos = Math.cos(-parentWorld.rad);
            const pSin = Math.sin(-parentWorld.rad);
            const localDx = (wx * pCos - wy * pSin) / (parentWorld.sx || 1);
            const localDy = (wx * pSin + wy * pCos) / (parentWorld.sy || 1);
            if (this.editMode === 'setup') {
              const current = this._effectiveBoneRest(bone);
              this._writeBoneRest(bone, {
                x: Math.round((current.x + localDx) * 10) / 10,
                y: Math.round((current.y + localDy) * 10) / 10
              });
              this.runtime = parseSkeletonAsset(this.doc);
            } else {
              const sampled = this._sampledBoneLocal(bone.id) || bone;
              this._ensureTrackAndKey(bone.id, this._clip(), {
                x: Math.round((sampled.x + localDx) * 10) / 10,
                y: Math.round((sampled.y + localDy) * 10) / 10
              });
            }
          }
        }
        bone.length = Math.max(2, Math.round(along / (boneWorld.sx || 1)));
      } else {
        bone.length = Math.max(2, Math.round(along / (boneWorld.sx || 1)));
      }
      this._markDirty();
      return;
    }
    if (this._drag.kind === 'pan') {
      this.view.ox = this._drag.ox + (mx - this._drag.startX);
      this.view.oy = this._drag.oy + (my - this._drag.startY);
      return;
    }
    // 框选：更新选框
    if (this._drag.kind === 'marquee') {
      this._drag.currentX = mx;
      this._drag.currentY = my;
      return;
    }
    // 附件缩放：8 手柄拖拽 → 按手柄方向改 attachment.width/height（角=双向，边=单向，Shift+角=等比）
    if (this._drag.kind === 'attach-scale') {
      const slot = this._slotById(this._drag.slotId);
      if (!slot?.attachment) { this._drag = null; return; }
      const boneWorld = this._drag.boneWorld;
      const cos = Math.cos(-this._drag.angle);
      const sin = Math.sin(-this._drag.angle);
      // 屏幕→附件像素的换算比例：跟随模式决定是否再乘骨骼缩放
      const attachScale = this._followDrawScale(slot.follow, boneWorld, slot.followMix ?? 1);
      const unitX = attachScale.sx * this.view.scale;
      const unitY = attachScale.sy * this.view.scale;
      const lx = ((mx - this._drag.startX) * cos - (my - this._drag.startY) * sin) / unitX;
      const ly = ((mx - this._drag.startX) * sin + (my - this._drag.startY) * cos) / unitY;
      const key = this._drag.handle;
      let width = this._drag.startW;
      let height = this._drag.startH;
      if (key.includes('e')) width = this._drag.startW + lx;
      if (key.includes('w')) width = this._drag.startW - lx;
      if (key.includes('s')) height = this._drag.startH + ly;
      if (key.includes('n')) height = this._drag.startH - ly;
      width = Math.max(1, width);
      height = Math.max(1, height);
      if (event.shiftKey && key.length === 2) {
        // 角手柄+Shift=等比：取变化比例较大者
        const ratio = Math.max(width / this._drag.startW, height / this._drag.startH);
        width = Math.max(1, this._drag.startW * ratio);
        height = Math.max(1, this._drag.startH * ratio);
      }
      // 方向预览下改绘制尺寸只写该形态覆盖（_writeDirectionForm），正面基准宽高不变
      const roundedW = Math.round(width);
      const roundedH = Math.round(height);
      if (this.previewDirection === 'down') {
        slot.attachment.width = roundedW;
        slot.attachment.height = roundedH;
      } else {
        this._writeDirectionForm(slot, { width: roundedW, height: roundedH });
      }
      this._markDirty();
      this.runtime = parseSkeletonAsset(this.doc);
      this._renderInspector();
      return;
    }
    // 附件拖拽：装配模式 = 世界位移→骨骼局部空间写入 attachment.x/y（绑定态）；
    // 动画模式 = 转为其骨骼位移关键帧（图片跟随骨骼，绑定偏移只在装配模式可改）
    if (this._drag.kind === 'attach-move') {
      const slot = this._slotById(this._drag.slotId);
      if (!slot?.attachment) { this._drag = null; return; }
      if (this._isSlotInteractiveLocked(slot.id, slot.bone)) { this._drag = null; return; }
      const worldDx = (mx - this._drag.startX) / this.view.scale;
      const worldDy = (my - this._drag.startY) / this.view.scale;
      if (this.editMode === 'animate') {
        const clip = this._clip();
        if (!clip) { this._hintAnimateNeedsClip(); return; }
        this._animateSlotsAsBoneMove(slot, this._drag.extraSlots || [], worldDx, worldDy, clip, this._drag.startBoneSampled || null);
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
        this._renderInspector();
        this._renderTimeline();
        return;
      }
      {
        // 拖放换绑探测：仅 Shift+拖（rebindEnabled）时启用——鼠标靠近其他骨骼原点（16px）
        // 记录目标，松手重挂（保持世界位置）；默认拖拽永不换绑，防「一点一拖就全乱」
        this._drag.rebindTarget = this._drag.rebindEnabled === true
          ? this._pickBoneOrigin(mx, my, this._boneWorldTransforms(), 16, slot.bone)
          : null;
        if (this._drag.rebindTarget) return; // 悬停目标骨骼上时冻结偏移预览，松手换绑
        this._applyAttachMove(slot, this._drag.boneWorld, this._drag.startOffset, worldDx, worldDy);
        // 多选槽位同步拖动
        for (const extra of this._drag.extraSlots || []) {
          const extraSlot = this._slotById(extra.id);
          if (extraSlot?.attachment) this._applyAttachMove(extraSlot, extra.boneWorld, extra.startOffset, worldDx, worldDy);
        }
      }
      this._markDirty();
      this.runtime = parseSkeletonAsset(this.doc);
      this._renderInspector();
      return;
    }
    // 统一旋转：图片 = 锚点绕圆心公转 + 自转（rot）；骨骼 = 原点公转 + 自转（绑定挂图随骨骼一起旋转）
    if (this._drag.kind === 'object-rotate') {
      const deltaRad = Math.atan2(my - this._drag.pivotY, mx - this._drag.pivotX) - this._drag.startAngle;
      const deltaDeg = Math.round((deltaRad / DEG2RAD) * 10) / 10;
      const cos = Math.cos(deltaRad);
      const sin = Math.sin(deltaRad);
      const orbit = point => {
        const dx = point.x - this._drag.pivotX;
        const dy = point.y - this._drag.pivotY;
        return { x: this._drag.pivotX + dx * cos - dy * sin, y: this._drag.pivotY + dx * sin + dy * cos };
      };
      if (this._drag.boxKind === 'slot') {
        const slot = this._slotById(this._drag.id);
        if (!slot?.attachment) { this._drag = null; return; }
        // 动画模式：旋转挂图 = 旋转其骨骼（打 rot 关键帧）——绑定偏移只在装配模式可改
        if (this.editMode === 'animate') {
          const clip = this._clip();
          if (!clip) { this._hintAnimateNeedsClip(); return; }
          const bone = this._boneById(slot.bone);
          if (bone && !this._isBoneLocked(bone.id)) {
            // 基线用按下快照（startBoneRot）：滚动采样会把刚写入的关键帧 rot 当基线
            // 叠加总角度，逐帧滚雪球飞速打转；骨骼自身旋转分支同语义（startRot 快照）
            this._ensureTrackAndKey(bone.id, clip, {
              rot: Math.round(((this._drag.startBoneRot || 0) + deltaDeg) * 10) / 10
            });
            this._markDirty();
            this.runtime = parseSkeletonAsset(this.doc);
            this._hintAnimateAttachFollowsBone();
          }
          this._renderInspector();
          this._renderTimeline();
          return;
        }
        // 锚点屏幕坐标绕圆心公转 → 世界坐标 → 骨骼局部空间反算 attachment.x/y；rot 自转
        const startAnchorScreen = this._worldToScreen(this._drag.startAnchorWorld.x, this._drag.startAnchorWorld.y);
        const nextAnchorWorld = this._screenToWorld(orbit(startAnchorScreen).x, orbit(startAnchorScreen).y);
        const boneWorld = this._boneWorldTransforms().get(slot.bone) || this._drag.boneWorld;
        const vx = nextAnchorWorld.x - boneWorld.x;
        const vy = nextAnchorWorld.y - boneWorld.y;
        const invCos = Math.cos(-boneWorld.rad);
        const invSin = Math.sin(-boneWorld.rad);
        // 挂点偏移的度量单位跟随 follow（noScale 时偏移不随骨骼缩放放大）
        const rotScale = this._followScale(slot.follow, boneWorld);
        this._writeAttachmentOffset(slot, {
          x: ((vx * invCos - vy * invSin) / rotScale.sx),
          y: ((vx * invSin + vy * invCos) / rotScale.sy),
          rot: Math.round((this._drag.startRot + deltaDeg) * 10) / 10
        });
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
        this._renderInspector();
        return;
      }
      const bone = this._boneById(this._drag.id);
      if (!bone) { this._drag = null; return; }
      // 绕自身关节纯旋转：只写 rot，x/y 不动——关节不飘移，父骨条（画向子骨骼原点）不伸缩
      const nextRot = Math.round((this._drag.startRot + deltaDeg) * 10) / 10;
      const clip = this._clip();
      if (this.editMode === 'animate' && !clip) { this._hintAnimateNeedsClip(); return; }
      if (this.editMode === 'setup') {
        // 装配模式：改当前方向静止姿态 rot；绑定挂图随骨骼一起旋转
        this._writeBoneRest(bone, { rot: nextRot });
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
      } else {
        // 动画模式：只打 rot 关键帧（与移动只写 x/y 同模式；无轨道自动建轨）
        this._ensureTrackAndKey(bone.id, clip, { rot: nextRot });
      }
      this._renderInspector();
      this._renderTimeline();
      return;
    }
    const bone = this._boneById(this._drag.boneId);
    if (!bone) return;
    if (this._isBoneLocked(bone.id)) { this._drag = null; return; }
    const clip = this._clip();
    const track = clip?.tracks?.find(candidate => candidate.bone === bone.id) || null;
    const parent = this._drag.parent;

    // 手柄缩放骨骼：距骨骼原点的屏幕距离比例 → scaleX/scaleY（角手柄=等比，e/w=scaleX，n/s=scaleY；
    // 装配改静止姿态，动画打关键帧）
    // 缩放只改「骨架比例」（子骨间距/朝向链）；挂图默认不跟随骨骼缩放（follow='noScale'）→ 图片不变形。
    // 需要压扁拉伸（squash & stretch）时，把对应挂件的「跟随缩放」设为「跟随骨骼缩放」。
    if (this._drag.kind === 'bone-scale') {
      const ratio = Math.max(8, Math.hypot(mx - this._drag.anchorX, my - this._drag.anchorY)) / this._drag.startDist;
      const nextScaleX = Math.max(0.05, Math.round(this._drag.startScaleX * ratio * 100) / 100);
      const nextScaleY = Math.max(0.05, Math.round(this._drag.startScaleY * ratio * 100) / 100);
      const applyX = this._drag.axis !== 'y';
      const applyY = this._drag.axis !== 'x';
      const partial = {};
      if (applyX) partial.scaleX = nextScaleX;
      if (applyY) partial.scaleY = nextScaleY;
      if (this.editMode === 'setup') {
        this._writeBoneRest(bone, partial);
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
      } else if (track) {
        this._upsertKey(track, { t: Math.round(this.previewTime), ...partial });
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc); // 重建采样：连续缩放每帧都要新姿态
        this._renderTimeline();
      } else {
        this._ensureTrackAndKey(bone.id, clip, partial);
        this._renderTimeline();
      }
      this._renderInspector();
      return;
    }

    if (this._drag.kind === 'move') {
      // 屏幕位移 → 世界位移 → 父空间局部位移
      const worldDx = (mx - this._drag.startX) / this.view.scale;
      const worldDy = (my - this._drag.startY) / this.view.scale;
      const cos = Math.cos(-parent.rad);
      const sin = Math.sin(-parent.rad);
      const localDx = (worldDx * cos - worldDy * sin) / (parent.sx || 1);
      const localDy = (worldDx * sin + worldDy * cos) / (parent.sy || 1);
      const nextX = this._drag.startLocal.x + localDx;
      const nextY = this._drag.startLocal.y + localDy;
      if (this.editMode === 'animate' && !clip) { this._hintAnimateNeedsClip(); return; }
      if (this.editMode === 'setup') {
        // 装配模式：直接改当前方向静止姿态，不打关键帧；绑定挂图随骨骼一起移动
        this._writeBoneRest(bone, {
          x: Math.round(nextX * 10) / 10,
          y: Math.round(nextY * 10) / 10
        });
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
        // 多选骨骼：整体移动
        for (const extra of this._drag.extraBones || []) this._setupMoveExtraBone(extra, worldDx, worldDy);
        this.runtime = parseSkeletonAsset(this.doc);
      } else {
        if (track) {
          this._upsertKey(track, { t: Math.round(this.previewTime), x: nextX, y: nextY });
          this._markDirty();
          this.runtime = parseSkeletonAsset(this.doc); // 重建采样：连续拖拽每帧都要新姿态
        } else {
          // 所见即所得：拖动无轨道骨骼 = 自动建轨道并在当前时间打关键帧（摆姿势即录入）
          this._ensureTrackAndKey(bone.id, clip, { x: nextX, y: nextY });
        }
        // 多选骨骼：整体移动（打关键帧）
        for (const extra of this._drag.extraBones || []) this._animateMoveExtraBone(extra, worldDx, worldDy, clip);
      }
    }
    this._renderInspector();
    this._renderTimeline();
  }

  /** 附件移动应用：世界位移 → 该槽位骨骼局部空间写入 attachment.x/y。 */
  _applyAttachMove(slot, boneWorld, startOffset, worldDx, worldDy) {
    let localDx = worldDx;
    let localDy = worldDy;
    if (boneWorld) {
      // 挂图偏移的度量单位跟随 follow：noScale 时挂点偏移不被骨骼缩放放大，故不除缩放
      const scale = this._followScale(slot?.follow, boneWorld);
      const cos = Math.cos(-boneWorld.rad);
      const sin = Math.sin(-boneWorld.rad);
      localDx = (worldDx * cos - worldDy * sin) / scale.sx;
      localDy = (worldDx * sin + worldDy * cos) / scale.sy;
    }
    this._writeAttachmentOffset(slot, { x: startOffset.x + localDx, y: startOffset.y + localDy });
  }

  /** 动画模式提示（一次性）：挂图拖拽已转为骨骼关键帧。 */
  _hintAnimateAttachFollowsBone() {
    if (this._attachFollowsBoneHinted) return;
    this._attachFollowsBoneHinted = true;
    this._toast('动画模式：图片跟随骨骼（已打骨骼关键帧）；调整绑定偏移请切「🧩 装配」模式');
  }

  /** 动画模式提示（一次性）：当前无剪辑，编辑不生效。 */
  _hintAnimateNeedsClip() {
    if (this._animateNoClipHinted) return;
    this._animateNoClipHinted = true;
    this._toast('动画模式：请先在时间轴创建/选择剪辑，再编辑动画');
  }

  /**
   * 动画模式：拖挂图 = 移动其骨骼（世界位移反算骨骼父空间局部，打 x/y 关键帧）。
   * 图片跟随骨骼走（挂点偏移不变），与 Spine「动画里动图 = 动骨骼」同语义；
   * 移动量与拖拽位移一致（骨骼位移 = 拖拽世界位移），所见即所得。
   * @param {Object} slot - 主槽位
   * @param {Array<{id:string}>} extraSlots - 多选同拖的其余槽位
   * @param {number} worldDx - 世界位移 X
   * @param {number} worldDy - 世界位移 Y
   * @param {Object} clip - 当前剪辑（调用方保证非空）
   */
  _animateSlotsAsBoneMove(slot, extraSlots, worldDx, worldDy, clip, baselines = null) {
    const slots = [slot, ...extraSlots.map(extra => this._slotById(extra.id))]
      .filter(candidate => candidate?.attachment);
    for (const candidate of slots) {
      if (this._isSlotInteractiveLocked(candidate.id, candidate.bone)) continue;
      const bone = this._boneById(candidate.bone);
      if (!bone || this._isBoneLocked(bone.id)) continue;
      const parent = this._parentWorldTransform(this._boneWorldTransforms(), bone);
      const cos = Math.cos(-parent.rad);
      const sin = Math.sin(-parent.rad);
      const localDx = (worldDx * cos - worldDy * sin) / (parent.sx || 1);
      const localDy = (worldDx * sin + worldDy * cos) / (parent.sy || 1);
      // 基线：鼠标拖拽传按下时刻快照（baselines）——滚动采样会把刚写入的关键帧值
      // 当基线再叠加按下起点的总位移，逐帧滚雪球（n² 级）把部件拖出画布；
      // 键盘 nudge（_nudgeSelection）不传 baselines，步进 delta + 滚动基线语义正确
      const sampled = (baselines && baselines.get(bone.id)) || this._sampledBoneLocal(bone.id) || bone;
      this._ensureTrackAndKey(bone.id, clip, {
        x: Math.round((sampled.x + localDx) * 10) / 10,
        y: Math.round((sampled.y + localDy) * 10) / 10
      });
    }
    this._hintAnimateAttachFollowsBone();
  }

  /** 装配模式多选骨骼：整体移动（绑定挂图随骨骼一起移动）。 */
  _setupMoveExtraBone(extra, worldDx, worldDy) {
    const bone = this._boneById(extra.id);
    if (!bone) return;
    const cos = Math.cos(-extra.parent.rad);
    const sin = Math.sin(-extra.parent.rad);
    this._writeBoneRest(bone, {
      x: Math.round((extra.startLocal.x + (worldDx * cos - worldDy * sin) / (extra.parent.sx || 1)) * 10) / 10,
      y: Math.round((extra.startLocal.y + (worldDx * sin + worldDy * cos) / (extra.parent.sy || 1)) * 10) / 10
    });
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
  }

  /** 动画模式多选骨骼：整体移动（走关键帧路径）。 */
  _animateMoveExtraBone(extra, worldDx, worldDy, clip) {
    if (!clip) return;
    const bone = this._boneById(extra.id);
    if (!bone) return;
    const cos = Math.cos(-extra.parent.rad);
    const sin = Math.sin(-extra.parent.rad);
    const nextX = extra.startLocal.x + (worldDx * cos - worldDy * sin) / (extra.parent.sx || 1);
    const nextY = extra.startLocal.y + (worldDx * sin + worldDy * cos) / (extra.parent.sy || 1);
    const track = (clip.tracks || []).find(candidate => candidate.bone === extra.id);
    if (track) {
      this._upsertKey(track, { t: Math.round(this.previewTime), x: nextX, y: nextY });
      this._markDirty();
    } else {
      this._ensureTrackAndKey(extra.id, clip, { x: nextX, y: nextY });
    }
  }

  /** 为当前剪辑确保骨骼轨道存在并打关键帧（拖拽摆姿势路径）。 */
  _ensureTrackAndKey(boneId, clip, partial) {
    if (!clip) return;
    clip.tracks = clip.tracks || [];
    let track = clip.tracks.find(candidate => candidate.bone === boneId);
    if (!track) {
      const rest = this._boneById(boneId) || {};
      track = { bone: boneId, keys: [{ t: 0, x: rest.x ?? 0, y: rest.y ?? 0, rot: rest.rot ?? 0 }] };
      clip.tracks.push(track);
    }
    this._upsertKey(track, { t: Math.round(this.previewTime), ...partial });
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
  }

  _onCanvasWheel(event) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.9;
    const rect = this.el.canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const before = this._screenToWorld(mx, my);
    this.view.scale = Math.max(0.05, Math.min(12, this.view.scale * factor));
    const after = this._screenToWorld(mx, my);
    this.view.ox += (after.x - before.x) * this.view.scale;
    this.view.oy += (after.y - before.y) * this.view.scale;
  }

  /* ---------------- 面板渲染 ---------------- */

  _renderBoneTree() {
    const container = this.el.boneTree;
    // 递归树展开（折叠节点不展开子级），rows 顺序 = bones 数组的树序
    const rows = [];
    const walk = (node, depth) => {
      rows.push({ node, depth });
      if (this._collapsedBones.has(node.bone.id)) return;
      for (const child of node.children) walk(child, depth + 1);
    };
    for (const root of this._buildBoneTree()) walk(root, 0);

    // 骨骼 → 挂图索引：骨骼树每项下方嵌显示该骨骼的挂图（缩略图 + 名称，点击选中槽位）
    const slotsByBone = new Map();
    for (const slot of this.doc?.slots || []) {
      if (!slot.attachment || slot.attachment.type === 'empty') continue;
      if (!slotsByBone.has(slot.bone)) slotsByBone.set(slot.bone, []);
      slotsByBone.get(slot.bone).push(slot);
    }

    container.innerHTML = rows.map(({ node, depth }) => {
      const bone = node.bone;
      const state = this._boneEffectiveState(bone.id);
      const hasChildren = node.children.length > 0;
      const collapsed = this._collapsedBones.has(bone.id);
      const eyeTitle = state.selfHidden
        ? '自身已隐藏（级联子骨骼），点击显示'
        : state.inheritedHiddenFrom
          ? `继承自父级 ${state.inheritedHiddenFrom} 的隐藏（点击切自身状态）`
          : '点击隐藏（级联子骨骼）';
      const lockTitle = state.selfLocked
        ? '自身已锁定：画布不可点选/拖拽，点击解锁'
        : state.inheritedLockedFrom
          ? `继承自父级 ${state.inheritedLockedFrom} 的锁定（点击切自身状态）`
          : '未锁定：点击锁定防误触（级联子骨骼）';
      const eyeStyle = state.selfHidden
        ? 'background:#3a3a3a;border-color:#666;opacity:.75;'
        : `background:#254830;border-color:#4a8a4a;${state.inheritedHiddenFrom ? 'opacity:.35;' : ''}`;
      const lockStyle = state.selfLocked
        ? 'background:#5a2a2a;border-color:#c0504a;'
        : `background:#26365f;border-color:#5574ad;${state.inheritedLockedFrom ? 'opacity:.35;' : ''}`;
      // 同一骨骼下的挂图按图层 z 降序显示（上=最上层，与「槽位（图层栈）」列表一致），
      // 上下拖动排序后行位置与画布绘制顺序同步变化
      const boundSlots = (slotsByBone.get(bone.id) || []).slice().sort((a, b) => (b.z ?? 0) - (a.z ?? 0));
      // 挂图子行：缩进比骨骼行深一级，眼睛开关 + 缩略图 + 名称；
      // 眼睛=仅编辑器预览显隐（_hiddenSlots，画布下一帧生效），武器/装备等所有挂图均可单独隐藏
      const slotRows = boundSlots.map(slot => {
        const assetId = slot.attachment.assetId || '';
        const item = this.imageCatalog.get(assetId);
        const thumb = item?.url || '';
        const selected = this.selectedSlots.has(slot.id);
        const selfHidden = this._hiddenSlots.has(slot.id);
        const inheritedHidden = !selfHidden && this._isBoneHidden(slot.bone);
        const eyeStyle = selfHidden
          ? 'background:#3a3a3a;border-color:#666;opacity:.85;'
          : `background:#254830;border-color:#4a8a4a;${inheritedHidden ? 'opacity:.35;' : ''}`;
        const eyeTitle = selfHidden ? '仅在编辑器中显示此挂图'
          : inheritedHidden ? `继承自骨骼 ${slot.bone} 链的隐藏（点击切自身状态）`
          : '仅在编辑器中隐藏此挂图';
        const selfLocked = this._lockedSlots.has(slot.id);
        const inheritedLocked = !selfLocked && this._isBoneLocked(slot.bone);
        const lockStyle = selfLocked
          ? 'background:#5a2a2a;border-color:#c0504a;'
          : `background:#26365f;border-color:#5574ad;${inheritedLocked ? 'opacity:.35;' : ''}`;
        const lockTitle = selfLocked
          ? '已锁定部件：画布不可点选/拖拽（点击穿透到下层），点击解锁'
          : inheritedLocked ? `继承自骨骼 ${slot.bone} 链的锁定（点击切自身状态）`
          : '未锁定：点击锁定后画布不可点选（点击穿透到下层），仍可从左侧选中编辑';
        return `<div class="se-bone-slot-row ${selected ? 'selected' : ''}" data-slot-id="${slot.id}" data-asset-id="${assetId}" draggable="true"
          style="padding-left:${24 + depth * 16}px;display:flex;align-items:center;gap:5px;margin:1px 0;cursor:pointer;
            ${selected ? 'background:#2a3a52;border-radius:4px;' : ''}${selfHidden || inheritedHidden ? 'opacity:.55;' : ''}"
          title="挂图槽位 ${slot.id}——点击选中；上下拖动调整图层顺序（上=最上层）；眼睛=仅编辑器显隐；锁=画布不可点选；右键=部件菜单（显隐/锁定/解绑/层序/图片）">
          <button class="se-tgl" data-kind="vis" title="${eyeTitle}"
            style="flex:none;width:20px;height:18px;padding:0;font-size:10px;line-height:1;border-radius:3px;border:1px solid;cursor:pointer;${eyeStyle}">${selfHidden ? '🚫' : '👁'}</button>
          <button class="se-tgl" data-kind="lock" title="${lockTitle}"
            style="flex:none;width:20px;height:18px;padding:0;font-size:10px;line-height:1;border-radius:3px;border:1px solid;cursor:pointer;${lockStyle}">${selfLocked ? '🔒' : '🔓'}</button>
          ${thumb ? `<img src="${thumb}" draggable="false" style="width:18px;height:18px;object-fit:contain;flex:none;border-radius:2px;background:#1a2238;" alt="">` : '<span style="flex:none;width:18px;text-align:center;font-size:10px;">🖼</span>'}
          <span style="font-size:11px;color:${selected ? '#ffd479' : '#9aa5c0'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${SkeletonEditor._displayName(assetId) || slot.id}</span>
        </div>`;
      }).join('');
      return `
      <div class="se-bone-item ${this.selectedBones.has(bone.id) ? 'selected' : ''}" data-id="${bone.id}" draggable="true"
        style="padding-left:${4 + depth * 16}px;">
        <span class="se-collapse" data-collapse="${hasChildren ? '1' : ''}" title="${collapsed ? '展开子骨骼' : '折叠子骨骼'}"
          style="flex:none;width:14px;font-size:10px;color:#9aa5c0;text-align:center;cursor:${hasChildren ? 'pointer' : 'default'};">${hasChildren ? (collapsed ? '▸' : '▾') : ''}</span>
        <button class="se-tgl" data-kind="vis" title="${eyeTitle}"
          style="flex:none;width:20px;height:18px;padding:0;font-size:10px;line-height:1;border-radius:3px;border:1px solid;cursor:pointer;${eyeStyle}">${state.selfHidden ? '🚫' : '👁'}</button>
        <button class="se-tgl" data-kind="lock" title="${lockTitle}"
          style="flex:none;width:20px;height:18px;padding:0;font-size:10px;line-height:1;border-radius:3px;border:1px solid;cursor:pointer;${lockStyle}">${state.selfLocked ? '🔒' : '🔓'}</button>
        <span class="name">${SkeletonEditor._displayName(bone.id)}</span>
        ${bone.inherit && bone.inherit !== 'normal'
          ? `<span title="继承模式：${INHERIT_MODE_OPTIONS.find(option => option.value === bone.inherit)?.label || bone.inherit}"
              style="flex:none;font-size:10px;color:#ffd479;padding:0 3px;border:1px solid #6b5a2a;border-radius:3px;">${INHERIT_BADGE_TEXT[bone.inherit] || '?'}</span>`
          : ''}
      </div>${slotRows}`;
    }).join('');

    for (const item of container.querySelectorAll('.se-bone-item')) {
      item.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey) return; // Ctrl 点击走 mousedown 加选
        const boneId = item.dataset.id;
        if (event.target.closest('[data-collapse="1"]')) {
          if (this._collapsedBones.has(boneId)) this._collapsedBones.delete(boneId);
          else this._collapsedBones.add(boneId);
          this._renderBoneTree();
          return;
        }
        const button = event.target.closest('.se-tgl');
        if (button) {
          if (button.dataset.kind === 'vis') {
            if (this._hiddenBones.has(boneId)) this._hiddenBones.delete(boneId);
            else this._hiddenBones.add(boneId);
          } else if (this._lockedBones.has(boneId)) this._lockedBones.delete(boneId);
          else this._lockedBones.add(boneId);
          this._renderBoneTree();
          this._renderSlotList(); // 槽位继承骨骼链状态，同步刷新
          return;
        }
        this._releaseSelectionLockOnSelect(null, boneId);
        this.selectedBone = boneId;
        this.selectedSlot = null;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
      });

      // Ctrl+点击 = 加选/减选骨骼（不开始拖拽）
      item.addEventListener('mousedown', event => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        this._toggleBoneInSelection(item.dataset.id);
        this._renderBoneTree();
        this._renderInspector();
      });

      // 拖拽改父子/排序：行中部 50% = 设为目标子级；上/下 25% = 插到目标前/后（同级）
      item.addEventListener('dragstart', event => {
        event.dataTransfer.setData('text/se-bone', item.dataset.id);
        event.dataTransfer.effectAllowed = 'move';
      });
      item.addEventListener('dragover', event => {
        if (![...(event.dataTransfer.types || [])].includes('text/se-bone')) return;
        event.preventDefault();
        const zone = this._dropZoneOf(item, event.clientY);
        event.dataTransfer.dropEffect = 'move';
        item.style.outline = zone === 'child' ? '1px dashed #ffd479' : '1px solid #2a4a3e';
        item.style.borderTop = zone === 'before' ? '2px solid #4CAF50' : '';
        item.style.borderBottom = zone === 'after' ? '2px solid #4CAF50' : '';
      });
      item.addEventListener('dragleave', () => this._clearDropHint(item));
      item.addEventListener('drop', event => {
        event.preventDefault();
        this._clearDropHint(item);
        const boneId = event.dataTransfer.getData('text/se-bone');
        const targetId = item.dataset.id;
        if (!boneId || boneId === targetId) return;
        const zone = this._dropZoneOf(item, event.clientY);
        const target = this._boneById(targetId);
        if (zone === 'child') {
          if (!this._reparentBone(boneId, targetId)) this._toast('禁止投放：目标是自身/子孙或根骨骼不可移动', true);
        } else {
          // 同级插入：父 = 目标的父；before = 目标（上区）或目标的下一个同级（下区）
          let beforeId = targetId;
          if (zone === 'after') {
            const list = this.doc.bones;
            const at = list.indexOf(target);
            const next = list.slice(at + 1).find(candidate => (candidate.parent || null) === (target.parent || null));
            beforeId = next ? next.id : null;
          }
          if (!this._reparentBone(boneId, target.parent || null, beforeId)) this._toast('禁止投放：目标是自身/子孙或根骨骼不可移动', true);
        }
      });
    }

    // 挂图子行事件：眼睛 = 仅编辑器显隐；点击 = 选中槽位（画布高亮 + 检查器）；右键 = 图片菜单（绑定/解绑等）
    for (const row of container.querySelectorAll('.se-bone-slot-row')) {
      const rowSlotId = row.dataset.slotId;
      // 上下拖动 = 调整图层顺序（z，上=最上层），与下方「槽位（图层栈）」列表共用同一排序事务
      row.addEventListener('dragstart', event => {
        event.stopPropagation();
        this._slotDrag = { id: rowSlotId, overId: null, position: null };
        event.dataTransfer.setData('text/se-slot-order', rowSlotId);
        event.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('dragend', () => {
        this._slotDrag = null;
        this._clearSlotDropIndicators(container);
      });
      row.addEventListener('dragover', event => {
        const drag = this._slotDrag;
        if (!drag || drag.id === rowSlotId) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        const rect = row.getBoundingClientRect();
        const position = (event.clientY - rect.top) < rect.height / 2 ? 'above' : 'below';
        if (drag.overId !== rowSlotId || drag.position !== position) {
          this._clearSlotDropIndicators(container);
          drag.overId = rowSlotId;
          drag.position = position;
          row.classList.add(position === 'above' ? 'drop-above' : 'drop-below');
        }
      });
      row.addEventListener('dragleave', event => {
        if (row.contains(event.relatedTarget)) return;
        row.classList.remove('drop-above', 'drop-below');
      });
      row.addEventListener('drop', event => {
        event.preventDefault();
        event.stopPropagation();
        this._clearSlotDropIndicators(container);
        const drag = this._slotDrag;
        this._slotDrag = null;
        if (!drag || drag.id === rowSlotId) return;
        const rect = row.getBoundingClientRect();
        const position = (event.clientY - rect.top) < rect.height / 2 ? 'above' : 'below';
        this._reorderSlotByDrag(drag.id, rowSlotId, position);
      });
      row.addEventListener('click', event => {
        event.stopPropagation();
        const slotId = row.dataset.slotId;
        // 眼睛开关：仅编辑器预览显隐（与槽位列表同一 _hiddenSlots 机制）
        const toggle = event.target.closest('.se-tgl');
        if (toggle?.dataset.kind === 'vis') {
          if (this._hiddenSlots.has(slotId)) this._hiddenSlots.delete(slotId);
          else this._hiddenSlots.add(slotId);
          this._renderBoneTree();
          this._renderSlotList();
          return;
        }
        // 部件锁：画布不可点选/拖拽（点击穿透到下层），与槽位列表 🔒 双向同步
        if (toggle?.dataset.kind === 'lock') {
          this._toggleSlotInteractiveLock(slotId);
          return;
        }
        const slot = this._slotById(slotId);
        if (!slot) return;
        this._releaseSelectionLockOnSelect(slotId, slot.bone);
        this.selectedBone = slot.bone;
        this.selectedSlot = slotId;
        if (slot.attachment?.assetId) this._selectedImageId = slot.attachment.assetId;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
      });
      row.addEventListener('contextmenu', event => {
        event.preventDefault();
        event.stopPropagation();
        const slot = this._slotById(row.dataset.slotId);
        if (!slot) return;
        if (this.selectedSlot !== slot.id) {
          this._releaseSelectionLockOnSelect(slot.id, slot.bone);
          this.selectedBone = slot.bone;
          this.selectedSlot = slot.id;
          if (slot.attachment?.assetId) this._selectedImageId = slot.attachment.assetId;
          this._renderBoneTree();
          this._renderSlotList();
          this._renderInspector();
        }
        // 与画布右键同一套部件菜单（显隐/锁定/锁定选中/解绑/恢复大小/刷新/层序/图片）
        this._showContextMenu(event, this._buildSlotContextMenuItems(slot.id), SkeletonEditor._displayName(slot.id));
      });
    }
  }

  /** 行内投放区域：上 25% = before，下 25% = after，中间 = child。 */
  _dropZoneOf(item, clientY) {
    const rect = item.getBoundingClientRect();
    const ratio = (clientY - rect.top) / Math.max(1, rect.height);
    if (ratio < 0.25) return 'before';
    if (ratio > 0.75) return 'after';
    return 'child';
  }

  _clearDropHint(item) {
    item.style.outline = '';
    item.style.borderTop = '';
    item.style.borderBottom = '';
  }

  /** 拖拽改父子/排序（防环；根骨骼不可动）。beforeId 非空 = 插到该同级之前。 */
  _reparentBone(boneId, newParentId, beforeId = null) {
    const bone = this._boneById(boneId);
    if (!bone || boneId === this.doc.bones[0]?.id) return false;
    let cursor = newParentId || null;
    while (cursor) {
      if (cursor === boneId) return false; // 目标父是自身或子孙
      cursor = this._boneById(cursor)?.parent || null;
    }
    this._pushHistory();
    bone.parent = newParentId || null;
    const list = this.doc.bones;
    list.splice(list.indexOf(bone), 1);
    if (beforeId) {
      const at = list.findIndex(candidate => candidate.id === beforeId);
      if (at >= 0) list.splice(at, 0, bone);
      else list.push(bone);
    } else if (newParentId) {
      let at = list.findIndex(candidate => candidate.id === newParentId) + 1;
      while (at < list.length && list[at].parent === newParentId) at += 1;
      list.splice(at, 0, bone);
    } else {
      list.push(bone);
    }
    this._markDirty();
    this._renderBoneTree();
    this._renderInspector();
    return true;
  }

  /* ---------------- 编辑模式 & 方向预览 ---------------- */

  _setEditMode(mode) {
    if (this.editMode === mode) return;
    this.editMode = mode;
    this._refreshModeButtons();
    this._applyModeChrome(); // 装配态隐藏底部动画控件（无帧概念）
    if (this.editMode === 'setup') {
      this._toast('装配模式（绑定态）：编辑的是所有动画共用的基准——骨骼静止姿态 + 挂点绑定');
    } else if (!this._clip()) {
      this._toast('动画模式：尚未创建剪辑——请先在时间轴「＋新建剪辑」再编辑（当前拖拽不生效）');
    } else {
      this._toast('动画模式：骨骼带动图片，拖拽实时打关键帧');
    }
    this._renderTimeline(); // 刷新模式提示条
  }

  _refreshModeButtons() {
    const $ = id => document.getElementById(id);
    const setup = $('se-mode-setup');
    const animate = $('se-mode-animate');
    if (setup) setup.style.background = this.editMode === 'setup' ? '#2a4a3e' : '';
    if (animate) animate.style.background = this.editMode === 'animate' ? '#2a4a3e' : '';
  }

  /** 是否整帧（序列帧）模式资产：这类资产只有帧表、没有骨骼绑定，装配/动画双模式语义不适用。 */
  _isFrameModeAsset() {
    return this.doc?.meta?.frameMode === true;
  }

  /** 是否为「装配（绑定态）」：底部不出现任何帧/时间轴 UI；整帧模式资产不受此限（它只有帧）。 */
  _isSetupBindMode() {
    return this.editMode === 'setup' && !this._isFrameModeAsset();
  }

  /**
   * 模式切换后的界面装饰：装配模式下隐藏底部全部动画控件（类型/剪辑/播放/关键帧/轨道/曲线入口），
   * 时间轴区改为「骨骼 ↔ 基础图片」绑定关系清单——装配只有绑定，没有帧概念。
   */
  _applyModeChrome() {
    const bindMode = this._isSetupBindMode();
    const tools = document.getElementById('se-anim-tools');
    if (tools) tools.style.display = bindMode ? 'none' : 'contents';
    // 装配态工具栏全空：连工具条一起隐藏，避免留一条空条
    const toolbar = tools?.parentElement;
    if (toolbar) toolbar.style.display = bindMode ? 'none' : '';
    // 动作×方向覆盖条属于剪辑（帧）视图，装配态一并隐藏——绑定关系统一由下方清单表达
    const coverage = document.getElementById('se-action-coverage');
    if (coverage) coverage.style.display = bindMode ? 'none' : 'flex';
    const panel = document.getElementById('se-skeletal-panel');
    const framesPanel = document.getElementById('se-frames-panel');
    if (bindMode) {
      // 装配态强制骨骼视图：序列帧视图属于动画录制，不在此模式出现
      this.animMode = 'skeletal';
      this.playing = false;
      this._syncPlayButtons();
      if (panel) panel.style.display = '';
      if (framesPanel) framesPanel.style.display = 'none';
      const select = document.getElementById('se-anim-mode');
      if (select) select.value = 'skeletal';
    }
  }

  _setPreviewDirection(dir) {
    this.previewDirection = dir;
    this._refreshDirectionButtons();
    // 序列帧面板：方向行与顶部预览方向按钮联动
    if (this.animMode === 'frames') {
      this._frDir = this._lpcDirectionKey(dir);
      this._staticFrameIndex = null;
      this._renderFramesPanel();
    }
    // 骨骼动画（动画模式）：方向 = 编辑目标——联动切到该方向的剪辑变体。
    // 正/侧/背各自独立剪辑、独立调整，互不串扰（此前方向只切预览不切剪辑，
    // 侧面预览下打的帧会落进正面剪辑 = 正侧面互相关联）；
    // 缺失的方向变体自动按正面剪辑复制创建（先默认与正面动作一样）。
    if (this.editMode === 'animate' && this.animMode === 'skeletal') {
      this._switchToDirectionClip(dir);
    }
    // 检查器显示当前方向的有效偏移/骨骼静止值（切换方向后需刷新，避免显示上一方向的旧值）
    this._renderInspector();
    this._draw();
  }

  /**
   * 动画模式下按预览方向联动剪辑变体（方向 = 编辑目标）：
   *  - 动作族无任何方向变体（单方向动作，方向由镜像/帧表表达）→ 不动；
   *  - ${action}_${dir} 已存在 → 直接切换；
   *  - 正/侧/背缺失 → 自动创建：深拷贝正面剪辑（正面也缺则拷当前剪辑），随后各自独立调整；
   *  - 斜向缺失 → 保持当前剪辑（运行时按 SKELETON_DIAGONAL_FALLBACK 回退正/背面，不自动建）。
   * _selectClip 会按剪辑名后缀回向同步预览方向：currentClip 已等于目标时提前返回，防递归。
   */
  _switchToDirectionClip(dir) {
    const action = stripFormSuffix(String(this.currentClip || ''));
    if (!action) return;
    const clips = this.doc.clips || [];
    const hasName = name => clips.some(clip => clip.name === name);
    const isDirectional = clips.some(clip =>
      this._directionFromClip(clip.name) && stripFormSuffix(clip.name) === action);
    if (!isDirectional) return;
    const exact = `${action}_${dir}`;
    if (hasName(exact)) {
      if (this.currentClip !== exact) this._selectClip(exact);
      return;
    }
    if (dir !== 'down' && dir !== 'side' && dir !== 'up') return;
    const sourceName = hasName(`${action}_down`) ? `${action}_down` : this.currentClip;
    const source = clips.find(clip => clip.name === sourceName);
    if (!source) return;
    this._pushHistory();
    const clone = JSON.parse(JSON.stringify(source));
    clone.name = exact;
    clips.push(clone);
    this._markDirty();
    this._toast(`已创建方向变体 ${SkeletonEditor._displayName(exact)}（默认与 ${SkeletonEditor._displayName(sourceName)} 一致，可独立调整）`);
    this._afterDocChange();
    this._selectClip(exact);
  }

  _refreshDirectionButtons() {
    for (const d of SKELETON_DIRECTION_KEYS) {
      const btn = document.getElementById(`se-dir-${d}`);
      if (btn) btn.style.background = this.previewDirection === d ? '#2a4a3e' : '';
    }
  }

  /** 显示模式切换：'all' 图片+骨架 | 'bones' 仅骨架 | 'images' 仅图片。 */
  _setDisplayMode(mode) {
    if (this.displayMode === mode) return;
    this.displayMode = mode;
    this._refreshDisplayButtons();
    this._draw();
    const labels = { all: '图片+骨架', bones: '仅骨架（挂件已隐藏，骨骼名已标注）', images: '仅图片（骨骼线已隐藏）' };
    this._toast(`显示：${labels[mode] || mode}`);
  }

  _refreshDisplayButtons() {
    for (const mode of ['all', 'bones', 'images']) {
      const btn = document.getElementById(`se-disp-${mode}`);
      if (btn) btn.style.background = this.displayMode === mode ? '#2a4a3e' : '';
    }
  }

  /** 剪辑名后缀推断方向：_down/_up/_side/_SE/_SW/_NE/_NW → 方向；无后缀返回 null。 */
  _directionFromClip(clipName) {
    const str = String(clipName || '');
    if (str.endsWith('_down')) return 'down';
    if (str.endsWith('_up')) return 'up';
    if (str.endsWith('_side')) return 'side';
    for (const key of ['SE', 'SW', 'NE', 'NW']) {
      if (str.endsWith(`_${key}`)) return key;
    }
    return null;
  }

  /** 当前预览方向下，三态头部槽位是否应显示（资产感知：缺形态槽回退正面槽）。仅影响编辑器画布预览，不覆写 JSON。 */
  _isHeadSlotVisibleInPreview(slotId) {
    const hasSlot = (base, form) => (this.doc.slots || []).some(slot => slot.id === `${base}${form}`);
    return resolveHeadSlotVisibility(this.previewDirection, slotId, hasSlot);
  }

  _renderSlotList() {
    const container = this.el.slotList;
    // 图层栈显示：z 降序 = 最上层在列表最顶（与 Photoshop 图层面板同惯例）
    const slots = [...(this.doc.slots || [])].sort((a, b) => (b.z ?? 0) - (a.z ?? 0));
    container.innerHTML = slots.length > 0 ? slots.map((slot, index) => {
      const selfHidden = this._hiddenSlots.has(slot.id);
      const selfLocked = this._lockedSlots.has(slot.id);
      // 继承：所属骨骼链被隐藏/锁定（画布交互同样生效，此处补图标提示）
      const boneHidden = this._isBoneHidden(slot.bone);
      const boneLocked = this._isBoneLocked(slot.bone);
      const inheritedHidden = !selfHidden && boneHidden;
      const inheritedLocked = !selfLocked && boneLocked;
      const eyeStyle = selfHidden
        ? 'background:#3a3a3a;border-color:#666;opacity:.85;'
        : `background:#254830;border-color:#4a8a4a;${inheritedHidden ? 'opacity:.35;' : ''}`;
      const lockStyle = selfLocked
        ? 'background:#5a2a2a;border-color:#c0504a;'
        : `background:#26365f;border-color:#5574ad;${inheritedLocked ? 'opacity:.35;' : ''}`;
      const eyeTitle = selfHidden ? '仅在编辑器中显示此槽位附件'
        : inheritedHidden ? `继承自骨骼 ${slot.bone} 链的隐藏（点击切自身状态）`
        : '仅在编辑器中隐藏此槽位附件';
      const lockTitle = selfLocked ? '已锁定：画布不可点选/拖拽，点击解锁'
        : inheritedLocked ? `继承自骨骼 ${slot.bone} 链的锁定（点击切自身状态）`
        : '未锁定：点击锁定防误触';
      return `
      <div class="se-slot-item ${this.selectedSlots.has(slot.id) ? 'selected' : ''}" data-id="${slot.id}"
        draggable="true" title="拖动调整图层顺序（z）；右键=置顶/上一层/下一层/置底"
        style="${selfHidden || boneHidden ? 'opacity:.55;' : ''}">
        <button class="se-tgl" data-kind="vis" title="${eyeTitle}"
          style="flex:none;width:20px;height:18px;padding:0;font-size:10px;line-height:1;border-radius:3px;border:1px solid;cursor:pointer;${eyeStyle}">${selfHidden ? '🚫' : '👁'}</button>
        <button class="se-tgl" data-kind="lock" title="${lockTitle}"
          style="flex:none;width:20px;height:18px;padding:0;font-size:10px;line-height:1;border-radius:3px;border:1px solid;cursor:pointer;${lockStyle}">${selfLocked ? '🔒' : '🔓'}</button>
        <span class="name">${SkeletonEditor._displayName(slot.id)} · ${SkeletonEditor._attachmentType(slot.attachment?.type)} · 骨骼(bone):${SkeletonEditor._displayName(slot.bone)} · z${slot.z}</span>
      </div>`;
    }).join('') : '<div class="se-empty">暂无槽位</div>';
    for (const item of container.querySelectorAll('.se-slot-item')) {
      item.addEventListener('click', event => {
        const toggle = event.target.closest('.se-tgl');
        const slotId = item.dataset.id;
        if (toggle) {
          if (toggle.dataset.kind === 'vis') {
            if (this._hiddenSlots.has(slotId)) this._hiddenSlots.delete(slotId);
            else this._hiddenSlots.add(slotId);
            this._renderBoneTree();
            this._renderSlotList();
          } else {
            this._toggleSlotInteractiveLock(slotId);
          }
          return;
        }
        if (event.ctrlKey || event.metaKey) {
          // Ctrl+点击 = 加选/减选槽位（不抢占骨骼选中）
          this._releaseSelectionLockOnSelect(null, this.selectedBone);
          this._toggleSlotInSelection(slotId);
        } else {
          this._releaseSelectionLockOnSelect(slotId, this.selectedBone);
          this.selectedSlot = slotId; // 单选语义：不再联动改 selectedBone
        }
        // 图片库联动高亮：选中槽位时同步高亮其引用图片
        this._selectedImageId = this._slotById(slotId)?.attachment?.assetId || this._selectedImageId;
        this._renderSlotList();
        this._renderBoneTree();
        this._renderInspector();
        this._renderImageLib();
      });
    }
    // 拖拽排序（z）+ 右键层序菜单（置顶/上一层/下一层/置底，与画布右键同款）
    for (const item of container.querySelectorAll('.se-slot-item')) {
      const slotId = item.dataset.id;
      item.addEventListener('contextmenu', event => {
        event.preventDefault();
        event.stopPropagation();
        if (this.selectedSlot !== slotId) {
          this._releaseSelectionLockOnSelect(slotId, this.selectedBone);
          this.selectedSlot = slotId;
          this._renderSlotList();
          this._renderBoneTree();
          this._renderInspector();
        }
        // 与画布右键同一套部件菜单（显隐/锁定/锁定选中/解绑/恢复大小/刷新/层序/图片）
        this._showContextMenu(event, this._buildSlotContextMenuItems(slotId), SkeletonEditor._displayName(slotId));
      });
      item.addEventListener('dragstart', event => {
        this._slotDrag = { id: slotId, overId: null, position: null };
        event.dataTransfer.setData('text/se-slot-order', slotId);
        event.dataTransfer.effectAllowed = 'move';
      });
      item.addEventListener('dragend', () => {
        this._slotDrag = null;
        this._clearSlotDropIndicators(container);
      });
      item.addEventListener('dragover', event => {
        if (!this._slotDrag || this._slotDrag.id === slotId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = item.getBoundingClientRect();
        const position = (event.clientY - rect.top) < rect.height / 2 ? 'above' : 'below';
        if (this._slotDrag.overId !== slotId || this._slotDrag.position !== position) {
          this._slotDrag.overId = slotId;
          this._slotDrag.position = position;
          this._clearSlotDropIndicators(container);
          item.classList.add(position === 'above' ? 'drop-above' : 'drop-below');
        }
      });
    }
    // 容器级 drop 监听只绑一次（innerHTML 重渲染不清除容器自身监听，避免重复叠加）
    if (!container._slotOrderDropBound) {
      container._slotOrderDropBound = true;
      container.addEventListener('drop', event => {
        event.preventDefault();
        const drag = this._slotDrag;
        if (!drag?.overId) return;
        this._reorderSlotByDrag(drag.id, drag.overId, drag.position);
      });
      container.addEventListener('dragover', event => {
        if (this._slotDrag) event.preventDefault();
      });
    }
  }

  /** 清除槽位列表的拖放插入指示线。 */
  _clearSlotDropIndicators(container) {
    for (const row of container.querySelectorAll('.drop-above, .drop-below')) {
      row.classList.remove('drop-above', 'drop-below');
    }
  }

  /**
   * 拖拽排序落点：把拖动槽位插到目标槽位上/下沿，随后全量重排 z 为 0..n-1。
   * 列表为 z 降序显示（上=最上层），因此「视觉上方」= 更高层。
   */
  _reorderSlotByDrag(dragId, overId, position) {
    const slots = [...(this.doc.slots || [])].sort((a, b) => (b.z ?? 0) - (a.z ?? 0)); // [0]=最上层
    const from = slots.findIndex(slot => slot.id === dragId);
    if (from < 0 || !slots.some(slot => slot.id === overId) || dragId === overId) return;
    this._pushHistory();
    const [moved] = slots.splice(from, 1);
    let target = slots.findIndex(slot => slot.id === overId);
    if (position === 'below') target += 1; // 视觉下方 = 更低层 = 插到目标之后
    slots.splice(target, 0, moved);
    // 降序数组反写 z：数组越靠前 z 越大（最上层）
    slots.forEach((slot, slotIndex) => { slot.z = slots.length - 1 - slotIndex; });
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
    this._renderSlotList();
    this._renderBoneTree();
    this._renderInspector();
  }

  /** 图片库条目/画布图片的 manifest 路径（sourceFile）。 */
  _imageEntryPath(assetId) {
    return this.imageCatalog.get(assetId)?.entry?.sourceFile || '';
  }

  /**
   * 按源文件路径反查已登记图片 ID（路径编辑的落地方式：资产须先在图片库登记 manifest）。
   * 匹配规则：①sourceFile 精确相等；②唯一后缀命中（允许只输入尾部短路径）。
   * @param {string} path - 用户输入的路径（正反斜杠均兼容）
   * @returns {string|null} 命中的 assetId；未命中/多义命中返回 null
   */
  _findAssetIdBySourceFile(path) {
    const value = String(path || '').trim().replace(/\\/g, '/');
    if (!value) return null;
    for (const [assetId, item] of this.imageCatalog.entries()) {
      if (String(item.entry?.sourceFile || '').replace(/\\/g, '/') === value) return assetId;
    }
    const suffixHits = [];
    for (const [assetId, item] of this.imageCatalog.entries()) {
      const source = String(item.entry?.sourceFile || '').replace(/\\/g, '/');
      if (source.endsWith(value)) suffixHits.push(assetId);
    }
    return suffixHits.length === 1 ? suffixHits[0] : null;
  }

  /* ---------------- 半自动装配：切件模式 ---------------- */

  /** 命名 → 骨骼自动映射（人形装配约定；匹配不到回落当前选中骨骼）。 */
  static RIG_PART_MAP = {
    head: 'head', 'head-front': 'head', 'head-side': 'head', 'head-back': 'head',
    torso: 'torso', body: 'torso', pelvis: 'hips',
    'upper-arm-l': 'armUL', 'upper-arm-r': 'armUR', armul: 'armUL', armur: 'armUR',
    'fore-arm-l': 'armFL', 'fore-arm-r': 'armFR', arml: 'armFL', armr: 'armFR',
    'thigh-l': 'thighL', 'thigh-r': 'thighR', thighl: 'thighL', thighr: 'thighR',
    'calf-l': 'calfL', 'calf-r': 'calfR', calfl: 'calfL', calfr: 'calfR',
    'skirt-front': 'torso', 'skirt-back': 'torso', skirt: 'torso',
    weapon: 'armFR', 'weapon-axe': 'armFR', 'weapon-spear': 'back'
  };

  static RIG_PART_NAMES = [
    'head', 'head-front', 'head-side', 'head-back',
    'torso', 'torso-front', 'torso-side', 'torso-back', 'pelvis',
    'upper-arm-l', 'upper-arm-r', 'fore-arm-l', 'fore-arm-r',
    'thigh-l', 'thigh-r', 'calf-l', 'calf-r',
    'skirt-front', 'skirt-back', 'weapon', 'weapon-front', 'weapon-side', 'weapon-back'
  ];

  /** 命名 → 中文(英文) 显示文本（骨骼/槽位/图片通用）。 */
  static _displayName(id) {
    const map = {
      // 骨骼
      root: '根(root)', hips: '胯(hips)', torso: '躯干(torso)', head: '头(head)',
      armUL: '左上臂(armUL)', armUR: '右上臂(armUR)', armFL: '左前臂(armFL)', armFR: '右前臂(armFR)',
      thighL: '左大腿(thighL)', thighR: '右大腿(thighR)', calfL: '左小腿(calfL)', calfR: '右小腿(calfR)',
      back: '背(back)',
      // 部件分类
      arm: '手臂(arm)', leg: '腿部(leg)', skirt: '裙(skirt)', weapon: '武器(weapon)',
      // weaponKey / direction
      axe: '斧(axe)', spear: '枪(spear)',
      front: '正面(front)', side: '侧面(side)',
      // 槽位
      shadow: '影子(shadow)', spearBack: '背枪(spearBack)', skirtBack: '背裙(skirtBack)',
      toolHand: '手持(toolHand)', torsoSlot: '躯干图(torsoSlot)', skirtFront: '前裙(skirtFront)',
      headFront: '正面头(headFront)', headSide: '侧面头(headSide)', headBack: '背面头(headBack)',
      weaponSpear: '手持枪(weaponSpear)', weaponSkinningKnife: '手持剥皮刀(weaponSkinningKnife)',
      weaponWolfFang: '手持狼牙(weaponWolfFang)', weaponBow: '手持弓(weaponBow)', weaponStaff: '手持符杖(weaponStaff)',
      weaponAxe: '手持斧(weaponAxe)', axeBack: '背斧(axeBack)',
      armor: '护甲(armor)',
      // 剪辑
      idle_down: '待机-下(idle_down)', idle_up: '待机-上(idle_up)', idle_side: '待机-侧(idle_side)',
      walk_down: '行走-下(walk_down)', walk_up: '行走-上(walk_up)', walk_side: '行走-侧(walk_side)',
      walk_SE: '行走-右下(walk_SE)', walk_SW: '行走-左下(walk_SW)',
      walk_NE: '行走-右上(walk_NE)', walk_NW: '行走-左上(walk_NW)',
      jump: '跳跃(jump)', jump_down: '跳跃-下(jump_down)', jump_side: '跳跃-侧(jump_side)',
      jump_up: '跳跃-上(jump_up)', attack: '攻击(attack)',
      gather: '采集(gather)', logging: '砍伐(logging)', mining: '挖矿(mining)', fishing: '钓鱼(fishing)',
      climb_back: '攀爬(climb_back)', sleep: '睡觉(sleep)', stretcher: '担架(stretcher)',
      death: '死亡(death)', soul: '灵魂(soul)',
      // 裸动作名（clip 下拉一级组显示）+ 标准动作集补录
      idle: '待机(idle)', walk: '行走(walk)',
      hurt: '受击(hurt)',
      sit: '坐下(sit)', sit_up: '起身-坐(sit_up)',
      lie: '躺下(lie)', lie_up: '起身-躺(lie_up)',
      attack_down: '攻击-下(attack_down)', attack_side: '攻击-侧(attack_side)', attack_up: '攻击-上(attack_up)',
      legThighL: '左大腿(legThighL)', legThighR: '右大腿(legThighR)',
      legCalfL: '左小腿(legCalfL)', legCalfR: '右小腿(legCalfR)',
      // 图片 assetId 通用部件名（剥离 player.parts. 前缀后的 key）
      'head-front': '正面头(head-front)', 'head-side': '侧面头(head-side)', 'head-back': '背面头(head-back)',
      'torso-front': '正面躯干(torso-front)', 'torso-side': '侧面躯干(torso-side)', 'torso-back': '背面躯干(torso-back)',
      'upper-arm-l': '左上臂(upper-arm-l)', 'upper-arm-r': '右上臂(upper-arm-r)',
      'fore-arm-l': '左前臂(fore-arm-l)', 'fore-arm-r': '右前臂(fore-arm-r)',
      'thigh-l': '左大腿(thigh-l)', 'thigh-r': '右大腿(thigh-r)',
      'calf-l': '左小腿(calf-l)', 'calf-r': '右小腿(calf-r)',
      'skirt-front': '前裙(skirt-front)', 'skirt-back': '背裙(skirt-back)',
      'weapon-spear': '枪(weapon-spear)', 'weapon-axe': '斧(weapon-axe)',
      'weapon-skinningKnife': '剥皮刀(weapon-skinningKnife)', 'weapon-wolfFang': '狼牙(weapon-wolfFang)',
      'weapon-bow': '短弓(weapon-bow)', 'weapon-staff': '符杖(weapon-staff)',
      'weapon-front': '正面武器(weapon-front)', 'weapon-side': '侧面武器(weapon-side)', 'weapon-back': '背面武器(weapon-back)',
      'armor-leather': '皮甲(armor-leather)', 'armor-iron': '铁甲(armor-iron)',
      // 方向 / 朝向 / 左右（部件 direction / side 字段）
      back: '背面(back)', left: '左(left)', right: '右(right)',
      // 部件分类（未收录的种族/器械）
      wolf: '狼(wolf)', horse: '马(horse)', rider: '骑手(rider)', ram: '冲车(ram)',
      catapult: '投石机(catapult)', tower: '塔楼(tower)',
      // 坐骑 / NPC / 器械完整 assetId（物种前缀区分同名词，如狼头 vs 马头）
      'wolf.parts.body': '狼身(body)', 'wolf.parts.neck': '狼颈(neck)', 'wolf.parts.head': '狼头(head)',
      'wolf.parts.jaw': '狼颚(jaw)', 'wolf.parts.tail': '狼尾(tail)',
      'wolf.parts.leg-upper': '狼大腿(leg-upper)', 'wolf.parts.leg-lower': '狼小腿(leg-lower)',
      'horse.parts.body': '马身(body)', 'horse.parts.neck': '马颈(neck)', 'horse.parts.head': '马头(head)',
      'horse.parts.tail': '马尾(tail)', 'horse.parts.saddle': '马鞍(saddle)',
      'horse.parts.leg-upper': '马大腿(leg-upper)', 'horse.parts.leg-lower': '马小腿(leg-lower)',
      'rider.parts.torso': '骑手躯干(torso)', 'rider.parts.head': '骑手头(head)',
      'rider.parts.arm-upper': '骑手上臂(arm-upper)', 'rider.parts.arm-fore': '骑手前臂(arm-fore)',
      'ram.parts.base': '冲车底座(base)', 'ram.parts.roof': '冲车顶棚(roof)', 'ram.parts.cover': '冲车护板(cover)',
      'ram.parts.arm': '冲车撞杆(arm)', 'ram.parts.head': '冲车头锤(head)', 'ram.parts.wheel': '冲车轮(wheel)',
      'ram.parts.pusher': '冲车推手(pusher)',
      'catapult.parts.base': '投石机底座(base)', 'catapult.parts.wheel': '投石机轮(wheel)',
      'catapult.parts.frame': '投石机框架(frame)', 'catapult.parts.arm': '投石机投臂(arm)',
      'catapult.parts.sling': '投石机弹兜(sling)', 'catapult.parts.weight': '投石机配重(weight)',
      'catapult.parts.stone': '投石机石弹(stone)',
      'tower.parts.base': '塔楼底座(base)', 'tower.parts.wheel': '塔楼轮(wheel)',
      'tower.parts.body-1': '塔楼身1(body-1)', 'tower.parts.body-2': '塔楼身2(body-2)', 'tower.parts.body-3': '塔楼身3(body-3)',
      'tower.parts.platform': '塔楼平台(platform)', 'tower.parts.ladder': '塔楼梯(ladder)', 'tower.parts.shield': '塔楼盾板(shield)'
    };
    // 先精确匹配
    if (map[id]) return map[id];
    // 图片 assetId 格式：xxx.parts.xxx-name，取最后一段再精确匹配
    const lastPart = String(id).split('.').pop();
    if (map[lastPart]) return map[lastPart];
    // 兜底：原样返回（自定义命名未收录时保持英文）
    return id;
  }

  /** 附件类型 → 中文(英文) 显示文本（槽位列表用）。 */
  static _attachmentType(type) {
    const map = {
      empty: '空(empty)', image: '图片(image)', slice: '切片(slice)', sequence: '序列帧(sequence)'
    };
    return map[type || 'empty'] || type || '空(empty)';
  }

  /** 部件名 → 骨骼解析：先查全名，再剥离 -front/-side/-back 方向后缀查表。 */
  static _resolvePartBone(name) {
    const lower = (name || '').trim().toLowerCase();
    if (SkeletonEditor.RIG_PART_MAP[lower]) return SkeletonEditor.RIG_PART_MAP[lower];
    const stripped = lower.replace(/-(front|side|back)$/, '');
    return SkeletonEditor.RIG_PART_MAP[stripped] || null;
  }

  /** 进入切件模式：画布切换为源图视图，拖框切片。
   *  大图懒加载竞态防护：图片未加载完（width 缺省）时先适配，加载完成后重新适配坐标系。 */
  _enterSliceMode(assetId) {
    const item = this.imageCatalog.get(assetId);
    if (!item) return;
    this._cancelBindPending(true); // 模式互斥：进入切件时静默退出虚线绑定
    this._removeContextMenu();
    this._exitSlicePanel();
    this._sliceMode = { assetId, width: item.width || 0, height: item.height || 0, rect: null };
    const applyView = () => {
      if (!this._sliceMode || this._sliceMode.assetId !== assetId) return;
      if (item.width > 0 && (this._sliceMode.width !== item.width || this._sliceMode.height !== item.height)) {
        this._sliceMode.width = item.width;
        this._sliceMode.height = item.height;
        this._sliceMode.rect = null; // 坐标系更新后旧选区无效
      }
      if (this._sliceMode.width > 0 && this._sliceMode.height > 0) {
        this._fitViewToSliceSource();
        this._draw();
      }
    };
    applyView();
    if (item.element && !item.element.complete) {
      item.element.addEventListener('load', applyView, { once: true });
    } else if (!item.element || !item.width) {
      // 预热完整加载（元素缺失，或懒加载缩略图尚未请求主图）
      const element = new Image();
      element.onload = () => {
        item.width = item.width || element.naturalWidth;
        item.height = item.height || element.naturalHeight;
        if (!item.element?.complete) item.element = element;
        applyView();
      };
      element.src = item.url;
    }
    this._toast(`切件模式：在 ${assetId} 上拖框选择部件区域，Esc 退出`);
  }

  _exitSliceMode() {
    this._sliceMode = null;
    this._sliceSelecting = null;
    this._exitSlicePanel();
    this._fitView();
  }

  /** 视图适配到切件源图（源图世界原点 (0,0)，留 40px 边距）。 */
  _fitViewToSliceSource() {
    const canvas = this.el.canvas;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const source = this._sliceMode;
    this.view.scale = Math.max(0.1, Math.min(
      (rect.width - 80) / source.width,
      (rect.height - 80) / source.height,
      6
    ));
    this.view.ox = rect.width / 2 - (source.width / 2) * this.view.scale;
    this.view.oy = rect.height / 2 - (source.height / 2) * this.view.scale;
    this._sizeCanvas();
  }

  /** 切件模式画布绘制：源图 + 已建切片框 + 当前选区。 */
  _drawSliceMode(ctx, viewRect) {
    const source = this._sliceMode;
    const img = this._imageElement(source.assetId);
    const topLeft = this._worldToScreen(0, 0);
    if (img) {
      ctx.drawImage(img, topLeft.x, topLeft.y, source.width * this.view.scale, source.height * this.view.scale);
    } else {
      ctx.fillStyle = 'rgba(126,200,255,0.15)';
      ctx.fillRect(topLeft.x, topLeft.y, source.width * this.view.scale, source.height * this.view.scale);
    }
    ctx.strokeStyle = 'rgba(255,212,121,0.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(topLeft.x, topLeft.y, source.width * this.view.scale, source.height * this.view.scale);
    // 已建切片框（当前源图引用中的 slice 附件）
    for (const slot of this.doc?.slots || []) {
      const att = slot.attachment;
      if (att?.type !== 'slice' || att.assetId !== source.assetId) continue;
      const box = this._worldToScreen(att.sx, att.sy);
      ctx.strokeStyle = 'rgba(126,200,255,0.9)';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(box.x, box.y, att.sw * this.view.scale, att.sh * this.view.scale);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(126,200,255,0.9)';
      ctx.font = '10px sans-serif';
      ctx.fillText(slot.id, box.x, box.y - 3);
    }
    // 当前选区
    if (source.rect) {
      const rect = this._worldToScreen(source.rect.x, source.rect.y);
      ctx.strokeStyle = '#ffd479';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 3]);
      ctx.strokeRect(rect.x, rect.y, source.rect.w * this.view.scale, source.rect.h * this.view.scale);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,212,121,0.12)';
      ctx.fillRect(rect.x, rect.y, source.rect.w * this.view.scale, source.rect.h * this.view.scale);
      ctx.fillStyle = '#ffd479';
      ctx.font = '11px sans-serif';
      ctx.fillText(`${Math.round(source.rect.w)}×${Math.round(source.rect.h)}`, rect.x, rect.y - 4);
    }
    // 模式提示条
    ctx.fillStyle = 'rgba(16,24,48,0.92)';
    ctx.fillRect(viewRect.x + 8, viewRect.y + 8, 320, 26);
    ctx.strokeStyle = 'rgba(58,74,126,0.9)';
    ctx.strokeRect(viewRect.x + 8, viewRect.y + 8, 320, 26);
    ctx.fillStyle = '#ffd479';
    ctx.font = '12px sans-serif';
    ctx.fillText(`✂ 切件：${source.assetId} — 命名 head / head-side / head-back 区分三方向（side/back 自动隐藏），Esc 退出`, viewRect.x + 16, viewRect.y + 25);
  }

  /** 切片确认面板：部件命名（约定 datalist）+ 目标骨骼 → 创建 slice 附件槽位。 */
  _showSlicePanel(screenX, screenY) {
    this._exitSlicePanel();
    const rect = this._sliceMode.rect;
    if (!rect || rect.w < 2 || rect.h < 2) return;
    const panel = document.createElement('div');
    panel.id = 'se-slice-panel';
    Object.assign(panel.style, {
      position: 'fixed', zIndex: '10001', background: '#1a2440', border: '1px solid #3a4a7e',
      borderRadius: '6px', padding: '8px', fontSize: '12px', color: '#e0e0e0',
      display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '230px',
      boxShadow: '0 6px 18px rgba(0,0,0,0.55)'
    });
    const boneOptions = (this.doc?.bones || [])
      .map(bone => `<option value="${bone.id}">${SkeletonEditor._displayName(bone.id)}</option>`).join('');
    const nameList = SkeletonEditor.RIG_PART_NAMES
      .map(name => `<option value="${name}">`).join('');
    panel.innerHTML = `
      <div style="color:#ffd479;">✂ 新部件切片（${Math.round(rect.w)}×${Math.round(rect.h)}）</div>
      <div style="display:flex;gap:4px;align-items:center;">
        <label style="color:#9aa5c0;">名称</label>
        <input id="se-slice-name" list="se-rig-part-names" placeholder="如 head / upper-arm-l" style="flex:1;min-width:0;">
        <datalist id="se-rig-part-names">${nameList}</datalist>
      </div>
      <div style="display:flex;gap:4px;align-items:center;">
        <label style="color:#9aa5c0;">骨骼</label>
        <select id="se-slice-bone" style="flex:1;min-width:0;">${boneOptions}</select>
      </div>
      <div style="display:flex;gap:6px;justify-content:flex-end;">
        <button id="se-slice-cancel">取消</button>
        <button id="se-slice-create" class="primary" style="background:#4CAF50;color:#000;font-weight:bold;">创建切片附件</button>
      </div>`;
    document.body.appendChild(panel);
    this._slicePanel = panel;
    const nameInput = panel.querySelector('#se-slice-name');
    const boneSelect = panel.querySelector('#se-slice-bone');
    // 命名 → 骨骼自动映射（支持 -front/-side/-back 方向后缀剥离）
    nameInput.addEventListener('input', () => {
      const mapped = SkeletonEditor._resolvePartBone(nameInput.value);
      if (mapped && [...boneSelect.options].some(option => option.value === mapped)) {
        boneSelect.value = mapped;
      }
    });
    const close = () => {
      panel.remove();
      if (this._slicePanel === panel) this._slicePanel = null;
    };
    panel.querySelector('#se-slice-cancel').addEventListener('click', close);
    panel.querySelector('#se-slice-create').addEventListener('click', () => {
      const name = nameInput.value.trim().replace(/\s+/g, '-').toLowerCase();
      if (!name) { this._toast('请输入部件名', true); return; }
      this._createSliceAttachment(name, boneSelect.value, rect);
      close();
    });
    // 定位到选区旁（视口内收拢）
    const panelRect = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(4, Math.min(screenX, window.innerWidth - panelRect.width - 8))}px`;
    panel.style.top = `${Math.max(4, Math.min(screenY, window.innerHeight - panelRect.height - 8))}px`;
    nameInput.focus();
  }

  _exitSlicePanel() {
    document.getElementById('se-slice-panel')?.remove();
    this._slicePanel = null;
  }

  /** 由选区创建 slice 附件槽位（源图矩形区域，零文件 IO）。
   *  三方向约定：名称以 -front 结尾或无后缀 → 可见；-side / -back → 默认隐藏（运行时按朝向切换）。 */
  _createSliceAttachment(name, boneId, rect) {
    if (!boneId || !this._boneById(boneId)) { this._toast('目标骨骼不存在', true); return; }
    this._pushHistory();
    let slotId = `slice_${name}`;
    let index = 1;
    while (this._slotById(slotId)) slotId = `slice_${name}_${index++}`;
    const maxZ = (this.doc.slots || []).reduce((max, candidate) => Math.max(max, candidate.z || 0), 0);
    const directionHidden = /-(side|back)$/.test(name);
    this.doc.slots = this.doc.slots || [];
    this.doc.slots.push({
      id: slotId,
      bone: boneId,
      z: maxZ + 1,
      attachment: {
        type: 'slice',
        assetId: this._sliceMode.assetId,
        sx: Math.round(rect.x), sy: Math.round(rect.y),
        sw: Math.round(rect.w), sh: Math.round(rect.h),
        x: 0, y: 0, rot: 0,
        width: Math.round(rect.w), height: Math.round(rect.h),
        visible: !directionHidden
      }
    });
    this.selectedSlot = slotId;
    this.selectedBone = boneId;
    this._markDirty();
    this._afterDocChange();
    this._renderImageLib();
    this._toast(`已创建切片槽位 ${slotId} → ${boneId}${directionHidden ? '（side/back 方向默认隐藏）' : ''}（可拖动微调挂点）`);
  }

  /**
   * 导入外部图片（三方向设定图等）：统一转 PNG 落盘 + manifest 事务登记 + 图片库刷新。
   * @param {File} file 用户选择的图片
   * @param {{after?: (imageId: string) => void}} [options] after=登记完成后的回调（绑骨面板复用本通道）
   */
  async _importImageFromFile(file, { after } = {}) {
    if (!file || !this.projectPath) { this._toast('未加载项目，无法导入', true); return; }
    const baseName = (file.name.replace(/\.[^.]+$/, '') || 'character')
      .toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'character';
    const nameInput = prompt('登记图片 ID（图片库标识；建议带角色名，如 wanderer-girl）：', baseName);
    if (!nameInput?.trim()) return;
    const imageId = nameInput.trim().replace(/\s+/g, '-');
    const result = await this._saveImageFile(file, imageId);
    if (!result.ok) return;
    this._toast(`已导入 ${imageId}（${result.width}×${result.height}），可在切件模式中装配`);
    if (typeof after === 'function') after(imageId);
  }

  /**
   * 图片落盘 + manifest 登记（导入单张与「批量导入方向图」共用）。
   * 统一转 PNG 写 assets/images/characters/<imageId>.png，再走 scene-image-asset-transaction。
   * @param {File} file
   * @param {string} imageId 图片库标识（= 资产 ID）
   * @returns {Promise<{ok:boolean, width?:number, height?:number}>}
   */
  async _saveImageFile(file, imageId) {
    if (!file || !this.projectPath) { this._toast('未加载项目，无法导入', true); return { ok: false }; }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('文件读取失败'));
        reader.readAsDataURL(file);
      });
      const image = await new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('图片解码失败'));
        element.src = dataUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const pngBase64 = canvas.toDataURL('image/png').split(',')[1];
      const runtimePath = `assets/images/characters/${imageId}.png`;
      const saved = await fetch('/api/save-file', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: `${this.gameRoot}/${runtimePath}`, content: pngBase64, encoding: 'base64' })
      }).then(response => response.json());
      if (!saved?.ok) { this._toast(`图片落盘失败：${saved?.error || saved?.message || ''}`, true); return { ok: false }; }
      const registered = await fetch('/api/scene-image-asset-transaction', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: this.projectPath,
          imageAssets: [{ imageId, runtimePath, sceneId: 'skeleton-editor' }]
        })
      }).then(response => response.json());
      if (!registered?.ok) { this._toast(`Manifest 登记失败：${registered?.error || registered?.message || ''}`, true); return { ok: false }; }
      await this._loadManifest();
      // 图片覆盖落盘后通知运行中的游戏清该图缓存（AssetManager.remove 含在途/失败记录失效）
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('yijian18:ui-layout-changed', {
          detail: { sources: ['skeleton-image'], imageIds: [imageId] }
        }));
      }
      return { ok: true, width: canvas.width, height: canvas.height };
    } catch (error) {
      this._toast(`导入失败：${error.message}`, true);
      return { ok: false };
    }
  }

  /* ---------------- 批量导入方向图（A 方案：一套骨骼 + 按形态换图） ---------------- */

  /**
   * 从文件名解析方向形态：`<部件主干>-<方向>.png`。
   * 方向后缀：front（= down 基准图）| side | up（别名 back）| se | sw | ne | nw。
   * @param {string} baseName 去扩展名的文件名（小写）
   * @returns {{stem: string, form: string|null, suffix: string}} suffix=归一化方向键（front/side/up/se…）
   */
  _parseDirectionFormName(baseName) {
    const match = /^(.*?)-(front|side|up|back|se|sw|ne|nw)$/.exec(baseName);
    if (!match) return { stem: baseName, form: null, suffix: 'front' };
    const aliases = { front: 'front', side: 'side', up: 'up', back: 'up', se: 'se', sw: 'sw', ne: 'ne', nw: 'nw' };
    const forms = { front: null, side: 'side', up: 'up', se: 'SE', sw: 'SW', ne: 'NE', nw: 'NW' };
    const suffix = aliases[match[2]];
    return { stem: match[1], form: forms[suffix], suffix };
  }

  /** 弹多选文件框，批量导入方向图（按文件名后缀自动写 directionOffsets）。 */
  _pickDirectionForms() {
    if (!this.doc) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = () => {
      const files = [...(input.files || [])];
      if (files.length > 0) this._importDirectionForms(files);
    };
    input.click();
  }

  /**
   * 批量导入方向图：文件名 `角色.部件-<方向>.png`（如 `skirt-girl.parts.torso-side.png`）。
   *
   * 命名即契约——按「主干」（去掉 -方向 后缀）匹配槽位的基准图 assetId 主干：
   *   -front / 无后缀 → 写入 attachment 基准图（down）
   *   -side/-up(back)/-se/-sw/-ne/-nw → 写入 attachment.directionOffsets[形态].assetId
   * 主干既支持完整 ID（`skirt-girl.parts.torso`），也支持唯一后缀（`torso`）——后者便于
   * 美术只按部件名交图。写入的图片 ID 一律规范为主干 + 方向后缀，同一张图不会有两个 ID。
   * 只改图片 ID 与绘制尺寸，保留已有的 x/y/rot 手工微调。
   */
  async _importDirectionForms(files) {
    const slots = this.doc?.slots || [];
    const stripForm = assetId => String(assetId || '').replace(/-(front|side|up|se|sw|ne|nw)$/i, '');
    let applied = 0;
    const unmatched = [];
    for (const file of files) {
      const baseName = (file.name.replace(/\.[^.]+$/, '') || '')
        .toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!baseName) continue;
      const { stem, form, suffix } = this._parseDirectionFormName(baseName);
      // 主干匹配：完整 ID 相等优先；否则按 `.主干` 后缀唯一命中（美术只交 `torso-side.png` 也能对上）
      let targets = slots.filter(slot => stripForm(slot.attachment?.assetId).toLowerCase() === stem);
      if (targets.length === 0) {
        targets = slots.filter(slot => stripForm(slot.attachment?.assetId).toLowerCase().endsWith(`.${stem}`));
      }
      if (targets.length === 0) { unmatched.push(file.name); continue; }
      const imageId = `${stripForm(targets[0].attachment?.assetId).toLowerCase()}-${suffix}`;
      const saved = await this._saveImageFile(file, imageId);
      if (!saved.ok) continue;
      for (const slot of targets) {
        const attachment = slot.attachment;
        const width = saved.width || attachment.width || 64;
        const height = saved.height || attachment.height || 64;
        if (!form) {
          attachment.assetId = imageId;
          attachment.width = width;
          attachment.height = height;
        } else {
          const offsets = attachment.directionOffsets || (attachment.directionOffsets = {});
          offsets[form] = { ...(offsets[form] || {}), assetId: imageId, width, height };
        }
        applied += 1;
      }
    }
    if (applied > 0) {
      this._pushHistory();
      this._markDirty();
      this._renderImageLib();
      this._renderInspector();
      this._draw();
      this._toast(`方向图已导入：${applied} 处槽位已按文件名写入（基准图/方向形态）`);
    }
    if (unmatched.length > 0) {
      this._toast(`有 ${unmatched.length} 张图没有匹配到槽位（主干需与基准图 assetId 一致）：${unmatched.slice(0, 3).join('、')}`
        + (unmatched.length > 3 ? ' …' : ''), true);
    }
  }

  /* ---------------- 绑骨：源图点关节 → 切图生成部件槽位 ---------------- */

  /** 绑骨关节采集顺序：按层级深度排序（父在前），便于从上到下顺次点关节。 */
  _bindBoneRows() {
    const bones = this.doc?.bones || [];
    const depthOf = bone => {
      let depth = 0;
      let current = bone;
      const guard = new Set();
      while (current?.parent && !guard.has(current.id)) {
        guard.add(current.id);
        current = this._boneById(current.parent);
        depth += 1;
      }
      return depth;
    };
    return bones
      .map((bone, order) => ({ bone, order, depth: depthOf(bone) }))
      .sort((a, b) => a.depth - b.depth || a.order - b.order)
      .map(row => row.bone);
  }

  /** 源图非透明内容包围盒（右开区间）；扫描一次结果按资源缓存。 */
  _bindContentBounds(image) {
    const key = `${this._bindState.assetId}|${image.naturalWidth}x${image.naturalHeight}`;
    if (this._bindAnchorCache?.boundsKey === key) return this._bindAnchorCache.bounds;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let x0 = canvas.width;
    let y0 = canvas.height;
    let x1 = 0;
    let y1 = 0;
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        if (data[(y * canvas.width + x) * 4 + 3] < 8) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    const bounds = x1 >= x0 ? { x0, y0, x1: x1 + 1, y1: y1 + 1 } : { x0: 0, y0: 0, x1: canvas.width, y1: canvas.height };
    this._bindAnchorCache = { ...(this._bindAnchorCache || {}), boundsKey: key, bounds };
    return bounds;
  }

  /** 画布锚点（源图像素）：内容底边中心 ↔ 世界原点（脚底），与拾取换算共用同一基准。 */
  _bindAnchorPixel(image) {
    const key = `${this._bindState.assetId}|${image.naturalWidth}x${image.naturalHeight}`;
    if (this._bindAnchorCache?.pointKey === key) return this._bindAnchorCache.point;
    const bounds = this._bindContentBounds(image);
    const point = { x: (bounds.x0 + bounds.x1) / 2, y: bounds.y1 };
    this._bindAnchorCache = { ...(this._bindAnchorCache || {}), pointKey: key, point };
    return point;
  }

  /** 屏幕坐标 → 源图像素坐标（绑骨拾取换算）。 */
  _bindPixelFromScreen(mx, my) {
    const image = this._imageElement(this._bindState.assetId);
    if (!image || !(this._bindState.pxPerUnit > 0)) return null;
    const anchor = this._bindAnchorPixel(image);
    const world = this._screenToWorld(mx, my);
    return { x: world.x * this._bindState.pxPerUnit + anchor.x, y: world.y * this._bindState.pxPerUnit + anchor.y };
  }

  /** 源图像素 → 屏幕坐标（画参考层与关节标记）。 */
  _bindPixelToScreen(px, py, anchor) {
    const per = this._bindState.pxPerUnit;
    return this._worldToScreen((px - anchor.x) / per, (py - anchor.y) / per);
  }

  /** 已选源图 + 半透明参考层 + 已采集关节标记（画在部件之前，便于对齐骨架）。 */
  _drawBindReference(ctx) {
    const state = this._bindState;
    if (!state?.assetId || !(state.pxPerUnit > 0)) return;
    const image = this._imageElement(state.assetId);
    if (!image) return;
    const anchor = this._bindAnchorPixel(image);
    const scale = state.pxPerUnit * this.view.scale;
    const topLeft = this._bindPixelToScreen(0, 0, anchor);
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, topLeft.x, topLeft.y, image.naturalWidth * scale, image.naturalHeight * scale);
    ctx.restore();
    // 关节标记：已采集=绿色实心 + 骨名；待拾取=黄色空心
    ctx.font = '10px sans-serif';
    for (const [boneId, joint] of Object.entries(state.joints || {})) {
      const point = this._bindPixelToScreen(joint.x, joint.y, anchor);
      ctx.strokeStyle = 'rgba(76,175,80,0.95)';
      ctx.fillStyle = 'rgba(76,175,80,0.95)';
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText(boneId, point.x + 6, point.y + 3);
    }
    if (state.pendingBone) {
      const joint = state.joints?.[state.pendingBone];
      if (joint) {
        const point = this._bindPixelToScreen(joint.x, joint.y, anchor);
        ctx.strokeStyle = 'rgba(255,212,121,0.95)';
        ctx.beginPath();
        ctx.arc(point.x, point.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  /** 绑骨面板渲染：源图下拉 + 关节采集列表 + 参数回填 + 状态保留。 */
  _renderBindLib() {
    if (!this.doc) return;
    const state = this._bindState;
    const select = document.getElementById('se-bind-source');
    if (select) {
      const sourceIds = [...this.imageCatalog.keys()];
      if (!sourceIds.includes(state.assetId)) state.assetId = '';
      select.innerHTML = '<option value="">选择源图…</option>'
        + sourceIds.map(id => `<option value="${id}" ${id === state.assetId ? 'selected' : ''}>${SkeletonEditor._displayName(id)}</option>`).join('');
    }
    // 源图选中后预加载：拾取换算与参考层都要用到图片元素
    if (state.assetId && !this.imageCatalog.get(state.assetId)?.element) {
      this._ensureImageLoaded(state.assetId).then(image => {
        if (!image) return;
        this._bindAnchorCache = null;   // 尺寸已知后重算内容包围盒与锚点
        if (this._libTab === 'bind') { this._renderBindLib(); this._draw(); }
      });
    }
    const pxInput = document.getElementById('se-bind-pxperunit');
    if (pxInput && document.activeElement !== pxInput) pxInput.value = state.pxPerUnit > 0 ? state.pxPerUnit : '';
    const widthInput = document.getElementById('se-bind-atlas-width');
    if (widthInput && document.activeElement !== widthInput) widthInput.value = String(state.atlasWidth || 512);
    const cutoffInput = document.getElementById('se-bind-head-cutoff');
    if (cutoffInput && document.activeElement !== cutoffInput) {
      cutoffInput.value = Number.isFinite(state.headCutoff) ? String(state.headCutoff) : '';
    }
    const jointsEl = document.getElementById('se-bind-joints');
    if (!jointsEl) return;
    const bones = this._bindBoneRows();
    if (bones.length === 0) {
      jointsEl.innerHTML = '<div class="se-empty">当前骨骼为空：先在骨骼树里加骨或应用人形模板</div>';
      return;
    }
    jointsEl.innerHTML = bones.map(bone => {
      const joint = state.joints?.[bone.id];
      const classes = ['se-bind-joint', joint ? 'picked' : '', state.pendingBone === bone.id ? 'pending' : ''].join(' ');
      const label = joint ? `${Math.round(joint.x)}, ${Math.round(joint.y)}` : (state.pendingBone === bone.id ? '点击画布取点…' : '未取');
      return `<div class="${classes}" data-bone="${bone.id}" style="padding-left:6px;">
        <span style="width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${bone.id}</span>
        <span style="flex:1;text-align:right;color:${joint ? '#8fd0a8' : '#5a6a90'};">${label}</span>
      </div>`;
    }).join('');
    for (const row of jointsEl.querySelectorAll('.se-bind-joint')) {
      row.addEventListener('click', () => {
        state.pendingBone = row.dataset.bone;
        this._renderBindLib();
        this._draw();
        this._toast(`请在画布上点击「${row.dataset.bone}」的关节位置（再次点列表行可切换骨骼）`);
      });
    }
  }

  /** 默认像素比例：源图角色内容高 ÷ 骨骼设计高度（可手改）。 */
  async _autoBindPxPerUnit() {
    const assetId = this._bindState.assetId;
    if (!assetId || !this.doc) return;
    const image = await this._ensureImageLoaded(assetId);
    if (!image) return;
    const bounds = this._bindContentBounds(image);
    const designHeight = Math.max(1, this.doc.meta?.height || 160);
    this._bindState.pxPerUnit = Math.round(((bounds.y1 - bounds.y0) / designHeight) * 1000) / 1000;
    this._bindAnchorCache = null;
    this._renderBindLib();
    this._draw();
  }

  _bindStatus(message, isError = false) {
    const status = document.getElementById('se-bind-status');
    if (!status) return;
    status.textContent = message || '';
    status.style.color = isError ? '#e08080' : '#9aa5c0';
  }

  /** 画布拾取：把点击点写入待拾取骨的关节像素坐标，并自动跳到下一个未采集骨。 */
  _bindPickJoint(mx, my) {
    const state = this._bindState;
    const boneId = state.pendingBone;
    if (!boneId) return false;
    const pixel = this._bindPixelFromScreen(mx, my);
    if (!pixel) { this._toast('源图未加载或像素比例无效', true); return true; }
    state.joints[boneId] = { x: Math.round(pixel.x), y: Math.round(pixel.y) };
    const next = this._bindBoneRows().find(bone => !state.joints[bone.id]);
    state.pendingBone = next ? next.id : null;
    this._renderBindLib();
    this._draw();
    this._toast(`已记录关节 ${boneId} → (${state.joints[boneId].x}, ${state.joints[boneId].y})${next ? `，下一个：${next.id}` : '，全部采集完成'}`);
    return true;
  }

  /**
   * 生成骨骼动画资产：服务端按骨段切图 → 图集落盘 + manifest 登记 → 重建部件槽位。
   * 只替换「与本次切块同骨的 slice 槽位」，武器/背挂等非部件槽原样保留。
   */
  async _generateBoundParts() {
    if (this._bindRunning || !this.doc) return;
    const state = this._bindState;
    const assetId = state.assetId;
    if (!assetId || !this.imageCatalog.has(assetId)) { this._toast('先选择源图', true); return; }
    const sourcePath = this._imageEntryPath(assetId);
    if (!sourcePath) { this._toast('源图缺少 manifest 路径（sourceFile 为空）', true); return; }
    if (!(state.pxPerUnit > 0)) { this._toast('像素/单位 必须大于 0', true); return; }
    if (Object.keys(state.joints || {}).length === 0) {
      this._toast('至少采集 1 个关节（建议采集 root 与各子骨起点）', true);
      return;
    }
    const bones = this._bindBoneRows().map(bone => ({
      name: bone.id,
      parent: bone.parent || null,
      x: bone.x,
      y: bone.y,
      rot: bone.rot || 0,
      length: bone.length || 0
    }));
    this._bindRunning = true;
    const runButton = document.getElementById('se-bind-run');
    if (runButton) runButton.disabled = true;
    this._bindStatus('切图中…');
    try {
      const response = await fetch('/api/skeleton-bind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: this.projectPath,
          sourceImagePath: sourcePath,
          bones,
          pxPerUnit: state.pxPerUnit,
          designHeight: this.doc.meta?.height || 160,
          pxJoints: state.joints,
          atlasWidth: state.atlasWidth,
          headCutoff: Number.isFinite(state.headCutoff) ? state.headCutoff : undefined
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.ok) throw new Error(result?.error || `HTTP ${response.status}`);
      const parts = Array.isArray(result.parts) ? result.parts : [];
      if (parts.length === 0) throw new Error('服务端没有切出任何部件');

      // 图集落盘：复用 /api/save-file 写盘通道（与素材导入同一路径规则）
      const skeletonId = String(this.doc.skeletonId || 'skeleton');
      const folder = skeletonId.replace(/^skeleton\./, '').replace(/[^a-z0-9_.-]+/gi, '-') || 'skeleton';
      const runtimePath = `assets/images/player/${folder}/parts.png`;
      const imageId = `player.${folder}.parts`;
      const saved = await fetch('/api/save-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: `${this.gameRoot}/${runtimePath}`, content: result.atlasPngBase64, encoding: 'base64' })
      }).then(data => data.json());
      if (!saved?.ok) throw new Error(`图集落盘失败：${saved?.error || saved?.message || ''}`);
      const registered = await fetch('/api/scene-image-asset-transaction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: this.projectPath,
          imageAssets: [{ imageId, runtimePath, sceneId: 'skeleton-editor' }]
        })
      }).then(data => data.json());
      if (!registered?.ok) throw new Error(`Manifest 登记失败：${registered?.error || registered?.message || ''}`);

      // 槽位重建（一次撤销步）：按骨骼层级排序，z 依次上浮到其它槽位之上
      this._pushHistory();
      const orderOf = new Map(this._bindBoneRows().map((bone, index) => [bone.id, index]));
      parts.sort((a, b) => (orderOf.get(a.bone) ?? 0) - (orderOf.get(b.bone) ?? 0));
      const partBones = new Set(parts.map(part => part.bone));
      const kept = (this.doc.slots || []).filter(slot =>
        !(slot.attachment?.type === 'slice' && partBones.has(slot.bone)));
      const maxZ = kept.reduce((max, slot) => Math.max(max, slot.z || 0), 0);
      const usedIds = new Set(kept.map(slot => slot.id));
      const createdIds = [];
      parts.forEach((part, index) => {
        let slotId = `bind_${part.bone}`;
        let suffix = 1;
        while (usedIds.has(slotId)) slotId = `bind_${part.bone}_${suffix++}`;
        usedIds.add(slotId);
        createdIds.push(slotId);
        kept.push({
          id: slotId,
          bone: part.bone,
          z: maxZ + 1 + index,
          attachment: {
            type: 'slice',
            assetId: imageId,
            sx: part.atlas.sx, sy: part.atlas.sy, sw: part.atlas.sw, sh: part.atlas.sh,
            x: part.local.x, y: part.local.y, rot: part.rot,
            width: part.width, height: part.height,
            visible: true
          }
        });
      });
      this.doc.slots = kept;
      await this._loadManifest();          // 新图集进入 imageCatalog，画布立即可见
      this.selectedSlot = createdIds[0] || null;
      this._markDirty();
      this._afterDocChange();
      this._setLibTab('parts');            // 生成后回到部件库，方便接着微调
      this._bindStatus(`已生成 ${parts.length} 块部件（图集 ${result.atlas.width}×${result.atlas.height}）：请检查后保存`);
      this._toast(`已生成 ${parts.length} 块部件槽位（${imageId}），请检查后保存`);
    } catch (error) {
      this._bindStatus(`生成失败：${error.message}`, true);
      this._toast(`生成失败：${error.message}`, true);
    } finally {
      this._bindRunning = false;
      if (runButton) runButton.disabled = false;
    }
  }

  /** 人形 rig 模板：一键生成标准 13 骨骼火柴人骨架（关节坐标式，与 player.json 布局一致）。 */
  _applyHumanoidTemplate() {
    if (this.dirty && !confirm('应用模板将替换当前骨骼树（槽位清空），未保存修改将丢失，确定？')) return;
    this._pushHistory();
    const B = (id, parent, x, y, length) => ({ id, parent, x, y, rot: 0, scaleX: 1, scaleY: 1, length });
    this.doc.bones = [
      B('root', null, 0, 0, 16),
      B('hips', 'root', 0, -26, 14),
      B('torso', 'hips', 0, -2, 20),
      B('head', 'torso', 0, -20, 16),
      B('armUL', 'torso', -7, -16, 12),
      B('armUR', 'torso', 7, -16, 12),
      B('armFL', 'armUL', 0, 12, 13),
      B('armFR', 'armUR', 0, 12, 13),
      B('thighL', 'hips', -5, -1, 13),
      B('thighR', 'hips', 5, -1, 13),
      B('calfL', 'thighL', 0, 13, 14),
      B('calfR', 'thighR', 0, 13, 14),
      B('back', 'hips', 0, -14, 10)
    ];
    this.doc.slots = [
      { id: 'shadow', bone: 'root', z: 0, attachment: { type: 'empty' } }
    ];
    if (!this.doc.defaultClip) this.doc.defaultClip = 'idle_down';
    if (!this.doc.clips?.length) {
      this.doc.clips = [{ name: 'idle_down', durationMs: 1000, loop: true, tracks: [] }];
    }
    this.selectedBone = 'root';
    this.selectedSlot = null;
    this._hiddenBones.clear();
    this._lockedBones.clear();
    this._hiddenSlots.clear();
    this._lockedSlots.clear();
    this._markDirty();
    this._afterDocChange();
    this._toast('已应用人形模板：13 骨骼，可进入切件模式装配部件');
  }

  /** 图片库条目/画布图片的 manifest 路径（sourceFile）。 */
  _imageEntryPath(assetId) {
    return this.imageCatalog.get(assetId)?.entry?.sourceFile || '';
  }

  /** 通用右键菜单（对齐场景编辑器交互：items 数组 + fixed DOM + 越界翻转 + 外点关闭）。 */
  _showContextMenu(event, items, header = '') {
    this._removeContextMenu();
    const menu = document.createElement('div');
    menu.id = 'editor-context-menu';
    Object.assign(menu.style, {
      position: 'fixed', zIndex: '10000', minWidth: '190px', maxWidth: '340px',
      background: '#1a2440', border: '1px solid #3a4a7e', borderRadius: '6px',
      padding: '4px', boxShadow: '0 6px 18px rgba(0,0,0,0.55)', fontSize: '12px', color: '#e0e0e0',
      userSelect: 'none'
    });
    if (header) {
      const head = document.createElement('div');
      head.textContent = header;
      head.title = header;
      Object.assign(head.style, {
        padding: '3px 8px 5px', color: '#9aa5c0', fontSize: '11px',
        borderBottom: '1px solid #26355c', marginBottom: '3px',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
      });
      menu.appendChild(head);
    }
    for (const item of items) {
      if (item.separator) {
        const hr = document.createElement('div');
        Object.assign(hr.style, { height: '1px', background: '#26355c', margin: '3px 4px' });
        menu.appendChild(hr);
        continue;
      }
      const row = document.createElement('div');
      row.textContent = item.label;
      Object.assign(row.style, {
        padding: '5px 10px', borderRadius: '4px', cursor: item.disabled ? 'default' : 'pointer',
        color: item.disabled ? '#5a6a90' : '#e0e0e0', whiteSpace: 'nowrap'
      });
      if (!item.disabled) {
        row.addEventListener('mouseenter', () => { row.style.background = '#2a4a3e'; });
        row.addEventListener('mouseleave', () => { row.style.background = ''; });
        row.addEventListener('click', () => {
          this._removeContextMenu();
          item.action();
        });
      }
      menu.appendChild(row);
    }
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(event.clientX, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(4, Math.min(event.clientY, window.innerHeight - rect.height - 8))}px`;
    this._contextMenuCloser = mouseEvent => {
      if (!menu.contains(mouseEvent.target)) this._removeContextMenu();
    };
    setTimeout(() => document.addEventListener('mousedown', this._contextMenuCloser), 0);
  }

  _removeContextMenu() {
    document.getElementById('editor-context-menu')?.remove();
    if (this._contextMenuCloser) {
      document.removeEventListener('mousedown', this._contextMenuCloser);
      this._contextMenuCloser = null;
    }
  }

  /** 图片右键菜单项：绑定/解绑/定位 + 切件 + 复制路径 + 缓存重载。
   *  绑定语义：已绑定的图片不能再次绑定（提示先解绑）；解绑在未绑定时提示无需操作。
   *  @param {string} assetId - 当前图片 ID
   *  @param {Object} [options]
   *  @param {string[]} [options.extraAssetIds] - 槽位上下文额外需要一起重载的形态图 ID（side/up 等） */
  _buildImageMenuItems(assetId, { extraAssetIds = [] } = {}) {
    const bound = (this.doc?.slots || []).filter(slot => slot.attachment?.assetId === assetId);
    const path = this._imageEntryPath(assetId);
    const item = this.imageCatalog.get(assetId);
    const reloadIds = [];
    for (const id of [assetId, ...extraAssetIds]) {
      if (id && !reloadIds.includes(id) && this.imageCatalog.has(id)) reloadIds.push(id);
    }
    const extraCount = reloadIds.length - 1;
    const items = [];
    if (bound.length > 0) {
      items.push({
        label: `🎯 选中引用槽位（${bound.map(slot => slot.id).join('、')}）`,
        action: () => {
          this._releaseSelectionLockOnSelect(bound[0].id, bound[0].bone);
          this.selectedSlot = bound[0].id;
          this.selectedBone = bound[0].bone;
          this._renderSlotList();
          this._renderBoneTree();
          this._renderInspector();
        }
      });
      // 已绑定 → 绑定入口拦截：一张图挂一根骨，重复绑定请先解绑
      items.push({
        label: '🔗 绑定到骨骼…',
        title: `已绑定到 ${[...new Set(bound.map(slot => slot.bone))].join('、')}——不能再次绑定，请先解绑`,
        action: () => this._toast(`「${SkeletonEditor._displayName(assetId)}」已绑定，不能再次绑定；如需重新绑定，请先解绑`, true)
      });
      items.push({
        label: '⛓ 解绑',
        title: '解除绑定关系（移除引用该图片的所有槽位）',
        action: () => this._unbindImage(assetId)
      });
    } else {
      items.push({
        label: '🔗 绑定到骨骼…（虚线点选）',
        title: '进入绑定模式：虚线连着鼠标指向最近骨骼，左键点击目标骨骼完成绑定；Esc/右键取消',
        action: () => this._startBindPending(assetId)
      });
      items.push({
        label: '⛓ 解绑',
        title: '该图片当前没有绑定任何骨骼',
        action: () => this._toast('无绑定关系，无需解绑', true)
      });
    }
    items.push({ separator: true });
    items.push({ label: '✂ 在切件模式中打开（拖框切片挂骨骼）', action: () => this._enterSliceMode(assetId) });
    items.push({
      label: '📋 复制图片路径',
      action: () => {
        navigator.clipboard?.writeText(path).then(
          () => this._toast(`已复制路径 ${path}`),
          () => this._toast('复制失败（剪贴板不可用）', true)
        );
      }
    });
    items.push({
      label: `🔄 重新加载图片${extraCount > 0
        ? `（正面+方向形态共 ${reloadIds.length} 张）`
        : (item ? `（${item.width || '?'}×${item.height || '?'}）` : '')}`,
      title: extraCount > 0 ? `同时重载正面基准图与侧面/背面等形态图：${reloadIds.join('、')}` : '',
      action: () => {
        const reloaded = [];
        for (const id of reloadIds) {
          if (this._reloadImageElement(id, { silent: true })) reloaded.push(id);
        }
        if (reloaded.length > 0) {
          this._toast(`已重载图片（${reloaded.length} 张）：${reloaded.map(id => SkeletonEditor._displayName(id)).join('、')}`);
        }
      }
    });
    return items;
  }

  /* ---------------- 虚线绑定模式：图片 → 点选骨骼 ---------------- */

  /**
   * 进入绑定模式：画布内虚线一端连鼠标、另一端指向最近骨骼原点（骨骼高亮），
   * 左键点击 = 绑定到该骨骼（挂点=点击落点）；Esc/右键取消。
   * @param {string} assetId - 待绑定图片 ID
   */
  _startBindPending(assetId) {
    if (!this.imageCatalog.has(assetId)) { this._toast('图片未找到', true); return; }
    if (!this.doc?.bones?.length) { this._toast('画布上还没有骨骼，先建骨骼再绑定', true); return; }
    // 双保险：进入前已绑定的图片不允许再次绑定（右键菜单层已拦截，此处兜底直接调用）
    if ((this.doc?.slots || []).some(slot => slot.attachment?.assetId === assetId)) {
      this._toast(`「${SkeletonEditor._displayName(assetId)}」已绑定，不能再次绑定；如需重新绑定，请先解绑`, true);
      return;
    }
    this._bindPending = { assetId, hoverBoneId: null, mx: null, my: null };
    this.el.canvas.style.cursor = 'crosshair';
    this._toast('绑定模式：虚线指向目标骨骼后左键点击完成绑定（Esc/右键取消）');
    this._draw();
  }

  /** 退出绑定模式。 */
  _cancelBindPending(silent = false) {
    if (!this._bindPending) return;
    this._bindPending = null;
    if (this.el.canvas.style.cursor === 'crosshair') this.el.canvas.style.cursor = '';
    if (!silent) this._toast('已取消绑定');
    this._draw();
  }

  /**
   * 槽位图层序（z）调整：'top' 置顶 | 'up' 上一层 | 'down' 下一层 | 'bottom' 置底。
   * 绘制顺序 = z 升序；调整后全量重排 z 为 0..n-1，保持序号连续。
   * @returns {boolean} 是否发生移动
   */
  _adjustSlotZ(slotId, action) {
    const slots = [...(this.doc.slots || [])].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    const index = slots.findIndex(slot => slot.id === slotId);
    if (index < 0) return false;
    let target = index;
    if (action === 'top') target = slots.length - 1;
    else if (action === 'bottom') target = 0;
    else if (action === 'up') target = Math.min(slots.length - 1, index + 1);
    else if (action === 'down') target = Math.max(0, index - 1);
    if (target === index) return false;
    this._pushHistory();
    const [moved] = slots.splice(index, 1);
    slots.splice(target, 0, moved);
    slots.forEach((slot, slotIndex) => { slot.z = slotIndex; });
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
    this._renderSlotList();
    this._renderInspector();
    return true;
  }

  /** 右键菜单的图层序操作项：置顶/上一层/下一层/置底（边界自动禁用）。 */
  _buildZOrderMenuItems(slotId) {
    const slot = this._slotById(slotId);
    if (!slot) return [];
    const slots = [...(this.doc.slots || [])].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    const index = slots.findIndex(candidate => candidate.id === slotId);
    const isTop = index >= slots.length - 1;
    const isBottom = index <= 0;
    return [
      { label: '⤒ 置顶', disabled: isTop, action: () => this._adjustSlotZ(slotId, 'top') },
      { label: '↑ 上一层', disabled: isTop, action: () => this._adjustSlotZ(slotId, 'up') },
      { label: '↓ 下一层', disabled: isBottom, action: () => this._adjustSlotZ(slotId, 'down') },
      { label: '⤓ 置底', disabled: isBottom, action: () => this._adjustSlotZ(slotId, 'bottom') }
    ];
  }

  /**
   * 槽位预览显隐菜单项（隐藏/显示部件）：与左侧部件列表的眼睛图标共用 _hiddenSlots 机制，
   * 只影响编辑器预览、不写资产数据；切换后左侧列表眼睛图标同步（双向联动）。
   */
  _buildSlotVisibilityMenuItem(slotId) {
    const hidden = this._hiddenSlots.has(slotId);
    return {
      label: hidden ? '👁 显示部件' : '🚫 隐藏部件',
      action: () => this._toggleSlotPreviewHidden(slotId)
    };
  }

  /** 切换槽位预览显隐（编辑器预览态）：画布下一帧生效，左侧列表眼睛图标同步。 */
  _toggleSlotPreviewHidden(slotId) {
    if (this._hiddenSlots.has(slotId)) this._hiddenSlots.delete(slotId);
    else this._hiddenSlots.add(slotId);
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
  }

  /**
   * 只显示选中部件（2026-12-18 用户裁定）：隐藏除选中槽位外全部有挂图的槽位预览，
   * 画布只剩选中件——调动作时不受其他部件遮挡干扰。多选时选中件都保留；
   * 选中件自身的显隐态（眼睛开关）保持不变。与「显示全部部件」配对恢复。
   */
  _isolateSelectedSlots(slotId) {
    const selected = new Set(this.selectedSlots);
    if (this.selectedSlot) selected.add(this.selectedSlot);
    selected.add(slotId);
    const allIds = (this.doc.slots || [])
      .filter(slot => slot.attachment && slot.attachment.type !== 'empty')
      .map(slot => slot.id);
    this._hiddenSlots = new Set(allIds.filter(id => !selected.has(id)));
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    this._toast(`只显示选中部件（已隐藏其余 ${this._hiddenSlots.size} 个）——右键「👁 显示全部部件」恢复`);
  }

  /** 显示全部部件：清空槽位预览隐藏集（与「只显示选中部件」配对）。 */
  _showAllSlots() {
    this._hiddenSlots.clear();
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    this._toast('已显示全部部件');
  }

  /**
   * 槽位右键菜单（画布右键 / 骨骼树部件行右键 / 槽位图层栈右键共用同一套菜单项）：
   * 预览显隐、部件锁（画布不可点选/点击穿透）、锁定选中（画布不换选）、解绑、恢复原始大小、
   * 刷新对象、图层序、图片菜单（绑定/解绑/切件/复制路径/重载）。
   */
  _buildSlotContextMenuItems(slotId) {
    const slot = this._slotById(slotId);
    if (!slot) return [];
    const attachment = slot.attachment || null;
    const source = attachment ? this._attachmentSource(attachment) : null;
    const assetId = attachment ? (attachment.assetId || attachment.spriteSheet || '') : '';
    const selectionLockedHere = this._selectionLocked && this.selectedSlot === slotId;
    const items = [
      this._buildSlotVisibilityMenuItem(slotId),
      this._buildSlotLockMenuItem(slotId),
      {
        label: '🎯 只显示选中部件（其余隐藏）',
        action: () => this._isolateSelectedSlots(slotId)
      },
      {
        label: '👁 显示全部部件',
        disabled: this._hiddenSlots.size === 0,
        action: () => this._showAllSlots()
      },
      {
        label: selectionLockedHere ? '🔓 解除锁定选中（画布可换选）' : '🔒 锁定选中（画布不换选）',
        action: () => {
          if (selectionLockedHere) {
            this._setSelectionLocked(false);
            this._toast('已解除锁定选中：画布恢复正常点选');
            return;
          }
          if (this.selectedSlot !== slotId) {
            this.selectedBone = slot.bone;
            this.selectedSlot = slotId;
            if (attachment?.assetId) this._selectedImageId = attachment.assetId;
            this._renderBoneTree();
            this._renderSlotList();
            this._renderInspector();
          }
          this._setSelectionLocked(true);
          this._toast('已锁定选中：画布左键/右键不再切换选中对象，画布右键固定操作当前选中');
        }
      },
      { separator: true },
      {
        label: '🔓 解绑骨骼（挂到根骨骼·保持位置）',
        disabled: !(this.doc.bones || []).some(candidate => !candidate.parent && candidate.id !== slot.bone),
        action: () => this._unbindSlotFromBone(slotId)
      }, {
        label: `📐 恢复原始大小${source && source.sw > 0 ? `（${Math.round(source.sw)}×${Math.round(source.sh)}）` : ''}`,
        disabled: !((attachment?.width ?? 0) > 0 || (attachment?.height ?? 0) > 0),
        action: () => this._restoreAttachmentOriginalSize(slotId)
      }, {
        label: '🔄 刷新对象（图片更改后同步）',
        disabled: !(assetId && this.imageCatalog.has(assetId)),
        action: () => this._refreshSlotObject(slotId)
      }, ...this._buildZOrderMenuItems(slotId), { separator: true }
    ];
    if (assetId && this.imageCatalog.has(assetId)) {
      // 槽位上下文：重载图片时把方向形态图（side/up/斜向）一并重载，避免只刷新正面基准图
      const extraAssetIds = this._slotImageAssetIds(slot).filter(id => id !== assetId);
      items.push(...this._buildImageMenuItems(assetId, { extraAssetIds }));
    }
    return items;
  }

  /** 部件锁菜单项：锁定后该部件不参与画布命中/拖拽（点击穿透到下层，仍可从左侧选中编辑）。 */
  _buildSlotLockMenuItem(slotId) {
    const locked = this._lockedSlots.has(slotId);
    return {
      label: locked ? '🔓 解锁部件（恢复画布点选/拖拽）' : '🔒 锁定部件（画布不可点选·点击穿透）',
      action: () => this._toggleSlotInteractiveLock(slotId)
    };
  }

  /** 切换部件锁（会话态，不写 JSON）：画布点选/拖拽跳过该槽位，骨骼树/槽位列表/右键菜单双向同步。 */
  _toggleSlotInteractiveLock(slotId) {
    const locked = !this._lockedSlots.has(slotId);
    if (locked) this._lockedSlots.add(slotId);
    else this._lockedSlots.delete(slotId);
    this._renderBoneTree();
    this._renderSlotList();
    this._renderInspector();
    const name = SkeletonEditor._displayName(slotId);
    this._toast(locked
      ? `已锁定部件 ${name}：画布不可点选/拖拽（点击穿透到下层），仍可从左侧选中编辑`
      : `已解锁部件 ${name}：画布恢复点选/拖拽`);
  }

  /** 某骨骼的主挂件槽位（按 z 最小取）；无挂件返回 null。时间轴行右键的层序操作目标。 */
  _primarySlotOfBone(boneId) {
    return (this.doc.slots || [])
      .filter(slot => slot.bone === boneId)
      .sort((a, b) => (a.z ?? 0) - (b.z ?? 0))[0] || null;
  }

  /** 槽位引用的全部图片 ID：基准图 + 各方向形态图（directionOffsets[*].assetId），去重。 */
  _slotImageAssetIds(slot) {
    const attachment = slot?.attachment;
    if (!attachment) return [];
    const ids = [];
    const push = id => {
      const value = String(id || '').trim();
      if (value && !ids.includes(value)) ids.push(value);
    };
    push(attachment.assetId || attachment.spriteSheet);
    for (const form of Object.values(attachment.directionOffsets || {})) {
      if (form && typeof form === 'object') push(form.assetId);
    }
    return ids;
  }

  /** 重载槽位引用的全部图片（正面基准 + 侧面/背面等方向形态图），返回实际重载的 assetId 列表。 */
  _reloadSlotImages(slot) {
    const reloaded = [];
    for (const assetId of this._slotImageAssetIds(slot)) {
      if (this._reloadImageElement(assetId, { silent: true })) reloaded.push(assetId);
    }
    return reloaded;
  }

  /** 缓存穿透重载图片元素并清理派生缓存（alpha 命中盒等）。 */
  _reloadImageElement(assetId, { silent = false } = {}) {
    const entry = this.imageCatalog.get(assetId);
    if (!entry) return false;
    const element = new Image();
    element.onload = () => {
      entry.width = element.naturalWidth;
      entry.height = element.naturalHeight;
    };
    element.src = `${entry.url}${entry.url.includes('?') ? '&' : '?'}t=${Date.now()}`;
    entry.element = element;
    for (const key of [...this._alphaBoundsCache.keys()]) {
      if (key.startsWith(`${assetId}|`)) this._alphaBoundsCache.delete(key);
    }
    if (!silent) this._toast(`已重载图片 ${assetId}`);
    return true;
  }

  /* ---------------- 部件库 ---------------- */

  _setLibTab(tab) {
    this._libTab = tab;
    const partsEl = document.getElementById('se-part-lib');
    const assetsEl = document.getElementById('se-image-lib');
    const presetsEl = document.getElementById('se-preset-lib');
    const bindEl = document.getElementById('se-bind-lib');
    const partsBtn = document.getElementById('se-tab-parts');
    const assetsBtn = document.getElementById('se-tab-assets');
    const presetsBtn = document.getElementById('se-tab-presets');
    const bindBtn = document.getElementById('se-tab-bind');
    if (!partsEl || !assetsEl || !presetsEl) return;
    partsEl.style.display = tab === 'parts' ? '' : 'none';
    assetsEl.style.display = tab === 'assets' ? '' : 'none';
    presetsEl.style.display = tab === 'presets' ? '' : 'none';
    if (bindEl) bindEl.style.display = tab === 'bind' ? '' : 'none';
    if (partsBtn) partsBtn.style.background = tab === 'parts' ? '#2a4a3e' : '';
    if (assetsBtn) assetsBtn.style.background = tab === 'assets' ? '#2a4a3e' : '';
    if (presetsBtn) presetsBtn.style.background = tab === 'presets' ? '#2a4a3e' : '';
    if (bindBtn) bindBtn.style.background = tab === 'bind' ? '#2a4a3e' : '';
    if (tab === 'presets') this._renderPresetLib();
    if (tab === 'bind') this._renderBindLib();
    // 参考层跟随标签页显隐（离开绑骨即回到常规绘制）
    this._draw();
  }

  /* ---------------- 动作模板（animation presets：套用即深拷贝，零数据关联） ---------------- */

  /** 当前文档拓扑识别：与各模板的骨名集合求重合度，取最高分（缓存模板骨集）。 */
  async _detectTopology() {
    if (!this.doc) return null;
    if (!this._tplBoneSets) {
      this._tplBoneSets = new Map();
      for (const templateId of SKELETON_TEMPLATES) {
        try {
          const tpl = await this._fetchTemplate(templateId);
          this._tplBoneSets.set(templateId.replace(/^tpl\./, ''), new Set(tpl.bones.map(b => b.id)));
        } catch { /* 模板缺失跳过 */ }
      }
    }
    const docBones = new Set((this.doc.bones || []).map(b => b.id));
    let best = null;
    let bestScore = 0;
    for (const [topology, bones] of this._tplBoneSets.entries()) {
      let score = 0;
      for (const id of bones) if (docBones.has(id)) score++;
      const ratio = score / bones.size;
      if (ratio > bestScore) { bestScore = ratio; best = topology; }
    }
    return bestScore >= 0.6 ? best : null;
  }

  /** 动作模板面板：按拓扑分组列出预设；顶部「存为预设」。 */
  async _renderPresetLib() {
    const container = document.getElementById('se-preset-lib');
    if (!container) return;
    if (!this.presetIndex) {
      try {
        const res = await fetch(`/${this.gameRoot}/assets/skeletons/anim-presets/index.json`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        this.presetIndex = await res.json();
      } catch (error) {
        container.innerHTML = `<div style="padding:8px;color:#e08080;font-size:12px;">预设索引读取失败：${error.message}</div>`;
        return;
      }
    }
    const topology = await this._detectTopology();
    const groups = new Map();
    for (const preset of this.presetIndex) {
      if (!groups.has(preset.topology)) groups.set(preset.topology, []);
      groups.get(preset.topology).push(preset);
    }
    const html = [
      '<div style="padding:6px 8px;border-bottom:1px solid #26355c;display:flex;gap:4px;align-items:center;">',
      `<span style="font-size:11px;color:#9aa5c0;">当前拓扑：${topology ? `<b style="color:#8fd0a8;">${topology}</b>` : '未识别（全部列出）'}</span>`,
      '<span style="flex:1;"></span>',
      '<button id="se-preset-save" style="flex:none;font-size:11px;padding:2px 6px;" title="把当前剪辑序列化为预设 JSON（可新建或覆盖）">💾 存为预设</button>',
      '</div>'
    ];
    for (const [presetTopology, presets] of groups) {
      if (topology && presetTopology !== topology) continue;
      html.push(`<div style="padding:4px 8px;font-size:11px;color:#5a6a90;border-bottom:1px solid #1c2742;">${presetTopology}</div>`);
      for (const preset of presets) {
        html.push(`<div class="se-preset-item" data-preset-id="${preset.presetId}" style="padding:3px 8px;font-size:12px;cursor:pointer;border-bottom:1px solid #1c2742;display:flex;justify-content:space-between;">`
          + `<span>${preset.clipName}</span><span style="color:#5a6a90;">${preset.durationMs}ms${preset.loop === false ? ' ⏹' : ' ↻'}</span></div>`);
      }
    }
    container.innerHTML = html.join('');
    container.querySelectorAll('.se-preset-item').forEach(item => {
      item.addEventListener('click', () => this._applyPreset(item.dataset.presetId));
      item.addEventListener('mouseenter', () => { item.style.background = '#1c2a4a'; });
      item.addEventListener('mouseleave', () => { item.style.background = ''; });
    });
    document.getElementById('se-preset-save')?.addEventListener('click', () => this._saveClipAsPreset());
  }

  /** 套用预设：按骨名匹配写入轨道（匹配不到的骨跳过），可撤销；同名剪辑需确认覆盖。 */
  async _applyPreset(presetId) {
    if (!this.doc) return;
    let preset;
    try {
      const res = await fetch(`/${this.gameRoot}/assets/skeletons/anim-presets/${presetId}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      preset = await res.json();
    } catch (error) {
      this._toast(`预设读取失败：${error.message}`, true);
      return;
    }
    const docBones = new Set((this.doc.bones || []).map(b => b.id));
    const matchedTracks = (preset.tracks || []).filter(track => docBones.has(track.bone));
    if (matchedTracks.length === 0) {
      this._toast(`预设 ${presetId} 没有任何轨道匹配当前骨架，未套用`, true);
      return;
    }
    const existing = (this.doc.clips || []).find(clip => clip.name === preset.clipName);
    if (existing && !confirm(`剪辑「${preset.clipName}」已存在，覆盖？（可 Ctrl+Z 撤销）`)) return;
    this._pushHistory();
    const clip = {
      name: preset.clipName,
      durationMs: preset.durationMs || 1000,
      loop: preset.loop !== false,
      tracks: structuredClone(matchedTracks)
    };
    if (existing) {
      const index = this.doc.clips.indexOf(existing);
      this.doc.clips[index] = clip;
    } else {
      this.doc.clips.push(clip);
    }
    this.currentClip = clip.name;
    this.previewTime = 0;
    this._afterDocChange();
    this._markDirty();
    const skipped = (preset.tracks || []).length - matchedTracks.length;
    this._toast(`已套用 ${presetId}（匹配 ${matchedTracks.length} 条轨道${skipped > 0 ? `，跳过 ${skipped} 条` : ''}）——深拷贝写入，与预设无关联`);
  }

  /** 当前剪辑 → 预设 JSON（保存经 /api/skeleton-asset-transaction 的 presets 通道写 anim-presets/）。 */
  async _saveClipAsPreset() {
    const clip = this._clip();
    if (!clip) { this._toast('当前没有剪辑', true); return; }
    const topology = await this._detectTopology();
    const suggested = `${topology || 'custom'}.${clip.name}`;
    const presetId = (prompt('预设 ID（拓扑.动作名）：', suggested) || '').trim();
    if (!presetId) return;
    if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(presetId)) { this._toast('预设 ID 不合法', true); return; }
    const preset = {
      presetId, topology: topology || 'custom', clipName: clip.name,
      durationMs: clip.durationMs || 1000, loop: clip.loop !== false,
      tracks: structuredClone(clip.tracks || [])
    };
    const result = await this.commands.savePreset(this.projectPath, preset);
    if (result.ok) {
      if (!this.presetIndex.some(item => item.presetId === presetId)) {
        this.presetIndex.push({ presetId, topology: preset.topology, clipName: preset.clipName, durationMs: preset.durationMs, loop: preset.loop });
        this._renderPresetLib();
      }
      this._toast(`预设已保存：anim-presets/${presetId}.json（只影响之后的套用）`);
    } else {
      this._toast(`预设保存失败：${result.error || '未知错误'}`, true);
    }
  }

  /** 部件库：按 category 分组显示，点击「挂骨骼」一键创建槽位（含 partId）。 */
  _renderPartLib() {
    const container = document.getElementById('se-part-lib');
    if (!container) return;
    const slots = this.doc?.slots || [];
    const usedPartIds = new Set(slots.map(slot => slot.attachment?.partId).filter(Boolean));
    const categories = new Map();
    for (const [id, part] of this.partCatalog) {
      const cat = part.category || '其他';
      if (!categories.has(cat)) categories.set(cat, []);
      categories.get(cat).push({ id, part });
    }
    const sortedCats = [...categories.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    // 部件体检面板：扫描灰盒/缺图部件，结果行可点击定位（已绑槽位同时选中）
    const checkRows = this._partCheckResult?.rows || [];
    const checkPanel = `
      <div style="display:flex;align-items:center;gap:6px;padding:0 2px 6px;">
        <button id="se-part-check" style="flex:none;font-size:11px;padding:2px 8px;cursor:pointer;">🔍 部件体检</button>
        <span style="font-size:10px;color:#9aa5c0;">扫描灰盒/缺图部件</span>
      </div>
      ${this._partCheckResult ? `<div style="max-height:140px;overflow:auto;border:1px solid #26355c;border-radius:4px;margin:0 2px 6px;">
        ${checkRows.map(row => `
        <div class="se-part-check-row" data-id="${row.id}" title="${row.detail || ''}${row.boundSlotId ? '（已绑槽位 ' + row.boundSlotId + '）' : ''}"
          style="display:flex;gap:6px;align-items:center;padding:2px 6px;font-size:11px;cursor:pointer;${row.warn ? 'color:#ff9a9a;' : 'color:#9aa5c0;'}">
          <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${row.name}</span>
          <span style="flex:none;">${row.detail || ''}</span>
          <span style="flex:none;font-weight:bold;">${row.verdict}</span>
        </div>`).join('')}
      </div>` : ''}`;
    container.innerHTML = checkPanel + (sortedCats.map(([cat, list]) => {
      const rows = list.map(({ id, part }) => {
        const used = usedPartIds.has(id);
        const img = this.imageCatalog.get(part.assetId);
        const display = SkeletonEditor._displayName(part.assetId);
        const dirTag = part.direction ? `<span style="color:#5a6a90;font-size:10px;">${SkeletonEditor._displayName(part.direction)}</span>` : '';
        const sideTag = part.side ? `<span style="color:#5a6a90;font-size:10px;">${SkeletonEditor._displayName(part.side)}</span>` : '';
        return `
        <div class="se-img-item ${id === this._selectedPartId ? 'selected' : ''}" data-id="${id}" style="${used ? 'opacity:.55;' : ''}">
          <img src="${img?.url || ''}" loading="lazy" alt="${id}" style="width:32px;height:32px;object-fit:contain;border-radius:3px;background:#1a2440;">
          <span class="name" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${display}${dirTag ? ' ' + dirTag : ''}${sideTag ? ' ' + sideTag : ''}</span>
          <button data-bind="1" style="flex:none;font-size:10px;padding:1px 4px;" title="作为部件挂到推荐骨骼（${SkeletonEditor._displayName(part.bone || '')}）">→挂骨骼</button>
        </div>`;
      }).join('');
      return `
      <div style="margin-bottom:6px;">
        <div style="font-size:11px;color:#7ec8ff;padding:2px 4px;border-bottom:1px solid #26355c;">${SkeletonEditor._displayName(cat)}</div>
        ${rows}
      </div>`;
    }).join('') || '<div class="se-empty">内容库无部件定义</div>');
    for (const item of container.querySelectorAll('.se-img-item')) {
      item.addEventListener('click', () => {
        this._selectedPartId = item.dataset.id;
        this._renderPartLib();
      });
    }
    // 体检：运行扫描 + 结果行点击定位（选中部件；已绑槽位时同时选中槽位）
    container.querySelector('#se-part-check')?.addEventListener('click', () => { this._runPartCheck(); });
    for (const row of container.querySelectorAll('.se-part-check-row')) {
      row.addEventListener('click', () => {
        const partId = row.dataset.id;
        this._selectedPartId = partId;
        const slot = (this.doc.slots || []).find(candidate => candidate.attachment?.partId === partId);
        if (slot) {
          this.selectedSlot = slot.id;
          this.selectedBone = slot.bone;
        }
        this._renderSlotList();
        this._renderBoneTree();
        this._renderInspector();
        this._renderPartLib();
      });
    }
    for (const button of container.querySelectorAll('button[data-bind]')) {
      button.addEventListener('click', event => {
        event.stopPropagation();
        this._bindPartToSelectedBone(event.target.closest('.se-img-item').dataset.id);
      });
    }
    // 拖拽组合：按住部件拖进画布 → 落到哪根骨骼就挂到哪，松手位置=挂点（所见即所得）
    for (const item of container.querySelectorAll('.se-img-item')) {
      item.draggable = true;
      item.addEventListener('dragstart', event => {
        const part = this.partCatalog.get(item.dataset.id);
        if (!part) return;
        event.dataTransfer.setData('text/se-part', item.dataset.id);
        event.dataTransfer.effectAllowed = 'copy';
        this._libDrag = { partId: item.dataset.id, assetId: part.assetId, mx: null, my: null, dropWorld: null, hoverBone: null };
      });
      item.addEventListener('dragend', () => { this._libDrag = null; });
    }
  }

  /** 确保图片元素已加载（体检 alpha 扫描前置）；返回元素或 null。 */
  _ensureImageLoaded(assetId) {
    const entry = this.imageCatalog.get(assetId);
    if (!entry) return Promise.resolve(null);
    if (entry.element?.complete && entry.element.naturalWidth > 0) return Promise.resolve(entry.element);
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        entry.width = img.naturalWidth;
        entry.height = img.naturalHeight;
        entry.element = img;
        // 图片元素替换后清掉该资源的 alpha 缓存，避免读到旧扫描结果
        for (const key of [...this._alphaBoundsCache.keys()]) {
          if (key.startsWith(`${assetId}|`)) this._alphaBoundsCache.delete(key);
        }
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = entry.url;
    });
  }

  /**
   * 部件体检：扫描全部部件图的非透明内容占比。
   * 内容占画布 <12% 判定为灰盒/内容过小（⚠），结果按问题优先排序，行点击可定位槽位。
   */
  async _runPartCheck() {
    this._toast('部件体检中…');
    const rows = [];
    for (const [id, part] of this.partCatalog) {
      const name = SkeletonEditor._displayName(part.assetId || id);
      const entry = this.imageCatalog.get(part.assetId);
      if (!entry) {
        rows.push({ id, name, verdict: '缺图', detail: 'Manifest 无此资源', warn: true });
        continue;
      }
      const element = await this._ensureImageLoaded(part.assetId);
      if (!element) {
        rows.push({ id, name, verdict: '加载失败', detail: entry.url, warn: true });
        continue;
      }
      const attachment = { assetId: part.assetId, type: 'image' };
      const source = this._attachmentSource(attachment);
      const bounds = source ? this._alphaBounds(attachment, source) : null;
      if (!bounds) {
        rows.push({ id, name, verdict: '—', detail: '整图不透明（无 alpha 可扫）', warn: false });
        continue;
      }
      const contentW = Math.round(bounds.x1 - bounds.x0);
      const contentH = Math.round(bounds.y1 - bounds.y0);
      const ratio = (contentW * contentH) / Math.max(1, source.sw * source.sh);
      const warn = ratio < 0.12;
      rows.push({
        id, name,
        verdict: warn ? '⚠ 灰盒' : '✓',
        detail: `内容 ${contentW}×${contentH}（${Math.round(ratio * 100)}%）`,
        warn,
        boundSlotId: (this.doc.slots || []).find(slot => slot.attachment?.partId === id)?.id || null
      });
    }
    rows.sort((a, b) => (b.warn ? 1 : 0) - (a.warn ? 1 : 0));
    this._partCheckResult = { rows, at: Date.now() };
    this._renderPartLib();
    this._toast(`体检完成：${rows.filter(row => row.warn).length}/${rows.length} 个部件需要处理`);
  }

  /** 部件绑定：读取 part 定义，创建含 partId 的槽位，自动挂上推荐骨骼。 */
  _bindPartToSelectedBone(partId) {
    const part = this.partCatalog.get(partId);
    if (!part) { this._toast('部件未找到', true); return; }
    this._pushHistory();
    // 部件自带推荐挂点优先；用户想挂别的骨骼可先选中该骨骼再挂（此时 selectedBone 覆盖 part.bone 需清空选中）
    const boneId = part.bone || this.selectedBone || this.doc.bones?.[0]?.id;
    if (!boneId) { this._toast('先选中一个骨骼', true); return; }
    // 已挂载同 partId 到同骨骼 → 直接选中并点亮（预置槽位 visible:false 是运行时联动初始态）
    const existing = (this.doc.slots || []).find(slot => slot.attachment?.partId === partId && slot.bone === boneId);
    if (existing) {
      this.selectedSlot = existing.id;
      if (existing.attachment && existing.attachment.visible === false) {
        this._pushHistory();
        existing.attachment.visible = true;
        this._markDirty();
        this.runtime = parseSkeletonAsset(this.doc);
      }
      this._toast('该骨骼已挂此部件，已选中其槽位');
      this._renderSlotList();
      this._renderInspector();
      this._renderPartLib();
      return;
    }
    const attachment = {
      type: 'image',
      assetId: part.assetId,
      partId,
      x: 0, y: 0, rot: 0,
      width: Number(part.width) || 0,
      height: Number(part.height) || 0
    };
    const index = (this.doc.slots || []).length;
    const slotId = partId.replace(/\./g, '-');
    const uniqueId = (this.doc.slots || []).some(s => s.id === slotId) ? `${slotId}-${index}` : slotId;
    const slot = {
      id: uniqueId,
      bone: boneId,
      z: (this.doc.slots || []).reduce((max, candidate) => Math.max(max, candidate.z), 0) + 1,
      attachment
    };
    this.doc.slots = this.doc.slots || [];
    this.doc.slots.push(slot);
    this.selectedSlot = slot.id;
    this.selectedBone = boneId;
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc); // 重建 runtime 让画布立即渲染新槽位
    this._renderSlotList();
    this._renderBoneTree();
    this._renderInspector();
    this._renderPartLib();
    this._renderImageLib();
    this._toast(`已挂载 ${SkeletonEditor._displayName(part.assetId)} → 骨骼 ${SkeletonEditor._displayName(boneId)}`);
  }

  /** 拖拽组合的落点反算：附件中心对齐世界坐标 worldPos（挂点偏移=世界坐标→骨骼局部，需按骨骼旋转逆转，与 _attachmentAnchorWorld 互逆）。 */
  _applyAttachmentDropOffset(slot, boneId, worldPos) {
    if (!worldPos) return;
    const boneWorld = this._boneWorldTransforms().get(boneId);
    if (!boneWorld) return;
    const dx = worldPos.x - boneWorld.x;
    const dy = worldPos.y - boneWorld.y;
    const cos = Math.cos(-boneWorld.rad);
    const sin = Math.sin(-boneWorld.rad);
    // 挂点偏移的度量单位跟随 follow（noScale 时偏移不随骨骼缩放放大）
    const dropScale = this._followScale(slot?.follow, boneWorld);
    this._writeAttachmentOffset(slot, {
      x: ((dx * cos - dy * sin) / dropScale.sx),
      y: ((dx * sin + dy * cos) / dropScale.sy)
    });
  }

  /**
   * 拖拽组合核心（部件库 → 画布）：把部件挂到骨骼 boneId，附件中心落在松手点（所见即所得）。
   * 同部件已挂载时复用其槽位：换绑到目标骨骼并把位置挪到落点（Fireworks 式「放下即就位」）。
   */
  _bindPartAt(partId, boneId, worldPos = null) {
    const part = this.partCatalog.get(partId);
    if (!part) { this._toast('部件未找到', true); return; }
    if (!this._boneById(boneId)) { this._toast('目标骨骼不存在', true); return; }
    this._pushHistory();
    const existing = (this.doc.slots || []).find(slot => slot.attachment?.partId === partId);
    let slot = existing;
    if (existing) {
      existing.bone = boneId;
      if (existing.attachment) existing.attachment.visible = true;
      this.selectedSlot = existing.id;
    } else {
      const attachment = {
        type: 'image', assetId: part.assetId, partId, x: 0, y: 0, rot: 0,
        width: Number(part.width) || 0, height: Number(part.height) || 0
      };
      const index = (this.doc.slots || []).length;
      const baseId = partId.replace(/\./g, '-');
      const uniqueId = (this.doc.slots || []).some(candidate => candidate.id === baseId) ? `${baseId}-${index}` : baseId;
      slot = {
        id: uniqueId,
        bone: boneId,
        z: (this.doc.slots || []).reduce((max, candidate) => Math.max(max, candidate.z), 0) + 1,
        attachment
      };
      this.doc.slots = this.doc.slots || [];
      this.doc.slots.push(slot);
      this.selectedSlot = slot.id;
    }
    this._applyAttachmentDropOffset(slot, boneId, worldPos);
    this.selectedBone = boneId;
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
    this._renderSlotList();
    this._renderBoneTree();
    this._renderInspector();
    this._renderPartLib();
    this._renderImageLib();
    this._toast(`已组合 ${SkeletonEditor._displayName(part.assetId)} → ${SkeletonEditor._displayName(boneId)}${worldPos ? '（落点即位置）' : ''}${this.displayMode === 'bones' ? '（仅骨架视图，切「图片+骨架」查看）' : ''}`);
  }

  /**
   * 拖拽组合（图片库 → 画布）：把图片作为 image 附件挂到骨骼 boneId，附件中心落在松手点。
   * 同图片已挂载时复用其首个槽位（换绑 + 挪到落点）。
   */
  _bindAssetAt(assetId, boneId, worldPos = null) {
    if (!this.imageCatalog.has(assetId)) { this._toast('图片未找到', true); return; }
    if (!this._boneById(boneId)) { this._toast('目标骨骼不存在', true); return; }
    this._pushHistory();
    const existing = (this.doc.slots || []).find(slot => slot.attachment?.assetId === assetId);
    let slot = existing;
    if (existing) {
      existing.bone = boneId;
      this.selectedSlot = existing.id;
    } else {
      const attachment = { type: 'image', assetId, x: 0, y: 0, rot: 0, ...this._defaultAttachmentSize(assetId) };
      const index = (this.doc.slots || []).length;
      slot = {
        id: `slot_${assetId.replace(/[^a-zA-Z0-9-]/g, '-').slice(-24)}_${index}`,
        bone: boneId,
        z: (this.doc.slots || []).reduce((max, candidate) => Math.max(max, candidate.z), 0) + 1,
        attachment
      };
      this.doc.slots = this.doc.slots || [];
      this.doc.slots.push(slot);
      this.selectedSlot = slot.id;
    }
    this._applyAttachmentDropOffset(slot, boneId, worldPos);
    this.selectedBone = boneId;
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
    this._renderSlotList();
    this._renderBoneTree();
    this._renderInspector();
    this._renderImageLib();
    this._renderPartLib();
    this._toast(`已组合 ${SkeletonEditor._displayName(assetId)} → ${SkeletonEditor._displayName(boneId)}${worldPos ? '（落点即位置）' : ''}${this.displayMode === 'bones' ? '（仅骨架视图，切「图片+骨架」查看）' : ''}`);
  }

  /** 图片库（Spine 式）：缩略图列表；绑定/解绑走右键菜单，拖拽入画布挂骨，"已绑"徽标可点定位。 */
  _renderImageLib() {
    const container = document.getElementById('se-image-lib');
    if (!container) return;
    const slots = this.doc?.slots || [];
    const boundBonesOf = assetId => slots
      .filter(slot => slot.attachment?.assetId === assetId)
      .map(slot => `${slot.id}@${slot.bone}`);
    const items = [...this.imageCatalog.entries()];
    container.innerHTML = items.length > 0 ? items.map(([assetId, item]) => {
      const bound = boundBonesOf(assetId);
      const path = this._imageEntryPath(assetId);
      const boundBadge = bound.length > 0
        ? `<span class="bound-badge" data-slot="${bound[0].split('@')[0]}" style="color:#7ec8ff;font-size:10px;flex:none;cursor:pointer;" title="已绑定到 ${bound.map(entry => entry.split('@')[1]).join('、')}——点击选中引用槽位 ${bound.join(', ')}；右键条目可解绑">已绑×${bound.length}</span>`
        : '<span style="font-size:10px;color:#5a6a90;flex:none;" title="右键条目 → 绑定到骨骼（虚线点选）">未绑</span>';
      return `
      <div class="se-img-item ${assetId === this._selectedImageId ? 'selected' : ''}" data-id="${assetId}">
        <img src="${item.url}" loading="lazy" alt="${assetId}">
        <span class="name" title="${assetId}${path ? '（' + path + '）' : ''}">${SkeletonEditor._displayName(assetId)}</span>
        ${boundBadge}
      </div>`;
    }).join('') : '<div class="se-empty">Manifest 无图片资产</div>';
    for (const item of container.querySelectorAll('.se-img-item')) {
      item.addEventListener('click', () => {
        this._selectedImageId = item.dataset.id;
        this._renderImageLib();
      });
      // 拖拽组合：按住图片拖进画布 → 落到哪根骨骼就挂到哪
      item.draggable = true;
      item.addEventListener('dragstart', event => {
        if (!this.imageCatalog.has(item.dataset.id)) return;
        event.dataTransfer.setData('text/se-asset', item.dataset.id);
        event.dataTransfer.effectAllowed = 'copy';
        this._libDrag = { partId: null, assetId: item.dataset.id, mx: null, my: null, dropWorld: null, hoverBone: null };
      });
      item.addEventListener('dragend', () => { this._libDrag = null; });
      // 右键图片库条目：弹出该图片的右键菜单（绑定/解绑/路径/重载）
      item.addEventListener('contextmenu', event => {
        event.preventDefault();
        event.stopPropagation();
        this._selectedImageId = item.dataset.id;
        this._renderImageLib();
        this._showContextMenu(event, this._buildImageMenuItems(item.dataset.id), this._imageEntryPath(item.dataset.id));
      });
    }
    // 点击「已绑×N」徽标：定位选中引用槽位（画布高亮 + 检查器）
    for (const badge of container.querySelectorAll('.bound-badge')) {
      badge.addEventListener('click', event => {
        event.stopPropagation();
        const slotId = badge.dataset.slot;
        if (!this._slotById(slotId)) return;
        this._releaseSelectionLockOnSelect(slotId, this._slotById(slotId)?.bone || null);
        this.selectedSlot = slotId;
        this.selectedBone = this._slotById(slotId)?.bone || this.selectedBone;
        this._renderSlotList();
        this._renderBoneTree();
        this._renderInspector();
      });
    }
  }

  /** 解绑：移除引用该图片的所有槽位（含 sequence，body 等核心槽位也会被移除，操作可撤销=不保存）。 */
  _unbindImage(assetId) {
    this._pushHistory();
    const slots = this.doc?.slots || [];
    const bound = slots.filter(slot => slot.attachment?.assetId === assetId);
    if (bound.length === 0) { this._toast('该图片未绑定任何骨骼', true); return; }
    const detail = bound.map(slot => `${slot.id}(${slot.bone})`).join('、');
    this.doc.slots = slots.filter(slot => slot.attachment?.assetId !== assetId);
    if (bound.some(slot => slot.id === this.selectedSlot)) {
      this.selectedSlot = null;
      this._renderInspector();
    }
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc); // 重建 runtime 让画布立即移除槽位
    this._renderSlotList();
    this._renderImageLib();
    this._toast(`已解绑 ${assetId}：移除槽位 ${detail}`);
  }

  /**
   * 新建 image 附件的默认绘制尺寸：sprite sheet 按 manifest 网格取单帧；
   * 普通图取原尺寸，超出设计盒时等比缩小到盒内（不放大小图）——
   * 避免「挂上即巨大且难缩放」，且检查器立即可见具体数值可微调。
   */
  _defaultAttachmentSize(assetId) {
    const item = this.imageCatalog.get(assetId);
    const grid = item?.entry?.grid;
    const naturalWidth = item?.element?.naturalWidth || item?.width || 0;
    const naturalHeight = item?.element?.naturalHeight || item?.height || 0;
    let width = 0;
    let height = 0;
    if (grid?.columns > 0 && grid?.rows > 0 && naturalWidth && naturalHeight) {
      width = Math.round(naturalWidth / grid.columns);
      height = Math.round(naturalHeight / grid.rows);
    } else if (naturalWidth && naturalHeight) {
      const meta = this.doc?.meta || { width: 100, height: 160 };
      const fit = Math.min(1, meta.width / naturalWidth, meta.height / naturalHeight);
      width = Math.max(1, Math.round(naturalWidth * fit));
      height = Math.max(1, Math.round(naturalHeight * fit));
    }
    return { width, height };
  }

  _renderInspector() {
    const body = this.el.inspectorBody;
    if (this.selectedSlot) {
      this._renderSlotInspector(body);
      return;
    }
    const bone = this._boneById(this.selectedBone);
    if (!bone) {
      this.el.inspectorTitle.textContent = '属性';
      body.innerHTML = '<div class="se-empty">选中骨骼或槽位以编辑属性</div>';
      return;
    }
    this.el.inspectorTitle.textContent = `骨骼 · ${SkeletonEditor._displayName(bone.id)}`;
    const parentOptions = (this.doc.bones || [])
      .filter(candidate => candidate.id !== bone.id && !this._isDescendant(bone.id, candidate.id))
      .map(candidate => `<option value="${candidate.id}" ${bone.parent === candidate.id ? 'selected' : ''}>${SkeletonEditor._displayName(candidate.id)}</option>`)
      .join('');
    // 关联挂件：绑定到本骨骼的槽位列表（哪根骨头挂哪张图，双向可见的第一半）
    const boundSlots = (this.doc.slots || []).filter(slot => slot.bone === bone.id);
    const boundRows = boundSlots.map(slot => {
      const att = slot.attachment || {};
      const imageName = att.assetId ? SkeletonEditor._displayName(att.assetId) : (att.type || 'empty');
      return `<div class="se-img-item se-bound-slot-row" data-slot="${slot.id}" title="点击选中该槽位（可改绑定骨骼/偏移/尺寸）">
        <span class="name">${SkeletonEditor._displayName(slot.id)}</span>
        <span style="flex:none;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#7ec8ff;">${imageName}</span>
        ${att.visible === false ? '<span style="flex:none;color:#5a6a90;" title="不可见（运行时联动初始态）">隐</span>' : ''}
      </div>`;
    }).join('');
    // IK 工具状态（链/类型/混合/目标）：工具态不进资产，启用后拖目标即实时烘焙 FK
    const ikTool = this._ikTool && this._ikTool.boneId === bone.id ? this._ikTool : null;
    const ikType = ikTool?.type || 'aim';
    const ikMix = ikTool?.mix ?? 1;
    const ikTarget = ikTool?.target || { x: 0, y: 0 };
    const ancestorCount = this._ikChainForBone(bone.id, 4).length;
    const ikChainOptions = Array.from({ length: Math.max(1, ancestorCount) }, (_, index) => {
      const length = index + 1;
      const chain = this._ikChainForBone(bone.id, length);
      const selected = ikTool && ikTool.chain.length === length ? 'selected' : '';
      return `<option value="${length}" ${selected}>${chain.map(id => SkeletonEditor._displayName(id)).join(' → ')}</option>`;
    }).join('');
    // 动画模式检查器显示「当前采样姿态」（与画布所见一致）；装配模式显示静止姿态（编辑目标即静止姿态）。
    // 此前动画模式也显示静止姿态：用户改 X/Y/旋转° 写的是静止姿态、被关键帧覆盖——画布毫无反应。
    const sampledPose = this._sampledBoneLocal(bone.id) || null;
    const round2 = value => Math.round(value * 100) / 100;
    const poseValue = (restValue, sampledKey) => {
      const sampled = sampledPose?.[sampledKey];
      return sampled != null ? round2(sampled) : restValue;
    };
    const animateKeyHint = this.editMode !== 'setup'
      ? ' title="动画模式：编辑即写入当前动作在该时刻的关键帧（与画布拖拽/悬浮条同语义）"'
      : ' title="装配模式：编辑写入骨骼静止姿态（绑定态）"';
    // 骨骼结构字段（ID/父骨骼/长度/继承）属装配数据：动画模式一律只读，避免「调动作改到装配」
    const structLocked = this.editMode !== 'setup';
    const structAttr = structLocked
      ? ' disabled title="动画模式不可改骨骼结构——切「🧩 装配」修改"'
      : '';
    const structRowStyle = structLocked ? ' style="opacity:0.55;"' : '';
    const boneDirLabel = SKELETON_DIRECTION_LABELS[this.previewDirection] || this.previewDirection;
    const boneDirTag = this.previewDirection === 'down'
      ? ''
      : `<div class="row"><span style="font-size:11px;color:#4CAF50;" title="当前仅编辑「${boneDirLabel}」形态的骨骼静止姿态，正面基准不受影响；切回正面可编辑基准">✎ ${boneDirLabel}专用骨骼姿态（不影响正面）</span></div>`;
    body.innerHTML = `
      ${boneDirTag}
      <div class="row"${structRowStyle}><label>ID</label><input type="text" id="se-bone-id" value="${bone.id}"${structAttr}></div>
      <div class="row"${structRowStyle}><label>父骨骼</label><select id="se-bone-parent"${structAttr}><option value="">(根)</option>${parentOptions}</select></div>
      <div class="row"><label>X</label><input type="number" id="se-bone-x" step="1" ${animateKeyHint} value="${poseValue(bone.x, 'x')}"></div>
      <div class="row"><label>Y</label><input type="number" id="se-bone-y" step="1" ${animateKeyHint} value="${poseValue(bone.y, 'y')}"></div>
      <div class="row"><label>旋转°</label><input type="number" id="se-bone-rot" step="1" ${animateKeyHint} value="${poseValue(bone.rot, 'rot')}"></div>
      <div class="row"><label>缩放X</label><input type="number" id="se-bone-sx" step="0.1" ${animateKeyHint} value="${poseValue(bone.scaleX ?? 1, 'sx')}"></div>
      <div class="row"><label>缩放Y</label><input type="number" id="se-bone-sy" step="0.1" ${animateKeyHint} value="${poseValue(bone.scaleY ?? 1, 'sy')}"></div>
      <div class="row"${structRowStyle}><label>长度</label><input type="number" id="se-bone-length" min="0" step="1" value="${bone.length ?? 0}"${structAttr}></div>
      <div class="row"${structRowStyle}><label title="决定本骨骼如何继承父级的位移/旋转/缩放（Spine Transform Mode 等价）">继承</label>
        <select id="se-bone-inherit"${structAttr} title="${INHERIT_MODE_OPTIONS.find(option => option.value === (bone.inherit ?? 'normal'))?.hint || ''}">
          ${INHERIT_MODE_OPTIONS.map(option => `<option value="${option.value}" ${(bone.inherit ?? 'normal') === option.value ? 'selected' : ''}>${option.label}</option>`).join('')}
        </select>
      </div>
      <div class="se-attachment-box">
        <div style="font-size:12px;color:#7ec8ff;margin-bottom:4px;">IK（摆姿势 → 烘焙 FK）</div>
        <div class="row"><label>链</label><select id="se-ik-chain">${ikChainOptions}</select></div>
        <div class="row"><label>类型</label>
          <select id="se-ik-type">
            <option value="aim" ${ikType === 'aim' ? 'selected' : ''}>朝向（指向目标）</option>
            <option value="twoBone" ${ikType === 'twoBone' ? 'selected' : ''}>位置（末端命中目标）</option>
          </select>
        </div>
        <div class="row"><label>混合</label><input type="number" id="se-ik-mix" min="0" max="1" step="0.1" value="${ikMix}"></div>
        <div class="row"><label>目标X</label><input type="number" id="se-ik-tx" step="1" value="${Math.round(ikTarget.x)}"></div>
        <div class="row"><label>目标Y</label><input type="number" id="se-ik-ty" step="1" value="${Math.round(ikTarget.y)}"></div>
        <div class="row"><button id="se-ik-toggle" style="flex:1;">${this._ikTool ? '关闭 IK 工具' : '启用 IK 工具'}</button></div>
        <div class="se-empty" style="text-align:left;">启用后画布出现黄色 IK 目标点；拖动目标点即实时求解并写回 FK（动画模式打 rot 关键帧，装配模式写静止姿态，Ctrl+Z 可撤销）。</div>
      </div>
      <div class="se-attachment-box">
        <div style="font-size:12px;color:#7ec8ff;margin-bottom:4px;">关联挂件（${boundSlots.length}）<span style="color:#5a6a90;font-size:10px;">— 点击行选中槽位，可改绑定骨骼/偏移/尺寸</span></div>
        ${boundRows || '<div class="se-empty" style="text-align:left;">无挂件——左侧部件库/图片库「→挂骨骼」，或直接拖图进画布落到本骨骼</div>'}
      </div>
      <div class="se-empty" style="text-align:left;">画布：拖骨点关节环/长度柄（或未覆盖图片的骨身）=移动骨骼（装配模式绑定挂图随骨骼一起移动）/ 拖图片=只移动图片（调相对骨骼的绑定偏移）/ 黄环/角外圈=绕关节旋转 / 黄点（骨骼自身方向末端）=调骨骼长度·挂图零变形（Shift=沿轴平移骨骼）/ 8 手柄=缩放骨骼（挂图默认不跟随缩放·需压扁拉伸时把挂件「跟随缩放」设为跟随）/ Alt+点击=穿透图片选骨骼 / 仅骨架模式可拖任意骨身 / 滚轮缩放 / 右键平移</div>
    `;
    // 关联挂件行点击 → 选中该槽位（检查器切到槽位属性，骨骼下拉可换绑且保持世界位置）
    for (const row of body.querySelectorAll('.se-bound-slot-row')) {
      row.addEventListener('click', () => {
        if (!this._slotById(row.dataset.slot)) return;
        this.selectedSlot = row.dataset.slot;
        this._renderSlotList();
        this._renderInspector();
      });
    }
    const bindValue = (id, field, transform = value => value) => {
      document.getElementById(id).addEventListener('change', event => {
        const value = transform(event.target.value);
        // 动画模式：x/y/rot/scale 写「当前动作在该时刻的关键帧」（与画布拖拽/悬浮条 Enter 同语义）。
        // 此前这里写的是静止姿态——被关键帧覆盖后画布毫无反应（「调整骨骼图片/骨骼无对应变化」的成因之一）。
        if (this.editMode !== 'setup' && ['x', 'y', 'rot', 'scaleX', 'scaleY'].includes(field)) {
          const clip = this._clip();
          if (!clip) { this._hintAnimateNeedsClip(); return; }
          this._pushHistory();
          this._ensureTrackAndKey(bone.id, clip, { [field]: value });
          this._renderTimeline();
          return;
        }
        // 装配模式写当前方向静止姿态（x/y/rot）：绑定挂图随骨骼一起移动（与拖拽/状态栏同语义）
        this._writeBoneRest(bone, { [field]: value });
        this._markDirty();
        this._afterDocChange();
      });
    };
    document.getElementById('se-bone-id').addEventListener('change', event => {
      this._renameBone(bone.id, event.target.value.trim());
    });
    document.getElementById('se-bone-parent').addEventListener('change', event => {
      bone.parent = event.target.value || null;
      this._markDirty();
      this._afterDocChange();
    });
    bindValue('se-bone-x', 'x', Number);
    bindValue('se-bone-y', 'y', Number);
    bindValue('se-bone-rot', 'rot', Number);
    bindValue('se-bone-sx', 'scaleX', Number);
    bindValue('se-bone-sy', 'scaleY', Number);
    bindValue('se-bone-length', 'length', Number);
    document.getElementById('se-bone-inherit').addEventListener('change', event => {
      bone.inherit = event.target.value;
      this._markDirty();
      this._afterDocChange();
    });
    // IK 工具：启用/关闭、链、类型、混合、目标坐标（工具态不进资产）
    document.getElementById('se-ik-toggle').addEventListener('click', () => {
      if (this._ikTool) { this._disableIkTool(); return; }
      const mixValue = Number(document.getElementById('se-ik-mix')?.value);
      this._enableIkTool({
        boneId: bone.id,
        chainLength: Number(document.getElementById('se-ik-chain')?.value) || 2,
        type: document.getElementById('se-ik-type')?.value || 'aim',
        mix: Number.isFinite(mixValue) ? mixValue : 1
      });
    });
    document.getElementById('se-ik-chain').addEventListener('change', event => {
      if (!this._ikTool || this._ikTool.boneId !== bone.id) return;
      this._ikTool.chain = this._ikChainForBone(bone.id, Number(event.target.value) || 1);
      if (this._ikTool.type === 'twoBone' && this._ikTool.chain.length < 2) this._ikTool.type = 'aim';
      this._renderInspector();
    });
    document.getElementById('se-ik-type').addEventListener('change', event => {
      if (!this._ikTool || this._ikTool.boneId !== bone.id) return;
      const wanted = event.target.value;
      this._ikTool.type = wanted === 'twoBone' && this._ikTool.chain.length >= 2 ? 'twoBone' : 'aim';
      this._renderInspector();
    });
    document.getElementById('se-ik-mix').addEventListener('change', event => {
      if (!this._ikTool || this._ikTool.boneId !== bone.id) return;
      this._pushHistory();
      this._ikTool.mix = Math.max(0, Math.min(1, Number(event.target.value) || 0));
      this._solveIkAndBake();
      this._renderTimeline();
      this._renderInspector();
    });
    const applyIkTarget = () => {
      if (!this._ikTool || this._ikTool.boneId !== bone.id) return;
      this._pushHistory();
      this._ikTool.target.x = Number(document.getElementById('se-ik-tx')?.value) || 0;
      this._ikTool.target.y = Number(document.getElementById('se-ik-ty')?.value) || 0;
      this._solveIkAndBake();
      this._renderTimeline();
      this._renderInspector();
    };
    document.getElementById('se-ik-tx').addEventListener('change', applyIkTarget);
    document.getElementById('se-ik-ty').addEventListener('change', applyIkTarget);
    this._syncOverlayToolbar();
  }

  /** 悬浮工具条同步：显示当前采样姿态（拖拽/点选时实时刷新）。 */
  _syncOverlayToolbar() {
    const bar = document.getElementById('se-overlay-bar');
    if (!bar) return;
    const bone = this._boneById(this.selectedBone);
    if (!bone || this.selectedSlot) {
      bar.style.display = 'none';
      return;
    }
    const sampled = this._sampledBoneLocal(bone.id) || {};
    bar.style.display = 'flex';
    bar.querySelector('#se-ov-bone').textContent = SkeletonEditor._displayName(bone.id);
    bar.querySelector('#se-ov-x').value = (sampled.x ?? bone.x ?? 0).toFixed(1);
    bar.querySelector('#se-ov-y').value = (sampled.y ?? bone.y ?? 0).toFixed(1);
    bar.querySelector('#se-ov-rot').value = (sampled.rot ?? bone.rot ?? 0).toFixed(1);
    const hintEl = bar.querySelector('#se-ov-hint');
    if (hintEl) {
      hintEl.textContent = this.editMode === 'setup'
        ? (this.previewDirection === 'down'
          ? 'Enter 应用（写入静止姿态·绑定态）'
          : `Enter 应用（写入${SKELETON_DIRECTION_LABELS[this.previewDirection] || this.previewDirection}专用静止姿态）`)
        : 'Enter 应用（自动打关键帧）';
    }
    // 缩放显示：本=采样局部缩放（关键帧）；世界=父链累乘缩放（作用于骨架比例）。
    // 挂图默认不跟随骨骼缩放（follow='noScale'），所以世界缩放≠1 不会让图片变形。
    const worldPose = this._boneWorldTransforms().get(bone.id);
    const lSx = sampled.sx ?? bone.scaleX ?? 1;
    const lSy = sampled.sy ?? bone.scaleY ?? 1;
    const wSx = worldPose?.sx ?? 1;
    const wSy = worldPose?.sy ?? 1;
    const polluted = Math.abs(wSx - 1) > 0.001 || Math.abs(wSy - 1) > 0.001;
    const scaleEl = bar.querySelector('#se-ov-scale');
    if (scaleEl) {
      scaleEl.textContent = `本${lSx.toFixed(2)}×${lSy.toFixed(2)} 世界${wSx.toFixed(2)}×${wSy.toFixed(2)}`;
      scaleEl.style.color = polluted ? '#ff9c3c' : '#9aa5c0';
      scaleEl.title = polluted
        ? '世界缩放≠1：本骨骼或父链存在缩放，骨架比例已变（挂图默认不跟随缩放，图片不变形）'
        : '本=采样局部缩放；世界=父链累乘缩放（作用于骨架比例；挂图是否跟随见挂件「跟随缩放」）';
    }
  }

  _isDescendant(boneId, candidateId) {
    let cursor = this._boneById(candidateId);
    const seen = new Set();
    while (cursor?.parent) {
      if (cursor.parent === boneId) return true;
      if (seen.has(cursor.parent)) break;
      seen.add(cursor.parent);
      cursor = this._boneById(cursor.parent);
    }
    return false;
  }

  /** 动画模式下禁止改装配关系（绑定/跟随/外观/静止姿态）：命中时提示并返回 true（调用方直接 return）。 */
  _blockedInAnimate(what) {
    if (this.editMode === 'setup') return false;
    this._toast(`动画模式不改装配关系：${what}请切「🧩 装配」模式`, true);
    return true;
  }

  _renderSlotInspector(body) {
    const slot = this._slotById(this.selectedSlot);
    if (!slot) return;
    this._syncOverlayToolbar(); // 槽位选中时隐藏骨骼悬浮工具条
    this.el.inspectorTitle.textContent = `槽位 · ${SkeletonEditor._displayName(slot.id)}`;
    const attachment = slot.attachment || { type: 'empty' };
    const imageOptions = [...this.imageCatalog.keys()]
      .map(id => `<option value="${id}" ${attachment.assetId === id ? 'selected' : ''}>${SkeletonEditor._displayName(id)}</option>`)
      .join('');
    const boneOptions = (this.doc.bones || [])
      .map(bone => `<option value="${bone.id}" ${slot.bone === bone.id ? 'selected' : ''}>${SkeletonEditor._displayName(bone.id)}</option>`)
      .join('');
    const isSequence = attachment.type === 'sequence';
    const seAttPath = attachment.assetId ? this._imageEntryPath(attachment.assetId) : '';
    const slotHtml = `
      <div class="row"><label>ID</label><input type="text" id="se-slot-id" value="${slot.id}"></div>
      <div class="row"><label>骨骼</label>
        <button id="se-slot-bone-prev" title="换绑到骨骼树中的上一个骨骼（保持部件位置）" style="flex:none;">‹</button>
        <select id="se-slot-bone" style="flex:1;min-width:0;">${boneOptions}</select>
        <button id="se-slot-bone-next" title="换绑到骨骼树中的下一个骨骼（保持部件位置）" style="flex:none;">›</button>
      </div>
      ${(() => {
        // z 序方向感知（2026-12-19）：正面编辑全局基准 z；非正面方向编辑该形态的
        // z 覆盖（directionOffsets[form].z，空值 = 清除覆盖回退全局）——
        // 「腰挂刀正面藏裙后、背面亮在裙前」这类遮挡反转直接在检查器闭环。
        const formKey = this.previewDirection;
        const isBase = formKey === 'down';
        const offsets = slot.attachment?.directionOffsets;
        const override = !isBase && offsets?.[formKey] && Number.isFinite(offsets[formKey].z)
          ? offsets[formKey].z : null;
        const dirLabel = SKELETON_DIRECTION_LABELS[formKey] || formKey;
        const shown = isBase ? slot.z : (override ?? slot.z);
        const badge = isBase
          ? '<span style="font-size:11px;color:#9aa5c0;">基准</span>'
          : `<span style="font-size:11px;color:${override != null ? '#4CAF50' : '#9aa5c0'};">${override != null ? `✎ ${dirLabel}覆盖` : `回退基准（写数即存${dirLabel}覆盖）`}</span>`;
        return `<div class="row"><label title="遮挡层级：数值越大越靠前。非正面方向写值 = 存该形态的 z 覆盖（遮挡可按方向反转）；清空 = 回退正面基准">z 序</label>
          <input type="number" id="se-slot-z" step="1" value="${shown}" placeholder="${slot.z}">
          ${badge}</div>`;
      })()}
      <div class="row"><label title="挂图是否跟随所在骨骼的缩放：默认不跟随，拖骨骼缩放不会让图片变形">跟随缩放</label>
        <select id="se-slot-follow" title="${SLOT_FOLLOW_OPTIONS.find(option => option.value === (slot.follow ?? 'noScale'))?.hint || ''}">
          ${SLOT_FOLLOW_OPTIONS.map(option => `<option value="${option.value}" ${(slot.follow ?? 'noScale') === option.value ? 'selected' : ''}>${option.label}</option>`).join('')}
        </select>
      </div>
      ${(slot.follow ?? 'noScale') === 'bone' ? `
      <div class="row" id="se-slot-follow-mix-row" title="形变强度：跟随骨骼缩放时图片实际变形的比例——100% = 完全跟随（骨骼压到 0.11 图片也压到 0.11）；调小只变形一点点，极端 squash/stretch 关键帧不全额作用到图片">
        <label>形变强度</label>
        <input type="range" id="se-slot-follow-mix" min="0" max="100" step="5" value="${Math.round((slot.followMix ?? 1) * 100)}" style="flex:1;min-width:0;">
        <span id="se-slot-follow-mix-val" style="flex:none;width:38px;text-align:right;color:#ffd479;">${Math.round((slot.followMix ?? 1) * 100)}%</span>
      </div>` : ''}
      <div class="row"><label title="转身分层延迟：方向变化后本部件延迟多少毫秒再切换形态（头 0 → 躯干 60 → 腿 120，产生跟随感）">转身延迟ms</label>
        <input type="number" id="se-slot-turn-delay" min="0" step="10" value="${slot.turnDelayMs ?? 0}"></div>
      <div class="row"><label title="转身交叉淡化：新旧形态叠画的时长（毫秒）；0 = 瞬切">转身淡化ms</label>
        <input type="number" id="se-slot-turn-fade" min="0" step="10" value="${slot.turnFadeMs ?? 0}"></div>
      ${attachment.partId ? `<div class="row"><label>部件</label><span style="flex:1;min-width:0;font-size:11px;color:#7ec8ff;">${SkeletonEditor._displayName(attachment.partId)}</span></div>` : ''}
      <div class="se-attachment-box">
        <div class="row"><label>附件类型</label>
          <select id="se-att-type">
            ${['empty', 'image', 'slice', 'sequence'].map(type => `<option value="${type}" ${attachment.type === type ? 'selected' : ''}>${type}</option>`).join('')}
          </select>
          <label style="flex:none;margin-left:8px;"><input type="checkbox" id="se-att-visible" ${attachment.visible === false ? '' : 'checked'}> 可见</label>
        </div>
        ${attachment.type === 'empty' ? '' : `
        <div class="row"><label>图片ID</label><select id="se-att-asset">${imageOptions}</select></div>
        <div class="row"><label>路径</label><input type="text" id="se-att-path" title="已登记图片的源文件路径：改成其他已登记路径即切换图片（按路径匹配图片库；未登记的请先在图片库导入）" style="flex:1;min-width:0;font-size:11px;color:#cdd6ee;" value="${seAttPath || ''}" placeholder="(未登记路径)"></div>
        <div class="row"><label style="min-width:auto;">方向图</label>
          <button id="se-att-import-forms" title="一次多选整套方向图，按文件名后缀自动写各槽位的形态图：-front 基准 / -side / -up（-back 同义）/ -se / -sw / -ne / -nw">批量导入方向图…</button>
        </div>
        <div class="row"><span style="font-size:11px;color:#9aa5c0;">命名：角色.部件-方向.png（主干 = 基准图 assetId 去方向后缀，也可只写部件名如 torso-side.png）</span></div>
        ${(() => {
          const offset = this._effectiveAttachmentOffset(attachment);
          const dirLabel = SKELETON_DIRECTION_LABELS[this.previewDirection] || '正面';
          const dirTag = this.previewDirection === 'down'
            ? '<span style="font-size:11px;color:#9aa5c0;">正面基准</span>'
            : `<span style="font-size:11px;color:#4CAF50;" title="切换到正面可编辑基准位">✎ ${dirLabel}专用偏移</span>`;
          // 绑定态输入：动画模式置灰——偏移是全帧共享的绑定数据，动画里动图 = 动骨骼
          const attLocked = this.editMode === 'animate';
          const attLockAttr = attLocked ? ' disabled title="动画模式不可改绑定偏移——拖图已转为骨骼关键帧；切「🧩 装配」调整绑定"' : '';
          const attLockStyle = attLocked ? ' style="opacity:0.45;"' : '';
          const attBanner = attLocked
            ? '<div class="row"><span style="font-size:11px;color:#ffb27a;">🎬 动画模式：绑定偏移已锁定（切「🧩 装配」修改）</span></div>'
            : '';
          return `${attBanner}<div class="row"${attLockStyle}><label style="min-width:auto;">偏移</label>${dirTag}</div>
        <div class="row"${attLockStyle}><label>偏移X</label><input type="number" id="se-att-x" step="1" value="${offset.x}"${attLockAttr}></div>
        <div class="row"${attLockStyle}><label>偏移Y</label><input type="number" id="se-att-y" step="1" value="${offset.y}"${attLockAttr}></div>
        <div class="row"${attLockStyle}><label>旋转°</label><input type="number" id="se-att-rot" step="1" value="${offset.rot}"${attLockAttr}></div>`;
        })()}
        ${(() => {
          // 形态图（方向换图）：每个方向形态可用不同部件图；未配置时回退正面基准
          if (this.previewDirection === 'down') return '';
          const formOverride = attachment.directionOffsets?.[this.previewDirection] || null;
          const formAssetId = formOverride?.assetId || '';
          const formOptions = [...this.imageCatalog.keys()]
            .map(id => `<option value="${id}" ${formAssetId === id ? 'selected' : ''}>${SkeletonEditor._displayName(id)}</option>`)
            .join('');
          return `<div class="row"><label style="min-width:auto;">形态图</label>
            <span style="font-size:11px;color:#4CAF50;">${SKELETON_DIRECTION_LABELS[this.previewDirection]}专用</span></div>
        <div class="row"><label>部件图</label>
          <select id="se-att-form-asset">
            <option value="">（用正面基准图）</option>
            ${formOptions}
          </select>
        </div>
        <div class="row"><label>绘制宽</label><input type="number" id="se-att-form-width" min="0" step="1" value="${formOverride?.width ?? 0}"></div>
        <div class="row"><label>绘制高</label><input type="number" id="se-att-form-height" min="0" step="1" value="${formOverride?.height ?? 0}"></div>`;
        })()}
        <div class="row"><label>绘制宽</label><input type="number" id="se-att-width" min="0" step="1" value="${attachment.width ?? 0}"></div>
        <div class="row"><label>绘制高</label><input type="number" id="se-att-height" min="0" step="1" value="${attachment.height ?? 0}"></div>`}
        ${attachment.type === 'slice' ? `
        <div class="row"><label>源矩形</label>
          <input type="number" id="se-att-sx" step="1" value="${attachment.sx ?? 0}" style="width:52px;">
          <input type="number" id="se-att-sy" step="1" value="${attachment.sy ?? 0}" style="width:52px;">
          <input type="number" id="se-att-sw" step="1" value="${attachment.sw ?? 32}" style="width:52px;">
          <input type="number" id="se-att-sh" step="1" value="${attachment.sh ?? 32}" style="width:52px;">
        </div>` : ''}
        ${isSequence ? `
        <div class="row"><label>帧率fps</label><input type="number" id="se-att-fps" min="1" step="1" value="${attachment.fps ?? 8}"></div>
        <div class="row"><label>切帧</label>
          <input type="number" id="se-seq-columns" min="1" step="1" value="${this._seqColumns || 2}" style="width:52px;" title="列数">
          <input type="number" id="se-seq-count" min="1" step="1" value="${attachment.frames?.length || 2}" style="width:52px;" title="帧数">
          <button id="se-seq-generate">按行切帧</button>
        </div>
        <div class="se-empty" style="text-align:left;">按图片行优先切出 ${attachment.frames?.length || 0} 帧（等分整图）</div>` : ''}
      </div>
      ${(() => {
        // transform 约束（挂件跟随挂件）：本槽位作为跟随者 → 可编辑；作为目标 → 反向展示跟随者
        const constraint = findFollowerConstraint(this.doc, slot.id);
        const followers = listConstraintsTargeting(this.doc, slot.id);
        const targetOptions = (this.doc.slots || [])
          .filter(candidate => candidate.id !== slot.id)
          .map(candidate => `<option value="${candidate.id}" ${constraint?.target === candidate.id ? 'selected' : ''}>${SkeletonEditor._displayName(candidate.id)}</option>`)
          .join('');
        const followerRows = followers.map(entry => `<div class="row"><label>跟随者</label>
          <span style="flex:1;min-width:0;font-size:11px;color:#7ec8ff;">${SkeletonEditor._displayName(entry.slot)}</span>
          <span style="flex:none;font-size:11px;color:#9aa5c0;">mix ${entry.mix ?? 1}</span></div>`).join('');
        return `<div class="se-attachment-box" id="se-constraint-box">
        <div style="font-size:12px;color:#7ec8ff;margin-bottom:4px;">跟随约束（挂件跟随挂件）</div>
        ${constraint ? `
        <div class="row"><label title="本槽位挂件的锚点被拉向目标槽位挂件的锚点（+偏移）">目标</label>
          <select id="se-cst-target">${targetOptions}</select></div>
        <div class="row"><label title="0=不跟随，1=完全跟随（锚点重合）">混合 mix</label>
          <input type="number" id="se-cst-mix" min="0" max="1" step="0.05" value="${constraint.mix ?? 1}"></div>
        <div class="row"><label>偏移X</label><input type="number" id="se-cst-offset-x" step="1" value="${constraint.offsetX ?? 0}"></div>
        <div class="row"><label>偏移Y</label><input type="number" id="se-cst-offset-y" step="1" value="${constraint.offsetY ?? 0}"></div>
        <div class="row"><label title="跟随朝向时的额外角度（度）">朝向偏移°</label><input type="number" id="se-cst-offset-rot" step="1" value="${constraint.offsetRot ?? 0}"></div>
        <div class="row"><label title="勾选后挂件朝向跟随目标朝向（叠加朝向偏移）">
          <input type="checkbox" id="se-cst-follow-rot" ${constraint.followRotation !== false ? 'checked' : ''}> 跟随朝向</label></div>
        <div class="row"><label></label><button id="se-cst-delete" style="color:#ff8a80;">删除约束</button></div>`
          : `<div class="row"><label></label><button id="se-cst-add" ${targetOptions ? '' : 'disabled'}>本槽位跟随其他挂件…</button></div>`}
        ${followerRows}
        <div class="se-empty" style="text-align:left;">跟随者的画布锚点会向目标锚点+偏移靠拢（mix 控制比例）；保存后游戏运行时同规则生效。</div>
        </div>`;
      })()}
      <div class="se-empty" style="text-align:left;">画布：拖动图片=改绑定点偏移（黄菱形，即与骨骼的相对位置）/ 右键=切 移动·旋转·缩放 模式 / Shift+拖图片=拖到骨点换绑 / 偏移X·Y·旋转=精确数值 / 「跟随缩放」=图片是否随骨骼缩放变形（默认不跟随）/ Alt+点击=穿透选骨骼 / Ctrl+点击=加选 / 方向键=微移</div>
    `;
    // 动画模式：装配关系（绑定骨骼/跟随缩放/外观/偏移/约束）整块只读——
    // 动作编辑只应打关键帧，绝不能改到装配数据（fieldset disabled 一次性禁用内部全部表单控件）
    const bindLocked = this.editMode === 'animate';
    body.innerHTML = bindLocked
      ? `<div class="row"><span style="font-size:11px;color:#ffb27a;">🎬 动画模式：装配关系已锁定（切「🧩 装配」改绑定/外观）</span></div>
         <fieldset disabled style="border:none;margin:0;padding:0;min-width:0;opacity:0.55;">${slotHtml}</fieldset>`
      : slotHtml;
    const $ = id => document.getElementById(id);
    $('se-slot-id').addEventListener('change', event => {
      const next = event.target.value.trim();
      if (next && !this._slotById(next)) {
        const previous = slot.id;
        slot.id = next;
        // 约束引用同步：跟随者/目标引用改名，避免悬挂引用
        renameSlotConstraintRefs(this.doc, previous, next);
        this.selectedSlot = next;
        this._markDirty();
        this._afterDocChange();
      }
    });
    // transform 约束（挂件跟随挂件）：编辑面板（目标/混合/偏移/朝向跟随/删除）
    $('se-cst-add')?.addEventListener('click', () => {
      this._pushHistory();
      const created = addFollowerConstraint(this.doc, slot.id);
      if (!created) { this._toast('没有可用的目标槽位', true); return; }
      this._markDirty();
      this._afterDocChange();
      this._toast(`已添加跟随约束 → ${created.target}`);
    });
    $('se-cst-delete')?.addEventListener('click', () => {
      this._pushHistory();
      removeFollowerConstraint(this.doc, slot.id);
      this._markDirty();
      this._afterDocChange();
    });
    $('se-cst-target')?.addEventListener('change', event => {
      this._pushHistory();
      updateFollowerConstraint(this.doc, slot.id, { target: event.target.value });
      this._markDirty();
      this._afterDocChange();
    });
    const bindConstraintNumber = (id, field) => {
      $(id)?.addEventListener('change', event => {
        this._pushHistory();
        updateFollowerConstraint(this.doc, slot.id, { [field]: Number(event.target.value) || 0 });
        this._markDirty();
        this._afterDocChange();
      });
    };
    bindConstraintNumber('se-cst-mix', 'mix');
    bindConstraintNumber('se-cst-offset-x', 'offsetX');
    bindConstraintNumber('se-cst-offset-y', 'offsetY');
    bindConstraintNumber('se-cst-offset-rot', 'offsetRot');
    $('se-cst-follow-rot')?.addEventListener('change', event => {
      this._pushHistory();
      updateFollowerConstraint(this.doc, slot.id, { followRotation: event.target.checked });
      this._markDirty();
      this._afterDocChange();
    });
    // 换绑骨骼（下拉/‹›快捷）统一保持部件世界位置不变
    const rotateSlotBone = direction => {
      const index = this.doc.bones.findIndex(candidate => candidate.id === slot.bone);
      const next = this.doc.bones[(index + direction + this.doc.bones.length) % this.doc.bones.length];
      if (!next || next.id === slot.bone) return;
      this._rebindSlotKeepWorld(slot.id, next.id);
      this._markDirty();
      this._afterDocChange();
      this._toast(`已换绑到骨骼 ${next.id}`);
    };
    $('se-slot-bone-prev').addEventListener('click', () => rotateSlotBone(-1));
    $('se-slot-bone-next').addEventListener('click', () => rotateSlotBone(1));
    $('se-slot-bone').addEventListener('change', event => {
      this._rebindSlotKeepWorld(slot.id, event.target.value);
      this._markDirty();
      this._afterDocChange();
    });
    $('se-slot-z').addEventListener('change', event => {
      const raw = event.target.value.trim();
      const formKey = this.previewDirection;
      if (formKey === 'down') {
        // 正面基准：写全局 z
        slot.z = Number(raw) || 0;
      } else {
        // 方向覆盖：写 directionOffsets[form].z；清空 = 删除覆盖回退基准
        const attachment = slot.attachment;
        if (!attachment) return;
        const offsets = attachment.directionOffsets ||= {};
        const entry = offsets[formKey] ||= { x: attachment.x ?? 0, y: attachment.y ?? 0, rot: attachment.rot ?? 0 };
        if (raw === '') {
          delete entry.z;
          if (Object.keys(entry).length <= 3 && entry.x === (attachment.x ?? 0) && entry.y === (attachment.y ?? 0) && entry.rot === (attachment.rot ?? 0)) {
            delete offsets[formKey]; // 覆盖与基准完全相同且无其他字段：清理空壳
          }
        } else {
          entry.z = Number(raw) || 0;
        }
      }
      this._markDirty();
      this._afterDocChange();
    });
    $('se-slot-follow').addEventListener('change', event => {
      slot.follow = event.target.value;
      // 切到「跟随骨骼缩放」且从未设过形变强度时，默认 25%——极端 squash/stretch
      // 关键帧不全额作用到图片（用户诉求：只想稍微形变一点点）；显式调过则保留。
      if (slot.follow === 'bone' && slot.followMix == null) slot.followMix = 0.25;
      this._markDirty();
      this._afterDocChange();
    });
    $('se-slot-follow-mix')?.addEventListener('input', event => {
      const percent = Math.max(0, Math.min(100, Number(event.target.value) || 0));
      slot.followMix = Math.round(percent) / 100;
      const label = document.getElementById('se-slot-follow-mix-val');
      if (label) label.textContent = `${Math.round(percent)}%`;
      this._markDirty();
      this.runtime = parseSkeletonAsset(this.doc); // 滑杆实时预览：重建采样即可，不重排面板
    });
    // 转身过渡（绑定态属性，两个模式都可调——影响所有动画的方向切换表现）
    $('se-slot-turn-delay').addEventListener('change', event => {
      slot.turnDelayMs = Math.max(0, Number(event.target.value) || 0);
      this._markDirty();
      this._afterDocChange();
    });
    $('se-slot-turn-fade').addEventListener('change', event => {
      slot.turnFadeMs = Math.max(0, Number(event.target.value) || 0);
      this._markDirty();
      this._afterDocChange();
    });
    $('se-att-visible').addEventListener('change', event => {
      attachment.visible = event.target.checked;
      this._markDirty();
      this._afterDocChange();
    });
    // 形态图（方向换图）：当前预览方向可指定专属部件图与绘制尺寸；置空回到正面基准图
    $('se-att-form-asset')?.addEventListener('change', event => {
      this._pushHistory();
      this._writeDirectionForm(slot, { assetId: event.target.value });
      this._markDirty();
      this._afterDocChange();
    });
    $('se-att-form-width')?.addEventListener('change', event => {
      this._pushHistory();
      this._writeDirectionForm(slot, { width: Number(event.target.value) || 0 });
      this._markDirty();
      this._afterDocChange();
    });
    $('se-att-form-height')?.addEventListener('change', event => {
      this._pushHistory();
      this._writeDirectionForm(slot, { height: Number(event.target.value) || 0 });
      this._markDirty();
      this._afterDocChange();
    });
    $('se-att-type').addEventListener('change', event => {
      const type = event.target.value;
      const assetId = attachment.assetId || [...this.imageCatalog.keys()][0] || '';
      // image 类型按图片库默认尺寸自适应设计盒（同挂载路径）；slice/sequence 保持各自默认
      const size = type === 'image' ? this._defaultAttachmentSize(assetId) : { width: 0, height: 0 };
      slot.attachment = type === 'empty'
        ? { type, x: 0, y: 0, rot: 0 }
        : { type, assetId, x: 0, y: 0, rot: 0, ...size };
      if (type === 'slice') Object.assign(slot.attachment, { sx: 0, sy: 0, sw: 32, sh: 32 });
      if (type === 'sequence') Object.assign(slot.attachment, { fps: 8, frames: [] });
      this._markDirty();
      this._afterDocChange();
    });
    const bindAttachment = (id, field, transform = Number) => {
      const element = $(id);
      if (!element) return;
      element.addEventListener('change', event => {
        const value = transform(event.target.value);
        // 偏移三件套按当前预览方向写入（down=基准；side/up=该方向专用覆盖），其余字段恒写顶层
        if (field === 'x' || field === 'y' || field === 'rot') {
          this._writeAttachmentOffset(slot, { [field]: value });
        } else {
          slot.attachment[field] = value;
        }
        this._markDirty();
        this._afterDocChange();
      });
    };
    const assetSelect = $('se-att-asset');
    if (assetSelect) assetSelect.addEventListener('change', event => {
      slot.attachment.assetId = event.target.value;
      if (slot.attachment.type === 'sequence') slot.attachment.frames = [];
      this._markDirty();
      this._afterDocChange();
    });
    // 路径直接编辑：按源文件路径匹配已登记图片即切换（序列帧换帧图会清空帧表重新切帧）
    const pathInput = $('se-att-path');
    if (pathInput) pathInput.addEventListener('change', event => {
      const hit = this._findAssetIdBySourceFile(event.target.value);
      if (!hit) {
        this._toast('路径未登记：请先在「图片库」导入该图，或从「图片ID」下拉选择已登记图', true);
        return;
      }
      slot.attachment.assetId = hit;
      if (slot.attachment.type === 'sequence') slot.attachment.frames = [];
      this._markDirty();
      this._afterDocChange();
      this._toast(`已按路径切换图片：${hit}`);
    });
    bindAttachment('se-att-x', 'x');
    bindAttachment('se-att-y', 'y');
    bindAttachment('se-att-rot', 'rot');
    bindAttachment('se-att-width', 'width');
    bindAttachment('se-att-height', 'height');
    bindAttachment('se-att-sx', 'sx');
    bindAttachment('se-att-sy', 'sy');
    bindAttachment('se-att-sw', 'sw');
    bindAttachment('se-att-sh', 'sh');
    bindAttachment('se-att-fps', 'fps');
    // 批量导入方向图：一次多选，按文件名后缀写入各槽位（基准图 + 形态覆盖）
    const importForms = $('se-att-import-forms');
    if (importForms) importForms.addEventListener('click', () => this._pickDirectionForms());
    const generate = $('se-seq-generate');
    if (generate) generate.addEventListener('click', () => {
      const columns = Math.max(1, Number($('se-seq-columns').value) || 1);
      const count = Math.max(1, Number($('se-seq-count').value) || 1);
      this._seqColumns = columns;
      const item = this.imageCatalog.get(slot.attachment.assetId);
      const sw = (item?.width || 64) / columns;
      const sh = (item?.height || 32) / Math.max(1, Math.ceil(count / columns));
      slot.attachment.frames = Array.from({ length: count }, (_, index) => ({
        sx: Math.round((index % columns) * sw),
        sy: Math.round(Math.floor(index / columns) * sh),
        sw: Math.round(sw),
        sh: Math.round(sh)
      }));
      this._markDirty();
      this._afterDocChange();
    });
  }

  /* ---------------- 时间轴 ---------------- */

  /**
   * 装配模式（绑定态）底部面板：只列「骨骼 ↔ 基础图片」绑定关系。
   * 不出现剪辑/帧/关键帧/播放等任何帧概念 UI（装配只有绑定，没有帧）。
   */
  _renderSetupBindings(body) {
    const slotsByBone = new Map();
    for (const slot of this.doc?.slots || []) {
      if (!slot?.bone) continue;
      if (!slotsByBone.has(slot.bone)) slotsByBone.set(slot.bone, []);
      slotsByBone.get(slot.bone).push(slot);
    }
    const ordered = [];
    const walkTree = node => {
      ordered.push(node.bone);
      for (const child of node.children) walkTree(child);
    };
    for (const root of this._buildBoneTree()) walkTree(root);
    const chipOf = slot => {
      const att = slot.attachment || {};
      let label;
      if (att.type === 'sequence') label = `序列帧 ${att.frames?.length || 0} 帧`;
      else if (att.type === 'slice') label = `图集切片 ${att.assetId || ''}`;
      else if (!att.assetId) label = '（空挂点）';
      else label = att.assetId;
      // A 方案的最少美术集：down（基准）+ side/up/SE/NE 四张变体；
      // SW/NW 可不配（运行时镜像 SE/NE），也可配专属图（渲染器免镜像直接绘制）
      const offsets = att.directionOffsets || null;
      const required = ['side', 'up', 'SE', 'NE'];
      const missing = att.assetId ? required.filter(key => !(offsets?.[key]?.assetId)) : [];
      const covered = att.assetId ? required.length - missing.length : 0;
      const optionalDiagonal = ['SW', 'NW'].filter(key => offsets?.[key]?.assetId).length;
      const formsTag = att.assetId
        ? (missing.length === 0
          ? ` <span style="color:#7ec8ff;" title="down/side/up/SE/NE 均已配图${optionalDiagonal > 0 ? `；SW/NW 已配专属图 ${optionalDiagonal}/2（免镜像直绘）` : '；SW/NW 未配（由引擎镜像，配专属图则免镜像直绘）'}">方向 5/5${optionalDiagonal > 0 ? `+斜左 ${optionalDiagonal}` : ''}</span>`
          : ` <span style="color:#ffb454;" title="缺方向：${missing.join('、')}（斜向缺图会回退正面/背面基准图）">方向 ${covered}/5 缺 ${missing.join('/')}</span>`)
        : '';
      return `<span class="se-bind-chip" data-slot="${slot.id}" title="点击选中该挂件（与左栏联动）"`
        + ` style="cursor:pointer;padding:2px 8px;border:1px solid #2a3c66;border-radius:10px;`
        + `background:#131b30;font-size:12px;">${label}${formsTag}</span>`;
    };
    const rows = ordered.map(bone => {
      const slots = slotsByBone.get(bone.id) || [];
      const cells = slots.length
        ? slots.map(chipOf).join('')
        : '<span style="color:#5a6a90;font-size:12px;">（未绑定图片）</span>';
      return `<div class="se-tl-row se-bind-row" data-bone="${bone.id}">
        <div class="label" title="点击选中该骨骼">${SkeletonEditor._displayName(bone.id)}</div>
        <div class="lane" style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:3px 0;">${cells}</div>
      </div>`;
    }).join('');
    body.innerHTML = '<div style="padding:6px 10px;margin-bottom:6px;background:rgba(42,74,62,0.35);'
      + 'border:1px solid #2a4a3e;border-radius:6px;font-size:12px;color:#b8d8c8;">'
      + '🧩 装配模式（绑定态）：这里只有「骨骼 ↔ 基础图片」的绑定关系，没有帧/时间轴；'
      + '录制动作请切「🎬 动画」</div>'
      + (rows || '<div class="se-empty">骨骼树为空</div>');
    for (const row of body.querySelectorAll('.se-bind-row')) {
      const boneId = row.dataset.bone;
      const select = slotId => {
        this.selectedBone = boneId;
        this.selectedSlot = slotId;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
        this._draw();
      };
      row.querySelector('.label').addEventListener('click', () => {
        select(this._primarySlotOfBone(boneId)?.id || null);
      });
      for (const chip of row.querySelectorAll('.se-bind-chip')) {
        chip.addEventListener('click', () => select(chip.dataset.slot || null));
      }
    }
  }

  _renderTimeline() {
    const body = this.el.tlBody;
    // 装配模式（绑定态）：底部没有帧/时间轴，只列「骨骼 ↔ 基础图片」绑定关系
    if (this._isSetupBindMode()) {
      this._renderSetupBindings(body);
      return;
    }
    const clip = this._clip();
    if (!clip) {
      body.innerHTML = '<div class="se-empty">无剪辑——点击上方「＋新建剪辑」开始录制动画</div>';
      return;
    }
    // 全量轨道：按骨骼树顺序列出所有骨骼——没打过关键帧的骨骼也显示（置灰空行），
    // 与左侧骨骼树一一对应，避免「时间轴看起来比骨骼树少腿」；双击空行 = 建轨道并以当前姿态打关键帧
    const trackByBone = new Map((clip.tracks || []).map(track => [track.bone, track]));
    const orderedBones = [];
    const walkTree = node => {
      orderedBones.push(node.bone);
      for (const child of node.children) walkTree(child);
    };
    for (const root of this._buildBoneTree()) walkTree(root);
    const rows = orderedBones.map(bone => {
      const track = trackByBone.get(bone.id) || null;
      // 循环衔接提示：最后关键帧 → 剪辑结尾与首帧自动插值（隐式首帧），
      // 画虚线 + 右端空心菱形，美术一眼看出结尾会平滑回到开头姿态。
      // 末帧已贴剪辑结尾（补过循环尾帧）时不画：循环直接闭环，无隐式回插段。
      let loopTie = '';
      if (track && clip.loop !== false && (track.keys || []).length > 0
        && clip.durationMs - track.keys[track.keys.length - 1].t > 5) {
        const lastLeft = ((track.keys[track.keys.length - 1].t / clip.durationMs) * 100).toFixed(3);
        const firstT = track.keys[0].t;
        loopTie = `<div class="se-tl-loop-tie" style="left:${lastLeft}%" title="循环衔接：此段自动插值回首帧姿态（t=${firstT}ms）"></div>`
          + '<div class="se-tl-key se-tl-key-ghost" title="隐式首帧：剪辑结尾自动衔接到这里对应的姿态"></div>';
      }
      const keys = track ? (track.keys || []).map((key, index) => {
        const left = (key.t / clip.durationMs) * 100;
        const selected = this.selectedKey?.bone === track.bone && this.selectedKey?.index === index;
        const multiSelected = this._multiSelectedKeys.get(track.bone)?.has(index) === true;
        return `<div class="se-tl-key ${selected ? 'selected' : ''} ${multiSelected ? 'multi-selected' : ''}" data-bone="${track.bone}" data-index="${index}" style="left:${left}%" title="t=${key.t}ms"></div>`;
      }).join('') : '';
      const hint = track ? '' : ' title="无轨道：双击建轨道并以当前姿态打关键帧"';
      const rowSelected = this.selectedBone === bone.id ? 'selected' : '';
      return `<div class="se-tl-row ${rowSelected} ${track ? '' : 'no-track'}" data-bone="${bone.id}"${hint}>
        <div class="label" title="点击选中骨骼及其挂件；右键行=图层序操作">${SkeletonEditor._displayName(bone.id)}</div>
        <div class="lane">${loopTie}${keys}<div id="se-tl-playhead" style="left:${(this.previewTime / clip.durationMs) * 100}%"></div></div>
      </div>`;
    }).join('');
    body.innerHTML = rows || '<div class="se-empty">骨骼树为空</div>';
    const duration = clip.durationMs;

    for (const row of body.querySelectorAll('.se-tl-row')) {
      const lane = row.querySelector('.lane');
      const boneId = row.dataset.bone;
      // 行标签点击 = 选中该骨骼及其主挂件槽位（与左侧骨骼树/检查器联动）；lane 点击仍是拖动播放头
      row.querySelector('.label').addEventListener('click', () => {
        const slot = this._primarySlotOfBone(boneId);
        this.selectedBone = boneId;
        this.selectedSlot = slot?.id || null;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
        this._renderTimeline();
      });
      // 行右键 = 图层序操作（作用于该骨骼的主挂件槽位；无挂件时给出禁用提示）
      row.addEventListener('contextmenu', event => {
        event.preventDefault();
        this._removeContextMenu();
        const slot = this._primarySlotOfBone(boneId);
        this.selectedBone = boneId;
        this.selectedSlot = slot?.id || null;
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
        this._renderTimeline();
        const items = slot
          ? this._buildZOrderMenuItems(slot.id)
          : [{ label: '该骨骼没有挂件槽位', disabled: true }];
        this._showContextMenu(event, items, SkeletonEditor._displayName(boneId));
      });
      lane.addEventListener('mousedown', event => {
        if (event.target.classList.contains('se-tl-key')) return;
        // Alt/Shift/Ctrl+拖动 = 直接框选关键帧（Shift/Ctrl = 追加现有选区）
        if (event.altKey || event.shiftKey || event.ctrlKey) {
          event.preventDefault();
          this._beginKeyMarquee(event, body, event.shiftKey || event.ctrlKey);
          return;
        }
        const laneRect = lane.getBoundingClientRect();
        const seek = clientX => {
          this.previewTime = Math.max(0, Math.min(duration, ((clientX - laneRect.left) / laneRect.width) * duration));
        };
        // 按在播放头竖条附近（±6px）= 抓住播放头拖动扫动（先于 seek 取位置）
        const playheadX = laneRect.left + (this.previewTime / duration) * laneRect.width;
        const grabPlayhead = Math.abs(event.clientX - playheadX) <= 6;
        // 空白定位播放头时清空关键帧多选（常规 dope sheet 行为）
        if (this._multiSelectedKeys.size > 0) {
          this._multiSelectedKeys.clear();
          this._renderTimeline();
        }
        seek(event.clientX);
        this._renderTimeline();
        // 普通左键双职责：抓住播放头 = 纯扫动；空白处拖动超阈值 = 框选关键帧
        const startX = event.clientX;
        const startY = event.clientY;
        let marqueeBegan = false;
        const onMove = moveEvent => {
          if (grabPlayhead) {
            seek(moveEvent.clientX);
            this._renderTimeline();
            return;
          }
          if (!marqueeBegan
            && Math.abs(moveEvent.clientX - startX) <= 4
            && Math.abs(moveEvent.clientY - startY) <= 4) {
            seek(moveEvent.clientX);
            this._renderTimeline();
            return;
          }
          if (!marqueeBegan) {
            marqueeBegan = true;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            this._beginKeyMarquee(moveEvent, body, false);
          }
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
      // 无轨道行：双击建轨道并以当前姿态（静止姿态采样）在该时间打关键帧
      if (row.classList.contains('no-track')) {
        lane.addEventListener('dblclick', event => {
          if (event.target.classList.contains('se-tl-key')) return;
          if (this.editMode === 'setup') {
            this._toast('装配模式（绑定态）不打关键帧——切「🎬 动画」后双击建轨');
            return;
          }
          const laneRect = lane.getBoundingClientRect();
          this.previewTime = Math.max(0, Math.min(duration,
            ((event.clientX - laneRect.left) / laneRect.width) * duration));
          const rest = this._boneById(boneId) || {};
          this._pushHistory();
          this._ensureTrackAndKey(boneId, this._clip(), { x: rest.x ?? 0, y: rest.y ?? 0, rot: rest.rot ?? 0 });
          this._markDirty();
          this._renderTimeline();
          this._toast(`已为 ${SkeletonEditor._displayName(boneId)} 建轨道并打关键帧`);
        });
      }
    }
    for (const keyElement of body.querySelectorAll('.se-tl-key')) {
      keyElement.addEventListener('mousedown', event => {
        if (keyElement.classList.contains('se-tl-key-ghost')) return; // 循环衔接的隐式首帧不可操作
        event.stopPropagation();
        const boneName = keyElement.dataset.bone;
        const keyIndex = Number(keyElement.dataset.index);
        const alreadyMulti = this._multiSelectedKeys.get(boneName)?.has(keyIndex) === true;
        // Ctrl/Shift 点击 = 加入多选（不进入拖动）
        if ((event.ctrlKey || event.shiftKey) && !alreadyMulti) {
          this.selectedKey = { bone: boneName, index: keyIndex };
          if (!this._multiSelectedKeys.has(boneName)) this._multiSelectedKeys.set(boneName, new Set());
          this._multiSelectedKeys.get(boneName).add(keyIndex);
          document.getElementById('se-key-del').disabled = false;
          this._renderTimeline();
          return;
        }
        // 普通点击未选中帧 = 替换为单选（清多选）；点击已选帧 = 保持多选并整组拖动
        if (!alreadyMulti) {
          this.selectedKey = { bone: boneName, index: keyIndex };
          this._multiSelectedKeys.clear();
          document.getElementById('se-key-del').disabled = false;
        }
        // 注意：先取 lane 矩形再 _renderTimeline()——重建 innerHTML 会分离 keyElement
        const laneRect = keyElement.parentElement.getBoundingClientRect();
        this._renderTimeline();
        const clip = this._clip();
        // 拖动组：多选非空时整组移动（同屏 dope sheet 惯例），否则单帧
        const dragItems = [];
        if (this._multiSelectedKeys.size > 0) {
          for (const [boneId, indices] of this._multiSelectedKeys.entries()) {
            const track = clip?.tracks?.find(candidate => candidate.bone === boneId);
            if (!track) continue;
            for (const index of indices) {
              const key = track.keys[index];
              if (key) dragItems.push({ track, boneId, key, startT: key.t });
            }
          }
        }
        const selectedTrack = clip?.tracks?.find(candidate => candidate.bone === boneName);
        const selectedKeyObj = selectedTrack?.keys?.[keyIndex];
        if (dragItems.length === 0 && selectedKeyObj) {
          dragItems.push({ track: selectedTrack, boneId: boneName, key: selectedKeyObj, startT: selectedKeyObj.t });
        }
        if (dragItems.length === 0) return;
        this._pushHistory();
        const startXMs = Math.max(0, Math.min(1, (event.clientX - laneRect.left) / laneRect.width)) * duration;
        const onMove = moveEvent => {
          const currentXMs = Math.max(0, Math.min(1, (moveEvent.clientX - laneRect.left) / laneRect.width)) * duration;
          const delta = Math.round(currentXMs - startXMs);
          for (const item of dragItems) {
            item.key.t = Math.max(0, Math.min(duration, item.startT + delta));
          }
          // 重建运行时：runtime 持有的是解析拷贝，直接改 doc 关键帧时间画布看不到——
          // 不重建的话拖键后画布一直按旧时间轴采样（「调整动作画布无对应变化」的成因之一）
          this.runtime = parseSkeletonAsset(this.doc);
          this._renderTimeline();
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          // 排序后 index 全变：用 key 对象引用重算单选与多选的新 index
          const touchedTracks = new Set(dragItems.map(item => item.track));
          for (const track of touchedTracks) track.keys.sort((left, right) => left.t - right.t);
          if (this.selectedKey?.bone === boneName && selectedKeyObj) {
            this.selectedKey.index = Math.max(0, selectedTrack.keys.indexOf(selectedKeyObj));
          }
          const nextIndices = new Map();
          for (const item of dragItems) {
            if (!nextIndices.has(item.boneId)) nextIndices.set(item.boneId, new Set());
            const nextIndex = item.track.keys.indexOf(item.key);
            if (nextIndex >= 0) nextIndices.get(item.boneId).add(nextIndex);
          }
          for (const [boneId, indices] of nextIndices) this._multiSelectedKeys.set(boneId, indices);
          this._markDirty();
          // 运行时已在 onMove 逐帧重建（parseSkeletonAsset 内部还会重排 keys），
          // 这里只同步时间轴选中态——不走 _afterDocChange 以免 _fitView 重置用户缩放/平移
          this._renderTimeline();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
      // 关键帧右键菜单：复制到播放头 / 删除（多选组右键 = 菜单作用于整组）
      keyElement.addEventListener('contextmenu', event => {
        if (keyElement.classList.contains('se-tl-key-ghost')) return; // 隐式首帧无菜单
        event.preventDefault();
        event.stopPropagation(); // 不冒泡到行级图层序菜单
        const boneName = keyElement.dataset.bone;
        const keyIndex = Number(keyElement.dataset.index);
        const inMulti = this._multiSelectedKeys.get(boneName)?.has(keyIndex) === true;
        if (!inMulti) {
          this.selectedKey = { bone: boneName, index: keyIndex };
          this._multiSelectedKeys.clear();
        }
        document.getElementById('se-key-del').disabled = false;
        this._renderTimeline();
        const groupSize = [...this._multiSelectedKeys.values()].reduce((sum, set) => sum + set.size, 0);
        const header = groupSize > 1 ? `关键帧 ×${groupSize}` : SkeletonEditor._displayName(boneName);
        this._showContextMenu(event, [
          { label: '⧉ 复制到播放头', action: () => this._copySelectedKeysToPlayhead() },
          { label: '⎘ 复制', action: () => this._copySelectedKeysToClipboard() },
          { label: '⎙ 粘贴', action: () => this._pasteKeysFromClipboard(), disabled: !(this._keyClipboard?.frames?.length) },
          { label: '✕ 删除', action: () => this._deleteSelectedKey() }
        ], header);
      });
    }
    if (!this.selectedKey && this._multiSelectedKeys.size === 0) {
      document.getElementById('se-key-del').disabled = true;
    }
    // 当前时间输入框同步
    const timeInput = document.getElementById('se-time-input');
    if (timeInput && document.activeElement !== timeInput) timeInput.value = Math.round(this.previewTime);
    // 曲线面板联动（关键帧位置/选中态/播放头变化都要反映到曲线）
    if (this._curvePanel.open) this._renderCurvePanel();
  }

  /* ---------------- 曲线编辑面板（按属性分轨 + 贝塞尔手柄） ---------------- */

  /** 选中键在当前属性分轨里的 entry（与 dope sheet 的 selectedKey 联动）。 */
  _selectedCurveEntry(entries) {
    if (!this.selectedKey || this.selectedKey.bone !== this.selectedBone) return null;
    return entries.find(entry => entry.index === this.selectedKey.index) || null;
  }

  /** 当前剪辑里选中骨骼的轨道（曲线面板数据源）。 */
  _selectedBoneTrack() {
    const clip = this._clip();
    if (!clip || !this.selectedBone) return null;
    return (clip.tracks || []).find(track => track.bone === this.selectedBone) || null;
  }

  _renderCurvePanel() {
    this.el.curvePanel.style.display = this._curvePanel.open ? '' : 'none';
    const toggle = document.getElementById('se-curve-toggle');
    if (toggle) toggle.classList.toggle('active', this._curvePanel.open);
    if (!this._curvePanel.open) return;
    const track = this._selectedBoneTrack();
    this.el.curveBone.textContent = this.selectedBone
      ? SkeletonEditor._displayName(this.selectedBone)
      : '（未选中骨骼）';
    // 属性 chips：只列出该轨道实际有键的属性（半字段键——如缩放手柄只写 scale——不会出现空分轨）
    const available = CURVE_PROPERTIES.filter(
      prop => track && (track.keys || []).some(key => key[prop.field] != null)
    );
    if (!available.length) {
      this.el.curveProps.innerHTML = '<span style="color:#5a6a90;font-size:11px;">该骨骼轨道无关键帧（先打关键帧建轨道）</span>';
      this.el.curvePresets.innerHTML = '';
      this.el.curveHint.textContent = '';
      this._drawCurveCanvas(null);
      return;
    }
    if (!available.some(prop => prop.field === this._curvePanel.field)) {
      this._curvePanel.field = available[0].field;
    }
    this.el.curveProps.innerHTML = available.map(prop =>
      `<button data-field="${prop.field}" class="${prop.field === this._curvePanel.field ? 'active' : ''}"`
      + ` style="border-color:${prop.color};" title="查看 ${prop.label} 分轨">${prop.label}</button>`
    ).join('');
    for (const button of this.el.curveProps.querySelectorAll('button')) {
      button.addEventListener('click', () => {
        this._curvePanel.field = button.dataset.field;
        this._renderCurvePanel();
      });
    }
    const entries = listPropertyKeys(track, this._curvePanel.field);
    const selectedEntry = this._selectedCurveEntry(entries);
    this.el.curvePresets.innerHTML = HANDLE_PRESETS.map(preset =>
      `<button data-preset="${preset.id}" title="${preset.title}" ${selectedEntry ? '' : 'disabled'}>${preset.label}</button>`
    ).join('');
    for (const button of this.el.curvePresets.querySelectorAll('button')) {
      button.addEventListener('click', () => this._applyCurvePreset(button.dataset.preset));
    }
    this.el.curveHint.textContent = selectedEntry
      ? `选中键 t=${selectedEntry.t}ms · 拖圆点手柄改曲线形状 · 拖菱形改数值`
      : '点击曲线上的菱形选中关键帧';
    this._drawCurveCanvas({ clip: this._clip(), track, entries });
  }

  _drawCurveCanvas(data) {
    const canvas = this.el.curveCanvas;
    const body = document.getElementById('se-curve-body');
    if (!canvas || !body) return;
    const width = body.clientWidth || 600;
    const height = body.clientHeight || 170;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!data || !data.entries.length) {
      this._curveView = null;
      return;
    }
    const { clip, entries } = data;
    const prop = CURVE_PROPERTIES.find(candidate => candidate.field === this._curvePanel.field) || CURVE_PROPERTIES[0];
    const padL = 46;
    const padR = 12;
    const padT = 10;
    const padB = 16;
    const duration = clip.durationMs;
    const range = computeValueRange(entries);
    const xOf = t => padL + (t / duration) * (width - padL - padR);
    const yOf = v => padT + (1 - (v - range.min) / (range.max - range.min)) * (height - padT - padB);
    // 横向网格 + 值轴刻度（4 等分）
    ctx.strokeStyle = '#1a2440';
    ctx.fillStyle = '#5a6a90';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i += 1) {
      const value = range.min + ((range.max - range.min) * i) / 4;
      const y = yOf(value);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
      ctx.fillText(String(Number(value.toFixed(1))), padL - 4, y);
    }
    // 纵向时间刻度（8 等分，与 dope sheet 观感一致）
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= 8; i += 1) {
      const t = (duration * i) / 8;
      const x = xOf(t);
      ctx.strokeStyle = i === 0 ? '#26355c' : '#141d33';
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, height - padB);
      ctx.stroke();
      ctx.fillText(String(Math.round(t)), x, height - padB + 2);
    }
    // 曲线折线：复用引擎 sampleNumericCurve（预览=运行时同一插值语义）
    const polyline = sampleCurvePolyline(entries, duration, clip.loop !== false, 120, this._curvePanel.field);
    ctx.strokeStyle = prop.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < polyline.length; i += 1) {
      const x = xOf(polyline[i].t);
      const y = yOf(polyline[i].v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.lineWidth = 1;
    // 贝塞尔手柄：键→控制点连线 + 空心圆点（可拖拽）
    for (let i = 0; i < entries.length; i += 1) {
      const handles = keyHandlePoints(entries, i);
      for (const which of ['in', 'out']) {
        const point = handles[which];
        if (!point) continue;
        ctx.strokeStyle = '#7f8db0';
        ctx.beginPath();
        ctx.moveTo(xOf(entries[i].t), yOf(entries[i].v));
        ctx.lineTo(xOf(point.t), yOf(point.v));
        ctx.stroke();
        ctx.fillStyle = '#0e1526';
        ctx.beginPath();
        ctx.arc(xOf(point.t), yOf(point.v), 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffd479';
        ctx.stroke();
      }
    }
    // 关键帧菱形
    for (const entry of entries) {
      const selected = this.selectedKey?.bone === this.selectedBone && this.selectedKey?.index === entry.index;
      ctx.save();
      ctx.translate(xOf(entry.t), yOf(entry.v));
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = selected ? '#ff9a3c' : prop.color;
      ctx.strokeStyle = selected ? '#ffffff' : '#8a6a1c';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.strokeRect(-4, -4, 8, 8);
      ctx.restore();
    }
    // 播放头
    ctx.strokeStyle = '#ff5a5a';
    ctx.beginPath();
    ctx.moveTo(xOf(this.previewTime), padT);
    ctx.lineTo(xOf(this.previewTime), height - padB);
    ctx.stroke();
    this._curveView = { xOf, yOf, padL, padR, padT, padB, width, height, duration, range };
  }

  _bindCurveCanvasEvents() {
    const canvas = this.el.curveCanvas;
    if (!canvas) return;
    canvas.addEventListener('mousedown', event => {
      if (!this._curvePanel.open || event.button !== 0) return;
      const view = this._curveView;
      if (!view) return;
      const track = this._selectedBoneTrack();
      if (!track) return;
      const entries = listPropertyKeys(track, this._curvePanel.field);
      if (!entries.length) return;
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const toTime = x => ((x - view.padL) / (view.width - view.padL - view.padR)) * view.duration;
      const toValue = y => view.range.min
        + (1 - (y - view.padT) / (view.height - view.padT - view.padB)) * (view.range.max - view.range.min);
      // 1) 手柄命中（半径 7px，优先于键——手柄常出现在键附近）
      let hitHandle = null;
      for (let i = 0; i < entries.length && !hitHandle; i += 1) {
        const handles = keyHandlePoints(entries, i);
        for (const which of ['in', 'out']) {
          const point = handles[which];
          if (!point) continue;
          const dx = mx - view.xOf(point.t);
          const dy = my - view.yOf(point.v);
          if (dx * dx + dy * dy <= 49) {
            hitHandle = { i, which };
            break;
          }
        }
      }
      if (hitHandle) {
        this._beginCurveHandleDrag(entries, hitHandle, toTime, toValue);
        return;
      }
      // 2) 键命中（菱形包围盒）
      let hitKey = null;
      for (const entry of entries) {
        if (Math.abs(mx - view.xOf(entry.t)) <= 7 && Math.abs(my - view.yOf(entry.v)) <= 8) {
          hitKey = entry;
          break;
        }
      }
      if (hitKey) {
        this._beginCurveKeyDrag(entries, hitKey, toValue);
        return;
      }
      // 3) 空白 = 定位播放头（与 dope sheet 扫动一致）
      this.previewTime = Math.max(0, Math.min(view.duration, toTime(mx)));
      this._renderTimeline();
    });
  }

  _beginCurveHandleDrag(entries, hit, toTime, toValue) {
    const anchor = hit.which === 'out' ? entries[hit.i] : entries[hit.i - 1];
    const end = hit.which === 'out' ? entries[hit.i + 1] : entries[hit.i];
    if (!anchor || !end) return;
    this.selectedKey = { bone: this.selectedBone, index: entries[hit.i].index };
    this._multiSelectedKeys.clear();
    document.getElementById('se-key-del').disabled = false;
    let pushed = false;
    const onMove = moveEvent => {
      const rect = this.el.curveCanvas.getBoundingClientRect();
      if (!pushed) {
        pushed = true;
        this._pushHistory();
      }
      applyHandleDrag(anchor, end, hit.which, toTime(moveEvent.clientX - rect.left), toValue(moveEvent.clientY - rect.top));
      // 手柄数据进运行时 → 预览即时反映曲线形状
      this.runtime = parseSkeletonAsset(this.doc);
      this._drawCurveCanvas({ clip: this._clip(), track: this._selectedBoneTrack(), entries });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!pushed) {
        this._renderTimeline(); // 纯点击（未拖动）：同步选中态到 dope sheet 与面板
        return;
      }
      this._markDirty();
      this._renderTimeline();
      this._renderCurvePanel();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  _beginCurveKeyDrag(entries, entry, toValue) {
    this.selectedKey = { bone: this.selectedBone, index: entry.index };
    this._multiSelectedKeys.clear();
    document.getElementById('se-key-del').disabled = false;
    this._renderCurvePanel();
    let pushed = false;
    const onMove = moveEvent => {
      const rect = this.el.curveCanvas.getBoundingClientRect();
      const value = toValue(moveEvent.clientY - rect.top);
      if (!pushed) {
        pushed = true;
        this._pushHistory();
      }
      entry.key[this._curvePanel.field] = value;
      entry.v = value;
      this.runtime = parseSkeletonAsset(this.doc);
      this._drawCurveCanvas({ clip: this._clip(), track: this._selectedBoneTrack(), entries });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!pushed) {
        this._renderTimeline(); // 纯点击（未拖动）：同步选中态到 dope sheet 与面板
        return;
      }
      this._markDirty();
      this._renderTimeline();
      this._renderCurvePanel();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  _applyCurvePreset(presetId) {
    const track = this._selectedBoneTrack();
    if (!track) return;
    const entries = listPropertyKeys(track, this._curvePanel.field);
    const entry = this._selectedCurveEntry(entries);
    if (!entry) {
      this._toast('先在曲线上点击选中一个关键帧', true);
      return;
    }
    const next = entries[entries.indexOf(entry) + 1] || null;
    const preset = HANDLE_PRESETS.find(candidate => candidate.id === presetId);
    if (['easeIn', 'easeOut', 'easeInOut'].includes(presetId) && !next) {
      this._toast('该键是属性最后一帧（无出向段），缓动预设不适用', true);
      return;
    }
    this._pushHistory();
    applyOutPreset(entry, next, presetId);
    this._markDirty();
    this.runtime = parseSkeletonAsset(this.doc);
    this._renderTimeline();
    this._toast(`已应用预设：${preset?.label || presetId}`);
  }

  /**
   * 时间线框选关键帧：按住 Alt 拖出矩形（跨轨道），松开时命中矩形的关键帧进入多选。
   * additive=true 时在现有选区上追加；框选过程直接改 DOM 高亮，松开后重建渲染。
   */
  _beginKeyMarquee(startEvent, body, additive) {
    const bodyRect = body.getBoundingClientRect();
    const startX = startEvent.clientX - bodyRect.left;
    const startY = startEvent.clientY - bodyRect.top;
    const baseSelection = additive ? new Map([...this._multiSelectedKeys].map(([bone, set]) => [bone, new Set(set)])) : new Map();
    const marquee = document.createElement('div');
    marquee.className = 'se-tl-marquee';
    body.appendChild(marquee);
    const apply = event => {
      const x = event.clientX - bodyRect.left;
      const y = event.clientY - bodyRect.top;
      const left = Math.min(startX, x);
      const top = Math.min(startY, y);
      marquee.style.left = `${left}px`;
      marquee.style.top = `${top}px`;
      marquee.style.width = `${Math.abs(x - startX)}px`;
      marquee.style.height = `${Math.abs(y - startY)}px`;
      const next = new Map([...baseSelection].map(([bone, set]) => [bone, new Set(set)]));
      for (const keyEl of body.querySelectorAll('.se-tl-key:not(.se-tl-key-ghost)')) {
        const rect = keyEl.getBoundingClientRect();
        const hit = rect.left + rect.width >= bodyRect.left + left
          && rect.left <= bodyRect.left + left + Math.abs(x - startX)
          && rect.top + rect.height >= bodyRect.top + top
          && rect.top <= bodyRect.top + top + Math.abs(y - startY);
        if (!hit) continue;
        const bone = keyEl.dataset.bone;
        if (!next.has(bone)) next.set(bone, new Set());
        next.get(bone).add(Number(keyEl.dataset.index));
      }
      this._multiSelectedKeys = next;
      for (const keyEl of body.querySelectorAll('.se-tl-key:not(.se-tl-key-ghost)')) {
        keyEl.classList.toggle('multi-selected',
          this._multiSelectedKeys.get(keyEl.dataset.bone)?.has(Number(keyEl.dataset.index)) === true);
      }
      document.getElementById('se-key-del').disabled = !(this.selectedKey || this._multiSelectedKeys.size > 0);
    };
    const onMove = moveEvent => apply(moveEvent);
    const onUp = () => {
      marquee.remove();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      this._renderTimeline();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    apply(startEvent);
  }

  /**
   * 解绑骨骼：槽位挂到根骨骼（parent 为空的第一根），保持部件世界位置不变。
   * 解绑后调整原骨骼（移动/缩放/调长度）不再带动该部件——用于只想调骨架不动图的场景。
   * @returns {boolean} 是否发生解绑
   */
  _unbindSlotFromBone(slotId) {
    const slot = this._slotById(slotId);
    if (!slot) return false;
    const root = (this.doc.bones || []).find(candidate => !candidate.parent);
    if (!root || root.id === slot.bone) return false;
    this._pushHistory();
    if (!this._rebindSlotKeepWorld(slotId, root.id)) return false;
    this._markDirty();
    this._afterDocChange();
    this._toast(`已解绑：${slot.id} 挂到根骨骼 ${root.id}（调原骨骼不再带动它）`);
    return true;
  }

  /**
   * 恢复附件原始大小：删除手柄缩放写入的显式 width/height，绘制回退到源图/切片/
   * 序列帧的原始像素尺寸（渲染层仅 width>0 时覆盖源尺寸）。挂点位置与旋转不变，可撤销。
   * @returns {boolean} 是否发生还原
   */
  _restoreAttachmentOriginalSize(slotId) {
    const slot = this._slotById(slotId);
    const attachment = slot?.attachment;
    if (!attachment) return false;
    if (!((attachment.width ?? 0) > 0) && !((attachment.height ?? 0) > 0)) return false;
    this._pushHistory();
    delete attachment.width;
    delete attachment.height;
    this._markDirty();
    this._afterDocChange();
    const source = this._attachmentSource(attachment);
    this._toast(`已恢复原始大小${source && source.sw > 0 ? `（${Math.round(source.sw)}×${Math.round(source.sh)}）` : ''}：${slot.id}`);
    return true;
  }

  /**
   * 刷新对象：源图文件被外部修改/替换后，穿透浏览器缓存重载图片元素并清理派生
   * 缓存（alpha 命中盒）——主循环下一帧即显示最新图片；若图片尺寸也变了，可再点
   * 「恢复原始大小」让挂件跟随新尺寸。
   * @returns {boolean} 是否执行了刷新
   */
  _refreshSlotObject(slotId) {
    const slot = this._slotById(slotId);
    if (!slot) return false;
    const reloaded = this._reloadSlotImages(slot);
    if (reloaded.length === 0) return false;
    this._toast(`已刷新对象 ${slot.id}：正在重新加载 ${reloaded.length} 张图片（${reloaded.map(id => SkeletonEditor._displayName(id)).join('、')}）`);
    return true;
  }

  /** 换绑槽位到目标骨骼并保持部件世界位置/角度不变（拖放换绑与检查器换绑共用）。 */
  _rebindSlotKeepWorld(slotId, newBoneId) {
    const slot = this._slotById(slotId);
    if (!slot || !this._boneById(newBoneId)) return false;
    if (this._blockedInAnimate('换绑骨骼属装配关系，')) return false;
    const att = slot.attachment;
    if (!att || att.type === 'empty') {
      slot.bone = newBoneId;
      return true;
    }
    const r1 = value => Math.round(value * 10) / 10;
    // 局部(旧骨) → 世界 → 局部(新骨)；基准按正面骨骼姿态换算，各方向覆盖按该方向骨骼姿态换算
    // （骨骼可配方向静止覆盖：不同方向骨位姿不同，不能共用同一份变换）
    const rebase = (offset, formKey) => {
      const world = this._boneWorldTransformsFor(formKey);
      const oldBone = world.get(slot.bone);
      const newBone = world.get(newBoneId);
      if (!oldBone || !newBone) return { x: offset.x ?? 0, y: offset.y ?? 0, rot: offset.rot ?? 0 };
      const cos = Math.cos(oldBone.rad);
      const sin = Math.sin(oldBone.rad);
      const invCos = Math.cos(-newBone.rad);
      const invSin = Math.sin(-newBone.rad);
      const worldX = oldBone.x + (offset.x || 0) * cos - (offset.y || 0) * sin;
      const worldY = oldBone.y + (offset.x || 0) * sin + (offset.y || 0) * cos;
      const dx = worldX - newBone.x;
      const dy = worldY - newBone.y;
      return {
        x: r1(dx * invCos - dy * invSin),
        y: r1(dx * invSin + dy * invCos),
        rot: r1((oldBone.rad + (offset.rot || 0) * Math.PI / 180 - newBone.rad) * 57.29578)
      };
    };
    const rebased = rebase({ x: att.x ?? 0, y: att.y ?? 0, rot: att.rot ?? 0 }, 'down');
    att.x = rebased.x;
    att.y = rebased.y;
    att.rot = rebased.rot;
    if (att.directionOffsets) {
      for (const key of Object.keys(att.directionOffsets)) {
        const next = rebase(att.directionOffsets[key], key);
        att.directionOffsets[key].x = next.x;
        att.directionOffsets[key].y = next.y;
        att.directionOffsets[key].rot = next.rot;
      }
    }
    slot.bone = newBoneId;
    return true;
  }

  /** 拾取鼠标附近的骨骼原点（拖放换绑的目标探测；排除自身骨骼）。 */
  _pickBoneOrigin(mx, my, world, radius = 16, excludeBoneId = null) {
    let hit = null;
    let best = radius;
    for (const bone of this.doc.bones || []) {
      if (this._isBoneLocked(bone.id) || bone.id === excludeBoneId) continue;
      const boneWorld = world.get(bone.id);
      if (!boneWorld) continue;
      const anchor = this._worldToScreen(boneWorld.x, boneWorld.y);
      const distance = Math.hypot(anchor.x - mx, anchor.y - my);
      if (distance < best) { hit = bone.id; best = distance; }
    }
    return hit;
  }

  /** 屏幕坐标 → 最近骨骼 id（不限半径，虚线绑定模式的指向目标；隐藏骨骼不参与）。 */
  _nearestBoneId(mx, my) {
    const world = this._boneWorldTransforms();
    let hit = null;
    let best = Infinity;
    for (const bone of this.doc.bones || []) {
      if (this._isBoneHidden(bone.id)) continue;
      const boneWorld = world.get(bone.id);
      if (!boneWorld) continue;
      const anchor = this._worldToScreen(boneWorld.x, boneWorld.y);
      const distance = Math.hypot(anchor.x - mx, anchor.y - my);
      if (distance < best) { hit = bone.id; best = distance; }
    }
    return hit;
  }

  /** mouseup：切件选区完成 → 弹确认面板；所有拖拽统一在此释放。 */
  _onCanvasUp(event) {
    // 图片手柄点击（按下到松开几乎未移动）= 设为旋转圆心：之后按住角手柄外圈即绕该点旋转
    // （骨骼旋转固定绕自身关节，不使用手柄圆心）
    if (this._drag && this._drag.kind === 'attach-scale') {
      const rect = this.el.canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      if (Math.hypot(mx - this._drag.startX, my - this._drag.startY) < 4) {
        this._rotPivot = {
          targetId: this._drag.slotId,
          handleKey: this._drag.handle
        };
        this._toast(`旋转圆心已设为手柄 ${this._drag.handle.toUpperCase()}（按住角手柄外圈即绕它旋转）`);
      }
    }
    this.el.canvas.style.cursor = '';
    // 拖放换绑：附件拖到目标骨骼原点附近松手 → 重挂到该骨骼（保持世界位置）
    if (this._drag?.kind === 'attach-move' && this._drag.rebindTarget) {
      const slotId = this._drag.slotId;
      const target = this._drag.rebindTarget;
      if (this._rebindSlotKeepWorld(slotId, target)) {
        this._toast(`已换绑到骨骼 ${target}（部件位置保持不变）`);
        this._renderSlotList();
        this._renderBoneTree();
        this._renderInspector();
      }
      this._drag = null;
      return;
    }
    if (this._sliceMode && this._sliceSelecting) {
      this._sliceSelecting = null;
      const rect = this._sliceMode.rect;
      if (rect && rect.w >= 2 && rect.h >= 2) {
        this._showSlicePanel(event.clientX, event.clientY);
      } else {
        this._sliceMode.rect = null;
      }
    }
    // 骨骼长度拖拽结束：同步检查器 length 字段
    if (this._drag?.kind === 'tip-length') this._renderInspector();
    // 框选完成：选中框内骨骼原点与附件中心（additive=叠加到现有选择）
    if (this._drag?.kind === 'marquee') {
      const x0 = Math.min(this._drag.startX, this._drag.currentX);
      const x1 = Math.max(this._drag.startX, this._drag.currentX);
      const y0 = Math.min(this._drag.startY, this._drag.currentY);
      const y1 = Math.max(this._drag.startY, this._drag.currentY);
      if (x1 - x0 >= 3 && y1 - y0 >= 3 && this.runtime) {
        const world = this._boneWorldTransforms();
        for (const bone of this.doc.bones || []) {
          if (this._isBoneLocked(bone.id) || this._isBoneHidden(bone.id)) continue;
          const boneWorld = world.get(bone.id);
          if (!boneWorld) continue;
          const point = this._worldToScreen(boneWorld.x, boneWorld.y);
          if (point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1) {
            this.selectedBones.add(bone.id);
            this._selectedBoneId = bone.id;
          }
        }
        for (const slot of this.runtime.slots || []) {
          if (this._isSlotInteractiveLocked(slot.id, slot.bone) || this._isSlotPreviewHidden(slot.id, slot.bone)) continue;
          const attachment = slot.attachment;
          if (!attachment || attachment.type === 'empty') continue;
          if (this._isHeadSlotVisibleInPreview(slot.id) === false) continue;
          const boneWorld = world.get(slot.bone);
          if (!boneWorld) continue;
          const pointScale = this._followScale(slot.follow, boneWorld);
          const point = this._worldToScreen(
            boneWorld.x + (attachment.x || 0) * pointScale.sx,
            boneWorld.y + (attachment.y || 0) * pointScale.sy
          );
          if (point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1) {
            this.selectedSlots.add(slot.id);
            this._selectedSlotId = slot.id;
          }
        }
        this._renderBoneTree();
        this._renderSlotList();
        this._renderInspector();
      }
    }
    // 任何拖拽（骨骼/附件/旋转/平移）松开即结束
    this._drag = null;
  }

  /* ---------------- 保存 ---------------- */

  async _save() {
    if (!this.doc) return;
    this.doc.skeletonId = this.el.skeletonId.value.trim() || this.doc.skeletonId;
    const validation = validateSkeletonAsset(structuredClone(this.doc));
    if (!validation.ok) {
      const messages = validation.errors.map(error => `${error.path || ''}: ${error.message || error.reason || ''}`).join('\n');
      this._toast(`校验失败，未保存`, true);
      alert(`骨骼资产校验失败：\n${messages}`);
      return;
    }
    // 非致命告警（如未知方向形态键）：照常保存，但把首条提示到 toast，其余进控制台
    const warnings = validation.warnings || [];
    if (warnings.length > 0) {
      console.warn('骨骼资产告警：\n' + warnings.map(w => `${w.path || ''}: ${w.message || ''}`).join('\n'));
    }
    this.el.save.disabled = true;
    try {
      // 模板编辑态：写回 assets/skeletons/templates/，不动 Manifest（改模板不影响已创建对象）
      const result = this.editingTemplate
        ? await this.commands.saveSkeleton(this.projectPath, structuredClone(this.doc), { template: true })
        : await this.commands.saveSkeleton(this.projectPath, structuredClone(this.doc));
      if (result.ok) {
        this.dirty = false;
        this.el.dirty.style.display = 'none';
        this.el.skeletonId.disabled = true;
        if (!this.editingTemplate && !this.skeletonEntries.some(entry => (entry.imageId || entry.assetId) === this.doc.skeletonId)) {
          this.skeletonEntries.push({
            assetId: this.doc.skeletonId, imageId: this.doc.skeletonId,
            runtime2D: { mode: 'skeleton', path: `assets/skeletons/${this.doc.skeletonId}.json` }
          });
          this._refreshAssetSelect();
          this._refreshAssetInfo(); // 首次保存后 JSON 路径就绪，信息条从「未保存」切换为真实路径
        }
        const savedText = this.editingTemplate
          ? '模板已写回 templates/（不影响已创建的骨骼资产）'
          : '已保存：骨骼 JSON + Manifest 已落盘';
        this._toast(warnings.length > 0
          ? `${savedText}（${warnings.length} 条告警：${warnings[0].message || ''}）`
          : savedText, warnings.length > 0);
        // 通知运行中的游戏热更新骨架（ScenePanelLayout 清骨架缓存：渲染帧未命中自动按新 JSON 重载）；
        // 模板写回不影响已创建对象，不派发
        if (!this.editingTemplate && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('yijian18:ui-layout-changed', {
            detail: { sources: ['skeleton'], skeletonIds: [this.doc.skeletonId] }
          }));
        }
      } else {
        this._toast(`保存失败：${result.error || '未知错误'}`, true);
      }
    } finally {
      this.el.save.disabled = false;
    }
  }

  /* ---------------- 主循环 ---------------- */

  _loop() {
    const now = performance.now();
    const delta = this._lastFrameAt ? now - this._lastFrameAt : 0;
    this._lastFrameAt = now;
    this._previewClock = (this._previewClock || 0) + delta;

    const clip = this._clip();
    if (this.playing && clip && this.animMode !== 'frames') {
      this.previewTime += delta;
      if (clip.loop !== false) {
        if (this.previewTime > clip.durationMs) this.previewTime %= clip.durationMs;
      } else if (this.previewTime > clip.durationMs) {
        this.previewTime = clip.durationMs;
        this.playing = false;
        this._syncPlayButtons();
      }
      this._renderTimeline();
    }
    if (this.animMode === 'frames' && this.playing) this._updateFramesStripHighlight();
    this._draw();
    requestAnimationFrame(() => this._loop());
  }
}

export default SkeletonEditor;
