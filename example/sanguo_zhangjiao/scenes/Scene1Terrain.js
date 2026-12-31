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

import { Logger } from '../../../src/core/Logger.js';
import { ShapeRenderer } from '../../../src/rendering/ShapeRenderer.js';
import { ShadowRenderer } from '../../../src/rendering/ShadowRenderer.js';
import { ZoneFXRenderer } from '../../../src/rendering/fx/ZoneFXRenderer.js';
import { SwayFXRenderer, SwayFXPresets } from '../../../src/rendering/fx/SwayFX.js';
import { SceneObjectProjector } from '../../../src/core/scene/SceneObjectProjector.js';
import { AtlasRegistry } from '../../../src/core/scene/AtlasRegistry.js';

/** 树影只跟随全局方向光：点光源不参与（物理简化兼性能边界），复用同一空数组避免逐帧分配。 */
const TREE_SHADOW_NO_POINT_LIGHTS = Object.freeze([]);

/** 分段弯曲每帧名额上限（M3 SwayFX 设计：限视口最近 15 棵，超额回退整株降级）。 */
const SWAY_SEGMENT_LIMIT = 15;

/**
 * Scene1Terrain - 第一幕盆地地形系统
 * 
 * 提供：
 * - 草地底层平铺（盆地内）
 * - 水池、溪水
 * - 高地/悬崖图层（围成盆地，南侧留入口）
 * - 树木、灌木、石头等装饰物（参与 Y 排序）
 * - 悬崖/水池的不可通行区域碰撞检测
 * 
 * 资源：
 * - assets/images/scene1/terrain_grass_water.png  256x256 (4x4 个 64px 小块)
 * - assets/images/scene1/cliff_grass.png          384x288 LPC 悬崖图集
 * - assets/images/scene1/tree_willow.png          128x128
 * - assets/images/scene1/tree_oak.png             128x128
 * - assets/images/scene1/tree_pine.png            128x128
 * - assets/images/scene1/tree_dead.png            128x97
 * - assets/images/scene1/bush_1.png               64x64
 * - assets/images/scene1/bush_2.png               64x64
 * - assets/images/scene1/grass_tuft.png           64x64
 */

export class Scene1Terrain {
  /**
   * @param {Object} config
   * @param {number} config.centerX - 盆地中心 X（与火堆同 X，350）
   * @param {number} config.centerY - 盆地中心 Y（与火堆同 Y，250）
   * @param {number} config.width   - 盆地宽度（约一屏，1280）
   * @param {number} config.height  - 盆地高度（约一屏，720）
   * @param {{x:number,y:number}} [config.worldOffset] - chunk 在世界中的偏移量
   */
  constructor(config = {}) {
    const sceneData = config.sceneData;
    const editorSceneId = config.editorSceneId || sceneData?.id;
    if (!editorSceneId || !sceneData || !Array.isArray(sceneData.layers)) {
      throw new TypeError('Scene1Terrain requires canonical editorSceneId and sceneData.layers');
    }

    // 世界偏移量（大地图 chunk 原点）
    this.worldOffset = config.worldOffset || { x: 0, y: 0 };
    this._sceneObjectProjector = config.projector || new SceneObjectProjector();
    this.resolveImageAsset = typeof config.resolveImageAsset === 'function'
      ? config.resolveImageAsset
      : () => null;
    this.getLoadedImage = typeof config.getLoadedImage === 'function'
      ? config.getLoadedImage
      : () => null;
    this._sharedAtlases = Array.isArray(config.sharedAtlases) ? config.sharedAtlases : [];
    this._atlasRegistry = new AtlasRegistry(this._sharedAtlases, sceneData.atlases || []);
    this._cacheLifecycleToken = 0;
    this._staticCacheRevision = 0;
    this._staticCachePrepared = false;
    this._released = false;
    this._belowDecoCache = null;
    this._belowDecoCacheX = 0;
    this._belowDecoCacheY = 0;
    // 地形椭圆整层离屏（含 edgeFade）：仅在合并缓存尚未就绪时兜底使用。
    // 绝不能让 edgeFade 的 destination-out 直接作用在主画布上——那会擦掉已画好的
    // 世界内容，在 alpha:false 画布上表现为椭圆边缘一圈黑带。
    this._ellipseLayerCache = null;
    // 合并/背景缓存需要「原地重建」：旧缓存继续服务渲染，新缓存建好后整体替换，
    // 避免重建窗口内退回直接绘制路径。
    this._terrainCacheForceRebuild = false;
    // shape 层无法烘焙（包围盒超限等）时置 true：渲染侧改为每帧独立绘制，
    // 避免「未烘焙 → 触发重建 → 仍失败」的每帧重建死循环。
    this._groundShapesBakeFailed = false;
    // 树木贴地阴影：直接按树逐个绘制（无离屏缓存），
    // 复用的树影光照运行时（树影只跟全局方向光，不响应点光源）
    this._treeShadowRenderer = new ShadowRenderer();
    this._treeShadowLighting = {
      directionX: -0.6, directionY: -0.8, elevation: 0.45, strength: 0.9,
      pointLights: TREE_SHADOW_NO_POINT_LIGHTS
    };
    // 物体摆动特效（M3 SwayFX）：树/草随风轻摆；风态由渲染管线每帧经
    // collectDecorations 第 4 参下发（WeatherSystem.getWindState），编辑器与游戏共用实现
    this._swayRenderer = new SwayFXRenderer();
    this._swayWind = null;
    /** 每帧分段弯曲 allowance：视口内 segment 摆动装饰按距离取最近 15 棵（null=全放行） */
    this._swaySegmentAllowed = null;
    this._swaySegmentCandidates = [];
    this._swaySegmentCandidatePool = [];

    // 盆地中心 = 火堆位置
    this.centerX = config.centerX ?? 350;
    this.centerY = config.centerY ?? 250;

    // 盆地（草地区域）尺寸：约一屏
    this.basinWidth = config.width ?? 1280;
    this.basinHeight = config.height ?? 720;

    // 盆地世界坐标边界（草地内圈，用于渲染草地铺面的范围）
    this.basinLeft   = this.centerX - this.basinWidth  / 2;
    this.basinRight  = this.centerX + this.basinWidth  / 2;
    this.basinTop    = this.centerY - this.basinHeight / 2;
    this.basinBottom = this.centerY + this.basinHeight / 2;

    // === 椭圆盆地（2.5D 视角压扁）===
    this.basinRadius = config.radius ?? 640;          // 基础半径（X 方向）
    this.basinAspectY = config.aspectY ?? 0.65;       // Y 压缩比
    this.basinRadiusX = this.basinRadius;
    this.basinRadiusY = this.basinRadius * this.basinAspectY;
    // 入口角度区间：南向（+Y 方向）±9° 留缺口（窄入口）
    this.entranceAngleHalfWidth = Math.PI * 9 / 180;
    // 内圈（玩家可走范围比树圈略小）
    this.basinInnerScale = 0.94;
    this.basinInnerRadiusX = this.basinRadiusX * this.basinInnerScale;
    this.basinInnerRadiusY = this.basinRadiusY * this.basinInnerScale;

    // 兼容字段
    this.basinInnerRadius = this.basinInnerRadiusX;
    this.cliffThickness = 0;
    this.entranceWidth = 0;
    this.entranceCenterX = this.centerX;

    // === 资源与共享图集投影 ===
    this.images = {
      mountain: null,
      terrain: null
    };
    this.loaded = {
      mountain: false,
      terrain: false
    };
    this.terrainTile = 64;

    // 水/沙为独立备用图块；mountain_landscape 的 9 个切片只从共享 registry 派生。
    this.tileWater = { sx: 0, sy: 0, sw: 32, sh: 32 };
    this.tileSand = { sx: 0, sy: 64, sw: 32, sh: 32 };

    const sharedMountainAtlas = this._atlasRegistry.getAtlas('mountain_landscape');
    if (!sharedMountainAtlas?.slices) {
      throw new TypeError('Scene1Terrain requires shared atlas: mountain_landscape');
    }
    const sharedGrassTile = sharedMountainAtlas.slices.grassTile;
    if (!sharedGrassTile) {
      throw new TypeError('Scene1Terrain requires shared slice: mountain_landscape/grassTile');
    }
    this.decoSprites = Object.fromEntries(
      Object.entries(sharedMountainAtlas.slices).map(([sliceKey, slice]) => [
        sliceKey,
        { scale: 1.0, ...slice }
      ])
    );
    this.grassTile = {
      sx: sharedGrassTile.sx,
      sy: sharedGrassTile.sy,
      sw: sharedGrassTile.sw,
      sh: sharedGrassTile.sh
    };

    const mountainAssetId = sharedMountainAtlas.assetId || sharedMountainAtlas.id;
    const mountainImage = this.getLoadedImage(mountainAssetId);
    if (mountainImage) {
      this.images.mountain = mountainImage;
      this.loaded.mountain = true;
    }
    // 树木分类
    this.outerTreeKeys = ['tree1', 'tree2', 'tree3'];   // 外围森林（含 tree1）
    this.innerTreeKeys = ['tree2', 'tree3'];            // 盆地内（不含 tree1）
    // 灌木丛（盆地内随机分布）
    this.bushKeys = ['bush2', 'bush3', 'bush4'];
    // 草地装饰（用在树圈内外缘）
    this.grassKeys = ['grass1'];

    // OGAtilesetsremixed.png 960x960，32px 网格 30x30
    // 用作悬崖图集（这个是顶视角悬崖/岩石的混合素材）
    // 颜色 [75,105,47] = 深绿草地，[224,174,84] = 沙土路
    // 我们直接用 9-slice 拼装，但实际素材风格不一定整齐，按经验取
    this.cliffTile = 32;
    // 悬崖的"石头墙体"片段 —— 用 OGA 内深棕岩石纹（如果存在）；
    // 否则退化为色块。这里先用一个保守方案：
    //   topMid/midMid/bottomMid 等都用同一个深棕岩石格
    //   左右上下角用对应方向的格子
    // 由于不能保证 OGA 准确布局，最终用程序绘制岩石纹路（fallback 升级版）
    this.cliffSlice = {
      topLeft:     { sx: 0,       sy: 0,         sw: 32, sh: 32 },
      topMid:      { sx: 32,      sy: 0,         sw: 32, sh: 32 },
      topRight:    { sx: 32 * 2,  sy: 0,         sw: 32, sh: 32 },
      midLeft:     { sx: 0,       sy: 32,        sw: 32, sh: 32 },
      midMid:      { sx: 32,      sy: 32,        sw: 32, sh: 32 },
      midRight:    { sx: 32 * 2,  sy: 32,        sw: 32, sh: 32 },
      bottomLeft:  { sx: 0,       sy: 32 * 2,    sw: 32, sh: 32 },
      bottomMid:   { sx: 32,      sy: 32 * 2,    sw: 32, sh: 32 },
      bottomRight: { sx: 32 * 2,  sy: 32 * 2,    sw: 32, sh: 32 }
    };

    // === 装饰物列表（每项一个对象，参与 Y-sort） ===
    this.decorations = [];
    // 水体（水池/溪水），用于碰撞与底层渲染
    this.waterPatches = [];

    // 离屏 canvas（草地铺面缓存，避免每帧重绘）
    this._grassCanvas = null;
    // 离屏 canvas（悬崖+装饰组成的高地遮罩，仅缓存悬崖底纹本身）
    this._cliffCanvas = null;

    // 地形椭圆数据（数据驱动草地渲染，来自编辑器椭圆对象或 terrain 默认）
    // { cx, cy, rx, ry, fillMode, fill, opacity, edgeFade, imageMode, sliceMode, imageSrc, _img, _slice }
    this._terrainEllipse = null;

    // 编辑器中标记 collide 的 shape（多边形/矩形/椭圆碰撞区）
    this._collisionShapes = [];

    // 大地图派生底色信息（宿主注入；sceneData.worldMapBase.visible 控制显隐，缺省显示）
    this._worldMapBaseInfo = config.worldMapBase || null;
    this._worldMapBase = null;

    // 编辑器中标记 jumpBlock 的独立 shape（仅拦跳跃不拦行走；通常与 collide 同用时随 _collisionShapes 走）
    this._jumpBlockShapes = [];

    // 编辑器中的可渲染 shape（多边形/矩形/圆等，非地形椭圆），用 ShapeRenderer 绘制
    this._editorShapes = [];
    // 带视觉特效声明的 shape（shape.fx = {preset, params}）：动态渲染层，
    // 不进静态烘焙缓存（水面等效果是逐帧动画），由 ZoneFXRenderer 按视口渲染
    this._fxShapes = [];
    // 区域特效渲染器：注入贴图解析（水面/浪花贴图按 manifest assetId 懒加载）
    this._zoneFX = new ZoneFXRenderer({ getImage: (id) => this.getLoadedImage(id) });
    this._shapeImages = new Map();  // shape 图片填充的图片缓存（key=imageSrc）
    // 普通 image 固定在地面层；显式 depthSort 的 image 与实体共用 Y-sort 队列。
    this._editorBackgroundImages = [];
    this._depthSortedImages = [];

    this._buildWaterPatches();
    this._buildDecorations();
    // Terrain 只消费世界会话已经加载并验证的 canonical 数据，不自行读取文件或缓存。
    this._editorSceneId = editorSceneId;
    Logger.log('[Scene1Terrain][Collision] 开始应用 canonical 场景数据', {
      sceneId: editorSceneId,
      worldOffset: { ...this.worldOffset },
      initialCollisionShapes: this._collisionShapes.length,
      source: 'world-load-session'
    });
    this._applySceneData(sceneData);
    Logger.log('[Scene1Terrain][Collision] 已应用 canonical 场景数据', {
      sceneId: editorSceneId,
      layerCount: sceneData.layers.length,
      collisionShapeCount: this._collisionShapes.length,
      worldOffset: { ...this.worldOffset },
      collisionShapes: this._collisionShapes.map(shape => ({
        id: shape.id || null,
        shapeType: shape.shapeType,
        points: shape.points?.length || 0,
        x: shape.x,
        y: shape.y
      }))
    });
  }

  /**
   * 应用世界会话已加载并验证的 canonical 场景数据。
   * @param {Object} scene - canonical 场景对象
   * @private
   */
  _applySceneData(scene) {
    if (!scene) return;

    // 大地图底色图层：显隐随场景数据刷新（sceneData.worldMapBase.visible，缺省显示）；
    // 底图来源（src/row/col）由宿主注入，未注入（region 无 backgroundImage）即无此层。
    const baseInfo = this._worldMapBaseInfo;
    if (baseInfo?.src) {
      const visible = scene.worldMapBase?.visible !== false;
      const changed = !this._worldMapBase
        || this._worldMapBase.src !== baseInfo.src
        || this._worldMapBase.row !== baseInfo.row
        || this._worldMapBase.col !== baseInfo.col;
      if (changed) {
        this._worldMapBase = {
          src: baseInfo.src,
          tile: baseInfo.tile === true,
          row: Number(baseInfo.row) || 0,
          col: Number(baseInfo.col) || 0,
          rows: Number(baseInfo.rows) || 1,
          cols: Number(baseInfo.cols) || 1,
          spanRows: Math.max(1, Number(baseInfo.spanRows) || 1),
          spanCols: Math.max(1, Number(baseInfo.spanCols) || 1),
          bounds: baseInfo.bounds || null,
          visible,
          _img: null,
          _loaded: false
        };
        this._loadWorldMapBaseImage();
      } else if (this._worldMapBase.visible !== visible) {
        this._worldMapBase.visible = visible;
      }
    } else {
      this._worldMapBase = null;
    }

    // 读取场景背景色
    if (scene.backgroundColor) {
      this.sceneBackgroundColor = scene.backgroundColor;
    }

    // 保存场景原始数据引用（供外部系统如小地图使用）
    this._sceneDataRaw = scene;

    // 打印 canonical 碰撞 shape 原始局部坐标，诊断是否在投影前被错误提前偏移。
    if (Array.isArray(scene.layers)) {
      for (const layer of scene.layers) {
        if (!layer || !Array.isArray(layer.objects)) continue;
        for (const obj of layer.objects) {
          if (obj && obj.type === 'shape' && obj.collide && obj.points) {
            Logger.log('[Scene1Terrain] _applySceneData 收到碰撞 shape 原始坐标', {
              sceneId: this._editorSceneId,
              shapeId: obj.id,
              worldOffset: { ...this.worldOffset },
              firstPoint: obj.points[0],
              alreadyApplied: !!this._worldOffsetApplied
            });
            break; // 只打印第一个就够了
          }
        }
      }
    }

    // 共享 atlas 是切片坐标与碰撞属性的唯一事实源；场景正文不得覆盖它。

    // 2. 从图层中收集装饰物
    const decorations = [];

    // layer_deco 中的对象：
    //   - type:'deco'：新版统一装饰物 {decoKey, x, y, width, height}（左上角锚点）
    //   - type:'slice' + decoKey：切片型装饰物 {decoKey, x, y, width, height}（左上角锚点）
    // 统计编辑器中定义的装饰物总数（含隐藏图层），用于区分
    // “编辑器有装饰数据但被隐藏” 与 “根本没有编辑器装饰数据”
    let totalDecoDefined = 0;
    if (Array.isArray(scene.layers)) {
      for (const layer of scene.layers) {
        if (!layer || !Array.isArray(layer.objects)) continue;
        const layerHidden = layer.visible === false;
        for (const obj of layer.objects) {
          if (!obj) continue;
          
          let key = null;
          let source = null; // 任意共享图集切片（atlasId+sliceKey）：{ atlasId, sx, sy, sw, sh, collide }
          if (obj.type === 'deco') {
            key = obj.decoKey || obj.name;
          } else if (obj.type === 'slice') {
            key = obj.decoKey || obj.sliceKey;
            // 非 mountain 图集的共享切片：从共享 catalog registry 解析源矩形，
            // 不要求 decoSprites 预登记（decoSprites 仅由 mountain_landscape 构建）
            if ((!key || !this.decoSprites[key]) && obj.atlasId && obj.sliceKey) {
              const slice = this._atlasRegistry.getSlice(obj.atlasId, obj.sliceKey);
              if (slice) {
                source = {
                  atlasId: obj.atlasId,
                  sx: slice.sx, sy: slice.sy, sw: slice.sw, sh: slice.sh,
                  collide: slice.collide === true,
                  colliderRadiusX: slice.colliderRadiusX,
                  colliderRadiusY: slice.colliderRadiusY
                };
              }
            }
          } else {
            continue;
          }

          const sprite = source || this.decoSprites[key];
          if (!sprite) continue;
          totalDecoDefined++;
          // 图层隐藏时（编辑器中设为不可见）不加入渲染列表
          if (layerHidden) continue;
          const w = obj.width || sprite.sw;
          const h = obj.height || sprite.sh;
          const anchor = this._sceneObjectProjector.project({
            x: obj.x + w / 2,
            y: obj.y + h
          }, this.worldOffset);
          decorations.push({
            x: Math.round(anchor.x),
            y: Math.round(anchor.y),
            key,
            w, h,
            scale: w / sprite.sw,
            ...(source ? { source } : {}),
            // 摆动声明（M3 SwayFX）：随对象透传；相位键用对象 id（缺省回退 key+坐标）
            ...(obj.sway?.preset
              ? { sway: obj.sway, phaseKey: obj.id || `${key}:${obj.x}:${obj.y}` }
              : {})
          });
        }
      }
    }

    // 场景来自编辑器（有 layers 数据）时，一律以编辑器装饰数据为准：
    //   - 有装饰（含全部隐藏）→ 用编辑器数据
    //   - 装饰层为空 → 清空程序化默认树木（编辑器没放就是没有，不该出现森林）
    // 只有「完全没有编辑器 layers 数据」的场景才保留程序化生成的默认装饰物。
    if (Array.isArray(scene.layers) && scene.layers.length > 0) {
      this.decorations = decorations;
      this._treeColliders = null; // 重置碰撞缓存，下次按新装饰物重建
      // 标记：使用编辑器保存的顺序（深度），不再 Y-sort
      this._useEditorOrder = true;
      Logger.log('Scene1Terrain: 已应用编辑器场景数据，装饰物数量 =', decorations.length, '（定义总数 =', totalDecoDefined, '）');
    }
    
    // 3. 读取图层中的图片对象：普通 image/fill 留在地面层，显式 depthSort 的 image 进入实体 Y-sort。
    // 同时读取 type:'ellipse' 对象更新盆地椭圆参数
    this._editorBackgroundImages = [];
    this._depthSortedImages = [];
    this._bgImageCache = null;
    // 摆动声明改变装饰物的烘焙归属（有 sway 的装饰物退出烘焙缓存改走动态队列），同步失效
    this._groundDecoCache = null;
    this._collisionShapes = [];
    this._walkableShapes = [];  // walkable 可落脚区域：内部即使有碰撞区也不阻塞
    this._jumpBlockShapes = []; // jumpBlock 可阻挡跳跃：滞空碰到直接撞墙弹回
    this._climbableShapes = []; // climbable 可攀爬区域：跳入受控攀爬、跳跃随时脱离
    this._editorShapes = [];
    this._fxShapes = [];  // 带视觉特效声明的 shape（与 collide/walkable 可同用，互不影响）
    this._atlasRegistry.setSources(this._sharedAtlases, scene.atlases || []);
    let foundEllipse = false;
    if (Array.isArray(scene.layers)) {
      for (const layer of scene.layers) {
        if (!layer || !Array.isArray(layer.objects)) continue;
        const layerHidden = layer.visible === false;
        for (const obj of layer.objects) {
          if (!obj) continue;
          const projectedObj = this._sceneObjectProjector.project(obj, this.worldOffset);
          // 视觉特效 shape（shape.fx）：收集进动态渲染层；可与 collide/walkable 同用
          if (obj.type === 'shape' && obj.fx?.preset) {
            this._fxShapes.push(projectedObj);
          }
          // walkable 优先于 collide；climbable 与两者互斥，作为独立攀爬目标提供给 ClimbSystem。
          if (obj.type === 'shape' && obj.walkable) {
            this._walkableShapes.push(projectedObj);
          } else if (obj.type === 'shape' && obj.collide) {
            this._collisionShapes.push(projectedObj);
          } else if (obj.type === 'shape' && obj.climbable) {
            this._climbableShapes.push(projectedObj);
          }
          // jumpBlock 可阻挡跳跃：与 collide/walkable 同用时标记随投影对象进入对应数组，
          // 由探针直接读取 shape.jumpBlock；独立存在（不拦行走、只拦跳跃）时单独收集。
          if (obj.type === 'shape' && obj.jumpBlock && !obj.collide && !obj.walkable) {
            this._jumpBlockShapes.push(projectedObj);
          }
          // 非 shape 物件（藤蔓/树/石头等贴图或放置物）勾选「可攀爬」同样成为攀爬面。
          // 保留原锚点：三区多边形 climbZones 的顶点相对物件锚点存储，不能移动锚点。
          if (!layerHidden && obj.climbable === true && obj.type !== 'shape') {
            this._climbableShapes.push({
              ...projectedObj,
              width: Number(projectedObj.width) || 0,
              height: Number(projectedObj.height) || 0
            });
          }
          // 图层隐藏时跳过视觉渲染相关的收集
          // 碰撞/可落脚/可攀爬 shape 也不重复放入 _editorShapes（避免 worldOffset 双重偏移）
          if (layerHidden || (obj.type === 'shape' && (obj.collide || obj.walkable || obj.climbable))) continue;
          const _isEllipse = obj.type === 'ellipse' ||
                             (obj.type === 'shape' && obj.shapeType === 'ellipse');
          // 第一个椭圆作为地形椭圆；其余 shape（多边形/矩形/圆/额外椭圆）作为可渲染 shape
          if (_isEllipse && !foundEllipse) {
            // 从椭圆对象更新盆地参数
            foundEllipse = true;
            const cx = obj.x + obj.width / 2;
            const cy = obj.y + obj.height / 2;
            const rx = obj.width / 2;
            const ry = obj.height / 2;
            this.centerX = cx;
            this.centerY = cy + 32; // 编辑器中 centerY 偏移了 -32
            this.basinRadiusX = rx - 20;
            this.basinRadiusY = ry - 20;
            this.basinRadius = this.basinRadiusX;
            this.basinAspectY = this.basinRadiusY / this.basinRadiusX;
            this.basinInnerRadiusX = this.basinRadiusX * this.basinInnerScale;
            this.basinInnerRadiusY = this.basinRadiusY * this.basinInnerScale;
            this.basinInnerRadius = this.basinInnerRadiusX;
            // 构建数据驱动的地形椭圆（填充图片/切片/纯色 + 边缘淡化）
            this._terrainEllipse = this._buildTerrainEllipseFromObject(obj, cx, cy, rx, ry);
            this._grassCanvas = null;          // 重建草地缓存
            this._ellipseLayerCache = null;    // 椭圆数据变了，离屏层失效
            this._combinedGroundCache = null;  // 重建合并缓存
            Logger.log('Scene1Terrain: 应用编辑器椭圆', { cx, cy, rx, ry, fillMode: this._terrainEllipse.fillMode });
          } else if (obj.type === 'shape' && !obj.fx) {
            // 其它 shape 使用与碰撞相同的世界投影结果。
            // 带 fx 的 shape 不进静态烘焙集合：它是逐帧动画，走 _fxShapes 动态层
            this._editorShapes.push(projectedObj);
          } else if (obj.type === 'image' && obj.imageId) {
            // 运行时图片只认 Manifest 的稳定 ID；场景本地 src 仅为未迁移编辑器数据的兼容后备。
            const sceneAsset = scene.imageAssets && scene.imageAssets[obj.imageId];
            const manifestAsset = this.resolveImageAsset(obj.imageId);
            const manifestSrc = manifestAsset?.url || null;
            let src = manifestSrc || sceneAsset?.src || null;
            if (src) {
              // 仅旧场景后备路径需从编辑器相对地址归一化，Manifest URL 已可直接加载。
              if (!manifestSrc && sceneAsset?.src) {
                const assetsIdx = src.indexOf('assets/');
                if (assetsIdx !== -1) src = src.substring(assetsIdx);
              }
              const imageEntry = {
                id: obj.id || null,
                imageId: obj.imageId,
                src,
                x: projectedObj.x,
                y: projectedObj.y,
                width: obj.width,
                height: obj.height,
                rotation: Number.isFinite(obj.rotation) ? obj.rotation : 0,
                opacity: obj.opacity,
                layerId: layer.id,
                sortY: Number.isFinite(projectedObj.sortY)
                  ? projectedObj.sortY
                  : projectedObj.y + projectedObj.height,
                // 编辑器「初始隐藏」对象（如过夜后才铺开的被窝）：仍收集进队列数据，
                // 但渲染跳过；剧情可通过 setDecorationVisible 在运行时显示。
                hidden: obj.editor?.visible === false,
                _img: null,
                _loaded: false
              };
              if (obj.depthSort === true || obj.ySort === true) {
                this._depthSortedImages.push(imageEntry);
              } else {
                this._editorBackgroundImages.push(imageEntry);
              }
            }
          } else if (obj.type === 'fill' && obj.fillMode === 'image' && obj.imageSrc) {
            this._editorBackgroundImages.push({
              src: obj.imageSrc,
              x: projectedObj.x || 0,
              y: projectedObj.y || 0,
              width: obj.width || this.basinWidth,
              height: obj.height || this.basinHeight,
              imageMode: obj.imageMode || 'stretch',
              opacity: obj.opacity,
              layerId: layer.id,
              _img: null,
              _loaded: false
            });
          }
        }
      }
      // 同一加载链处理地面图片与深度图片；优先复用九宫格 prepare 已加载的 AssetManager 图片。
      for (const sceneImage of [...this._editorBackgroundImages, ...this._depthSortedImages]) {
        const loadedImage = sceneImage.imageId ? this.getLoadedImage(sceneImage.imageId) : null;
        if (loadedImage) {
          sceneImage._img = loadedImage;
          sceneImage._loaded = true;
          continue;
        }
        if (sceneImage.imageId) {
          console.warn(`Scene1Terrain: 九宫格 prepare 后仍缺少稳定图片 ${sceneImage.imageId}`);
          continue;
        }
        const img = new Image();
        const lifecycleToken = this._cacheLifecycleToken;
        img.onload = () => {
          if (this._released || lifecycleToken !== this._cacheLifecycleToken) return;
          sceneImage._img = img;
          sceneImage._loaded = true;
        };
        img.src = sceneImage.src;
      }

      // 预加载需要图片填充的可视 shape；walkable 与碰撞逻辑共享投影，不能再作坐标换算。
      for (const shapes of [this._editorShapes, this._walkableShapes]) {
        for (const sh of shapes) {
          if (sh.fillMode !== 'image' || !sh.imageSrc || this._shapeImages.has(sh.imageSrc)) continue;
          let src = sh.imageSrc;
          const idx = src.indexOf('assets/');
          if (idx !== -1) src = src.substring(idx);
          const img = new Image();
          img.onload = () => {
            this._combinedGroundCache = null;
            // shape 整层离屏缓存可能已在图片就绪前构建（兜底色块），必须失效重建
            this._editorShapesCacheCanvas = null;
          };
          img.src = src;
          this._shapeImages.set(sh.imageSrc, img);
        }
      }

      // 编辑器数据中若不存在地形椭圆，则不渲染草地/森林环带
      // （用户在场景编辑器里删除了椭圆）
      this._hasTerrainEllipse = foundEllipse;
      if (!foundEllipse) this._terrainEllipse = null;
      // 椭圆增删会改变地面外观，清除合并缓存强制重建
      this._ellipseLayerCache = null;
      this._combinedGroundCache = null;
      this._grassCanvas = null;
    }

    // === 应用 worldOffset：把所有解析出的坐标从场景局部坐标转为世界坐标 ===
    const ox = this.worldOffset.x;
    const oy = this.worldOffset.y;
    if ((ox !== 0 || oy !== 0) && !this._worldOffsetApplied) {
      this._worldOffsetApplied = true;
      // 盆地中心
      this.centerX += ox;
      this.centerY += oy;
      this.basinLeft += ox;
      this.basinRight += ox;
      this.basinTop += oy;
      this.basinBottom += oy;
      this.entranceCenterX = this.centerX;

      // 只有没有场景图层时，程序化默认装饰才在此转换；场景对象已由 projector 投影。
      if (!Array.isArray(scene.layers) || scene.layers.length === 0) {
        for (const d of this.decorations) {
          d.x += ox;
          d.y += oy;
        }
      }
      this._treeColliders = null;

      // 水池属于 terrain 参数派生数据，随 terrain 原点转换。
      for (const p of this.waterPatches) {
        p.x += ox;
        p.y += oy;
      }

      // image、碰撞、walkable 与普通 shape 均已由 SceneObjectProjector 恰好投影一次。

      // 地形椭圆
      if (this._terrainEllipse) {
        this._terrainEllipse.cx += ox;
        this._terrainEllipse.cy += oy;
      }

      this._combinedGroundCache = null;
      this._grassCanvas = null;
    }
  }

  /**
   * 从编辑器椭圆对象构建地形椭圆渲染数据
   * @private
   */
  _buildTerrainEllipseFromObject(obj, cx, cy, rx, ry) {
    const fillMode = obj.fillMode || 'color';

    // 解析切片坐标（slice 模式）
    let sliceRect = null;
    if (fillMode === 'slice') {
      if (obj.decoKey) {
        const atlas = this._atlasRegistry.findAtlasBySliceKey(obj.decoKey);
        const slice = atlas?.slices?.[obj.decoKey];
        if (slice) {
          sliceRect = {
            atlasId: atlas.id,
            sx: slice.sx,
            sy: slice.sy,
            sw: slice.sw,
            sh: slice.sh
          };
        }
      } else if (obj.atlasId && obj.sliceKey) {
        const slice = this._atlasRegistry.getSlice(obj.atlasId, obj.sliceKey);
        if (slice) {
          sliceRect = {
            atlasId: obj.atlasId,
            sx: slice.sx,
            sy: slice.sy,
            sw: slice.sw,
            sh: slice.sh
          };
        }
      }
    }

    // 加载图片（image 模式）
    let imgEl = null;
    let imgSrc = null;
    if (fillMode === 'image') {
      // 优先复用 Manifest/九宫格预载的稳定图片（imageId）——避免同一资源二次解码；
      // 未登记 Manifest 时回退 obj.imageSrc 直接按路径加载。
      const preloaded = obj.imageId ? this.getLoadedImage(obj.imageId) : null;
      if (preloaded && preloaded.complete !== false) {
        imgEl = preloaded;
        imgSrc = obj.imageSrc || preloaded.src || null;
      } else if (obj.imageSrc) {
        imgSrc = obj.imageSrc;
        const idx = imgSrc.indexOf('assets/');
        if (idx !== -1) imgSrc = imgSrc.substring(idx);
        imgEl = new Image();
        imgEl.src = imgSrc;
      }
    }

    return {
      cx, cy, rx, ry,
      fillMode,
      fill: obj.fill || obj.fillColor || '#3a5a2a',
      opacity: obj.opacity !== undefined ? obj.opacity : 1,
      edgeFade: Math.max(0, Math.min(1, obj.edgeFade || 0)),
      imageMode: obj.imageMode || 'cover',
      sliceMode: obj.sliceMode || 'tile',
      imageSrc: imgSrc,
      _img: imgEl,
      _slice: sliceRect
    };
  }

  /**
   * 确保存在地形椭圆渲染数据。
   * 若场景未提供椭圆对象（旧数据/未编辑），用 terrain 配置生成默认椭圆
   * （草地切片平铺 + 边缘淡化，替代旧的写死森林环带）。
   * @private
   */
  _ensureTerrainEllipseData() {
    if (this._terrainEllipse) return;
    if (this._hasTerrainEllipse === false) return; // 用户删除了椭圆
    // 用当前盆地参数 + 草地切片构建默认椭圆
    this._ellipseLayerCache = null;
    this._terrainEllipse = {
      cx: this.centerX,
      cy: this.centerY - 32,
      rx: this.basinRadiusX + 20,
      ry: this.basinRadiusY + 20,
      fillMode: 'slice',
      fill: '#3a5a2a',
      opacity: 1,
      edgeFade: 0.28,           // 边缘淡化，模拟原森林环带过渡
      imageMode: 'cover',
      sliceMode: 'tile',
      imageSrc: null,
      _img: null,
      _slice: {
        atlasId: 'mountain_landscape',
        sx: this.grassTile.sx,
        sy: this.grassTile.sy,
        sw: this.grassTile.sw,
        sh: this.grassTile.sh
      }
    };
  }

  /**
   * 构建装饰物清单（随机分布）
   * 在盆地内部稀疏放置树/灌木，在高地（悬崖外圈）密集放置树木
   * 每个装饰物：{ x, y, key, scale }
   *   - x,y 是底部锚点（脚下中心点，用于 Y-sort）
   *   - key 指向 decoSprites 里的切片（如 'tree1', 'bush2'）
   *   - scale 整体缩放
   * @private
   */
  _buildDecorations() {
    const cx = this.centerX;
    const cy = this.centerY;
    const w  = this.basinWidth;
    const h  = this.basinHeight;
    const fireRadius = 90; // 火堆周围保留空地

    // 简单确定性伪随机（场景每次表现一致）
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];

    // 外围树木选择：tree1 概率 25%，其余在 tree2/tree3 平分
    const pickOuterTree = () => {
      const r = rand();
      if (r < 0.25) return 'tree1';
      return r < 0.625 ? 'tree2' : 'tree3';
    };

    // 椭圆参数化：根据角度返回椭圆上点的 (x, y)，并按 radiusJitter 抖动半径
    // factor: 半径缩放因子（1.0 = 树圈本身，<1.0 = 内缘，>1.0 = 外缘）
    // radiusJitter: 半径抖动幅度（像素）
    const ellipsePoint = (angle, factor, radiusJitter) => {
      const jitter = (rand() - 0.5) * radiusJitter * 2;
      const rx = this.basinRadiusX * factor + jitter;
      const ry = this.basinRadiusY * factor + jitter * this.basinAspectY;
      return {
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry
      };
    };

    // ---- 1. 主树圈：3 排密集分布的树围满椭圆边缘（南向留入口）----
    const ringConfigs = [
      { count: 64, factor: 1.02, jitter: 18 },  // 中圈：紧贴椭圆轮廓
      { count: 56, factor: 0.94, jitter: 14 },  // 内圈：往里一点
      { count: 56, factor: 1.10, jitter: 16 },  // 外圈：往外一点
    ];
    for (const cfg of ringConfigs) {
      for (let i = 0; i < cfg.count; i++) {
        const baseAngle = (i / cfg.count) * Math.PI * 2 - Math.PI / 2
                        + (rand() - 0.5) * Math.PI * 6 / 180;
        const angDistFromSouth = Math.abs(this._normalizeAngle(baseAngle - Math.PI / 2));
        if (angDistFromSouth < this.entranceAngleHalfWidth) continue;
        const pt = ellipsePoint(baseAngle, cfg.factor, cfg.jitter);
        this.decorations.push({
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          key: pickOuterTree(),
          scale: 1.0
        });
      }
    }

    // ---- 1b. 草地下方空地补充树（椭圆下半圆外侧）----
    // 草地视觉上移 32 后，下边缘外露出空地，铺一排树盖住
    const bottomFillCount = 36;
    for (let i = 0; i < bottomFillCount; i++) {
      // 角度集中在下半圆（0..π），即东 → 南 → 西
      const baseAngle = (i / bottomFillCount) * Math.PI;
      const angDistFromSouth = Math.abs(this._normalizeAngle(baseAngle - Math.PI / 2));
      if (angDistFromSouth < this.entranceAngleHalfWidth) continue;
      const angle = baseAngle + (rand() - 0.5) * Math.PI * 4 / 180;
      // factor 1.14~1.24：在树圈外侧再延伸一段
      const factor = 1.14 + rand() * 0.10;
      const pt = ellipsePoint(angle, factor, 12);
      this.decorations.push({
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        key: pickOuterTree(),
        scale: 1.0
      });
    }

    // ---- 1c. 入口处草丛和灌木遮挡（视觉遮挡，不参与碰撞）----
    // 在南向入口扇形内放草丛/灌木，覆盖入口缺口的草地下边缘弧线
    // 这些都是 collide:false，不会挡住玩家进出
    // belowEntities=true: 渲染在所有实体下层，不会遮挡玩家
    const entranceDecoCount = 18;
    for (let i = 0; i < entranceDecoCount; i++) {
      const t01 = i / entranceDecoCount;
      const angle = Math.PI / 2 + (t01 - 0.5) * 2 * this.entranceAngleHalfWidth
                  + (rand() - 0.5) * Math.PI * 2 / 180;
      const factor = 1.0 + rand() * 0.18;
      const pt = ellipsePoint(angle, factor, 8);
      const r = rand();
      let key;
      if (r < 0.5)       key = 'grass1';
      else if (r < 0.75) key = 'bush2';
      else if (r < 0.9)  key = 'bush3';
      else               key = 'bush4';
      this.decorations.push({
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        key,
        scale: 1.0,
        belowEntities: true
      });
    }

    // ---- 4. 树圈附近少量草地（grass1）----
    const innerGrassCount = 10;
    for (let i = 0; i < innerGrassCount; i++) {
      const angle = rand() * Math.PI * 2;
      const factor = 0.84 + rand() * 0.08;
      const pt = ellipsePoint(angle, factor, 8);
      this.decorations.push({
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        key: 'grass1',
        scale: 1.0
      });
    }

    // ---- 4b. 树圈内缘点缀草丛 + 灌木 ----
    const edgeDecoCount = 10;
    for (let i = 0; i < edgeDecoCount; i++) {
      const baseAngle = (i / edgeDecoCount) * Math.PI * 2;
      const angDistFromSouth = Math.abs(this._normalizeAngle(baseAngle - Math.PI / 2));
      if (angDistFromSouth < this.entranceAngleHalfWidth - Math.PI * 2 / 180) continue;
      const angle = baseAngle + (rand() - 0.5) * Math.PI * 8 / 180;
      const factor = 0.86 + rand() * 0.16;
      const pt = ellipsePoint(angle, factor, 4);
      const r = rand();
      let key;
      if (r < 0.45)      key = 'grass1';
      else if (r < 0.7)  key = 'bush2';
      else if (r < 0.85) key = 'bush3';
      else               key = 'bush4';
      this.decorations.push({
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        key,
        scale: 1.0
      });
    }

    // ---- 4c. 椭圆上下边缘遮挡带：完整一整圈密集 grass1 ----
    // 底部锚点在椭圆外侧 1.04~1.10，96px 高的草丛向上延伸正好覆盖椭圆边缘
    // 上半圆和下半圆都覆盖，形成完整的森林底部带
    const edgeShieldCount = 56;
    for (let i = 0; i < edgeShieldCount; i++) {
      const baseAngle = (i / edgeShieldCount) * Math.PI * 2 - Math.PI / 2;
      const angDistFromSouth = Math.abs(this._normalizeAngle(baseAngle - Math.PI / 2));
      if (angDistFromSouth < this.entranceAngleHalfWidth + Math.PI * 2 / 180) continue;
      const angle = baseAngle + (rand() - 0.5) * Math.PI * 4 / 180;
      const factor = 1.02 + rand() * 0.08;
      const pt = ellipsePoint(angle, factor, 5);
      this.decorations.push({
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        key: 'grass1',
        scale: 1.0
      });
    }

    // ---- 5. 盆地内部：随机分布的树木（只用 tree2/tree3，3-5 棵）----
    const innerTrees = 3 + Math.floor(rand() * 3); // 3..5
    const innerTreePositions = [];
    for (let i = 0; i < innerTrees; i++) {
      let x, y, tries = 0, ok = false;
      do {
        // 椭圆内均匀采样
        const ang = rand() * Math.PI * 2;
        const u = Math.sqrt(rand());      // 抗中心聚集
        x = cx + Math.cos(ang) * u * (this.basinInnerRadiusX - 60);
        y = cy + Math.sin(ang) * u * (this.basinInnerRadiusY - 40);
        tries++;
        ok = !(
          Math.hypot(x - cx, y - cy) < fireRadius + 30 ||
          this._inEntranceCorridor(x, y) ||
          this._inAnyWaterPatch(x, y, 24) ||
          innerTreePositions.some(t => Math.hypot(x - t.x, y - t.y) < 56)
        );
      } while (!ok && tries < 16);
      if (!ok) continue;
      innerTreePositions.push({ x, y });
      this.decorations.push({
        x: Math.round(x),
        y: Math.round(y),
        key: pick(this.innerTreeKeys),
        scale: 1.0
      });
    }

    // ---- 6. 盆地内部：随机分布的灌木丛（小图块，不挡路）----
    const innerBushes = 26;
    for (let i = 0; i < innerBushes; i++) {
      let x, y, tries = 0;
      do {
        const ang = rand() * Math.PI * 2;
        const u = Math.sqrt(rand());
        x = cx + Math.cos(ang) * u * (this.basinInnerRadiusX - 30);
        y = cy + Math.sin(ang) * u * (this.basinInnerRadiusY - 20);
        tries++;
      } while (
        (Math.hypot(x - cx, y - cy) < fireRadius ||
         this._inEntranceCorridor(x, y) ||
         this._inAnyWaterPatch(x, y, 8))
        && tries < 8
      );
      this.decorations.push({
        x: Math.round(x),
        y: Math.round(y),
        key: pick(this.bushKeys),
        scale: 1.0
      });
    }
  }

  /**
   * 把任意角度规范化到 [-π, π]
   * @private
   */
  _normalizeAngle(a) {
    while (a >  Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  /**
   * 判断点是否在入口通道（基于椭圆距离 + 南向角度扇形）
   * @private
   */
  _inEntranceCorridor(x, y) {
    const dx = x - this.centerX;
    const dy = y - this.centerY;
    // 椭圆归一化距离
    const ed = Math.hypot(dx / this.basinRadiusX, dy / this.basinRadiusY);
    if (ed < 0.7) return false;
    if (ed > 1.25) return false;
    const ang = Math.atan2(dy, dx);
    const angDistFromSouth = Math.abs(this._normalizeAngle(ang - Math.PI / 2));
    return angDistFromSouth < this.entranceAngleHalfWidth + Math.PI * 4 / 180;
  }

  /**
   * 判断点是否在任意水池内（含外扩 margin）
   * @private
   */
  _inAnyWaterPatch(x, y, margin = 0) {
    for (const p of this.waterPatches) {
      const rx = p.rx + margin;
      const ry = p.ry + margin;
      const dx = (x - p.x) / rx;
      const dy = (y - p.y) / ry;
      if (dx * dx + dy * dy < 1) return true;
    }
    return false;
  }

  /**
   * 构建水体（圆形/椭圆形水池）
   * 当前已禁用 —— 不再生成湖泊
   * @private
   */
  _buildWaterPatches() {
    // 不生成任何水体
  }

  /**
   * 仅检查编辑器定义的可碰撞 shape；旧椭圆盆地只负责视觉与装饰布局，不再阻挡移动。
   * @param {number} x
   * @param {number} y
   * @returns {boolean} true 表示阻塞，不能走
   */
  isBlocked(x, y) {
    // 可落脚区域优先：如果点在任意 walkable shape 内，直接放行（无论脚下是否有碰撞区）
    if (this._walkableShapes && this._walkableShapes.length) {
      for (const s of this._walkableShapes) {
        if (this._pointInCollisionShape(s, x, y)) return false;
      }
    }

    // 编辑器 collide shape（多边形/矩形/椭圆碰撞区）：命中即阻塞
    if (this._collisionShapes && this._collisionShapes.length) {
      for (const s of this._collisionShapes) {
        if (this._pointInCollisionShape(s, x, y)) return true;
      }
    }
    return false;
  }

  /**
   * 判断点是否落在 collide shape 内（按 shapeType）
   * @private
   */
  _pointInCollisionShape(s, x, y) {
    if ((s.shapeType === 'polygon' || s.shapeType === 'path') && Array.isArray(s.points)) {
      return this._pointInPolygon(s.points, x, y);
    }
    const bx = s.x || 0, by = s.y || 0, bw = s.width || 0, bh = s.height || 0;
    const cx = bx + bw / 2, cy = by + bh / 2;
    if (s.shapeType === 'circle') {
      return Math.hypot(x - cx, y - cy) <= Math.min(bw, bh) / 2;
    }
    if (s.shapeType === 'ellipse') {
      const nx = (x - cx) / (bw / 2 || 1), ny = (y - cy) / (bh / 2 || 1);
      return nx * nx + ny * ny <= 1;
    }
    // rect（默认）
    return x >= bx && x <= bx + bw && y >= by && y <= by + bh;
  }

  /**
   * 射线法判断点在多边形内
   * @private
   */
  _pointInPolygon(pts, x, y) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  /**
   * 获取所有树木的碰撞椭圆（仅盆地内的，外圈树不参与碰撞因为本来就在悬崖外）。
   * 共享图集切片（deco.source，如 s01_images 的树切片）与 mountain decoSprites
   * 同规则参与：collide + 椭圆半径，图集是唯一事实源。
   * @returns {Array<{x:number, y:number, radiusX:number, radiusY:number}>}
   */
  getTreeColliders() {
    if (!this._treeColliders) {
      this._treeColliders = [];
      for (const deco of this.decorations) {
        const sprite = deco.source || this.decoSprites[deco.key];
        if (!sprite || !sprite.collide) continue;
        const radiusX = Number(sprite.colliderRadiusX);
        const radiusY = Number(sprite.colliderRadiusY);
        if (!(radiusX > 0) || !(radiusY > 0)) {
          throw new TypeError(`Scene1Terrain requires ellipse collider radii for ${deco.source ? `${deco.source.atlasId}/${deco.key}` : deco.key}`);
        }
        this._treeColliders.push({
          x: deco.x,
          y: deco.y - 18, // 树根中心略上一点
          radiusX,
          radiusY
        });
      }
    }
    return this._treeColliders;
  }

  /**
   * 获取场景中标记为「可攀爬」的地形 shape（世界投影坐标）。
   * 由 SceneWorldQuery/SceneClimbTargetResolver 桥接为受控攀爬目标：
   * 跳跃进入、攀爬中跳跃随时脱离。
   * @returns {Array<object>}
   */
  getClimbableSurfaces() {
    return this._climbableShapes || [];
  }

  /**
   * 收集装饰物到渲染队列（参与 Y-sort）
   * 标记 belowEntities 的装饰物不参与排序，由 renderBelowDecorations 单独绘制
   * @param {Array} renderQueue - 渲染队列，每项 { type, y, render }
   * @param {CanvasRenderingContext2D} ctx
   * @param {{left:number,top:number,right:number,bottom:number}} [viewBounds] 可选相机世界视野
   */
  get staticCacheRevision() {
    return this._staticCacheRevision;
  }

  _waitForImage(image, signal = null) {
    if (!image || typeof image.addEventListener !== 'function') return Promise.resolve();
    if (image.complete && image.naturalWidth > 0) return Promise.resolve();
    if (image.complete && image.naturalWidth === 0) {
      return Promise.reject(new Error('Scene1Terrain: 静态缓存图片加载失败'));
    }
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        image.removeEventListener('load', onLoad);
        image.removeEventListener('error', onError);
        signal?.removeEventListener?.('abort', onAbort);
      };
      const onLoad = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error('Scene1Terrain: 静态缓存图片加载失败')); };
      const onAbort = () => { cleanup(); reject(new Error('Scene1Terrain: 静态缓存准备已取消')); };
      image.addEventListener('load', onLoad, { once: true });
      image.addEventListener('error', onError, { once: true });
      signal?.addEventListener?.('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  }

  /** 九宫格加载阶段调用：等待静态图片并一次生成地面、图片和装饰缓存。 */
  async prepareStaticCaches({ signal = null } = {}) {
    if (this._staticCachePrepared && !this._released) return this._staticCacheRevision;
    const lifecycleToken = this._cacheLifecycleToken;
    this._released = false;
    const sceneImages = [
      ...(this._editorBackgroundImages || []),
      ...(this._depthSortedImages || [])
    ];
    const imageSet = new Set([
      ...sceneImages.map(entry => entry?._img),
      this._terrainEllipse?._img,
      ...Object.values(this.images || {})
    ].filter(Boolean));
    await Promise.all([...imageSet].map(image => this._waitForImage(image, signal)));
    if (signal?.aborted || lifecycleToken !== this._cacheLifecycleToken || this._released) {
      throw new Error('Scene1Terrain: 静态缓存准备已取消');
    }
    for (const entry of sceneImages) {
      if (entry?._img) entry._loaded = true;
    }
    this._buildBackgroundImageCache();
    this._buildGroundDecoCache();
    this._buildBelowDecoCache();
    if (this._hasTerrainEllipse !== false) this._buildCombinedGroundCache();
    this._staticCachePrepared = true;
    this._staticCacheRevision++;
    return this._staticCacheRevision;
  }

  _releaseCanvas(canvas) {
    if (!canvas) return;
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch (error) { /* best-effort Canvas release */ }
  }

  /** 释放仅属于表现层的 Canvas；不写入 chunk 状态或存档。 */
  releaseStaticCaches() {
    if (this._released) return;
    this._released = true;
    this._cacheLifecycleToken++;
    this._staticCachePrepared = false;
    this._terrainCacheBuildScheduled = false;
    this._terrainCacheBuildCombined = false;
    this._bgImageCachePendingSignature = null;
    const canvases = [
      this._combinedGroundCache,
      this._groundDecoCache,
      this._belowDecoCache,
      this._bgImageCache,
      this._ellipseLayerCache?.canvas,
      this._grassCanvas,
      this._cliffCanvas
    ];
    for (const canvas of new Set(canvases.filter(Boolean))) this._releaseCanvas(canvas);
    this._combinedGroundCache = null;
    this._groundDecoCache = null;
    this._belowDecoCache = null;
    this._bgImageCache = null;
    this._ellipseLayerCache = null;
    this._grassCanvas = null;
    this._cliffCanvas = null;
    this._bgImageCacheSignature = null;
    this._decorationQueueEntries = [];
    this._decorationQueueGroundCache = null;
    this._staticCacheRevision++;
  }

  collectDecorations(renderQueue, ctx, viewBounds = null, windState = null, lodOptions = null) {
    // 摆动风态（M3 SwayFX）：管线每帧下发 WeatherSystem.getWindState；分段名额同步重置
    this._swayRenderer.setWind(windState);
    this._swayRenderer.beginFrame();
    // 装饰物、图集切片、深度图片和 ground cache 都是静态数据。仅在引用变化或 Canvas
    // 上下文变化时重建队列项，正常帧只追加已缓存对象，避免创建闭包和包装对象。
    if (this._decorationQueueContext !== ctx ||
        this._decorationQueueSource !== this.decorations ||
        this._decorationQueueImageSource !== this._depthSortedImages ||
        this._decorationQueueGroundCache !== this._groundDecoCache) {
      this._decorationQueueContext = ctx;
      this._decorationQueueSource = this.decorations;
      this._decorationQueueImageSource = this._depthSortedImages;
      this._decorationQueueGroundCache = this._groundDecoCache;
      this._decorationQueueEntries = [];

      if (this._groundDecoCache) {
        this._decorationQueueEntries.push({
          type: 'scene1_deco',
          y: -10000,
          sortPriority: 0,
          render: () => {
            ctx.drawImage(this._groundDecoCache, this._groundDecoCacheX, this._groundDecoCacheY);
          }
        });
      }

      for (const deco of this.decorations) {
        if (deco.belowEntities) continue;
        const sprite = deco.source || this.decoSprites[deco.key];
        // 入队条件：碰撞装饰（Y-sort 遮挡）或带摆动声明的装饰（M3，需逐帧动态绘制）
        if (!sprite || (!sprite.collide && !deco.sway)) continue;
        const size = this._decoRenderSize(deco, sprite);
        this._decorationQueueEntries.push({
          type: 'scene1_deco',
          y: deco.y,
          sortPriority: 0,
          left: deco.x - size.w / 2,
          right: deco.x + size.w / 2,
          top: deco.y - size.h,
          bottom: deco.y,
          // 摆动装饰记录引用：每帧分段弯曲名额分配（最近 15 棵）按此识别
          ...(deco.sway?.preset ? { swayDeco: deco } : {}),
          render: () => this._renderDecoration(ctx, deco)
        });
      }

      for (const image of this._depthSortedImages || []) {
        if (image.hidden === true) continue;
        const rotated = image.rotation !== 0;
        const centerX = image.x + image.width / 2;
        const centerY = image.y + image.height / 2;
        const radius = rotated ? Math.hypot(image.width, image.height) / 2 : 0;
        this._decorationQueueEntries.push({
          type: 'scene_image',
          y: image.sortY,
          sortPriority: 0,
          left: rotated ? centerX - radius : image.x,
          right: rotated ? centerX + radius : image.x + image.width,
          top: rotated ? centerY - radius : image.y,
          bottom: rotated ? centerY + radius : image.y + image.height,
          render: () => this._renderDepthSortedImage(ctx, image)
        });
      }
    }

    const entries = this._decorationQueueEntries;
    const padding = 32;
    // 每帧分段弯曲候选收集（M3 SwayFX）：池化条目零分配，名额分配见 _assignSwaySegmentSlots
    const pool = this._swaySegmentCandidatePool;
    const swayLow = lodOptions?.swayLow === true;
    let candidateCount = 0;
    for (let i = 0, len = entries.length; i < len; i++) {
      const entry = entries[i];
      // ground cache 没有 bounds，始终保留为一次 drawImage；其余静态对象在入队前裁剪。
      if (viewBounds && entry.left !== undefined &&
          (entry.right + padding < viewBounds.left || entry.left - padding > viewBounds.right ||
           entry.bottom + padding < viewBounds.top || entry.top - padding > viewBounds.bottom)) {
        continue;
      }
      if (!swayLow && entry.swayDeco
        && SwayFXPresets.get(entry.swayDeco.sway?.preset)?.mode === 'segment') {
        let cand = pool[candidateCount];
        if (!cand) { cand = { deco: null, dist: 0 }; pool[candidateCount] = cand; }
        cand.deco = entry.swayDeco;
        candidateCount++;
      }
      renderQueue.push(entry);
    }
    const candidates = this._swaySegmentCandidates;
    candidates.length = candidateCount;
    for (let i = 0; i < candidateCount; i++) candidates[i] = pool[i];
    this._assignSwaySegmentSlots(viewBounds, swayLow);
  }

  /**
   * 分段弯曲名额分配（M3 SwayFX）：候选数 ≤ 上限时全部放行（_swaySegmentAllowed=null）；
   * 超出时按到视口中心距离取最近 SWAY_SEGMENT_LIMIT 棵，其余回退整株降级。
   * swayLow=true（相机 0.65x 以下战术 LOD）：名额清零（非 null 空集合），全部回退整株静态绘制。
   * @private
   */
  _assignSwaySegmentSlots(viewBounds, swayLow = false) {
    if (swayLow) {
      this._swaySegmentAllowed = this._swaySegmentAllowed || new Set();
      this._swaySegmentAllowed.clear();
      return;
    }
    const candidates = this._swaySegmentCandidates;
    if (candidates.length <= SWAY_SEGMENT_LIMIT) {
      this._swaySegmentAllowed = null;
      return;
    }
    const cx = viewBounds ? (viewBounds.left + viewBounds.right) / 2 : this.centerX;
    const cy = viewBounds ? (viewBounds.top + viewBounds.bottom) / 2 : this.centerY;
    for (let i = 0; i < candidates.length; i++) {
      const deco = candidates[i].deco;
      candidates[i].dist = (deco.x - cx) * (deco.x - cx) + (deco.y - cy) * (deco.y - cy);
    }
    candidates.sort((a, b) => a.dist - b.dist);
    const allowed = this._swaySegmentAllowed || (this._swaySegmentAllowed = new Set());
    allowed.clear();
    for (let i = 0; i < SWAY_SEGMENT_LIMIT; i++) allowed.add(candidates[i].deco);
  }
  
  /**
   * 绘制一个与实体共用脚底排序基线的场景图片。
   * 图片坐标仍是左上角；rotation 围绕图片中心，不改变 sortY。
   * @private
   */
  _renderDepthSortedImage(ctx, image) {
    if (!image?._loaded || !image._img) return;
    ctx.save();
    if (image.opacity !== undefined) ctx.globalAlpha *= image.opacity;
    if (image.rotation) {
      const centerX = image.x + image.width / 2;
      const centerY = image.y + image.height / 2;
      ctx.translate(centerX, centerY);
      ctx.rotate(image.rotation * Math.PI / 180);
      ctx.drawImage(image._img, -image.width / 2, -image.height / 2, image.width, image.height);
    } else {
      ctx.drawImage(image._img, image.x, image.y, image.width, image.height);
    }
    ctx.restore();
  }

  /**
   * 构建草地装饰物离屏缓存（非碰撞装饰物：草、灌木）
   * 只在图片加载完成且缓存不存在时构建一次
   * @private
   */
  _buildDecorationLayerCache(predicate) {
    if (!this.loaded.mountain || !this.images.mountain) return null;
    const entries = this.decorations.filter(deco => predicate(deco, deco.source || this.decoSprites[deco.key]));
    if (entries.length === 0) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const deco of entries) {
      const sprite = deco.source || this.decoSprites[deco.key];
      if (!sprite) continue;
      const { w, h } = this._decoRenderSize(deco, sprite);
      const dx = deco.x - w / 2;
      const dy = deco.y - h;
      minX = Math.min(minX, dx);
      minY = Math.min(minY, dy);
      maxX = Math.max(maxX, dx + w);
      maxY = Math.max(maxY, dy + h);
    }

    const cacheW = Math.ceil(maxX - minX) + 4;
    const cacheH = Math.ceil(maxY - minY) + 4;
    if (cacheW > 4096 || cacheH > 4096) return null;

    const canvas = document.createElement('canvas');
    canvas.width = cacheW;
    canvas.height = cacheH;
    const gctx = canvas.getContext('2d');
    const offsetX = minX - 2;
    const offsetY = minY - 2;
    for (const deco of entries) {
      const sprite = deco.source || this.decoSprites[deco.key];
      if (!sprite) continue;
      // 图源：mountain decoSprites 用 mountain 图；deco.source 用其所属共享图集
      const img = deco.source ? this._getAtlasImage(deco.source.atlasId) : this.images.mountain;
      if (!img) continue;
      const { w, h } = this._decoRenderSize(deco, sprite);
      gctx.drawImage(
        img,
        sprite.sx, sprite.sy, sprite.sw, sprite.sh,
        deco.x - w / 2 - offsetX,
        deco.y - h - offsetY,
        w, h
      );
    }
    return { canvas, x: offsetX, y: offsetY };
  }

  /** 构建非碰撞地面装饰缓存（有摆动声明的装饰物排除在外——摆不动，改走动态队列）。 */
  _buildGroundDecoCache() {
    if (this._groundDecoCache) return;
    const cache = this._buildDecorationLayerCache((deco, sprite) =>
      !deco.belowEntities && !deco.sway
      && ((!!sprite && !sprite.collide) || (!!deco.source && !deco.source.collide))
    );
    if (!cache) return;
    this._groundDecoCache = cache.canvas;
    this._groundDecoCacheX = cache.x;
    this._groundDecoCacheY = cache.y;
  }

  /** 构建固定在所有实体下方的装饰缓存。 */
  _buildBelowDecoCache() {
    if (this._belowDecoCache) return;
    const cache = this._buildDecorationLayerCache((deco, sprite) =>
      deco.belowEntities === true && (!!sprite || !!deco.source)
    );
    if (!cache) return;
    this._belowDecoCache = cache.canvas;
    this._belowDecoCacheX = cache.x;
    this._belowDecoCacheY = cache.y;
  }

  /**
   * 渲染所有标记为 belowEntities 的装饰物（在所有实体之下）
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   */
  renderBelowDecorations(ctx) {
    if (this._belowDecoCache) {
      ctx.drawImage(this._belowDecoCache, this._belowDecoCacheX, this._belowDecoCacheY);
      return;
    }
    for (const deco of this.decorations) {
      if (!deco.belowEntities) continue;
      this._renderDecoration(ctx, deco);
    }
  }

  /**
   * 树木贴地阴影（SceneRenderPipeline 阴影 pass 调用，画在所有 Y-sort 队列项之前）。
   *
   * 性能约定：**不做视口级离屏缓存**。视口缓存（视口尺寸 + 256px 余量）在 2x DPR
   * 背板上每帧要把一整张几乎全透明的画布 source-over 到全屏，等于每帧多刷
   * 3.7M 像素，直接把帧时间顶过 33ms（长帧主因），而且相机每移动半屏就要
   * 重烘焙一次（clearRect + 重新分配画布）。改为「按树逐个画一次贴地椭圆阴影」：
   * 成本与可见树木数量线性相关，没有整屏 overdraw，也没有重烘焙抖动。
   *
   * 树影只跟随全局方向光（不响应点光源——物理简化兼性能边界）。
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   * @param {Object} lighting 管线组装的光照运行时 {directionX, directionY, elevation, strength, pointLights}
   * @param {{left:number,top:number,right:number,bottom:number}} viewBounds 相机世界视野
   */
  renderTreeShadows(ctx, lighting, viewBounds) {
    if (this._released) return;
    const decorations = this.decorations;
    if (!decorations || decorations.length === 0) return;
    const renderer = this._treeShadowRenderer;
    const treeLighting = this._treeShadowLighting;
    treeLighting.directionX = lighting.directionX;
    treeLighting.directionY = lighting.directionY;
    // 高树冠用更低仰角投影：树越高影子拖得越长（透视直觉），椭圆拉伸明显可见
    treeLighting.elevation = Math.min(lighting.elevation, 0.45);
    treeLighting.strength = lighting.strength; // 明暗与角色阴影一致
    treeLighting.pointLights = TREE_SHADOW_NO_POINT_LIGHTS;
    const pad = 64; // 阴影外扩余量
    // drawShadow 会写 globalAlpha：整段包在 save/restore 内，避免污染后续绘制
    ctx.save();
    for (const deco of decorations) {
      const sprite = deco.source || this.decoSprites[deco.key];
      if (!sprite || sprite.collide !== true) continue; // 草/灌木/无碰撞装饰不投影
      const { w: decoW, h: decoH } = this._decoRenderSize(deco, sprite);
      // 只有树冠级别的碰撞装饰（tree1/2/3、大树切片等 ≥90px 高）才投影；
      // 矮碰撞物（石头等）忽略，避免地面碎影噪点
      if (decoH < 90) continue;
      if (viewBounds) {
        const left = deco.x - decoW / 2;
        const top = deco.y - decoH;
        if (left > viewBounds.right + pad || left + decoW < viewBounds.left - pad ||
            top > viewBounds.bottom + pad || deco.y < viewBounds.top - pad) {
          continue;
        }
      }
      // 树冠宽度基本全幅投影（0.85），树影要能撑住树的存在感。
      // 树影椭圆中心锚定树根后整体上移 1/3 影高（顶视透视：影子视觉中心在树根稍上方），
      // 不走人影的"近端焦点"漂移——大树椭圆大，漂移会让中心明显离开树根。
      // 树影无点光源（TREE_SHADOW_NO_POINT_LIGHTS），永远不产生长影层。
      const params = renderer.computeShadowParams(
        deco.x, deco.y, decoW * 0.85, decoH, 0, treeLighting
      );
      params.x = deco.x;
      params.y = deco.y - params.radiusY * (2 / 3);
      renderer.drawShadow(ctx, params);
    }
    ctx.restore();
  }

  /**
   * 渲染单个装饰物（mountain decoSprites 或任意共享图集切片 deco.source）
   * @private
   */
  _renderDecoration(ctx, deco) {
    const sprite = deco.source || this.decoSprites[deco.key];
    if (!sprite) return;
    const img = deco.source ? this._getAtlasImage(deco.source.atlasId) : this.images.mountain;
    if (!img) return;
    const { w, h } = this._decoRenderSize(deco, sprite);
    // 摆动声明（M3 SwayFX）：whole/bone → 整株 skew 包裹；segment → 分段条带
    // （仅名额内的装饰提供图像源，超额/不在 allowance 内的缺 img 自动降级整株）。
    // 编辑器与游戏共用同一渲染实现（所见即运行时所得）。
    if (deco.sway?.preset) {
      const segmentAllowed = !this._swaySegmentAllowed || this._swaySegmentAllowed.has(deco);
      this._swayRenderer.render(ctx, {
        x: deco.x, y: deco.y, w, h,
        key: deco.phaseKey || deco.key,
        sway: deco.sway,
        ...(segmentAllowed ? { img, sx: sprite.sx, sy: sprite.sy, sw: sprite.sw, sh: sprite.sh } : {})
      }, (g) => g.drawImage(img, sprite.sx, sprite.sy, sprite.sw, sprite.sh, -w / 2, -h, w, h));
      return;
    }
    // 锚点：底部中央
    const dx = deco.x - w / 2;
    const dy = deco.y - h;
    ctx.drawImage(
      img,
      sprite.sx, sprite.sy, sprite.sw, sprite.sh,
      dx, dy, w, h
    );
  }

  /**
   * 计算装饰物渲染尺寸：
   *   - 编辑器摆放的装饰物有独立 w/h（宽高各自照搬，与编辑器一致，允许非等比）
   *   - 程序化生成的装饰物无 w/h，回退到 scale × 切片原始尺寸 × sprite.scale
   * @private
   */
  _decoRenderSize(deco, sprite) {
    if (deco.w != null && deco.h != null) {
      return { w: deco.w, h: deco.h };
    }
    const source = deco.source || sprite;
    if (!source) return { w: deco.w || 0, h: deco.h || 0 };
    const totalScale = (deco.scale ?? 1) * (source.scale ?? 1);
    return { w: source.sw * totalScale, h: source.sh * totalScale };
  }

  /**
   * 渲染地形底层（椭圆草地 + 外圈森林深绿环带）
   * 注：草地视觉中心 Y 上移 32 像素（视觉调整，不影响碰撞和实体位置）
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   * @param {{left:number,top:number,right:number,bottom:number}} [viewBounds] 相机世界视野（fx 视口裁剪用）
   */
  renderGround(ctx, viewBounds = null) {
    // 大地图派生底色：最底层铺本 chunk 格的拉伸裁剪图（图层显隐由 sceneData.worldMapBase 控制）。
    this._renderWorldMapBase(ctx);
    // 编辑器中删除了地形椭圆：不渲染草地底层，只保留水池、背景图片和 shape
    if (this._hasTerrainEllipse === false) {
      // 流式九宫格在发布 projection 前已生成静态缓存；这里只保留非流式兼容调度。
      if (!this._staticCachePrepared) this._scheduleTerrainCacheBuild({ combined: false });
      this._renderWaterPatches(ctx);
      // 背景图片与 shape 已烘焙进同一张缓存：每帧一次 blit（原实现两次，
      // 填充普查里相当于每帧多覆盖约 1Mpx 的半透明像素）。
      if (this._bgImageCache) {
        this._blitGroundCache(ctx, this._bgImageCache, this._bgImageCacheX, this._bgImageCacheY, viewBounds);
        // 烘焙失败（shape 包围盒超限等）→ 每帧独立补画 shape 层，不触发重建。
        if (this._groundShapesBakeFailed === true) {
          this._renderEditorShapes(ctx);
          this._renderZoneFX(ctx, viewBounds);
          return;
        }
        // shape 集合变了（投影替换/动态碰撞体）→ 只安排原地重烘焙；旧缓存继续
        // 服务本帧。绝不在这里把缓存置空：那会让后续帧退回直接绘制路径。
        if (!this._areGroundShapesBaked()) this._invalidateGroundBake({ combined: false });
        this._renderZoneFX(ctx, viewBounds);
        return;
      }
      this._renderEditorBackgroundImages(ctx);
      this._renderEditorShapes(ctx);   // shape 在背景图片之上，可遮挡底层图片
      this._renderZoneFX(ctx, viewBounds);  // fx 动态层画在静态 shape 之上
      return;
    }

    // 使用合并的地面缓存（椭圆草地 + 背景图 + shape，一张图搞定）
    if (this._combinedGroundCache) {
      this._blitGroundCache(ctx, this._combinedGroundCache, this._combinedGroundCacheX, this._combinedGroundCacheY, viewBounds);
      // 烘焙失败（shape 包围盒超限等）→ 每帧独立补画 shape 层，不触发重建循环。
      if (this._groundShapesBakeFailed === true) this._renderEditorShapes(ctx);
      else if (!this._areGroundShapesBaked()) this._invalidateGroundBake({ combined: true });
      this._renderZoneFX(ctx, viewBounds);
      return;
    }

    // 确保有地形椭圆数据（无编辑器椭圆时用 terrain 默认生成）
    this._ensureTerrainEllipseData();

    // 缓存尚未准备好时直接绘制；仅非流式兼容路径允许延后构建。
    // 椭圆必须走离屏层：edgeFade 用 destination-out 实现，直接画在主画布上会
    // 擦掉已绘制的世界内容，在 alpha:false 画布上留下椭圆边缘的黑带。
    this._renderTerrainEllipseLayer(ctx);
    if (!this._staticCachePrepared) this._scheduleTerrainCacheBuild();
    this._renderWaterPatches(ctx);
    // 渲染编辑器中保存的背景图片（使用离屏缓存）
    this._renderEditorBackgroundImages(ctx);
    // shape 在背景图片之上渲染，可遮挡底层图片
    this._renderEditorShapes(ctx);
    this._renderZoneFX(ctx, viewBounds);
  }

  /**
   * 按视野裁剪 blit 地面缓存（原实现每帧整张 chunk 缓存全量 drawImage，4 个 chunk
   * 叠加时在 DPR2 画布上产生大片无效填充；裁剪后只采样视野内源矩形，像素/输出一致）。
   */
  _blitGroundCache(ctx, cache, cacheX, cacheY, viewBounds) {
    if (!cache) return;
    if (!viewBounds) {
      ctx.drawImage(cache, cacheX, cacheY);
      return;
    }
    const left = Math.max(viewBounds.left, cacheX);
    const top = Math.max(viewBounds.top, cacheY);
    const right = Math.min(viewBounds.right, cacheX + cache.width);
    const bottom = Math.min(viewBounds.bottom, cacheY + cache.height);
    if (right <= left || bottom <= top) return;
    const sx = Math.max(0, Math.floor(left - cacheX));
    const sy = Math.max(0, Math.floor(top - cacheY));
    const sw = Math.min(cache.width - sx, Math.ceil(right - left));
    const sh = Math.min(cache.height - sy, Math.ceil(bottom - top));
    if (sw <= 0 || sh <= 0) return;
    ctx.drawImage(cache, sx, sy, sw, sh, cacheX + sx, cacheY + sy, sw, sh);
  }

  /**
   * 渲染区域视觉特效（shape.fx 声明，如河流/水面）：动态层，画在静态 shape 之上。
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   * @param {{left:number,top:number,right:number,bottom:number}} [viewBounds] 相机世界视野
   */
  _renderZoneFX(ctx, viewBounds) {
    if (!this._fxShapes || this._fxShapes.length === 0) return;
    this._zoneFX.renderShapes(ctx, this._fxShapes, viewBounds || null);
  }

  /**
   * 痕迹特效逐帧喂送（M2 水滩/沙滩）：实体进入带痕迹特效的区域时盖印涟漪/脚印。
   * 由地形碰撞帧（SceneTerrainBinding.checkTerrainCollision 尾部）调用——
   * 此时实体位置已通过本帧移动与地形解算定稿，脚点即 transform.position；
   * 命中检测/间距门控/衰减全部由 ZoneFXRenderer 的 TrailFXManager 承担，
   * 非 trail 预设（river/waterStill）静默无操作。
   * @param {Array} entities - 场景实体数组
   */
  updateTrailFX(entities) {
    if (!this._fxShapes || this._fxShapes.length === 0 || !Array.isArray(entities)) return;
    for (let i = 0; i < this._fxShapes.length; i++) {
      this._zoneFX.stampTrailShape(this._fxShapes[i], entities);
    }
  }

  /** 加载大地图底色图（src 由宿主解析为可直接访问的 URL；失败静默，回退无底色）。 */
  _loadWorldMapBaseImage() {
    const base = this._worldMapBase;
    if (!base?.src || typeof Image === 'undefined') return;
    const img = new Image();
    const token = this._cacheLifecycleToken;
    img.onload = () => {
      if (this._released || token !== this._cacheLifecycleToken) return;
      base._img = img;
      base._loaded = true;
    };
    img.onerror = () => {
      if (this._released || token !== this._cacheLifecycleToken) return;
      base._loaded = false;
      base._loadFailed = true;
      console.warn('[WorldMapBase] 底图加载失败', { sceneId: this._editorSceneId, src: base.src });
    };
    img.src = base.src;
  }

  /**
   * 渲染大地图派生底色：region.backgroundImage 上本 chunk 格的裁剪图拉伸铺满 chunk。
   * 画在一切地形内容之下（椭圆草地/背景图片/shape 都会盖在它上面），
   * 场景没有专门做背景时它就是默认的「相对模糊」底色。
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   * @private
   */
  _renderWorldMapBase(ctx) {
    // 只服务切图目录模式：本格贴图整张拉伸铺 chunk（各格专属图，格子间不重叠、不互盖）。
    // 整图模式已上移到场景层统一绘制（SceneWorldPresentation → scene.renderWorldMapBaseLayer），
    // 避免多 terrain 各自整铺 region 底图互相覆盖对方的地面缓存。
    const base = this._worldMapBase;
    if (!base || base.tile !== true || base.visible === false || !base._loaded || !base._img) return;
    try {
      ctx.drawImage(
        base._img,
        this.worldOffset.x, this.worldOffset.y, this.basinWidth, this.basinHeight
      );
    } catch (_error) { /* 图片尚未就绪等异常静默，下一帧重画 */ }
  }

  /**
   * 地形椭圆整层离屏缓存（含 edgeFade 淡出）。
   * 内容只与椭圆数据有关，构建后复用；仅在合并缓存缺失的兜底路径上分配。
   * @returns {{canvas: HTMLCanvasElement, x: number, y: number}|null}
   * @private
   */
  _ensureTerrainEllipseLayer() {
    if (this._ellipseLayerCache) return this._ellipseLayerCache;
    const ellipse = this._terrainEllipse;
    if (!ellipse) return null;
    const x = Math.floor(ellipse.cx - ellipse.rx) - 2;
    const y = Math.floor(ellipse.cy - ellipse.ry) - 2;
    const width = Math.ceil(ellipse.rx * 2) + 4;
    const height = Math.ceil(ellipse.ry * 2) + 4;
    if (!(width > 0 && height > 0) || width > 4096 || height > 4096) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const layerCtx = canvas.getContext('2d');
    if (!layerCtx) return null;
    layerCtx.translate(-x, -y);
    this._renderTerrainEllipse(layerCtx);
    this._ellipseLayerCache = { canvas, x, y };
    return this._ellipseLayerCache;
  }

  /** 兜底路径绘制地形椭圆：优先 blit 离屏层，避免 edgeFade 擦除主画布。 @private */
  _renderTerrainEllipseLayer(ctx) {
    const layer = this._ensureTerrainEllipseLayer();
    if (layer) {
      ctx.drawImage(layer.canvas, layer.x, layer.y);
      return;
    }
    // 极端尺寸（>4096）退化为原直接绘制；此时不再带 edgeFade，避免擦除世界内容。
    this._renderTerrainEllipse(ctx, { skipEdgeFade: true });
  }

  /**
   * 地面缓存是否已经把 shape 层烘焙进去（引用逐项 + 版本号一致才可省掉本帧
   * 独立的一次 shape blit）。
   * @private
   */
  _areGroundShapesBaked() {
    const editorShapes = this._editorShapes || [];
    const walkableShapes = this._walkableShapes || [];
    if (editorShapes.length === 0 && walkableShapes.length === 0) return true;
    if (this._groundShapesBakedVersion !== (this._editorShapesVersion || 0)) return false;
    const refs = this._groundShapesBakedRefs;
    if (!refs || refs.length !== editorShapes.length + walkableShapes.length) return false;
    for (let index = 0; index < editorShapes.length; index++) {
      if (refs[index] !== editorShapes[index]) return false;
    }
    for (let index = 0; index < walkableShapes.length; index++) {
      if (refs[editorShapes.length + index] !== walkableShapes[index]) return false;
    }
    return true;
  }

  /**
   * 丢弃地面缓存的 shape 烘焙标记并安排「原地重建」。
   * 注意：不把缓存置空——旧缓存继续服务渲染，新缓存建好后整体替换。
   * 否则重建窗口内会退回直接绘制路径，而该路径的地形椭圆 edgeFade 会把主画布
   * 上已绘制的世界内容擦掉（alpha:false 下即为一圈黑边）。
   * @private
   */
  _invalidateGroundBake({ combined = true } = {}) {
    this._groundShapesBakedVersion = -1;
    this._groundShapesBakedRefs = null;
    this._terrainCacheForceRebuild = true;
    if (this._terrainCacheBuildScheduled) {
      // 已排队的任务可能只需重建背景缓存，这里补上合并缓存需求；
      // force 标记会在任务执行时统一消费。
      this._terrainCacheBuildCombined = this._terrainCacheBuildCombined === true || combined === true;
      return;
    }
    this._scheduleTerrainCacheBuild({ combined });
  }

  /** shape 整层烘焙所需的世界包围盒（含描边外扩）；无 shape 返回 null。 @private */
  _computeEditorShapesBakeBounds() {
    const editorShapes = this._editorShapes || [];
    const walkableShapes = this._walkableShapes || [];
    if (editorShapes.length === 0 && walkableShapes.length === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const shape of editorShapes.concat(walkableShapes)) {
      if (shape.fx) continue;  // fx shape 走动态层，不参与烘焙包围盒
      const bb = ShapeRenderer.getBBox(shape);
      if (!Number.isFinite(bb.x) || !Number.isFinite(bb.y)) continue;
      const pad = (Number(shape.strokeWidth) || 0) / 2 + 4;
      minX = Math.min(minX, bb.x - pad);
      minY = Math.min(minY, bb.y - pad);
      maxX = Math.max(maxX, bb.x + bb.w + pad);
      maxY = Math.max(maxY, bb.y + bb.h + pad);
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY };
  }

  /**
   * 把 shape 整层缓存烘焙进地面缓存画布。
   * @param {CanvasRenderingContext2D} gctx 地面缓存的上下文
   * @param {number} ctxOffsetX 该上下文已平移的世界原点的 X（合并缓存为 0，背景图缓存为其 cacheX）
   * @param {number} ctxOffsetY 同上
   * @returns {boolean} 是否成功烘焙（失败时本帧仍需独立绘制 shape 层）
   * @private
   */
  _bakeEditorShapesInto(gctx, ctxOffsetX = 0, ctxOffsetY = 0) {
    const editorShapes = this._editorShapes || [];
    const walkableShapes = this._walkableShapes || [];
    if (editorShapes.length === 0 && walkableShapes.length === 0) {
      this._groundShapesBakedVersion = -1;
      this._groundShapesBakedRefs = null;
      this._groundShapesBakeFailed = false;
      return true;
    }
    if (!this._buildEditorShapesCache(editorShapes, walkableShapes)) {
      this._groundShapesBakedVersion = -1;
      this._groundShapesBakedRefs = null;
      // 记下「烘焙不可行」：渲染侧改为每帧独立绘制 shape 层，
      // 否则每帧都会判定未烘焙并反复触发重建。
      this._groundShapesBakeFailed = true;
      return false;
    }
    gctx.drawImage(
      this._editorShapesCacheCanvas,
      this._editorShapesCacheX - ctxOffsetX,
      this._editorShapesCacheY - ctxOffsetY
    );
    this._groundShapesBakedVersion = this._editorShapesVersion || 0;
    this._groundShapesBakedRefs = editorShapes.concat(walkableShapes);
    this._groundShapesBakeFailed = false;
    return true;
  }

  /** 将一次性离屏缓存构建移出渲染帧，未完成前继续使用直接绘制回退。 @private */
  _scheduleTerrainCacheBuild({ combined = true } = {}) {
    // 无地形椭圆的场景只需草地装饰缓存，不能因为延迟任务反向生成默认椭圆。
    this._terrainCacheBuildCombined = this._terrainCacheBuildCombined === true || combined === true;
    if (this._terrainCacheBuildScheduled) return;
    this._terrainCacheBuildScheduled = true;
    const lifecycleToken = this._cacheLifecycleToken;
    const build = () => {
      if (this._released || lifecycleToken !== this._cacheLifecycleToken) return;
      const buildCombined = this._terrainCacheBuildCombined === true;
      const force = this._terrainCacheForceRebuild === true;
      this._terrainCacheBuildScheduled = false;
      this._terrainCacheBuildCombined = false;
      this._terrainCacheForceRebuild = false;
      this._buildBackgroundImageCache(force);
      this._buildGroundDecoCache();
      if (buildCombined) this._buildCombinedGroundCache(force);
    };
    if (typeof globalThis.requestIdleCallback === 'function') {
      globalThis.requestIdleCallback(build, { timeout: 500 });
    } else {
      globalThis.setTimeout(build, 0);
    }
  }

  /**
   * 渲染编辑器中具有表现的 shape，并复用已投影的可落脚区域。
   * （可攀爬调试显示已移至 renderClimbZonesDebug，由调试面板开关控制、在后期管线顶层绘制）
   * shape 在运行时静态不变：整层缓存到离屏画布，每帧一次 drawImage——
   * 原实现每帧逐 shape clip/fill/edgeFade，几十个多边形就是数毫秒的固定开销。
   * @param {CanvasRenderingContext2D} ctx
   */
  _renderEditorShapes(ctx) {
    const editorShapes = this._editorShapes || [];
    const walkableShapes = this._walkableShapes || [];
    if (editorShapes.length === 0 && walkableShapes.length === 0) return;
    if (this._isEditorShapesCacheValid(editorShapes, walkableShapes)) {
      ctx.drawImage(this._editorShapesCacheCanvas, this._editorShapesCacheX, this._editorShapesCacheY);
      return;
    }
    if (this._buildEditorShapesCache(editorShapes, walkableShapes)) {
      ctx.drawImage(this._editorShapesCacheCanvas, this._editorShapesCacheX, this._editorShapesCacheY);
      return;
    }
    // 缓存不可用（shape 总包围盒超限）：回退逐个直接绘制
    const resolver = this._editorShapeResolver();
    for (const shape of editorShapes) {
      if (shape.fx) continue;  // fx shape 是逐帧动画，不进静态绘制
      ShapeRenderer.render(ctx, shape, resolver);
    }
    for (const shape of walkableShapes) {
      if (shape.fx) continue;
      ShapeRenderer.render(ctx, shape, resolver);
    }
  }

  /**
   * 离屏缓存有效性：shape 集合引用逐项比对（投影/动态碰撞体会换数组或增删条目，
   * 引用身份变化即失效）+ 显式版本号（SceneTerrainBinding.setDynamicCollider 递增）。
   * @private
   */
  _isEditorShapesCacheValid(editorShapes, walkableShapes) {
    if (!this._editorShapesCacheCanvas) return false;
    if (this._editorShapesCacheVersion !== (this._editorShapesVersion || 0)) return false;
    const refs = this._editorShapesCacheRefs;
    if (!refs) return false;
    const total = editorShapes.length + walkableShapes.length;
    if (refs.length !== total) return false;
    for (let i = 0; i < editorShapes.length; i++) {
      if (refs[i] !== editorShapes[i]) return false;
    }
    for (let i = 0; i < walkableShapes.length; i++) {
      if (refs[editorShapes.length + i] !== walkableShapes[i]) return false;
    }
    return true;
  }

  /**
   * 构建 shape 整层离屏缓存（全部 shape 的世界包围盒并集，上限 4096）。
   * 成功返回 true 并写入缓存字段；失败（超限）返回 false 走直接绘制。
   * @private
   */
  _buildEditorShapesCache(editorShapes, walkableShapes) {
    const shapes = editorShapes.concat(walkableShapes).filter(shape => !shape.fx);
    const bounds = this._computeEditorShapesBakeBounds();
    if (!bounds) return false;
    const width = Math.ceil(bounds.maxX - bounds.minX) + 2;
    const height = Math.ceil(bounds.maxY - bounds.minY) + 2;
    if (width > 4096 || height > 4096) return false;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const gctx = canvas.getContext('2d');
    const resolver = this._editorShapeResolver();
    for (const shape of shapes) {
      ShapeRenderer.render(gctx, shape, resolver);
    }
    this._editorShapesCacheCanvas = canvas;
    this._editorShapesCacheX = bounds.minX - 1;
    this._editorShapesCacheY = bounds.minY - 1;
    this._editorShapesCacheVersion = this._editorShapesVersion || 0;
    this._editorShapesCacheRefs = shapes;
    return true;
  }

  /**
   * 攀爬区域调试显示（调试面板「显示攀爬区域」开关，由 renderPostPipeline 后期管线调用，
   * 绘制在所有实体之上，避免被树冠等贴图遮挡）：
   *   - 地形 climbable shape：半透明青绿填充 + 描边；
   *   - 可攀爬物件（切片/藤蔓/树等非 shape）：无多边形顶点，用锚点包围盒示意攀爬范围；
   *   - 三区多边形（进入/跌落=橙、攀爬=绿、离开=蓝）。
   * @param {CanvasRenderingContext2D} ctx
   */
  renderClimbZonesDebug(ctx) {
    if (this.debugShowClimbableZones === false) return;
    const resolver = this._editorShapeResolver();
    for (const shape of this._climbableShapes || []) {
      if (shape.type === 'shape') {
        ShapeRenderer.render(ctx, {
          ...shape,
          fillMode: 'color',
          fill: 'rgba(90, 200, 140, 0.3)',
          // 原形状常设 opacity:0（透明攀爬面），必须在展开后显式覆盖，
          // 否则调试层跟随原透明度不可见（与 renderCollisionShapesDebug 同款处理）
          opacity: 1,
          edgeFade: 0,
          stroke: 'rgba(90, 220, 150, 0.75)',
          strokeWidth: 2
        }, resolver);
        continue;
      }
      // 切片/贴图类攀爬面：没有 points 多边形，用锚点包围盒（x/y 为左上角，
      // 与 climbZones 顶点相对锚点的约定一致）示意攀爬范围。
      const width = Number(shape.width) || 0;
      const height = Number(shape.height) || 0;
      if (width <= 0 || height <= 0) continue;
      ctx.beginPath();
      ctx.rect(Number(shape.x) || 0, Number(shape.y) || 0, width, height);
      ctx.fillStyle = 'rgba(90, 200, 140, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 220, 150, 0.75)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const zoneStyles = [
      ['enter', 'rgba(255, 159, 67, 0.25)', 'rgba(255, 159, 67, 0.85)'],
      ['climb', 'rgba(90, 220, 150, 0.25)', 'rgba(90, 220, 150, 0.85)'],
      ['exit', 'rgba(100, 181, 255, 0.25)', 'rgba(100, 181, 255, 0.85)']
    ];
    for (const surface of this._climbableShapes || []) {
      const zones = surface?.climbZones;
      if (!zones) continue;
      const anchorX = Number(surface.x) || 0;
      const anchorY = Number(surface.y) || 0;
      for (const [key, fill, stroke] of zoneStyles) {
        const points = zones[key];
        if (!Array.isArray(points) || points.length < 3) continue;
        ctx.beginPath();
        let started = false;
        for (const point of points) {
          const x = anchorX + Number(point[0]);
          const y = anchorY + Number(point[1]);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        if (!started) continue;
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  /**
   * 调试显示编辑器碰撞与可落脚区域。只渲染临时副本，不修改场景 shape 数据。
   * 碰撞使用橙红色；walkable 使用青绿色，便于确认优先放行区域。
   * @param {CanvasRenderingContext2D} ctx 已应用世界坐标相机变换
   * @param {number} opacity 调试层透明度
   */
  renderCollisionShapesDebug(ctx, opacity = 0.7) {
    const collisionShapes = this._collisionShapes || [];
    const walkableShapes = this._walkableShapes || [];
    if (collisionShapes.length === 0 && walkableShapes.length === 0) return;
    const resolver = this._editorShapeResolver();
    const renderDebugShapes = (shapes, fill, stroke) => {
      for (const shape of shapes) {
        const debugShape = {
          ...shape,
          fillMode: 'color',
          fill,
          opacity,
          edgeFade: 0,
          stroke,
          strokeWidth: Math.max(2, Number(shape.strokeWidth) || 0)
        };
        ShapeRenderer.render(ctx, debugShape, resolver);
      }
    };
    renderDebugShapes(collisionShapes, '#ff9800', '#ff3b30');
    renderDebugShapes(walkableShapes, '#00bfa5', '#00e5ff');
  }

  /**
   * 为 shape 渲染提供资源解析（图片=预加载缓存；切片=图集 + 坐标）
   * @private
   */
  _editorShapeResolver() {
    if (!this._editorShapeResolverObj) {
      this._editorShapeResolverObj = {
        getImage: (key) => this._shapeImages.get(key) || null,
        getSliceSource: (shape) => this._resolveShapeSlice(shape)
      };
    }
    return this._editorShapeResolverObj;
  }

  _getAtlasImage(atlasId = 'mountain_landscape') {
    const atlas = this._atlasRegistry.getAtlas(atlasId);
    const assetId = atlas?.assetId || atlas?.id || atlasId;
    return this.getLoadedImage(assetId)
      || (atlasId === 'mountain_landscape' ? this.images.mountain : null);
  }

  /**
   * 解析 shape 的切片图源（decoKey → mountain_landscape；atlasId+sliceKey → 共享 registry）
   * @private
   */
  _resolveShapeSlice(shape) {
    let atlasId = 'mountain_landscape';
    let rect = null;
    if (shape.decoKey && this.decoSprites[shape.decoKey]) {
      const s = this.decoSprites[shape.decoKey];
      rect = { sx: s.sx, sy: s.sy, sw: s.sw, sh: s.sh };
    } else if (shape.atlasId && shape.sliceKey) {
      atlasId = shape.atlasId;
      const sl = this._atlasRegistry.getSlice(shape.atlasId, shape.sliceKey);
      if (sl) rect = { sx: sl.sx, sy: sl.sy, sw: sl.sw, sh: sl.sh };
    }
    const img = this._getAtlasImage(atlasId);
    if (!rect || !img) return null;
    return { img, sx: rect.sx, sy: rect.sy, sw: rect.sw, sh: rect.sh };
  }

  /**
   * 数据驱动渲染地形椭圆
   * 按 _terrainEllipse.fillMode（color/image/slice）填充，并应用 edgeFade 边缘淡化
   * @param {CanvasRenderingContext2D} ctx
   * @param {{skipEdgeFade?: boolean}} [options] skipEdgeFade：目标画布上已有世界内容时禁用边缘淡化
   */
  _renderTerrainEllipse(ctx, options = {}) {
    const e = this._terrainEllipse;
    if (!e) return;
    // 转成统一 shape，交给 ShapeRenderer（与编辑器同一套渲染逻辑）
    const shape = {
      shapeType: 'ellipse',
      x: e.cx - e.rx, y: e.cy - e.ry, width: e.rx * 2, height: e.ry * 2,
      fillMode: e.fillMode,
      fill: e.fill,
      opacity: e.opacity,
      edgeFade: options.skipEdgeFade === true ? 0 : e.edgeFade,
      imageMode: e.imageMode,
      sliceMode: e.sliceMode,
      imageSrc: e.imageSrc
    };
    ShapeRenderer.render(ctx, shape, this._terrainShapeResolver(e));
  }

  /**
   * 为地形椭圆提供 ShapeRenderer 资源解析（图片=已加载的 _img；切片=mountain 图集 + _slice）
   * @private
   */
  _terrainShapeResolver(e) {
    return {
      getImage: () => (e._img && e._img.complete && e._img.naturalWidth) ? e._img : null,
      getSliceSource: () => {
        if (!e._slice) return null;
        const img = this._getAtlasImage(e._slice.atlasId || 'mountain_landscape');
        return img
          ? { img, sx: e._slice.sx, sy: e._slice.sy, sw: e._slice.sw, sh: e._slice.sh }
          : null;
      }
    };
  }
  
  /**
   * 构建合并地面缓存：草地铺面 + 森林环带 + 背景图片 + 水池
   * 所有不会变化的底层内容合并到一张离屏 Canvas，每帧只需一次 drawImage
   * @param {boolean} [force] shape 集合变化后原地重建（旧缓存保持可用直到替换）
   * @private
   */
  _buildCombinedGroundCache(force = false) {
    if (this._combinedGroundCache && force !== true) return;
    this._ensureTerrainEllipseData();
    const e = this._terrainEllipse;
    if (!e) return;
    // 切片模式需图集就绪；图片模式需图片就绪
    if (e.fillMode === 'slice' && !this._getAtlasImage(e._slice?.atlasId || 'mountain_landscape')) return;
    if (e.fillMode === 'image' && (!e._img || !e._img.complete || !e._img.naturalWidth)) return;
    // 等背景图片加载完再合并
    if (this._editorBackgroundImages && this._editorBackgroundImages.length > 0) {
      if (!this._editorBackgroundImages.every(bg => bg._loaded)) return;
    }

    // 合并缓存必须覆盖地形椭圆与全部普通背景图片的联合世界范围。
    // 旧实现只按中央椭圆创建较小 Canvas，整张 1280×720 背景绘入后外围被裁切，
    // 看起来像游戏背景缩小；这里仅扩大缓存边界，不拉伸图片、不改变 canonical 坐标。
    let minX = e.cx - e.rx - 140;
    let minY = e.cy - e.ry - 140;
    let maxX = e.cx + e.rx + 140;
    let maxY = e.cy + e.ry + 140;
    for (const background of this._editorBackgroundImages || []) {
      const width = Math.max(0, Number(background?.width) || 0);
      const height = Math.max(0, Number(background?.height) || 0);
      const x = Number(background?.x);
      const y = Number(background?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + width);
      maxY = Math.max(maxY, y + height);
    }

    // shape 层一并烘焙进这张缓存：先把包围盒扩到 shape 的并集，避免烘焙后被裁切。
    const shapesBounds = this._computeEditorShapesBakeBounds();
    if (shapesBounds) {
      minX = Math.min(minX, shapesBounds.minX);
      minY = Math.min(minY, shapesBounds.minY);
      maxX = Math.max(maxX, shapesBounds.maxX);
      maxY = Math.max(maxY, shapesBounds.maxY);
    }

    const offsetX = Math.floor(minX) - 1;
    const offsetY = Math.floor(minY) - 1;
    const cacheW = Math.ceil(maxX - offsetX) + 1;
    const cacheH = Math.ceil(maxY - offsetY) + 1;
    if (cacheW > 4096 || cacheH > 4096) return;

    const canvas = document.createElement('canvas');
    canvas.width = cacheW;
    canvas.height = cacheH;
    const gctx = canvas.getContext('2d');

    // 偏移到缓存坐标系
    gctx.translate(-offsetX, -offsetY);

    // 画地形椭圆（数据驱动）
    this._renderTerrainEllipse(gctx);
    // 画水池
    this._renderWaterPatches(gctx);
    // 画背景图片
    if (this._editorBackgroundImages) {
      for (const bgImg of this._editorBackgroundImages) {
        if (bgImg.hidden === true) continue;
        if (!bgImg._loaded || !bgImg._img) continue;
        gctx.save();
        if (bgImg.opacity !== undefined) gctx.globalAlpha = bgImg.opacity;
        gctx.drawImage(bgImg._img, bgImg.x, bgImg.y, bgImg.width, bgImg.height);
        gctx.restore();
      }
    }
    // 画 shape 层（原实现每帧在缓存之上再单独 blit 一次；烘焙后每帧只剩一次整图 blit）
    this._bakeEditorShapesInto(gctx, 0, 0);

    this._combinedGroundCache = canvas;
    this._combinedGroundCacheX = offsetX;
    this._combinedGroundCacheY = offsetY;
    Logger.log(`Scene1Terrain: 合并地面缓存已构建 (${cacheW}x${cacheH})`);
  }

  /**
   * 运行时切换编辑器装饰图片（type:image）的可见性。
   * 场景对象 editor.visible:false 的初始隐藏由此数据承载（hidden 标记），
   * 剧情提交（如过夜铺被窝）通过本方法显示。切换后需失效相关缓存让下一帧重绘。
   * @returns {boolean} 是否找到并变更了对象
   */
  setDecorationVisible(objectId, visible = true) {
    if (!objectId) return false;
    let changed = false;
    for (const pool of [this._depthSortedImages, this._editorBackgroundImages]) {
      for (const image of pool || []) {
        if (image.id !== objectId) continue;
        const next = visible !== true;
        if (image.hidden !== next) {
          image.hidden = next;
          changed = true;
        }
      }
    }
    if (changed) {
      // 深度排序队列在构建时按 hidden 过滤：显隐变化必须失效队列缓存，否则深度图显隐不生效。
      this._decorationQueueContext = null;
      // 背景图内容变了 → 原地重建（保留旧缓存直到新缓存替换），
      // 不再置空缓存，避免重建窗口退回直接绘制路径。
      this._groundShapesBakedVersion = -1;
      this._groundShapesBakedRefs = null;
      this._terrainCacheForceRebuild = true;
      this._scheduleTerrainCacheBuild({ combined: this._hasTerrainEllipse !== false });
      this._staticCacheRevision++;
    }
    return changed;
  }

  /** 读取装饰图片条目的世界坐标与排序信息（供睡觉躺床定位等运行时表现使用；无条目返回 null）。 */
  getDecorationInfo(objectId) {
    if (!objectId) return null;
    for (const pool of [this._depthSortedImages, this._editorBackgroundImages]) {
      for (const image of pool || []) {
        if (image.id === objectId) {
          return {
            x: image.x,
            y: image.y,
            width: image.width,
            height: image.height,
            sortY: image.sortY,
            hidden: image.hidden === true
          };
        }
      }
    }
    return null;
  }

  /** 运行时调整深度图片的排序基线 sortY（用于让角色与被盖按 床→角色→被盖 顺序叠画）。 */
  setDecorationSortY(objectId, sortY) {
    if (!objectId || !Number.isFinite(sortY)) return false;
    for (const image of this._depthSortedImages || []) {
      if (image.id !== objectId) continue;
      image.sortY = sortY;
      this._decorationQueueContext = null;
      return true;
    }
    return false;
  }
  
  /** 九宫格准备阶段一次合并普通背景图片；渲染帧只消费缓存。 */
  _buildBackgroundImageCache(force = false) {
    if (this._bgImageCache && force !== true) return;
    if (!Array.isArray(this._editorBackgroundImages) ||
        this._editorBackgroundImages.length === 0 ||
        !this._editorBackgroundImages.every(bg => bg._loaded && bg._img)) return;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const bg of this._editorBackgroundImages) {
      minX = Math.min(minX, bg.x);
      minY = Math.min(minY, bg.y);
      maxX = Math.max(maxX, bg.x + bg.width);
      maxY = Math.max(maxY, bg.y + bg.height);
    }
    // shape 层一并烘焙：扩大包围盒到 shape 并集，避免烘焙后被裁切。
    const shapesBounds = this._computeEditorShapesBakeBounds();
    if (shapesBounds) {
      minX = Math.min(minX, shapesBounds.minX);
      minY = Math.min(minY, shapesBounds.minY);
      maxX = Math.max(maxX, shapesBounds.maxX);
      maxY = Math.max(maxY, shapesBounds.maxY);
    }
    const cacheW = Math.ceil(maxX - minX) + 2;
    const cacheH = Math.ceil(maxY - minY) + 2;
    if (cacheW > 4096 || cacheH > 4096) return;

    const canvas = document.createElement('canvas');
    canvas.width = cacheW;
    canvas.height = cacheH;
    const gctx = canvas.getContext('2d');
    const offsetX = minX - 1;
    const offsetY = minY - 1;
    for (const bgImg of this._editorBackgroundImages) {
      gctx.save();
      if (bgImg.opacity !== undefined) gctx.globalAlpha = bgImg.opacity;
      gctx.drawImage(
        bgImg._img,
        bgImg.x - offsetX,
        bgImg.y - offsetY,
        bgImg.width,
        bgImg.height
      );
      gctx.restore();
    }
    this._bgImageCache = canvas;
    this._bgImageCacheX = offsetX;
    this._bgImageCacheY = offsetY;
    // shape 层烘焙（该缓存上下文未做世界原点平移，需按 offsetX/Y 换算）
    this._bakeEditorShapesInto(gctx, offsetX, offsetY);
    this._bgImageCacheSignature = this._editorBackgroundImages
      .map(bg => `${bg.imageId || bg.src}|${bg.width}x${bg.height}|${bg.opacity ?? 1}`)
      .join(';');
  }

  /**
   * 渲染编辑器中的背景图片（带离屏缓存）
   * @private
   */
  _renderEditorBackgroundImages(ctx) {
    if (!this._editorBackgroundImages || this._editorBackgroundImages.length === 0) return;
    if (this._bgImageCache) {
      ctx.drawImage(this._bgImageCache, this._bgImageCacheX, this._bgImageCacheY);
      return;
    }

    // 非流式兼容路径：缓存尚未准备时只直接绘制，不在 RAF 内创建 Canvas。
    for (const bgImg of this._editorBackgroundImages) {
      if (!bgImg._loaded || !bgImg._img) continue;
      ctx.save();
      if (bgImg.opacity !== undefined) ctx.globalAlpha = bgImg.opacity;
      ctx.drawImage(bgImg._img, bgImg.x, bgImg.y, bgImg.width, bgImg.height);
      ctx.restore();
    }
  }

  /**
   * 渲染水池
   * @private
   */
  _renderWaterPatches(ctx) {
    ctx.save();
    for (const p of this.waterPatches) {
      // 水底深色阴影
      ctx.fillStyle = 'rgba(20, 60, 90, 0.85)';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      // 水面高光（如果有水图块就用图块平铺）
      if (this.loaded.terrain) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.rx - 4, p.ry - 3, 0, 0, Math.PI * 2);
        ctx.clip();
        const t = this.tileWater;
        const tw = 32, th = 32;
        const x0 = Math.floor((p.x - p.rx) / tw) * tw;
        const y0 = Math.floor((p.y - p.ry) / th) * th;
        for (let yy = y0; yy < p.y + p.ry; yy += th) {
          for (let xx = x0; xx < p.x + p.rx; xx += tw) {
            ctx.drawImage(
              this.images.terrain,
              t.sx, t.sy, t.sw, t.sh,
              xx, yy, tw, th
            );
          }
        }
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(70, 130, 180, 0.85)';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.rx - 4, p.ry - 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // 水面高光描边
      ctx.strokeStyle = 'rgba(180, 220, 240, 0.6)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 已废弃：之前的矩形悬崖渲染
   * 现在用圆形树圈代替，本方法保留空实现以保持调用兼容
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换
   */
  renderCliffs(ctx) {
    // 不再绘制矩形悬崖
  }
}

