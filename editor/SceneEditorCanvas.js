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

import { ShapeRenderer } from '../src/rendering/ShapeRenderer.js';
import { ZoneFXRenderer } from '../src/rendering/fx/ZoneFXRenderer.js';
import { SwayFXRenderer } from '../src/rendering/fx/SwayFX.js';
import { drawIsoBuildingSprite } from '../src/core/blueprint/FenceSpriteDraw.js';
import { TERRAIN_COMBAT_PRESETS, terrainCombatSummary } from './SceneEditorUI.js';
import { computeWorldMapCellCropRect } from '../src/core/world/WorldMapBackground.js';

/** fx 预览共用渲染器实例（编辑器画布与游戏共用 ZoneFXPresets，所见即运行时所得） */
const _zoneFXPreview = new ZoneFXRenderer();

/** 摆动预览共用渲染器实例（与游戏共用 SwayFXPresets）；预览固定微风，所见即运行时幅度比例 */
const _swayFXPreview = new SwayFXRenderer();
_swayFXPreview.setWind({ strength: 0.35, dirX: 1 });

/** fx 预览贴图解析器（canvas 实例化时注入，见 SceneEditorCanvas 构造器） */
let _fxImageResolver = null;
_zoneFXPreview.setImageResolver((id) => (_fxImageResolver ? _fxImageResolver(id) : null));

/**
 * SceneEditorCanvas - 场景编辑器渲染模块
 * 负责所有 Canvas 绘制逻辑
 */
export class SceneEditorCanvas {
  /**
   * @param {import('./SceneEditor.js').SceneEditor} editor - 主编辑器实例
   */
  constructor(editor) {
    this.editor = editor;
    // fx 贴图（水面/浪花）懒加载：manifest 条目 → Image → editor.loadedImages；
    // 未就绪返回 null → 预览降级程序化焦散/虚线（与游戏侧缺图行为一致）
    _fxImageResolver = (id) => this._ensureFxTextureImage(id);
  }

  /** fx 贴图懒加载：就绪返回图片；首次加载中/失败返回 null（下帧重试由缓存驱动） */
  _ensureFxTextureImage(id) {
    if (!id) return null;
    const cached = this.editor.loadedImages.get(id);
    if (cached) return cached;
    const pending = (this._fxTextureLoads ||= new Map());
    if (pending.has(id)) return null;
    if (!this.editor.assets?.getManifestImageEntry) return null;
    pending.set(id, true);
    this.editor.assets.getManifestImageEntry(id)
      .then(({ url }) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          this.editor.loadedImages.set(id, img);
          pending.delete(id);
          resolve(img);
        };
        img.onerror = () => { pending.delete(id); resolve(null); };
        img.src = url;
      }))
      .catch(() => pending.delete(id));
    return null;
  }

  /**
   * 渲染场景
   */
  render() {
    const editor = this.editor;
    const canvas = document.getElementById('editor-canvas');
    const ctx = canvas.getContext('2d');

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(editor.viewport.offsetX, editor.viewport.offsetY);
    ctx.scale(editor.viewport.scale, editor.viewport.scale);
    // 摆动预览分段名额按帧重置（M3 SwayFX：整帧一次，与游戏地形队列同节奏）
    _swayFXPreview.beginFrame();

    // 计算场景可见区域（从原点开始）
    const sceneW = editor.sceneData.width;
    const sceneH = editor.sceneData.height;
    const sceneX = 0;
    const sceneY = 0;

    // 绘制背景（辅助用的长方形纯色背景）
    if (editor.options.showBackground) {
      ctx.fillStyle = editor.sceneData.backgroundColor || '#1a2a1a';
      ctx.fillRect(sceneX, sceneY, sceneW, sceneH);
    }

    // 大地图派生底色（region.backgroundImage 本格裁剪拉伸）：画在一切图层之下
    if (editor.isWorldMapBaseVisible?.()) {
      this._renderWorldMapBase(ctx, editor.worldMapBase, sceneX, sceneY, sceneW, sceneH);
    }

    // === 相邻场景参考层（半透明，不可交互）===
    if (editor.showNeighbors && editor.neighborScenes.length > 0) {
      this._renderNeighborScenes(ctx);
    }

    // === 按图层顺序渲染，地形效果穿插在对应图层位置 ===
    const data = editor.sceneData;
    const hasTerrain = !!data.terrain;
    // 栅栏环统一渲染项（BlueprintFencePreview.getRenderItems，方案 A）：贴环布局对象
    // 与栅栏段合并按 y 升序绘制（画家算法，基线同为脚底/段底边），编辑器预览遮挡
    // 与运行时 worldDepth Y-sort 同口径——预览 = 落成表现。
    const fenceRender = typeof editor.getFenceRenderItems === 'function'
      ? editor.getFenceRenderItems()
      : null;
    const fenceIntersectObjects = [];
    const fenceBounds = fenceRender?.bounds || null;

    for (let i = 0; i < data.layers.length; i++) {
      const layer = data.layers[i];
      if (!layer.visible) continue;

      // 背景填充层：仅室内场景画网格辅助（户外椭圆由 shape 对象自身渲染）
      if (layer.id === 'layer_fill' && hasTerrain) {
        this._renderTerrainBackground(ctx);
      }
      // 遮罩层不再自动画森林环带椭圆：边缘透明由地形椭圆 shape 的 edgeFade 提供

      // 渲染该图层的当前视图对象（聚焦压暗模式下闭包外对象低透明度）
      for (const obj of layer.objects) {
        if (!editor.layers.isObjectVisible(layer, obj)) continue;
        // 贴环 ref 对象延迟进统一 Y-sort 队列（与栅栏段交错遮挡）；其余对象照原图层序绘制
        if (fenceBounds && obj.type === 'ref' && this._refIntersectsFence(obj, fenceBounds)) {
          fenceIntersectObjects.push({
            y: Number(obj.y) || 0,
            dimmed: editor.eventFilter?.isObjectDimmed(obj) === true,
            obj
          });
          continue;
        }
        if (editor.eventFilter?.isObjectDimmed(obj)) {
          ctx.globalAlpha = 0.16;
          this._renderObject(ctx, obj);
          ctx.globalAlpha = 1;
        } else {
          this._renderObject(ctx, obj);
        }
      }
    }

    // 贴环 ref 对象 × 栅栏段统一 Y-sort：同 y 时栅栏先画、对象后画压上
    // （门楼/角楼与城门门洞/墙段同脚底 y 时建筑盖住门洞：城门楼在城台门洞之上）
    if (fenceRender || fenceIntersectObjects.length > 0) {
      const depthQueue = [
        ...fenceIntersectObjects.map(entry => ({ y: entry.y, kind: 'object', entry })),
        ...(Array.isArray(fenceRender?.items)
          ? fenceRender.items.map(item => ({ y: Number(item.y) || 0, kind: 'fence', item }))
          : [])
      ].sort((a, b) => (a.y - b.y)
        || ((a.kind === 'fence' ? 0 : 1) - (b.kind === 'fence' ? 0 : 1)));
      for (const queueItem of depthQueue) {
        if (queueItem.kind === 'object') {
          const { dimmed, obj } = queueItem.entry;
          if (dimmed) {
            ctx.globalAlpha = 0.16;
            this._renderObject(ctx, obj);
            ctx.globalAlpha = 1;
          } else {
            this._renderObject(ctx, obj);
          }
        } else {
          try {
            queueItem.item.draw(ctx);
          } catch (error) {
            console.warn('[SceneEditorCanvas] 栅栏渲染项绘制失败', error);
          }
        }
      }
    }

    // 火堆碰撞是编辑期辅助几何，必须在所有对象后绘制，避免被出生点等预览覆盖。
    this._renderCampfireCollisionOverlays(ctx, data.layers);

    // 任务门角标：被任务步骤 gates 引用的对象上方常显 🚪 徽标（门控所见即所得另一半）
    this._renderQuestGateBadges(ctx, data.layers);

    // 场景剧情路径：虚线折线 + 起终点标注 + 终点方向箭头（编辑态画顶点手柄）
    this._renderScenePaths(ctx, data);

    // 通用画布覆盖层扩展点（世界坐标系内，对象之上网格之下）：宿主注入的纯预览绘制回调
    // （如蓝图编辑器的栅栏示意环 BlueprintFencePreview）；不进场景数据、不参与命中检测。
    const canvasOverlays = Array.isArray(editor.canvasOverlays) ? editor.canvasOverlays : [];
    for (const overlay of canvasOverlays) {
      try {
        overlay?.(ctx, editor);
      } catch (error) {
        console.warn('[SceneEditorCanvas] 画布覆盖层绘制失败', error);
      }
    }

    // 绘制网格和辅助方框（在所有图层之上）
    if (editor.options.showGrid) this._renderGrid(ctx, sceneX, sceneY, sceneW, sceneH);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1 / editor.viewport.scale;
    ctx.strokeRect(sceneX, sceneY, sceneW, sceneH);

    ctx.restore();
    this._renderTriggerLinks();
    this._renderSelection();
    // 场景含 fx shape 时维持受限预览循环（~30fps），驱动水面等逐帧动画
    this._ensureFxPreviewLoop();
  }

  /**
   * ref 布局对象是否与栅栏环包围盒相交（相交者进统一 Y-sort 队列与栅栏段交错遮挡）。
   * 包围盒优先用 placement visual bounds（真贴图矩形），缺失时按脚点 ± 小包围盒退化。
   * @private
   */
  _refIntersectsFence(obj, bounds) {
    if (!bounds || !obj) return false;
    const visual = this.editor.assets?.resolvePlacementVisual?.(obj);
    const b = visual?.bounds;
    const x = Number.isFinite(Number(b?.x)) ? Number(b.x) : Number(obj.x) - 20;
    const y = Number.isFinite(Number(b?.y)) ? Number(b.y) : Number(obj.y) - 40;
    const w = Number.isFinite(Number(b?.width)) ? Number(b.width) : 40;
    const h = Number.isFinite(Number(b?.height)) ? Number(b.height) : 40;
    return !(x > bounds.maxX || x + w < bounds.minX || y > bounds.maxY || y + h < bounds.minY);
  }

  /**
   * fx/摆动实时预览循环：仅当场景存在可见层的 fx shape 或摆动声明时运转
   * （门控零开销），编辑器主渲染仍由交互触发；循环内整帧重绘走 render()，
   * 与交互渲染同一路径。
   */
  _ensureFxPreviewLoop() {
    if (this._fxLoopActive) return;
    if (!this._sceneHasAnimatedFx()) return;
    this._fxLoopActive = true;
    const tick = () => {
      if (!this._fxLoopActive) return;
      if (!this._sceneHasAnimatedFx()) {
        this._fxLoopActive = false;
        return;
      }
      this.render();
      setTimeout(() => { if (this._fxLoopActive) requestAnimationFrame(tick); }, 33);
    };
    requestAnimationFrame(tick);
  }

  /** 预览循环门控：场景存在可见层的 fx shape（水面等）或摆动声明（树/草/ref 放置物） */
  _sceneHasAnimatedFx() {
    const layers = this.editor?.sceneData?.layers;
    if (ZoneFXRenderer.sceneHasFX(layers) || SwayFXRenderer.sceneHasSway(layers)) return true;
    // ref 放置物（resourceNode/item…）：overrides.sway 或库定义 sway 也驱动摆动预览
    if (!Array.isArray(layers)) return false;
    for (const layer of layers) {
      if (!layer || layer.visible === false) continue;
      const objects = layer.objects;
      if (!Array.isArray(objects)) continue;
      for (const obj of objects) {
        if (obj?.type !== 'ref') continue;
        if (obj.overrides?.sway?.preset) return true;
        const definition = this.editor.assets?._findPlacementDefinition?.(obj);
        if (definition?.sway?.preset) return true;
      }
    }
    return false;
  }

  /**
   * 场景剧情路径（sceneData.paths）：虚线折线 + 起点○/终点▶方向箭头 + 名称标注。
   * 选中态加粗；编辑态（ui._editingScenePathId）画顶点手柄——所见即行进序，
   * 与运行时 ScenePathLibrary.collectPaths 同一份数据，无第二套换算。
   */
  _renderScenePaths(ctx, data) {
    const editor = this.editor;
    const paths = Array.isArray(data.paths) ? data.paths : [];
    if (paths.length === 0) return;
    const vpScale = editor.viewport.scale || 1;
    const handleSize = 8 / vpScale;

    for (const path of paths) {
      const points = (Array.isArray(path.points) ? path.points : [])
        .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (points.length === 0) continue;
      const selected = editor.ui?._selectedScenePathId === path.id;
      const editing = editor.ui?._editingScenePathId === path.id;
      const color = path.color || '#b48cff';

      // 折线本体
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
      ctx.strokeStyle = color;
      ctx.lineWidth = (selected || editing ? 2.5 : 1.5) / vpScale;
      ctx.globalAlpha = selected || editing ? 1 : 0.75;
      ctx.setLineDash([6 / vpScale, 4 / vpScale]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // 起点：空心圆；终点：方向箭头（点序=行进序，箭头即"走到哪停"）
      const [sx, sy] = points[0];
      const [ex, ey] = points[points.length - 1];
      ctx.beginPath();
      ctx.arc(sx, sy, handleSize * 0.8, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 / vpScale;
      ctx.stroke();
      const prev = points.length > 1 ? points[points.length - 2] : [ex - 1, ey];
      const ang = Math.atan2(ey - prev[1], ex - prev[0]);
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(handleSize, 0);
      ctx.lineTo(-handleSize * 0.7, handleSize * 0.6);
      ctx.lineTo(-handleSize * 0.7, -handleSize * 0.6);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();

      // 名称标注（首点上方）
      if (path.name || path.id) {
        ctx.fillStyle = color;
        ctx.font = `${11 / vpScale}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${editing ? '✎ ' : ''}${path.name || path.id}`, sx + 6 / vpScale, sy - 8 / vpScale);
      }

      // 编辑态：顶点圆形手柄（拖动改 points，右键增删）
      if (editing) {
        ctx.fillStyle = color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5 / vpScale;
        for (const point of points) {
          ctx.beginPath();
          ctx.arc(point[0], point[1], handleSize * 0.7, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }

  /**
   * 任务门角标：被任务步骤 gates 引用的放置物上方常显 🚪 徽标（引用详情选中对象后在事件栏查看）。
   * 索引来自事件过滤器的 questGateByPlacement（placementId → 任务/步骤标注）。
   */
  _renderQuestGateBadges(ctx, layers) {
    const gateIndex = this.editor.eventFilter?.questGateByPlacement;
    if (!gateIndex || gateIndex.size === 0) return;
    ctx.save();
    ctx.font = '11px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const layer of layers) {
      if (!layer?.visible) continue;
      for (const object of layer.objects || []) {
        if (!this.editor.layers.isObjectVisible(layer, object)) continue;
        const gate = gateIndex.get(String(object?.id || ''));
        if (!gate) continue;
        const label = `🚪 ${gate.questTitle || gate.questId || '任务门'}`;
        const cx = object.x || 0;
        const cy = (object.y || 0) - 26;
        const w = ctx.measureText(label).width + 10;
        ctx.fillStyle = 'rgba(201, 162, 39, 0.92)';
        ctx.strokeStyle = '#ffe08a';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(cx - w / 2, cy - 9, w, 18, 9);
        else ctx.rect(cx - w / 2, cy - 9, w, 18);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1a1408';
        ctx.fillText(label, cx, cy);
      }
    }
    ctx.restore();
  }

  _renderCampfireCollisionOverlays(ctx, layers) {
    for (const layer of layers) {
      if (!layer?.visible) continue;
      for (const object of layer.objects || []) {
        if (!this.editor.layers.isObjectVisible(layer, object) || object?.type !== 'ref') continue;
        const ellipse = this.editor.assets.resolvePlacementVisual?.(object)?.collisionEllipse;
        if (!ellipse || !(ellipse.radiusX > 0) || !(ellipse.radiusY > 0)) continue;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ellipse.x, ellipse.y, ellipse.radiusX, ellipse.radiusY, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 112, 67, 0.32)';
        ctx.fill();
        ctx.strokeStyle = '#ff5722';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ff8a65';
        ctx.font = 'bold 10px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(
          `碰撞 ${ellipse.radiusX * 2}×${ellipse.radiusY * 2}`,
          ellipse.x,
          ellipse.y - ellipse.radiusY - 3
        );
        ctx.restore();
      }
    }
  }

  /**
   * 渲染网格
   * @private
   */
  _renderGrid(ctx, startX, startY, width, height) {
    const editor = this.editor;
    const gridSize = editor.options.gridSize;
    const sx = startX !== undefined ? startX : 0;
    const sy = startY !== undefined ? startY : 0;
    const w = width !== undefined ? width : editor.sceneData.width;
    const h = height !== undefined ? height : editor.sceneData.height;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1 / editor.viewport.scale;

    const gridStartX = Math.ceil(sx / gridSize) * gridSize;
    const gridStartY = Math.ceil(sy / gridSize) * gridSize;

    for (let x = gridStartX; x <= sx + w; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, sy);
      ctx.lineTo(x, sy + h);
      ctx.stroke();
    }

    for (let y = gridStartY; y <= sy + h; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(sx, y);
      ctx.lineTo(sx + w, y);
      ctx.stroke();
    }
  }

  /**
   * 渲染大地图派生底色：底图整图按格裁剪（或单格贴图整张）拉伸铺满目标矩形。
   * @param {CanvasRenderingContext2D} ctx
   * @param {{_img:any, tile:boolean, rows:number, cols:number, row:number, col:number,
   *          spanRows?:number, spanCols?:number}} base - 已就绪的底色信息
   * @param {number} x - 目标矩形左上角（场景坐标系）
   * @param {number} y
   * @param {number} w - 目标矩形宽（chunk 尺寸）
   * @param {number} h
   * @private
   */
  _renderWorldMapBase(ctx, base, x, y, w, h) {
    if (!base?._img || !w || !h) return;
    try {
      if (base.tile) {
        ctx.drawImage(base._img, x, y, w, h);
        return;
      }
      const imageW = base._img.naturalWidth || base._img.width;
      const imageH = base._img.naturalHeight || base._img.height;
      const crop = computeWorldMapCellCropRect(
        imageW, imageH, base.rows, base.cols,
        base.row, base.col, base.spanRows || 1, base.spanCols || 1
      );
      ctx.drawImage(base._img, crop.sx, crop.sy, crop.sw, crop.sh, x, y, w, h);
    } catch (_error) { /* 底图未就绪等异常静默 */ }
  }

  /**
   * 渲染相邻场景参考层（半透明、带边框标注）
   * @private
   */
  _renderNeighborScenes(ctx) {
    const editor = this.editor;
    ctx.save();
    ctx.globalAlpha = 0.35;

    for (const neighbor of editor.neighborScenes) {
      const { sceneData, offsetX, offsetY } = neighbor;

      // 空格子投影：没有场景文档，只铺大地图底色 + 虚线框（纯编辑参考，不可交互）。
      if (neighbor.emptyCell) {
        const emptyBase = neighbor.worldMapBase;
        if (emptyBase?._loaded) {
          const cellW = sceneData?.width || editor.sceneData.width;
          const cellH = sceneData?.height || editor.sceneData.height;
          ctx.save();
          ctx.translate(offsetX, offsetY);
          this._renderWorldMapBase(ctx, emptyBase, 0, 0, cellW, cellH);
          ctx.globalAlpha = 0.6;
          ctx.strokeStyle = 'rgba(255, 170, 0, 0.45)';
          ctx.lineWidth = 1.5 / editor.viewport.scale;
          ctx.setLineDash([5 / editor.viewport.scale, 5 / editor.viewport.scale]);
          ctx.strokeRect(0, 0, cellW, cellH);
          ctx.setLineDash([]);
          ctx.restore();
        }
        continue;
      }

      if (!sceneData || !sceneData.layers) continue;

      ctx.save();
      ctx.translate(offsetX, offsetY);

      // 背景
      ctx.fillStyle = sceneData.backgroundColor || '#1a2a1a';
      ctx.fillRect(0, 0, sceneData.width, sceneData.height);

      // 大地图派生底色（邻居同样以区块裁剪图为底，所见即运行时观感）
      const neighborBase = neighbor.worldMapBase;
      if (neighborBase?._loaded && sceneData.worldMapBase?.visible !== false) {
        this._renderWorldMapBase(ctx, neighborBase, 0, 0, sceneData.width, sceneData.height);
      }

      // 渲染所有可见图层的对象
      for (const layer of sceneData.layers) {
        if (!layer.visible || !layer.objects) continue;
        for (const obj of layer.objects) {
          if (editor.layers.isObjectEditorVisible(obj)) this._renderObject(ctx, obj);
        }
      }

      // 边框和标签
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = '#ffaa00';
      ctx.lineWidth = 2 / editor.viewport.scale;
      ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);
      ctx.strokeRect(0, 0, sceneData.width, sceneData.height);
      ctx.setLineDash([]);

      // 场景名称标签
      ctx.fillStyle = '#ffaa00';
      ctx.font = `${14 / editor.viewport.scale}px Arial`;
      ctx.textAlign = 'left';
      ctx.fillText(sceneData.name || sceneData.id || '邻居场景', 8 / editor.viewport.scale, 20 / editor.viewport.scale);

      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * 编辑器中渲染 shape：透明度为 0 时用 0.5 显示，方便选中编辑
   * （不改动数据，仅渲染时替换；游戏侧仍按真实透明度 0 渲染=不可见）
   * @private
   */
  _renderShapeEditor(ctx, shape, showLabel) {
    const s = (shape.opacity !== undefined && shape.opacity <= 0)
      ? { ...shape, opacity: 0.5 }
      : shape;
    // 扭曲预设（河流/静水）：河道区域下的图片（含本 shape 静态填充）按 S 型波行条位移，
    // 水体自身画一次不扭——所见即运行时。名称标签不随波，单独补画一次。
    if (s.fx?.preset && ['river', 'waterStill'].includes(s.fx.preset)) {
      _zoneFXPreview.renderShapeWarped(ctx, s, () => {
        ShapeRenderer.render(ctx, s, this._shapeResolver(), { showLabel: false });
      });
      const bb = ShapeRenderer.getBBox(s);
      if (showLabel && s.name) {
        ctx.save();
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = '#fff';
        ctx.font = '12px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.name, bb.cx, bb.cy);
        ctx.restore();
      }
      return;
    }
    ShapeRenderer.render(ctx, s, this._shapeResolver(), { showLabel });
    // 区域视觉特效动态预览：画在 shape 静态填充之上（与游戏 renderGround 同一实现）
    if (s.fx?.preset) {
      this._stampTrailPreview(s);
      _zoneFXPreview.renderShape(ctx, s);
    }
  }

  /**
   * 痕迹特效预览喂送（M2 水滩/沙滩）：编辑器没有真实实体，用李萨如轨迹的
   * 虚拟行走点持续盖印，让策划直接看到涟漪/压痕的形成与消退节奏。
   * 与游戏共用同一 TrailFXManager 实现；非 trail 预设静默无操作。
   * @private
   */
  _stampTrailPreview(shape) {
    const bb = ShapeRenderer.getBBox(shape);
    if (bb.w <= 0 || bb.h <= 0) return;
    const t = performance.now() / 1000;
    const x = bb.cx + Math.sin(t * 0.9) * bb.w * 0.32;
    const y = bb.cy + Math.sin(t * 1.3 + 1.2) * bb.h * 0.32;
    _zoneFXPreview.stampTrailAt(shape, x, y, '__preview');
  }

  /**
   * 为 ShapeRenderer 提供资源解析器（图片/切片）
   * @private
   */
  _shapeResolver() {
    if (!this._shapeResolverObj) {
      const editor = this.editor;
      this._shapeResolverObj = {
        getImage: (key) => editor.loadedImages.get(key) || null,
        getSliceSource: (shape) => this._getEllipseSliceSource(shape)
      };
    }
    return this._shapeResolverObj;
  }

  /**
   * 渲染对象
   * @private
   */
  _renderObject(ctx, obj) {
    if (obj.type === 'shape') {
      this._renderShapeEditor(ctx, obj, true);
    } else if (obj.type === 'fill') {
      // 旧 fill = 矩形填充，交给统一 ShapeRenderer
      this._renderShapeEditor(ctx, { ...obj, shapeType: 'rect' }, false);
    } else if (obj.type === 'ellipse') {
      // 旧 ellipse = 椭圆 shape
      this._renderShapeEditor(ctx, { ...obj, shapeType: 'ellipse' }, true);
    } else if (obj.type === 'deco') {
      this._renderDecoObject(ctx, obj);
    } else if (obj.type === 'rect') {
      ctx.fillStyle = obj.fill || '#4a5a8e';
      ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
    } else if (obj.type === 'circle') {
      ctx.fillStyle = obj.fill || '#4a8e5a';
      ctx.beginPath();
      ctx.arc(obj.x, obj.y, obj.radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (obj.type === 'image') {
      const img = this.editor.loadedImages.get(obj.imageId);
      if (img) {
        ctx.save();
        ctx.translate(obj.x + obj.width / 2, obj.y + obj.height / 2);
        if (obj.rotation) ctx.rotate(obj.rotation * Math.PI / 180);
        ctx.drawImage(img, -obj.width / 2, -obj.height / 2, obj.width, obj.height);
        ctx.restore();
      }
      const asset = this.editor.sceneData.imageAssets?.[obj.imageId];
      const imageLabel = obj.name || asset?.name || obj.imageId || '未命名图片';
      this._drawLogicLabel(ctx, imageLabel, obj.x + 6, obj.y + 16, '#f4d35e');
      if (obj.depthSort === true) {
        const sortY = Number.isFinite(obj.sortY) ? obj.sortY : obj.y + obj.height;
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#55ddff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(obj.x, sortY);
        ctx.lineTo(obj.x + obj.width, sortY);
        ctx.stroke();
        ctx.setLineDash([]);
        this._drawLogicLabel(ctx, `Y-sort ${Math.round(sortY)}`, obj.x + 4, sortY - 4, '#55ddff');
        ctx.restore();
      }
    } else if (obj.type === 'slice') {
      this._renderSliceObject(ctx, obj);
    } else if (obj.type === 'region' || obj.type === 'spawn' || obj.type === 'portal' || obj.type === 'npc' || obj.type === 'trigger' || obj.type === 'buffZone' || obj.type === 'effectZone' || obj.type === 'anchor' || obj.type === 'roadSegment') {
      this._renderLogicObject(ctx, obj);
    } else if (obj.type === 'ref') {
      this._renderRefObject(ctx, obj);
    }
  }

  /**
   * 渲染内容库放置引用（type:'ref'）。
   * 优先使用内容定义 + placement overrides + Manifest 的稳定图片链；解析失败时保留诊断标记。
   * @private
   */
  _renderRefObject(ctx, obj) {
    const colors = {
      item: '#e0c040', equipment: '#c0a0e0', npc: '#50c88c',
      enemy: '#d05050', army: '#d8aa32', resourceNode: '#78a84f', shop: '#e08040',
      vehicle: '#5a78c0', building: '#a0885a'
    };
    const icons = {
      item: '道', equipment: '装', npc: '☺', enemy: '⚔', army: '军', resourceNode: '资',
      shop: '$', vehicle: '车', building: '城'
    };
    const color = colors[obj.kind] || '#8888aa';
    const visual = this.editor.assets.resolvePlacementVisual?.(obj);
    const countValue = obj.count != null && typeof obj.count !== 'object'
      ? Math.max(1, Math.floor(Number(obj.count) || 1))
      : 1;
    const label = (obj.name || visual?.definition?.name || obj.ref)
      + (obj.group ? ` [${obj.group}]` : '')
      + (countValue > 1 ? ` ×${countValue}` : '');

    ctx.save();
    // 数量 > 1：画散布示意圈（与运行时环形散布半径 70px 同源），提示这是一组而非一个
    if (countValue > 1) {
      ctx.beginPath();
      ctx.ellipse(obj.x, obj.y, 70, 42, 0, 0, Math.PI * 2);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    const layers = Array.isArray(visual?.layers) ? visual.layers : [];
    const hasCompositeLayer = layers.some(layer => layer?.image && layer?.bounds);
    if ((visual?.image && visual.bounds) || hasCompositeLayer) {
      const { x, y } = visual.bounds;
      if (hasCompositeLayer) {
        for (const layer of layers) {
          if (!layer?.image || !layer.bounds) continue;
          ctx.drawImage(layer.image, layer.bounds.x, layer.bounds.y, layer.bounds.width, layer.bounds.height);
        }
      } else {
        const { width, height } = visual.bounds;
        // 摆动预览：ref 定义/overrides 的 sway 声明（resourceNode/item 等）——
        // 与游戏运行时 EntityRenderer2D 共用同一渲染实现，所见即运行时所得
        if (visual.definition?.sway?.preset) {
          this._renderRefSwayPreview(ctx, obj, visual);
        } else if (obj.kind === 'building') {
          // 据点建筑统一加 2.5D 体积厚度（与运行时 EntityRenderer2D 共用 drawIsoBuildingSprite）
          drawIsoBuildingSprite(ctx, visual.image, { x, y, width, height });
        } else {
          ctx.drawImage(visual.image, x, y, width, height);
        }
      }
      const collisionEllipse = visual?.collisionEllipse;
      if (collisionEllipse?.radiusX > 0 && collisionEllipse?.radiusY > 0) {
        ctx.beginPath();
        ctx.ellipse(
          collisionEllipse.x,
          collisionEllipse.y,
          collisionEllipse.radiusX,
          collisionEllipse.radiusY,
          0,
          0,
          Math.PI * 2
        );
        ctx.fillStyle = 'rgba(255, 112, 67, 0.20)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 112, 67, 0.95)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      this._drawLogicLabel(ctx, label, x, y - 4, color);

      // placement 坐标是业务脚点；小十字仅辅助精确拖放，不覆盖主体图片。
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(obj.x - 3, obj.y);
      ctx.lineTo(obj.x + 3, obj.y);
      ctx.moveTo(obj.x, obj.y - 3);
      ctx.lineTo(obj.x, obj.y + 3);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const radius = 15;
    ctx.beginPath();
    ctx.arc(obj.x, obj.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color + '44';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(icons[obj.kind] || '?', obj.x, obj.y);
    // army 出兵点：按 armies 定义画整队编制示意圈（运行时锚点动态跟武将，摊平后无分队层）
    if (obj.kind === 'army') {
      const armyDef = (this.editor.assets?._contentLib?.armies || []).find(entry => entry?.id === obj.ref);
      const unitRows = Array.isArray(armyDef?.units) ? armyDef.units
        : (Array.isArray(armyDef?.squads) ? armyDef.squads.flatMap(squad => squad?.units || []) : []);
      const headcount = unitRows.reduce((total, unit) => total + (Number(unit?.count) || 0), 0);
      if (headcount > 0) {
        ctx.beginPath();
        ctx.arc(obj.x, obj.y, 26, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(216,170,50,0.85)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(216,170,50,0.9)';
        ctx.font = '9px Arial';
        ctx.fillText(`×${headcount}`, obj.x, obj.y + 36);
      }
    }
    this._drawLogicLabel(ctx, label, obj.x + radius + 3, obj.y + 4, color);
    ctx.restore();
  }

  /**
   * ref 放置物摆动预览（SwayFX）：resourceNode/item 等库定义或 overrides 声明的
   * sway，脚底锚点 = 放置点（业务脚点），与运行时 EntityRenderer2D 共用同一渲染实现。
   * pivot 非脚底中心（0.5,1）时不传 img——segment 分段按脚底中心切片，几何不成立，
   * 渲染器内置回退自动降级整株剪切。
   * @private
   */
  _renderRefSwayPreview(ctx, obj, visual) {
    const img = visual.image;
    const bounds = visual.bounds;
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const pivot = visual.pivot || { x: 0.5, y: 1 };
    const footCenter = Math.abs(pivot.x - 0.5) < 1e-3 && Math.abs(pivot.y - 1) < 1e-3;
    _swayFXPreview.render(ctx, {
      x: obj.x,
      y: obj.y,
      w: bounds.width,
      h: bounds.height,
      key: obj.id || obj.ref || obj.name || '',
      sway: visual.definition.sway,
      img: footCenter ? img : null,
      sx: 0, sy: 0, sw: srcW, sh: srcH
    }, (g) => g.drawImage(
      img, 0, 0, srcW, srcH,
      bounds.x - obj.x, bounds.y - obj.y, bounds.width, bounds.height
    ));
  }

  /**
   * 渲染逻辑对象标记（region/spawn/portal/npc，P2-1）
   * 这些是编辑期可视化标记，游戏中不直接绘制（由系统实例化）。
   * @private
   */
  _renderLogicObject(ctx, obj) {
    ctx.save();
    if (obj.type === 'roadSegment') {
      this._renderRoadSegment(ctx, obj);
      ctx.restore();
      return;
    }
    if (obj.type === 'region') {
      ctx.fillStyle = 'rgba(80,140,255,0.12)';
      ctx.strokeStyle = '#5a8adf';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
      ctx.strokeRect(obj.x, obj.y, obj.width, obj.height);
      ctx.setLineDash([]);
      this._drawLogicLabel(ctx, obj.name || '区域', obj.x + 4, obj.y + 14, '#9cc0ff');
    } else if (obj.type === 'trigger') {
      const definition = this.editor.getProjectTrigger?.(obj.triggerId);
      const invalidSpatialEvent = !!definition && !['interact', 'approach', 'enter', 'leave'].includes(definition.when?.type);
      const dangling = !definition || invalidSpatialEvent;
      const color = dangling ? '#ef5350' : '#e0a020';
      const centerX = obj.x + (obj.width || 0) / 2;
      const centerY = obj.y + (obj.height || 0) / 2;
      // 运行时交互检测优先用 pointerRadius；画布统一用实际生效值显示交互范围。
      const effectiveRadius = obj.pointerRadius != null ? obj.pointerRadius : obj.radius;
      if (effectiveRadius > 0) {
        ctx.beginPath();
        ctx.arc(centerX, centerY, effectiveRadius, 0, Math.PI * 2);
        ctx.strokeStyle = dangling ? 'rgba(239,83,80,0.6)' : 'rgba(224,160,32,0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 5]);
        ctx.stroke();
      }
      ctx.fillStyle = dangling ? 'rgba(239,83,80,0.12)' : 'rgba(255,200,50,0.1)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
      ctx.strokeRect(obj.x, obj.y, obj.width, obj.height);
      ctx.setLineDash([]);
      // 传送点圆环标识：带 travel 元数据的绑定在中心绘制发光椭圆环，与运行时地面圆环对应。
      if (obj.travel && typeof obj.travel === 'object') {
        const ringRx = Math.max(18, Math.min(48, (obj.width || 60) / 2));
        const ringRy = ringRx * 0.45;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(centerX, centerY, ringRx, ringRy, 0, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(126,199,255,0.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(centerX, centerY, ringRx * 0.62, ringRy * 0.62, 0, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(126,199,255,0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        const toLabel = obj.travel.toSceneId
          ? `⭕ 传送 → ${obj.travel.toSceneName || obj.travel.toSceneId} (${obj.travel.toSceneId})`
          : '⭕ 传送点（未设置去向）';
        this._drawLogicLabel(ctx, toLabel, obj.x + 4, obj.y + obj.height + 26, '#7ec8ff');
      }
      ctx.fillStyle = color;
      ctx.font = '14px Arial';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(dangling ? '⚠' : '⚡', obj.x + 4, obj.y + 3);
      const identity = `${obj.triggerId || '未绑定'} · ${definition?.when?.type || obj.event || '?'}`;
      this._drawLogicLabel(ctx, identity, obj.x + 20, obj.y + 15, color);
      const summary = !definition
        ? '悬空引用：项目中不存在该触发器'
        : invalidSpatialEvent
          ? `无效空间事件：${definition.when?.type || '?'}`
          : this.editor.getTriggerSummary?.(obj.triggerId);
      this._drawLogicLabel(ctx, summary, obj.x + 4, obj.y + obj.height + 14, color);
      if (obj.target) this._drawLogicLabel(ctx, '→ ' + obj.target, obj.x + 4, obj.y + obj.height - 4, color);
    } else if (obj.type === 'buffZone') {
      // Buff 区域：根据 shapeType 渲染不同形状
      let fillColor = obj.fillColor || 'rgba(100, 0, 200, 0.2)';
      let borderColor = obj.borderColor || 'rgba(100, 0, 200, 0.5)';
      // 地势战斗区：未自定义颜色时按地势类型着色，让生效范围一眼可辨
      const terrainTag = obj.effect?.kind === 'terrainCombat' && Array.isArray(obj.effect.tags)
        ? String(obj.effect.tags[0] || '') : '';
      const terrainPreset = terrainTag ? TERRAIN_COMBAT_PRESETS[terrainTag] : null;
      if (terrainPreset) {
        if (!obj.fillColor) fillColor = terrainPreset.fill;
        if (!obj.borderColor) borderColor = terrainPreset.border;
      }

      if (obj.shapeType === 'rect') {
        // 四边形
        ctx.fillStyle = fillColor;
        ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(obj.x, obj.y, obj.width, obj.height);
        ctx.setLineDash([]);
      } else if (obj.shapeType === 'ellipse') {
        // 椭圆形
        const cx = obj.x + obj.width / 2, cy = obj.y + obj.height / 2;
        const rx = obj.width / 2, ry = obj.height / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = fillColor;
        ctx.fill();
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        // 多边形（默认）
        const points = obj.points || [];
        if (points.length >= 3) {
          ctx.beginPath();
          ctx.moveTo(points[0][0], points[0][1]);
          for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
          ctx.closePath();
          ctx.fillStyle = fillColor;
          ctx.fill();
          ctx.strokeStyle = borderColor;
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      // 名称标签
      const labelX = (obj.x != null ? obj.x : (obj.points && obj.points[0] ? obj.points[0][0] : 0)) + 4;
      const labelY = (obj.y != null ? obj.y : (obj.points && obj.points[0] ? obj.points[0][1] : 0)) + 14;
      this._drawLogicLabel(ctx, obj.name || 'Buff区域', labelX, labelY, '#c080ff');
      // 效果类型小标签
      if (obj.effect) {
        const isTerrain = obj.effect.kind === 'terrainCombat';
        const effText = isTerrain
          ? terrainCombatSummary(obj.effect)
          : `${obj.effect.stat || 'hp'} ${obj.effect.value > 0 ? '+' : ''}${obj.effect.value || 0}`;
        this._drawLogicLabel(ctx, effText, labelX, labelY + 14, isTerrain ? '#d8b45a' : '#a060d0');
      }
    } else if (obj.type === 'effectZone') {
      // 特效区域多边形：虚线边框 + 半透明填充 + 名称 + 特效类型
      const fillColor = obj.fillColor || 'rgba(255,120,30,0.15)';
      const borderColor = obj.borderColor || 'rgba(255,140,40,0.7)';
      const points = obj.points || [];
      if (points.length >= 3) {
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
        ctx.closePath();
        ctx.fillStyle = fillColor;
        ctx.fill();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // 标签
      const lx = (obj.x != null ? obj.x : (points[0] ? points[0][0] : 0)) + 4;
      const ly = (obj.y != null ? obj.y : (points[0] ? points[0][1] : 0)) + 14;
      const effectNames = { fire: '🔥火焰', water: '💧流水', lake: '🌊湖面', ice: '❄冰面', smoke: '💨烟雾', sparkle: '✨光粒' };
      this._drawLogicLabel(ctx, obj.name || '特效区域', lx, ly, '#ff9944');
      this._drawLogicLabel(ctx, effectNames[obj.effectType] || obj.effectType || '火焰', lx, ly + 14, '#ffbb66');
      if (obj.depthSort === true) {
        const sortY = Number.isFinite(obj.sortY) ? obj.sortY : (obj.y || 0) + (obj.height || 0);
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#55ddff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(obj.x || 0, sortY);
        ctx.lineTo((obj.x || 0) + (obj.width || 0), sortY);
        ctx.stroke();
        ctx.setLineDash([]);
        this._drawLogicLabel(ctx, `Y-sort ${Math.round(sortY)}`, (obj.x || 0) + 4, sortY - 4, '#55ddff');
        ctx.restore();
      }
    } else {
      // 点状标记：spawn/portal/npc/anchor
      const colors = {
        spawn: { fill: 'rgba(220,80,80,0.25)', stroke: '#d05050', icon: '⚔' },
        portal: { fill: 'rgba(180,80,220,0.25)', stroke: '#b450dc', icon: '🌀' },
        npc: { fill: 'rgba(80,200,140,0.25)', stroke: '#50c88c', icon: '☺' },
        // 场景锚点：绿色旗标——隐形标记物，仅编辑器可见（大地图 ref 的定位键）
        anchor: { fill: 'rgba(70,184,122,0.22)', stroke: '#46b87a', icon: '⚓' }
      };
      let c = colors[obj.type] || colors.spawn;
      // 玩家出生点使用 Presentation Profile 的脚底锚点样式。
      if (obj.type === 'spawn' && obj.ref === 'player') {
        c = { fill: 'rgba(80,180,255,0.3)', stroke: '#50b4ff', icon: '🧑' };
      }
      const isPlayerSpawn = obj.type === 'spawn' && obj.ref === 'player';
      // 玩家 Transform 使用脚底中心锚点；预览尺寸直接消费游戏级 Presentation Profile。
      if (isPlayerSpawn) {
        const playerProfile = this.editor.presentationProfile?.actors?.player || {};
        const visualWidth = Number(playerProfile.visual?.width) > 0 ? Number(playerProfile.visual.width) : 64;
        const visualHeight = Number(playerProfile.visual?.height) > 0 ? Number(playerProfile.visual.height) : 64;
        const footprintWidth = Number(playerProfile.footprint?.width) > 0 ? Number(playerProfile.footprint.width) : 28;
        const footprintHeight = Number(playerProfile.footprint?.height) > 0 ? Number(playerProfile.footprint.height) : 18;

        ctx.fillStyle = 'rgba(80,180,255,0.10)';
        ctx.strokeStyle = 'rgba(80,180,255,0.85)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        ctx.fillRect(obj.x - visualWidth / 2, obj.y - visualHeight, visualWidth, visualHeight);
        ctx.strokeRect(obj.x - visualWidth / 2, obj.y - visualHeight, visualWidth, visualHeight);
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.ellipse(obj.x, obj.y, footprintWidth / 2, footprintHeight / 2, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(80,180,255,0.18)';
        ctx.fill();
        ctx.strokeStyle = '#8dd4ff';
        ctx.stroke();
        this._drawLogicLabel(
          ctx,
          `玩家 ${visualWidth}×${visualHeight} / 占地 ${footprintWidth}×${footprintHeight}`,
          obj.x - visualWidth / 2,
          obj.y - visualHeight - 4,
          '#8dd4ff'
        );
      }

      const r = 16;
      ctx.beginPath();
      ctx.arc(obj.x, obj.y, r, 0, Math.PI * 2);
      ctx.fillStyle = c.fill;
      ctx.fill();
      ctx.strokeStyle = c.stroke;
      ctx.lineWidth = 2;
      if (obj.type === 'spawn') ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      // 半径可视化（spawn 有 radius 时）
      if (obj.type === 'spawn' && obj.radius > 0) {
        ctx.beginPath();
        ctx.arc(obj.x, obj.y, obj.radius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(220,80,80,0.4)';
        ctx.setLineDash([3, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = c.stroke;
      ctx.font = '13px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.icon, obj.x, obj.y);
      // 锚点：标签带 anchorId + kind（ref 引用键一目了然）；其余点状对象仅名称
      const label = obj.type === 'anchor'
        ? `${obj.name || '锚点'} · ${obj.anchorId || '?'}${obj.kind ? ` [${obj.kind}]` : ''}`
        : (obj.name || obj.type);
      this._drawLogicLabel(ctx, label, obj.x + r + 3, obj.y + 4, c.stroke);
    }
    ctx.restore();
  }

  /**
   * 路段多边形（map-scene-mapping-design.md §5-③）：全局路的场景内实现。
   * 多边形填充路面示意色 + hazards（火坑/水坑）标注 + 入口/出口锚点标签。
   * @private
   */
  _renderRoadSegment(ctx, obj) {
    const points = Array.isArray(obj.points) ? obj.points : [];
    const roadColors = {
      stone: { fill: 'rgba(214,210,198,0.16)', border: 'rgba(214,210,198,0.8)' },
      dirt: { fill: 'rgba(196,154,82,0.16)', border: 'rgba(196,154,82,0.8)' },
      mud: { fill: 'rgba(140,106,66,0.18)', border: 'rgba(140,106,66,0.8)' },
      mountain: { fill: 'rgba(122,138,150,0.16)', border: 'rgba(122,138,150,0.8)' }
    };
    const c = roadColors[obj.roadType] || roadColors.dirt;
    ctx.save();
    if (points.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
      ctx.closePath();
      ctx.fillStyle = obj.fillColor || c.fill;
      ctx.fill();
      ctx.strokeStyle = obj.borderColor || c.border;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const labelX = (obj.x != null ? obj.x : points[0]?.[0] || 0) + 4;
    const labelY = (obj.y != null ? obj.y : points[0]?.[1] || 0) + 14;
    const hazards = Array.isArray(obj.zoneParams?.hazards) ? obj.zoneParams.hazards : [];
    const hazardText = hazards.length > 0
      ? ` ⚠ ${hazards.map(h => h.kind || '?').join('/')}`
      : '';
    this._drawLogicLabel(
      ctx,
      `${obj.name || '路段'} · ${obj.roadType || 'dirt'}${obj.roadId ? ` → ${obj.roadId}` : '(未关联全局路)'}${hazardText}`,
      labelX, labelY, c.border
    );
    if (obj.entry) this._drawLogicLabel(ctx, `入口 ${obj.entry}`, labelX, labelY + 14, '#8fd4ff');
    if (obj.exit) this._drawLogicLabel(ctx, `出口 ${obj.exit}`, labelX, labelY + 28, '#8fd4ff');
    ctx.restore();
  }

  /** 逻辑对象文字标签 */
  _drawLogicLabel(ctx, text, x, y, color) {
    ctx.font = '11px Arial';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    const w = ctx.measureText(text).width;
    ctx.fillRect(x - 2, y - 10, w + 4, 13);
    ctx.fillStyle = color || '#fff';
    ctx.fillText(text, x, y);
  }

  /**
   * 渲染切片对象
   * @private
   */
  _resolveSliceSource(obj) {
    const editor = this.editor;
    if (obj?.decoKey) {
      const atlas = (editor.getAvailableAtlases?.() || [])
        .find(candidate => candidate?.slices?.[obj.decoKey]);
      if (atlas) {
        const slice = editor.getAtlasSlice?.(atlas.id, obj.decoKey) || atlas.slices[obj.decoKey];
        return {
          img: editor.getAtlasImage?.(atlas.id) || editor.loadedImages.get(atlas.id) || null,
          sx: slice.sx,
          sy: slice.sy,
          sw: slice.sw,
          sh: slice.sh
        };
      }
      const sprite = editor.sceneData.decoSprites?.[obj.decoKey];
      if (!sprite) return null;
      return {
        img: editor.loadedImages.get('terrain_atlas') || null,
        sx: sprite.sx,
        sy: sprite.sy,
        sw: sprite.sw,
        sh: sprite.sh
      };
    }

    if (!obj?.atlasId || !obj?.sliceKey) return null;
    const atlas = editor.getAtlasDefinition?.(obj.atlasId);
    const slice = editor.getAtlasSlice?.(obj.atlasId, obj.sliceKey) || atlas?.slices?.[obj.sliceKey];
    if (!slice) return null;
    return {
      img: editor.getAtlasImage?.(obj.atlasId) || editor.loadedImages.get(obj.atlasId) || null,
      sx: slice.sx,
      sy: slice.sy,
      sw: slice.sw,
      sh: slice.sh
    };
  }

  _renderSliceObject(ctx, obj) {
    const source = this._resolveSliceSource(obj);
    if (source?.img) {
      // 摆动预览（M3 SwayFX）：脚底锚点 = 对象底边中心，与游戏运行时同实现
      if (obj.sway?.preset) {
        this._renderSwayObject(ctx, obj, source);
        return;
      }
      ctx.drawImage(
        source.img,
        source.sx,
        source.sy,
        source.sw,
        source.sh,
        obj.x,
        obj.y,
        obj.width,
        obj.height
      );
    } else {
      ctx.fillStyle = '#3a5a3a';
      ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
      ctx.strokeStyle = '#5a8a5a';
      ctx.strokeRect(obj.x, obj.y, obj.width, obj.height);
    }
  }

  /**
   * 摆动预览（M3 SwayFX）：deco/slice 对象按脚底锚点（底边中心）走 SwayFXRenderer，
   * 与游戏运行时（Scene1Terrain._renderDecoration）共用同一渲染实现——所见即运行时所得。
   * @private
   */
  _renderSwayObject(ctx, obj, source) {
    _swayFXPreview.render(ctx, {
      x: obj.x + obj.width / 2,
      y: obj.y + obj.height,
      w: obj.width,
      h: obj.height,
      key: obj.id || obj.decoKey || obj.sliceKey || obj.name || '',
      sway: obj.sway,
      img: source.img, sx: source.sx, sy: source.sy, sw: source.sw, sh: source.sh
    }, (g) => g.drawImage(
      source.img, source.sx, source.sy, source.sw, source.sh,
      -obj.width / 2, -obj.height, obj.width, obj.height
    ));
  }

  /**
   * 渲染装饰物对象（type:'deco'）
   * @private
   */
  _renderDecoObject(ctx, obj) {
    const key = obj.decoKey || obj.name;
    const source = this._resolveSliceSource({ decoKey: key });

    if (source?.img) {
      // 摆动预览（M3 SwayFX）：脚底锚点 = 对象底边中心，与游戏运行时同实现
      if (obj.sway?.preset) {
        this._renderSwayObject(ctx, obj, source);
        return;
      }
      ctx.drawImage(
        source.img,
        source.sx,
        source.sy,
        source.sw,
        source.sh,
        obj.x,
        obj.y,
        obj.width,
        obj.height
      );
    } else {
      ctx.fillStyle = key?.includes('tree') ? '#2a5a2a' : '#5a8a4a';
      ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
      ctx.strokeStyle = '#4a8a4a';
      ctx.strokeRect(obj.x, obj.y, obj.width, obj.height);
      ctx.fillStyle = '#fff';
      ctx.font = '10px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(key ? key.substring(0, 4) : '?', obj.x + obj.width / 2, obj.y + obj.height / 2);
      ctx.textAlign = 'left';
    }
  }

  /**
   * 渲染背景填充对象
   * @private
   */
  _renderFillObject(ctx, obj) {
    const editor = this.editor;
    const x = obj.x || 0;
    const y = obj.y || 0;
    const w = obj.width || editor.sceneData.width;
    const h = obj.height || editor.sceneData.height;

    ctx.save();
    if (obj.opacity !== undefined) {
      ctx.globalAlpha = obj.opacity;
    }

    const fillMode = obj.fillMode || 'color';

    if (fillMode === 'color') {
      ctx.fillStyle = obj.fillColor || '#333333';
      ctx.fillRect(x, y, w, h);
    } else if (fillMode === 'gradient') {
      let grad;
      if (obj.gradientType === 'radial') {
        const cx = x + w / 2;
        const cy = y + h / 2;
        const r = Math.max(w, h) / 2;
        grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      } else {
        const angle = (obj.gradientAngle || 0) * Math.PI / 180;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        grad = ctx.createLinearGradient(
          x + w / 2 - cos * w / 2, y + h / 2 - sin * h / 2,
          x + w / 2 + cos * w / 2, y + h / 2 + sin * h / 2
        );
      }
      const stops = obj.gradientStops || [
        { offset: 0, color: '#000000' },
        { offset: 1, color: '#333333' }
      ];
      for (const stop of stops) {
        grad.addColorStop(stop.offset, stop.color);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
    } else if (fillMode === 'image') {
      const img = editor.loadedImages.get(obj.imageId || obj.imageSrc);
      if (img) {
        const drawMode = obj.imageMode || 'stretch';
        if (drawMode === 'stretch') {
          ctx.drawImage(img, x, y, w, h);
        } else if (drawMode === 'cover') {
          const imgRatio = img.width / img.height;
          const boxRatio = w / h;
          let sw, sh, sx, sy;
          if (imgRatio > boxRatio) {
            sh = img.height; sw = sh * boxRatio; sx = (img.width - sw) / 2; sy = 0;
          } else {
            sw = img.width; sh = sw / boxRatio; sx = 0; sy = (img.height - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
        } else if (drawMode === 'contain') {
          const imgRatio = img.width / img.height;
          const boxRatio = w / h;
          let dw, dh, dx, dy;
          if (imgRatio > boxRatio) {
            dw = w; dh = w / imgRatio; dx = x; dy = y + (h - dh) / 2;
          } else {
            dh = h; dw = h * imgRatio; dx = x + (w - dw) / 2; dy = y;
          }
          ctx.drawImage(img, dx, dy, dw, dh);
        } else if (drawMode === 'tile') {
          const pattern = ctx.createPattern(img, 'repeat');
          ctx.fillStyle = pattern;
          ctx.translate(x, y);
          ctx.fillRect(0, 0, w, h);
          ctx.translate(-x, -y);
        }
      } else {
        ctx.fillStyle = '#2a2a2a';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = '#5a5a5a';
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
        ctx.setLineDash([]);
        ctx.fillStyle = '#888';
        ctx.font = '14px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🖼️ ' + (obj.imageSrc || '未设置图片'), x + w / 2, y + h / 2);
      }
    } else if (fillMode === 'pattern') {
      const patternType = obj.patternType || 'grid';
      const patternColor = obj.patternColor || '#444444';
      const patternBg = obj.patternBg || '#222222';
      const patternSize = obj.patternSize || 32;

      ctx.fillStyle = patternBg;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = patternColor;
      ctx.fillStyle = patternColor;
      ctx.lineWidth = 1;

      if (patternType === 'grid') {
        for (let px = x; px < x + w; px += patternSize) {
          ctx.beginPath(); ctx.moveTo(px, y); ctx.lineTo(px, y + h); ctx.stroke();
        }
        for (let py = y; py < y + h; py += patternSize) {
          ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x + w, py); ctx.stroke();
        }
      } else if (patternType === 'dots') {
        for (let px = x + patternSize / 2; px < x + w; px += patternSize) {
          for (let py = y + patternSize / 2; py < y + h; py += patternSize) {
            ctx.beginPath(); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.fill();
          }
        }
      } else if (patternType === 'diagonal') {
        ctx.beginPath();
        for (let d = -h; d < w + h; d += patternSize) {
          ctx.moveTo(x + d, y); ctx.lineTo(x + d + h, y + h);
        }
        ctx.stroke();
      } else if (patternType === 'crosshatch') {
        ctx.beginPath();
        for (let d = -h; d < w + h; d += patternSize) {
          ctx.moveTo(x + d, y); ctx.lineTo(x + d + h, y + h);
          ctx.moveTo(x + d + h, y); ctx.lineTo(x + d, y + h);
        }
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  /**
   * 渲染地形背景效果（草地椭圆）
   * 注意：椭圆对象已独立为 type:'ellipse'，此处只渲染非椭圆的辅助效果
   * @private
   */
  _renderTerrainBackground(ctx) {
    const data = this.editor.sceneData;
    if (!data.terrain) return;

    const terrainType = data.terrain.type || 'basin';

    if (terrainType === 'indoor') {
      ctx.fillStyle = data.backgroundColor || '#2a2020';
      ctx.fillRect(0, 0, data.width, data.height);
      const tileSize = data.terrain?.tileSize || 48;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      for (let x = 0; x < data.width; x += tileSize) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, data.height); ctx.stroke();
      }
      for (let y = 0; y < data.height; y += tileSize) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(data.width, y); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.fillRect(0, 0, data.width, 60);
      ctx.fillRect(0, 0, 40, data.height);
      ctx.fillRect(data.width - 40, 0, 40, data.height);
      ctx.fillRect(0, data.height - 40, data.width, 40);
    }
    // 非 indoor 场景：椭圆由 type:'ellipse' 对象渲染，此处不再自动画
  }

  /**
   * 渲染地形遮罩效果（森林环带渐变）
   * @private
   */
  _renderTerrainMask(ctx) {
    const data = this.editor.sceneData;
    if (!data.terrain) return;

    const terrainType = data.terrain.type || 'basin';
    if (terrainType === 'indoor') return;

    // 优先从 layer_fill 中的 ellipse 对象读取参数
    let centerX, centerY, radiusX, aspectY;
    const fillLayer = data.layers.find(l => l.id === 'layer_fill');
    const ellipseObj = fillLayer && fillLayer.objects.find(o =>
      o.type === 'ellipse' || (o.type === 'shape' && o.shapeType === 'ellipse'));
    if (ellipseObj) {
      centerX = ellipseObj.x + ellipseObj.width / 2;
      centerY = ellipseObj.y + ellipseObj.height / 2;
      radiusX = ellipseObj.width / 2;
      aspectY = ellipseObj.height / ellipseObj.width;
    } else {
      centerX = data.width / 2;
      centerY = data.height / 2 - 32;
      radiusX = data.basinRadius || 640;
      aspectY = data.basinAspectY || 0.65;
    }

    let forestColor = 'rgba(35, 58, 25, 1)';
    if (terrainType === 'battlefield') forestColor = 'rgba(50, 30, 25, 1)';
    else if (terrainType === 'mountain') forestColor = 'rgba(40, 45, 30, 1)';
    else if (terrainType === 'camp') forestColor = 'rgba(30, 50, 35, 1)';

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.scale(1, aspectY);
    const grad = ctx.createRadialGradient(0, 0, radiusX - 10, 0, 0, radiusX + 110);
    grad.addColorStop(0, forestColor);
    grad.addColorStop(0.55, forestColor.replace('1)', '0.92)'));
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radiusX + 110, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * 渲染椭圆对象
   * 支持填充模式：color（纯色）/ image（图片）/ slice（图集切片）
   * 支持边缘淡化特效 edgeFade（0~1）
   * @private
   */
  _renderEllipseObject(ctx, obj) {
    const cx = obj.x + obj.width / 2;
    const cy = obj.y + obj.height / 2;
    const rx = obj.width / 2;
    const ry = obj.height / 2;
    const fillMode = obj.fillMode || 'color';
    const bx = obj.x, by = obj.y, bw = obj.width, bh = obj.height;

    ctx.save();
    if (obj.opacity !== undefined) ctx.globalAlpha = obj.opacity;

    // 椭圆裁剪区
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    // 按填充模式绘制
    if (fillMode === 'image') {
      const img = this.editor.loadedImages.get(obj.imageId) ||
                  this.editor.loadedImages.get(obj.imageSrc);
      if (img) {
        this._drawImageInBox(ctx, img, bx, by, bw, bh, obj.imageMode || 'cover');
      } else {
        ctx.fillStyle = obj.fill || '#3a5a2a';
        ctx.fillRect(bx, by, bw, bh);
      }
    } else if (fillMode === 'slice') {
      const drawn = this._drawSliceInBox(ctx, obj, bx, by, bw, bh, obj.sliceMode || 'tile');
      if (!drawn) { ctx.fillStyle = obj.fill || '#3a5a2a'; ctx.fillRect(bx, by, bw, bh); }
    } else {
      ctx.fillStyle = obj.fillColor || obj.fill || '#3a5a2a';
      ctx.fillRect(bx, by, bw, bh);
    }

    // 边缘淡化：在裁剪区内用 destination-out 径向渐变擦除边缘
    const edgeFade = Math.max(0, Math.min(1, obj.edgeFade || 0));
    if (edgeFade > 0) {
      const fadeStart = 1 - edgeFade; // 从此比例处开始向边缘淡出
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx); // 让径向渐变呈椭圆形
      const grad = ctx.createRadialGradient(0, 0, rx * fadeStart, 0, 0, rx);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore(); // 退出裁剪

    // 边框（不裁剪）
    if (obj.stroke && (obj.strokeWidth || 0) > 0) {
      ctx.strokeStyle = obj.stroke;
      ctx.lineWidth = obj.strokeWidth;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 名称标签
    if (obj.name) {
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = '#fff';
      ctx.font = '12px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(obj.name, cx, cy);
    }

    ctx.restore();
  }

  /**
   * 将图片按指定模式绘制到矩形框内（stretch/cover/contain/tile）
   * @private
   */
  _drawImageInBox(ctx, img, x, y, w, h, mode) {
    if (mode === 'stretch') {
      ctx.drawImage(img, x, y, w, h);
    } else if (mode === 'contain') {
      const imgRatio = img.width / img.height;
      const boxRatio = w / h;
      let dw, dh, dx, dy;
      if (imgRatio > boxRatio) { dw = w; dh = w / imgRatio; dx = x; dy = y + (h - dh) / 2; }
      else { dh = h; dw = h * imgRatio; dx = x + (w - dw) / 2; dy = y; }
      ctx.drawImage(img, dx, dy, dw, dh);
    } else if (mode === 'tile') {
      const pattern = ctx.createPattern(img, 'repeat');
      ctx.fillStyle = pattern;
      ctx.save();
      ctx.translate(x, y);
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    } else {
      // cover（默认）
      const imgRatio = img.width / img.height;
      const boxRatio = w / h;
      let sw, sh, sx, sy;
      if (imgRatio > boxRatio) { sh = img.height; sw = sh * boxRatio; sx = (img.width - sw) / 2; sy = 0; }
      else { sw = img.width; sh = sw / boxRatio; sx = 0; sy = (img.height - sh) / 2; }
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    }
  }

  /**
   * 获取椭圆填充切片的图源信息
   * @private
   * @returns {{img, sx, sy, sw, sh}|null}
   */
  _getEllipseSliceSource(obj) {
    const source = this._resolveSliceSource(obj);
    return source?.img ? source : null;
  }

  /**
   * 将图集切片平铺/拉伸绘制到矩形框内
   * @private
   * @returns {boolean} 是否成功绘制
   */
  _drawSliceInBox(ctx, obj, x, y, w, h, mode) {
    const src = this._getEllipseSliceSource(obj);
    if (!src) return false;
    const { img, sx, sy, sw, sh } = src;

    if (mode === 'stretch') {
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
      return true;
    }
    // tile（默认）：先把单个切片画到离屏 canvas，再平铺
    const tile = document.createElement('canvas');
    tile.width = sw;
    tile.height = sh;
    tile.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    const pattern = ctx.createPattern(tile, 'repeat');
    ctx.fillStyle = pattern;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    return true;
  }

  /**
   * 渲染触发器与目标之间的关联线（虚线箭头）
   * @private
   */
  _renderTriggerLinks() {
    const editor = this.editor;
    const canvas = document.getElementById('editor-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const allObjects = [];
    for (const layer of editor.sceneData.layers) {
      if (!layer.visible) continue;
      for (const obj of (layer.objects || [])) {
        if (editor.layers.isObjectVisible(layer, obj)) allObjects.push(obj);
      }
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const s = editor.viewport.scale;
    const ox = editor.viewport.offsetX;
    const oy = editor.viewport.offsetY;

    for (const obj of allObjects) {
      if (obj.type !== 'trigger' || !obj.target) continue;
      const targets = allObjects.filter(candidate => candidate !== obj &&
        editor.interactionModule?.matchesLinkTarget?.(candidate, obj.target, obj.targetMode)
      );

      for (const target of targets) {
        let srcX = (obj.x + (obj.width || 0) / 2) * s + ox;
        let srcY = (obj.y + (obj.height || 0) / 2) * s + oy;
        let tgtX, tgtY;
        if (target.width !== undefined) {
          tgtX = (target.x + (target.width || 0) / 2) * s + ox;
          tgtY = (target.y + (target.height || 0) / 2) * s + oy;
        } else {
          tgtX = target.x * s + ox;
          tgtY = target.y * s + oy;
        }
        // 空间 trigger 通常与目标重叠；从触发框边缘起笔，仍能看到关联箭头。
        if (Math.hypot(tgtX - srcX, tgtY - srcY) < 4) {
          srcX = (obj.x + (obj.width || 0)) * s + ox;
        }

        ctx.beginPath();
        ctx.moveTo(srcX, srcY);
        ctx.lineTo(tgtX, tgtY);
        ctx.strokeStyle = 'rgba(224, 160, 32, 0.6)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        const angle = Math.atan2(tgtY - srcY, tgtX - srcX);
        const arrowLen = 10;
        ctx.beginPath();
        ctx.moveTo(tgtX, tgtY);
        ctx.lineTo(tgtX - arrowLen * Math.cos(angle - 0.4), tgtY - arrowLen * Math.sin(angle - 0.4));
        ctx.moveTo(tgtX, tgtY);
        ctx.lineTo(tgtX - arrowLen * Math.cos(angle + 0.4), tgtY - arrowLen * Math.sin(angle + 0.4));
        ctx.strokeStyle = 'rgba(224, 160, 32, 0.8)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * 渲染选中框
   * @private
   */
  _renderSelection() {
    const editor = this.editor;
    const overlay = document.getElementById('editor-overlay');
    if (!overlay) return;

    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (editor.selectedObjects.length === 0) return;

    ctx.save();
    ctx.translate(editor.viewport.offsetX, editor.viewport.offsetY);
    ctx.scale(editor.viewport.scale, editor.viewport.scale);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 / editor.viewport.scale;
    ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);

    const handleSize = 8 / editor.viewport.scale;

    for (const obj of editor.selectedObjects) {
      if (!editor.layers.isObjectVisibleFor(obj)) continue;
      let x, y, w, h;

      if (obj.type === 'decoration') {
        w = obj.width || 64;
        h = obj.height || 64;
        x = obj.x - w / 2 - 2;
        y = obj.y - h - 2;
        w += 4;
        h += 4;
        ctx.strokeRect(x, y, w, h);
      } else if (obj.type === 'rect' || obj.type === 'image' || obj.type === 'slice' || obj.type === 'fill' || obj.type === 'deco' || obj.type === 'ellipse' || obj.type === 'region' || obj.type === 'trigger') {
        x = obj.x - 2;
        y = obj.y - 2;
        w = (obj.width || 0) + 4;
        h = (obj.height || 0) + 4;
        ctx.strokeRect(x, y, w, h);
      } else if (obj.type === 'ref') {
        const visual = editor.assets.resolvePlacementVisual?.(obj);
        if (visual?.image && visual.bounds) {
          x = visual.bounds.x - 2;
          y = visual.bounds.y - 2;
          w = visual.bounds.width + 4;
          h = visual.bounds.height + 4;
          ctx.strokeRect(x, y, w, h);
        } else {
          ctx.beginPath();
          ctx.arc(obj.x, obj.y, 18, 0, Math.PI * 2);
          ctx.stroke();
        }
        const collision = obj.collision;
        // 巡逻路线编辑态下不画碰撞手柄：画布顶点操作统一路由到巡逻路径点
        const patrolEditing = editor.ui?._editingPatrolRoute === true && obj.kind === 'enemy';
        if (!patrolEditing && (collision?.mode === 'block' || collision?.mode === 'walkable')
          && collision.shapeType === 'polygon' && Array.isArray(collision.points) && collision.points.length >= 3) {
          const points = collision.points.map(point => [obj.x + point[0], obj.y + point[1]]);
          const color = collision.mode === 'walkable' ? '#37d8cf' : '#ff8a4c';
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(points[0][0], points[0][1]);
          for (let index = 1; index < points.length; index++) ctx.lineTo(points[index][0], points[index][1]);
          ctx.closePath();
          ctx.fillStyle = collision.mode === 'walkable' ? 'rgba(55,216,207,0.18)' : 'rgba(255,138,76,0.18)';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5 / editor.viewport.scale;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = color;
          for (const point of points) {
            ctx.fillRect(point[0] - handleSize / 2, point[1] - handleSize / 2, handleSize, handleSize);
            ctx.strokeRect(point[0] - handleSize / 2, point[1] - handleSize / 2, handleSize, handleSize);
          }
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 / editor.viewport.scale;
          ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);
        }
        // AI 行为预览（enemy ref）：警戒/追击/回家三圈虚线（读本处覆盖，未配置不画）
        const aiOv = obj.overrides?.ai;
        const vpScale = editor.viewport.scale;
        const rangeRing = (radius, color, dashScale) => {
          if (!(Number(radius) > 0)) return;
          ctx.beginPath();
          ctx.arc(obj.x, obj.y, radius, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2 / vpScale;
          ctx.setLineDash([dashScale / vpScale, dashScale / vpScale]);
          ctx.stroke();
        };
        rangeRing(aiOv?.detectionRange, 'rgba(255,213,79,0.75)', 4);
        rangeRing(aiOv?.pursuitRange, 'rgba(255,107,107,0.75)', 8);
        rangeRing(aiOv?.leashRange, 'rgba(168,168,168,0.6)', 2);
        // 半径拖拽手柄：每圈 45° 方向一个小方块，拖动改 overrides.ai 半径
        for (const [rangeKey, color] of [
          ['detectionRange', '#ffd54f'], ['pursuitRange', '#ff6b6b'], ['leashRange', '#a8a8a8']
        ]) {
          const r = Number(aiOv?.[rangeKey]);
          if (!(r > 0)) continue;
          const hx = obj.x + r * 0.7071;
          const hy = obj.y + r * 0.7071;
          ctx.fillStyle = color;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5 / vpScale;
          ctx.setLineDash([]);
          const hs = handleSize;
          ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
          ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
        }
        // 巡逻路线编辑态：开放折线 + 圆形路径点手柄（顶点相对锚点，与碰撞多边形同约定）
        if (editor.ui?._editingPatrolRoute === true && obj.kind === 'enemy'
          && obj.overrides?.ai?.patrol?.enabled === true && Array.isArray(aiOv.patrol.points)) {
          const world = aiOv.patrol.points
            .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
            .map(p => [obj.x + p[0], obj.y + p[1]]);
          if (world.length > 0) {
            ctx.beginPath();
            ctx.moveTo(world[0][0], world[0][1]);
            for (let index = 1; index < world.length; index++) ctx.lineTo(world[index][0], world[index][1]);
            ctx.strokeStyle = '#66ccff';
            ctx.lineWidth = 1.5 / vpScale;
            ctx.setLineDash([]);
            ctx.stroke();
            ctx.fillStyle = '#66ccff';
            for (const point of world) {
              ctx.beginPath();
              ctx.arc(point[0], point[1], handleSize * 0.7, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        }
        // 技能范围编辑态：虚线圆（技能 AOE 半径）+ 正五边形顶点手柄（拖顶点=改半径）
        if (Number.isInteger(editor.ui?._editingSkillRange) && obj.kind === 'enemy') {
          const interactionModule = editor.interactionModule;
          const skillPoints = interactionModule?.getSkillRangeWorldPoints?.(obj);
          if (Array.isArray(skillPoints) && skillPoints.length === 5) {
            const actions = obj.overrides?.ai?.attackActions;
            const action = Array.isArray(actions) ? actions[editor.ui._editingSkillRange] : null;
            const skillRadius = interactionModule?._skillRangeRadius?.(obj) || 150;
            // 虚线圆（半径与运行时 applyAOEDamage / telegraph 圈同源）
            ctx.beginPath();
            ctx.arc(obj.x, obj.y, skillRadius, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255,120,220,0.85)';
            ctx.lineWidth = 1.2 / vpScale;
            ctx.setLineDash([5 / vpScale, 5 / vpScale]);
            ctx.stroke();
            // 正五边形 + 顶点手柄
            ctx.beginPath();
            ctx.moveTo(skillPoints[0][0], skillPoints[0][1]);
            for (let index = 1; index < skillPoints.length; index++) ctx.lineTo(skillPoints[index][0], skillPoints[index][1]);
            ctx.closePath();
            ctx.fillStyle = 'rgba(255,120,220,0.10)';
            ctx.fill();
            ctx.strokeStyle = '#ff78dc';
            ctx.lineWidth = 1.5 / vpScale;
            ctx.setLineDash([]);
            ctx.stroke();
            ctx.fillStyle = '#ff78dc';
            ctx.strokeStyle = '#ffffff';
            for (const point of skillPoints) {
              ctx.fillRect(point[0] - handleSize / 2, point[1] - handleSize / 2, handleSize, handleSize);
              ctx.strokeRect(point[0] - handleSize / 2, point[1] - handleSize / 2, handleSize, handleSize);
            }
            // 技能名标注（圆心上方）
            if (action?.skillId) {
              ctx.fillStyle = '#ff78dc';
              ctx.font = `${12 / vpScale}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.fillText(`${action.skillId}（范围 ${skillRadius}）`, obj.x, obj.y - skillRadius - 8 / vpScale);
              ctx.textAlign = 'left';
            }
          }
        }
        continue;
      } else if (obj.type === 'spawn' || obj.type === 'portal' || obj.type === 'npc' || obj.type === 'anchor') {
        // 点状逻辑对象：圆形选中框，无缩放手柄
        ctx.beginPath();
        ctx.arc(obj.x, obj.y, 18, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      } else if (obj.type === 'circle') {
        ctx.beginPath();
        ctx.arc(obj.x, obj.y, obj.radius + 2, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      } else if (obj.type === 'shape') {
        const bb = ShapeRenderer.getBBox(obj);
        x = bb.x - 2; y = bb.y - 2; w = bb.w + 4; h = bb.h + 4;
        ctx.strokeRect(x, y, w, h);
        // 多边形/路径：显示可拖拽的顶点手柄，不显示缩放手柄
        if ((obj.shapeType === 'polygon' || obj.shapeType === 'path') && Array.isArray(obj.points)) {
          ctx.setLineDash([]);
          ctx.fillStyle = '#ffdd44';
          ctx.strokeStyle = '#4a90d9';
          ctx.lineWidth = 1.5 / editor.viewport.scale;
          const vs = handleSize;
          for (const p of obj.points) {
            ctx.fillRect(p[0] - vs / 2, p[1] - vs / 2, vs, vs);
            ctx.strokeRect(p[0] - vs / 2, p[1] - vs / 2, vs, vs);
          }
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 / editor.viewport.scale;
          ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);
          continue;
        }
        // rect/ellipse/circle 形状：继续走下方缩放手柄
      } else if ((obj.type === 'buffZone' || obj.type === 'effectZone') && Array.isArray(obj.points)) {
        // Buff/特效 多边形：显示顶点手柄（与 shape polygon 一致）
        // 先画包围盒
        let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
        for (const p of obj.points) {
          if (p[0] < bMinX) bMinX = p[0]; if (p[0] > bMaxX) bMaxX = p[0];
          if (p[1] < bMinY) bMinY = p[1]; if (p[1] > bMaxY) bMaxY = p[1];
        }
        ctx.strokeRect(bMinX - 2, bMinY - 2, bMaxX - bMinX + 4, bMaxY - bMinY + 4);
        // 顶点手柄
        ctx.setLineDash([]);
        ctx.fillStyle = '#cc88ff';
        ctx.strokeStyle = '#8040c0';
        ctx.lineWidth = 1.5 / editor.viewport.scale;
        const vs = handleSize;
        for (const p of obj.points) {
          ctx.fillRect(p[0] - vs / 2, p[1] - vs / 2, vs, vs);
          ctx.strokeRect(p[0] - vs / 2, p[1] - vs / 2, vs, vs);
        }
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 / editor.viewport.scale;
        ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);
        continue;
      } else if (obj.type === 'buffZone' && (obj.shapeType === 'rect' || obj.shapeType === 'ellipse')) {
        // Buff 四边形/椭圆：包围盒选中框 + 缩放手柄
        x = obj.x - 2;
        y = obj.y - 2;
        w = (obj.width || 0) + 4;
        h = (obj.height || 0) + 4;
        ctx.strokeRect(x, y, w, h);
      } else {
        continue;
      }

      // 绘制右下角缩放手柄
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#4a90d9';
      ctx.lineWidth = 1.5 / editor.viewport.scale;
      const hx = x + w - handleSize / 2;
      const hy = y + h - handleSize / 2;
      ctx.fillRect(hx, hy, handleSize, handleSize);
      ctx.strokeRect(hx, hy, handleSize, handleSize);

      // 恢复虚线样式
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 / editor.viewport.scale;
      ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);

      // 可攀爬叠加：三区多边形（进入/攀爬/离开）各配色绘制；激活区显示可拖拽顶点手柄。
      // 未生成区域时回落：攀爬区域矩形（climbBounds 或本体范围）+ 出口点与半径圈。
      if (obj.semanticRole === 'climbSurface' || obj.climbable === true) {
        const zones = obj.climbZones || null;
        if (zones) {
          const activeKey = editor.ui?._activeClimbZone || 'climb';
          const zoneStyles = [
            ['enter', '#ff9f43', 'rgba(255,159,67,0.20)'],
            ['climb', '#5adc96', 'rgba(90,220,150,0.20)'],
            ['exit', '#64b5ff', 'rgba(100,181,255,0.20)']
          ];
          for (const [key, stroke, fill] of zoneStyles) {
            const points = zones[key];
            if (!Array.isArray(points) || points.length < 3) continue;
            const world = points
              .filter(point => Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
              .map(point => [obj.x + Number(point[0]), obj.y + Number(point[1])]);
            if (world.length < 3) continue;
            ctx.setLineDash(key === activeKey ? [] : [4 / editor.viewport.scale, 3 / editor.viewport.scale]);
            ctx.beginPath();
            ctx.moveTo(world[0][0], world[0][1]);
            for (let index = 1; index < world.length; index++) ctx.lineTo(world[index][0], world[index][1]);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.strokeStyle = stroke;
            ctx.lineWidth = (key === activeKey ? 2 : 1.2) / editor.viewport.scale;
            ctx.stroke();
            if (key === activeKey) {
              // 激活区顶点手柄（与 ref 碰撞多边形手柄一致）
              ctx.fillStyle = '#ffffff';
              const vs = 8 / editor.viewport.scale;
              for (const [px, py] of world) {
                ctx.fillRect(px - vs / 2, py - vs / 2, vs, vs);
                ctx.strokeRect(px - vs / 2, py - vs / 2, vs, vs);
              }
            }
          }
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 / editor.viewport.scale;
          ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);
        } else {
          const bounds = obj.climbBounds || {};
          const bx = Number.isFinite(Number(bounds.x)) ? Number(bounds.x) : obj.x;
          const by = Number.isFinite(Number(bounds.y)) ? Number(bounds.y) : obj.y;
          const bw = Number.isFinite(Number(bounds.width)) ? Number(bounds.width) : (obj.width || 0);
          const bh = Number.isFinite(Number(bounds.height)) ? Number(bounds.height) : (obj.height || 0);
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(90, 220, 150, 0.22)';
          ctx.strokeStyle = '#5adc96';
          ctx.lineWidth = 1.5 / editor.viewport.scale;
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeRect(bx, by, bw, bh);
          const exit = obj.climbExit || obj.climbTarget || null;
          const ex = Number(exit?.x);
          const ey = Number(exit?.y);
          if (Number.isFinite(ex) && Number.isFinite(ey)) {
            const exitRadius = Math.max(0, Number(obj.climbExitRadius) || 18);
            ctx.strokeStyle = '#ffd166';
            ctx.beginPath();
            ctx.arc(ex, ey, exitRadius, 0, Math.PI * 2);
            ctx.stroke();
            ctx.fillStyle = '#ffd166';
            ctx.beginPath();
            ctx.arc(ex, ey, 3 / editor.viewport.scale, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 / editor.viewport.scale;
          ctx.setLineDash([6 / editor.viewport.scale, 4 / editor.viewport.scale]);
        }
      }
    }

    ctx.restore();
  }
}
