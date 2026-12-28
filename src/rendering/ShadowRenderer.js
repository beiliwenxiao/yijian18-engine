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
 * ShadowRenderer.js - 参数化贴地椭圆阴影渲染器（框架级）
 *
 * 性能模型（Canvas 2D 下近乎零成本）：
 * - 软椭圆阴影只在首次绘制时预烘焙到一张小离屏 Canvas（径向渐变），
 *   之后每帧每实体只有一次 drawImage 拉伸，绝不逐帧创建渐变。
 * - 光照只驱动参数（锚定偏移 / 拉伸 / 明暗），不驱动像素：
 *   全局方向光（太阳）决定影子的方向、长度与浓度；
 *   点光源（营火等）对半径内实体按衰减加权混入影子方向；
 *   脚底始终锚定在椭圆近端（长轴焦点附近），椭圆从脚下向光反方向拖出。
 * - 跳跃（position.elevation）时影子留在地面并缩小变淡，高度感免费获得。
 * - 坐/躺姿态（entity._posture）：贴地椭圆宽度与点光长影宽度随姿态变化——
 *   坐姿收窄缩短；躺姿横卧拉宽、压扁并缩短长影（站姿不套用系数，零回归）；
 *   坐下/起身过渡期间按动画进度平滑插值，阴影不会在动作第一帧突然变化。
 * - 覆盖面：所有带可见 sprite 的实体（角色/NPC/敌人/道具/物品/尸体/采集点等）
 *   都有贴地影；尸体、道具等"曾经可以移动的物体"路过点光源同样产生长影
 *   （长影长度按各自 sprite 身高推导）。
 *
 * 光照配置（scene.lighting 或调用方传入）：
 * {
 *   directionX: -0.6,      // 光源水平来向（指向光源，任意长度，内部归一化）；负 x=光在左
 *   directionY: -0.8,      // 负 y=光在北（屏幕上方）→ 影子朝南偏
 *   elevation: 0.72,       // 仰角 0..1：1=正头顶（影子缩在脚下），0=地平线（影子最长）
 *   strength: 0.32,        // 阴影浓度（alpha 上限）
 *   pointLights: [         // 点光源（可省略；营火由管线自动注入）
 *     { x, y, radius: 220, strength: 0.85 }
 *   ]
 * }
 */

/** 角色（人形）实体类型：影子贴在脚下；其余类型（物品/采集点/尸体等）影子上移 1/3 影高。 */
const CHARACTER_ENTITY_TYPES = Object.freeze(['player', 'npc', 'enemy']);

/**
 * 坐/躺姿态的贴地影与点光长影形状系数（entity._posture）。
 *   radiusX/radiusY：贴地椭圆横/纵半径倍率——坐姿收窄；躺姿横卧拉宽并压扁。
 *   longWidth/longLength：营火等点光长影的横向宽度/长度倍率——
 *   坐姿收窄缩短；躺姿身材横向拉长，长影变宽变短。
 * 站立（无 _posture）不套用任何系数，零回归。
 */
const POSTURE_SHADOW_PROFILES = Object.freeze({
  sit: Object.freeze({ radiusX: 0.82, radiusY: 0.9, longWidth: 0.85, longLength: 0.7 }),
  lie: Object.freeze({ radiusX: 1.6, radiusY: 0.85, longWidth: 2, longLength: 0.6 }),
  crouch: Object.freeze({ radiusX: 0.95, radiusY: 0.95, longWidth: 1, longLength: 0.82 }),
  crawl: Object.freeze({ radiusX: 1.45, radiusY: 0.88, longWidth: 1.6, longLength: 0.65 })
});

/** 实体姿态 → 影子形状系数（未知/站立返回 null）。 */
function resolvePostureShadowProfile(posture) {
  return POSTURE_SHADOW_PROFILES[posture] || null;
}

/** 姿态值归一化：认 sit/lie/crouch/crawl，其余视为站立。 */
function postureKey(value) {
  return POSTURE_SHADOW_PROFILES[value] ? value : '';
}

/**
 * 过渡期平滑插值用的共享系数对象（逐实体即时消费，避免每帧分配）。
 * 姿态进入（站→坐/躺）与起身（坐/躺→站）都按动画进度在两组系数间插值，
 * 阴影不会在动作第一帧整块突变。
 */
const _postureBlendScratch = { radiusX: 1, radiusY: 1, longWidth: 1, longLength: 1 };

/** 实体阴影体型解析的共享 scratch（逐实体即时消费，避免热路径逐帧分配）。 */
const _shadowBodyScratch = { width: 0, height: 0 };

function lerpValue(from, to, t) {
  return from + (to - from) * t;
}

/**
 * 两组姿态影子系数按进度 t（0=from，1=to）插值；缺省一侧=站立（系数全 1）。
 * 结果写入共享 scratch 并返回（调用方立即消费，不得跨实体缓存）。
 */
function blendPostureProfiles(fromProfile, toProfile, t) {
  const k = clamp(Number(t) || 0, 0, 1);
  _postureBlendScratch.radiusX = lerpValue(fromProfile?.radiusX ?? 1, toProfile?.radiusX ?? 1, k);
  _postureBlendScratch.radiusY = lerpValue(fromProfile?.radiusY ?? 1, toProfile?.radiusY ?? 1, k);
  _postureBlendScratch.longWidth = lerpValue(fromProfile?.longWidth ?? 1, toProfile?.longWidth ?? 1, k);
  _postureBlendScratch.longLength = lerpValue(fromProfile?.longLength ?? 1, toProfile?.longLength ?? 1, k);
  return _postureBlendScratch;
}

/**
 * 实体当前帧的坐/躺影子系数（含过渡进度）：
 * ① 起身过渡（_postureStandFrom）：从起身开始时的实际形状平滑回到站立；
 *    坐/躺下尚未播完就起身时，从当时的半程形状接续，不回到全坐/全躺。
 * ② 坐/躺进入过渡（_posture + _postureFrom/_postureStartedAt/_postureDurationMs）：
 *    站→坐、坐→躺等切换按目标剪辑时长平滑插值。
 * ③ 稳定姿态（或脚本直接设置、无过渡时间戳）：直接用该姿态系数。
 * 无姿态返回 null（站立，零回归）。
 * @param {Object} entity
 * @param {number} now - performance.now() 毫秒时钟
 */
function resolveEntityPostureShadowProfile(entity, now) {
  // 尸体/濒死实体一律按躺卧形态投影（横宽、纵扁、长影宽短），不再沿用站立椭圆影
  if (entity?.isCorpse === true || entity?.isDying === true || entity?.isDead === true) {
    return POSTURE_SHADOW_PROFILES.lie;
  }
  const standFrom = postureKey(entity?._postureStandFrom);
  if (standFrom) {
    const standDuration = Number(entity._postureStandDurationMs) || 0;
    const standStartedAt = Number(entity._postureStandStartedAt) || 0;
    const standProgress = standDuration > 0 ? clamp((now - standStartedAt) / standDuration, 0, 1) : 1;
    // 起身开始瞬间的形状：来自坐/躺进入过渡的当时进度（未播完就起身 → 从半程形状接续）
    let startProfile = POSTURE_SHADOW_PROFILES[standFrom] || null;
    const enterFrom = postureKey(entity?._postureFrom);
    const enterDuration = Number(entity?._postureDurationMs) || 0;
    const enterStartedAt = Number(entity?._postureStartedAt) || 0;
    if (enterDuration > 0) {
      const enterAtStand = clamp((standStartedAt - enterStartedAt) / enterDuration, 0, 1);
      if (enterAtStand < 1) {
        startProfile = blendPostureProfiles(
          POSTURE_SHADOW_PROFILES[enterFrom] || null, startProfile, enterAtStand);
      }
    }
    return blendPostureProfiles(startProfile, null, standProgress);
  }
  const posture = postureKey(entity?._posture);
  if (!posture) return null;
  const target = POSTURE_SHADOW_PROFILES[posture] || null;
  const enterDuration = Number(entity?._postureDurationMs) || 0;
  const enterStartedAt = Number(entity?._postureStartedAt) || 0;
  if (enterDuration > 0) {
    const progress = clamp((now - enterStartedAt) / enterDuration, 0, 1);
    // 站姿进入时 _postureFrom 为空 → 从全 1 插值到目标姿态
    return blendPostureProfiles(POSTURE_SHADOW_PROFILES[postureKey(entity?._postureFrom)] || null, target, progress);
  }
  return target;
}

/** 默认光照：光从左上方照射（影子朝右下偏），中高仰角。 */
const DEFAULT_LIGHTING = Object.freeze({
  directionX: -0.6,
  directionY: -0.8,
  elevation: 0.72,
  strength: 0.9
});

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export class ShadowRenderer {
  /**
   * @param {Object} [options]
   * @param {() => HTMLCanvasElement} [options.createCanvas] 离屏 Canvas 工厂（非浏览器宿主必须提供）
   */
  constructor(options = {}) {
    this._createCanvas = typeof options.createCanvas === 'function'
      ? options.createCanvas
      : (width, height) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return canvas;
      };
    /** 预烘焙的软椭圆贴图（正圆径向渐变，绘制时压扁成任意比例椭圆）。 */
    this._blob = null;
    // 影子参数对象池：renderEntityShadows 逐实体复用（params 在同一次迭代内消费完即弃，
    // 池化后热路径零分配；公开 API computeShadowParams 保持每次新对象不变）。
    this._shadowParams = { x: 0, y: 0, radiusX: 0, radiusY: 0, alpha: 0, air: 1, longShadow: null };
    this._shadowLong = { x: 0, y: 0, angle: 0, length: 0, height: 0, alpha: 0 };
  }

  /**
   * 解析光照配置：缺省字段回退默认值，方向向量归一化，点光源过滤非法项。
   * 返回独立对象（不持有调用方数组引用），可安全缓存于渲染管线。
   * @param {Object} [config] 场景光照配置
   * @returns {{directionX:number, directionY:number, elevation:number, strength:number, pointLights:Array}}
   */
  resolveLighting(config) {
    const dirX = Number.isFinite(config?.directionX) ? config.directionX : DEFAULT_LIGHTING.directionX;
    const dirY = Number.isFinite(config?.directionY) ? config.directionY : DEFAULT_LIGHTING.directionY;
    const length = Math.hypot(dirX, dirY);
    const inv = length > 1e-5 ? 1 / length : 0;
    const pointLights = [];
    if (Array.isArray(config?.pointLights)) {
      for (const light of config.pointLights) {
        const x = Number(light?.x);
        const y = Number(light?.y);
        const radius = Number(light?.radius);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !(radius > 0)) continue;
        pointLights.push({
          x, y, radius,
          strength: clamp(Number.isFinite(light?.strength) ? light.strength : 0.8, 0, 1.5)
        });
      }
    }
    return {
      directionX: dirX * inv,
      directionY: dirY * inv,
      elevation: clamp(Number.isFinite(config?.elevation) ? config.elevation : DEFAULT_LIGHTING.elevation, 0, 1),
      strength: clamp(Number.isFinite(config?.strength) ? config.strength : DEFAULT_LIGHTING.strength, 0, 1),
      pointLights
    };
  }

  /**
   * 计算一个物体的贴地阴影参数（脚底锚定椭圆近端焦点模型）。
   * 点光源影响强时返回双层影子：
   * - 本层（贴地椭圆）变淡（主光被点光夺走）；
   * - 附加 longShadow：沿背光方向按身高拉长的窄长影（长度 ∝ 身高 × 点光权重）。
   * @param {number} footX 脚底世界 X
   * @param {number} footY 脚底世界 Y（影子贴地点，跳跃时也保持不变）
   * @param {number} width 物体渲染宽度（px，决定影子大小）
   * @param {number} height 物体渲染身高（px，点光长影的长度基准）
   * @param {number} [elevation] 跳跃高度（px）：影子留在地面并缩小变淡
   * @param {Object} [lighting] 已解析的光照（缺省用内置默认）
   * @param {'sit'|'lie'|null} [posture] 姿态：坐/躺时贴地影与点光长影按姿态改宽
   * @returns {{x:number, y:number, radiusX:number, radiusY:number, alpha:number,
   *            longShadow:{x:number, y:number, angle:number, length:number, height:number, alpha:number}|null}}
   */
  computeShadowParams(footX, footY, width, height, elevation = 0, lighting = null, posture = null) {
    const light = lighting?.pointLights ? lighting : this.resolveLighting(lighting);
    return this._computeShadowParamsInto(
      footX, footY, width, height, elevation, light,
      { x: 0, y: 0, radiusX: 0, radiusY: 0, alpha: 0, air: 1, longShadow: null },
      { x: 0, y: 0, angle: 0, length: 0, height: 0, alpha: 0 },
      resolvePostureShadowProfile(posture)
    );
  }

  /**
   * computeShadowParams 的热路径核心：结果写入传入的 params/longShadow 对象（零分配）。
   * 仅 renderEntityShadows 使用——params 与 longShadow 在同一次迭代内消费完（立即绘制），
   * 调用方持有一对池化对象跨帧复用。字段语义与 computeShadowParams 完全一致。
   * @private
   */
  _computeShadowParamsInto(footX, footY, width, height, elevation, light, params, longShadow, postureProfile = null) {
    // 仰角越低，影子水平偏移越长；正头顶（elevation=1）几乎无偏移
    const horizontal = 1 - light.elevation;
    // 影子方向 = 光源来向的反方向
    let dx = -light.directionX * horizontal;
    let dy = -light.directionY * horizontal;
    // 点光源：对半径内实体按线性衰减加权混入方向（实体背光而立），
    // 同时记录最大点光权重与该点光的纯方向（决定贴地影变淡幅度与长影朝向）。
    // 光源本体（火堆等与光心重合的实体）跳过：不混方向、不产生长影，只保留基础影。
    let pointWeight = 0;
    let bestDdx = 0;
    let bestDdy = 0;
    let bestDist = 0;
    if (light.pointLights.length > 0) {
      for (let i = 0; i < light.pointLights.length; i++) {
        const pl = light.pointLights[i];
        const ddx = footX - pl.x;
        const ddy = footY - pl.y;
        const dist = Math.hypot(ddx, ddy);
        if (!Number.isFinite(dist) || dist >= pl.radius || dist < 2) continue;
        // 仅光心严格重合（dist<2px）视为光源本体（火堆实体自己）：无长影、不淡化。
        // 其他实体再近也保留点光效应——走近光源时长影应最长而非突然消失。
        const weight = (1 - dist / pl.radius) * pl.strength;
        dx += (ddx / dist) * weight;
        dy += (ddy / dist) * weight;
        if (weight > pointWeight) {
          pointWeight = weight;
          bestDdx = ddx;
          bestDdy = ddy;
          bestDist = dist;
        }
      }
    }
    pointWeight = clamp(pointWeight, 0, 1);
    const magnitude = Math.hypot(dx, dy);
    const m = Math.min(1.5, magnitude);
    const inv = magnitude > 1e-4 ? 1 / magnitude : 0;
    const unitX = dx * inv;
    const unitY = dy * inv;
    // 拉伸：光越斜/点光越近影子越长（沿主导轴放大、另一轴收缩的轴对齐近似，免逐实体旋转）
    // 坐/躺姿态：贴地椭圆按姿态系数改宽（坐姿收窄、躺姿横卧拉宽并压扁）
    const postureRx = postureProfile?.radiusX ?? 1;
    const postureRy = postureProfile?.radiusY ?? 1;
    const baseW = Math.max(6, width * 0.42);
    const baseRadiusX = baseW * postureRx;
    const baseRadiusY = baseW * 0.5 * postureRy;
    const stretch = 1 + Math.min(1, m) * 0.8;
    const dominanceX = Math.abs(unitX) / (Math.abs(unitX) + Math.abs(unitY) + 1e-5);
    const radiusX = baseRadiusX * (1 + (stretch - 1) * dominanceX);
    const radiusY = baseRadiusY * (1 + (stretch - 1) * (1 - dominanceX));
    // 锚定：脚底固定在椭圆近端（长轴焦点附近），椭圆从脚下向光反方向拖出——
    // 而不是椭圆整体漂移到脚边之外（点光源近处尤其明显）。正顶光（m≈0）时中心即脚底。
    // 点光越强，贴地影越收回脚底正下方（接触阴影贴脚，方向感交给长影表达）。
    const anchor = Math.min(1, m) * radiusX * 0.55 * (1 - 0.7 * pointWeight);
    // 跳跃：影子留在地面并按高度缩小
    const air = elevation > 0 ? 1 / (1 + elevation * 0.012) : 1;
    // 点光越强，贴地影越淡（最多淡 65%）：淡化的基础影被长影近端包裹，两层融合
    const alpha = clamp(light.strength * air * (1 - 0.65 * pointWeight), 0.05, 1);
    // 背光长影：只在点光明显时出现。方向严格取最强点光的"光源→人物"连线方向
    // （不与全局光混合）；卵形贴图旋转绘制：近脚窄、远离光源和人时发散，
    // 长度按身高拉出（贴火时 ≈ 2.1~2.3 倍身高）。
    let longShadowRef = null;
    if (pointWeight > 0.05 && height > 0 && bestDist > 0) {
      // 坐/躺姿态：长影长度按身形高度系数缩短，横向宽度按姿态单独倍率伸缩
      // （躺姿身材横向拉长 → 长影更宽更短；坐姿收窄缩短）。
      const postureLongLength = postureProfile?.longLength ?? 1;
      const postureLongWidth = postureProfile?.longWidth ?? 1;
      const lengthB = height * 3.4 * pointWeight * air * postureLongLength;
      // 整体向点光源方向平移，但近端（朝光侧）不越过基础影中心 65% 半径：
      // 长影从基础影内部"长出来"，与基础影无缝衔接，不会在人物和基础影之间露出空隙。
      // 平移上限按基础影沿光-人连线方向的椭圆半径 × 0.65 计算。
      const backX = bestDdx / bestDist;
      const backY = bestDdy / bestDist;
      const dirRadius = 1 / Math.sqrt((backX / radiusX) ** 2 + (backY / radiusY) ** 2);
      const shift = Math.min(height * 0.5 * postureLongLength, dirRadius * 0.65);
      longShadow.x = footX - backX * shift;
      longShadow.y = footY - backY * shift;
      longShadow.angle = Math.atan2(bestDdy, bestDdx);
      longShadow.length = lengthB;
      longShadow.height = lengthB * 1.2 * postureLongWidth; // 卵形发散高按姿态改宽（躺姿变宽，坐姿收窄）
      longShadow.alpha = clamp(light.strength * 0.85 * pointWeight * air, 0.05, 1);
      longShadowRef = longShadow;
    }
    params.x = footX + unitX * anchor;
    params.y = footY + unitY * anchor * 0.72;
    params.radiusX = radiusX * air;
    params.radiusY = radiusY * air;
    params.alpha = alpha;
    params.longShadow = longShadowRef;
    // 跳跃缩小系数：调用方用自定义半径/缩放覆盖 radius 后需乘回，否则跳跃缩小丢失
    params.air = air;
    return params;
  }

  /** 获取（必要时烘焙）软椭圆贴图。 @private */
  _ensureBlob() {
    if (this._blob) return this._blob;
    const size = 128;
    const canvas = this._createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
    // 平顶渐变：中心到 55% 半径保持 0.65，外圈衰减到 0。
    // 最终中心浓度 = 0.65 × strength(0.9) ≈ 58%，边缘柔和过渡防硬边。
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
    gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.65)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    this._blob = canvas;
    return canvas;
  }

  /**
   * 获取（必要时烘焙）点光长影的卵形贴图：一头小（脚底端）一头大（远端）的
   * 椭圆形，沿长度方向渐隐。三层递宽卵形叠加形成软边（一次性烘焙成本，
   * 仅点光附近绘制）。绘制时等比拉伸不改形状比例。
   * @private
   */
  _ensureConeBlob() {
    if (this._cone) return this._cone;
    const width = 288;
    const height = 128;
    const canvas = this._createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const cy = height / 2;
    const x0 = 24;       // 左端（脚底）圆心位置（预留左端椭圆弧 rx0=20 的外凸余量）
    const x1 = width - 16; // 右端（远端）最宽处
    const span = x1 - x0;
    // 沿长度渐隐：脚底端浓、远端淡
    const gradient = ctx.createLinearGradient(x0, 0, x1 + 14, 0);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.9)');
    gradient.addColorStop(0.7, 'rgba(0, 0, 0, 0.42)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    // 三层递宽卵形：外层淡而宽（软边发散），内层浓而窄（影芯）。
    // 两端都是原生椭圆弧（真圆头，无 quadratic 折角）：左端小半椭圆、右端大半椭圆。
    // [左端半高, 右端半高, 层透明度]
    const layers = [
      [10, 34, 0.4],
      [7, 26, 0.5],
      [4, 17, 0.55]
    ];
    for (const [r0, r1, k] of layers) {
      ctx.globalAlpha = k;
      ctx.fillStyle = gradient;
      ctx.beginPath();
      // 左端半椭圆（凸向左）：从顶点经左侧到脚底中点
      ctx.ellipse(x0, cy, 20, r0, 0, -Math.PI / 2, Math.PI / 2, true);
      // 下边：左端 → 右端的平滑外凸曲线
      ctx.bezierCurveTo(
        x0 + span * 0.34, cy + r0 * 1.04,
        x1 - span * 0.3, cy + r1 * 0.86,
        x1 - span * 0.08, cy + r1
      );
      // 右端半椭圆（凸向右）：从底经右侧到顶点
      ctx.ellipse(x1, cy, r1 * 0.45, r1, 0, Math.PI / 2, -Math.PI / 2, true);
      // 上边回程
      ctx.bezierCurveTo(
        x1 - span * 0.3, cy - r1 * 0.86,
        x0 + span * 0.34, cy - r0 * 1.04,
        x0, cy - r0
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this._cone = canvas;
    return canvas;
  }

  /**
   * 绘制点光长影：以脚底为原点旋转到背光方向，卵形贴图从脚底向外发散拉伸
   * （一头小一头大的椭圆形）。一次 save/translate/rotate/drawImage/restore，
   * 仅点光附近实体触发。
   * @param {CanvasRenderingContext2D} ctx
   * @param {{x:number, y:number, angle:number, length:number, height:number, alpha:number}} ls
   */
  drawConeShadow(ctx, ls) {
    const cone = this._ensureConeBlob();
    if (!cone || !(ls.length > 0)) return;
    ctx.save();
    ctx.translate(ls.x, ls.y);
    ctx.rotate(ls.angle);
    ctx.globalAlpha = ls.alpha;
    ctx.drawImage(cone, 0, -ls.height / 2, ls.length, ls.height);
    ctx.restore();
  }

  /**
   * 按参数绘制一次阴影（一次 drawImage；调用方负责 globalAlpha 生命周期）。
   * @param {CanvasRenderingContext2D} ctx
   * @param {{x:number, y:number, radiusX:number, radiusY:number, alpha:number}} params
   */
  drawShadow(ctx, params) {
    const blob = this._ensureBlob();
    if (!blob || !(params.radiusX > 0) || !(params.radiusY > 0)) return;
    ctx.globalAlpha = params.alpha;
    ctx.drawImage(
      blob,
      params.x - params.radiusX,
      params.y - params.radiusY,
      params.radiusX * 2,
      params.radiusY * 2
    );
  }

  /**
   * 解析实体用于阴影计算的体型（世界像素）。
   * shadowProfile.bodyWidth/bodyHeight 可显式声明「只按身体」的阴影体型（如主将大旗只按扛旗
   * 小兵计算，不按整张旗面精灵撑大基础影与点光长影）；未配置时回退 sprite.width/height × scale。
   * 返回共享 scratch（调用方立即消费，不得跨实体缓存）。
   * @private
   */
  _resolveShadowBodySize(sprite, shadowProfile) {
    const scale = Number(sprite.scale) > 0 ? Number(sprite.scale) : 1;
    const bodyWidth = Number(shadowProfile?.bodyWidth);
    const bodyHeight = Number(shadowProfile?.bodyHeight);
    _shadowBodyScratch.width = bodyWidth > 0 ? bodyWidth : (Number(sprite.width) || 32) * scale;
    _shadowBodyScratch.height = bodyHeight > 0 ? bodyHeight : (Number(sprite.height) || 48) * scale;
    return _shadowBodyScratch;
  }

  /**
   * 应用实体 shadowProfile 对贴地阴影参数的调整（radius/scale/shiftPx/liftPx）。
   * renderEntityShadows 与 resolveEntityShadowGround 共用，保证两处几何完全一致。
   * @private
   */
  _applyShadowProfileAdjustments(entity, shadowProfile, params, postureProfile) {
    // 可调参数（shadowProfile.radius / scale / liftPx / shiftPx）：
    // radius=贴地影横半径（px，设置后覆盖按精灵尺寸的自动推导，纵半径按椭圆扁率跟随）；
    // scale=影子大小倍率（默认 1）；liftPx=上移量（像素）；shiftPx=水平平移（正数左移）
    const shadowScale = Number.isFinite(shadowProfile?.scale) && shadowProfile.scale > 0
      ? shadowProfile.scale
      : 1;
    const customRadius = Number.isFinite(shadowProfile?.radius) && shadowProfile.radius > 0
      ? shadowProfile.radius
      : null;
    if (customRadius != null) {
      // 指定半径：横半径直接替换，纵半径保持原椭圆扁率。
      // 自定义半径覆盖的是"贴地基准尺寸"，跳跃缩小系数（params.air）必须乘回，
      // 否则跳跃时影子尺寸固定不变（只余 alpha 变淡），高度感丢失。
      // 坐/躺姿态的横向系数同样乘回（角色常配置 radius，姿态改宽不能因自定义半径失效）。
      const air = Number.isFinite(params.air) ? params.air : 1;
      const ratio = params.radiusY / params.radiusX;
      params.radiusX = customRadius * (postureProfile?.radiusX ?? 1) * air;
      params.radiusY = params.radiusX * ratio;
    }
    if (shadowScale !== 1) {
      params.radiusX *= shadowScale;
      params.radiusY *= shadowScale;
    }
    // 基础影水平位置微调（shadowProfile.shiftPx）：正数左移、负数右移。
    // 用于校正精灵锚点不在脚底正中导致的阴影中心偏移；只作用于贴地基础影，
    // 点光源长影的偏移由 longShiftPx / longLiftPx 单独控制。
    const shiftPx = Number.isFinite(shadowProfile?.shiftPx) ? shadowProfile.shiftPx : 0;
    if (shiftPx !== 0) params.x -= shiftPx;
    // 贴地影上移量统一用像素表达（shadowProfile.liftPx）：
    // 比例会随影高缩放，同数值在不同尺寸物体上位移不同，策划无法直观控制。
    // 显式 liftPx 对所有实体生效（可用于手动校准角色影子）；未配置时角色贴脚，
    // 物品/采集点默认上移 1/3 影高（旧数据的比例字段 lift 自动折算成像素）。
    const isCorpse = entity.isCorpse === true || entity.isDying === true || entity.isDead === true;
    const isCharacter = isCorpse || CHARACTER_ENTITY_TYPES.includes(entity.type);
    let liftPx = 0;
    if (Number.isFinite(shadowProfile?.liftPx)) {
      liftPx = Math.max(0, shadowProfile.liftPx);
    } else if (isCorpse) {
      // 尸体横躺在身体中心（原身高一半高度处）：影子上移到躯干下方，配合横宽椭圆贴合侧躺体型
      const bodyH = Number(entity.getComponent?.('sprite')?.height) || 48;
      liftPx = bodyH * 0.42;
    } else if (!isCharacter) {
      if (Number.isFinite(shadowProfile?.lift)) {
        liftPx = params.radiusY * 2 * clamp(shadowProfile.lift, 0, 1);
      } else {
        liftPx = params.radiusY * 2 / 3;
      }
    }
    if (liftPx > 0) params.y -= liftPx;
  }

  /**
   * 求实体当前贴地阴影在实际画面中的椭圆几何（与 renderEntityShadows 完全同源：
   * 含光照/点光源/姿态过渡/shadowProfile 调整）。供点选选中框「对准阴影」等表现复用；
   * 不绘制、不修改渲染池对象（独立临时对象，仅供单次调用消费）。
   * @param {Object} entity
   * @param {{lighting?:Object|null, now?:number}} [options]
   * @returns {{x:number, y:number, radiusX:number, radiusY:number}|null}
   */
  resolveEntityShadowGround(entity, options = {}) {
    if (!entity || entity.active === false || entity.isSoulState === true) return null;
    const shadowProfile = entity.shadowProfile || null;
    if (shadowProfile?.ground === false) return null;
    const sprite = entity.getComponent?.('sprite');
    if (!sprite || sprite.visible === false) return null;
    const position = entity.getComponent?.('transform')?.position;
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
    const light = options.lighting?.pointLights
      ? options.lighting
      : this.resolveLighting(options.lighting);
    const body = this._resolveShadowBodySize(sprite, shadowProfile);
    const width = body.width;
    const height = body.height;
    const postureNow = Number.isFinite(options.now) ? options.now : performance.now();
    const postureProfile = resolveEntityPostureShadowProfile(entity, postureNow);
    const params = { x: 0, y: 0, radiusX: 0, radiusY: 0, alpha: 0, air: 1, longShadow: null };
    const longShadow = { x: 0, y: 0, angle: 0, length: 0, height: 0, alpha: 0 };
    this._computeShadowParamsInto(
      position.x,
      position.y,
      width,
      height,
      position.elevation || 0,
      light,
      params,
      longShadow,
      postureProfile
    );
    this._applyShadowProfileAdjustments(entity, shadowProfile, params, postureProfile);
    return { x: params.x, y: params.y, radiusX: params.radiusX, radiusY: params.radiusY };
  }

  /**
   * 实体阴影批量 pass：所有实体影子在实体绘制前一批画完
   * （只切 globalAlpha、无 fillStyle/渐变创建，成本 ≈ 实体数 × 一次 drawImage）。
   * 覆盖所有带可见 sprite 的实体（角色/NPC/敌人/道具/物品/尸体/采集点等）；
   * 尸体、道具等路过点光源同样产生长影。仅灵魂状态（半透明鬼魂）不投影。
   * @param {CanvasRenderingContext2D} ctx 已应用相机变换的上下文
   * @param {Array} entities ECS 实体列表
   * @param {Object} [options]
   * @param {{left:number,top:number,right:number,bottom:number}} [options.viewBounds] 相机视野（世界坐标）
   * @param {Object} [options.lighting] 光照配置（scene.lighting 或管线组装）
   */
  renderEntityShadows(ctx, entities, options = {}) {
    if (!Array.isArray(entities) || entities.length === 0) return;
    const blob = this._ensureBlob();
    if (!blob) return;
    // 已解析光照（管线 _shadowLightingRuntime）直接透传——resolveLighting 每帧重建
    // 对象+点光数组是纯浪费；与 computeShadowParams 的透传守卫同款。
    const light = options.lighting?.pointLights
      ? options.lighting
      : this.resolveLighting(options.lighting);
    // 逐实体复用的参数对象（消费在同一次迭代内完成：读字段→立即绘制→下一实体覆写）
    const params = this._shadowParams;
    const longShadow = this._shadowLong;
    const viewBounds = options.viewBounds || null;
    const pad = 160; // 阴影可能外扩的余量
    // 姿态阴影过渡按帧时钟插值（坐/躺/起身过程中阴影随动作平滑变化）
    const postureNow = performance.now();
    ctx.save();
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (!entity || entity.active === false) continue;
      // 灵魂状态（半透明鬼魂）不投影；尸体正常投影（含点光长影）
      if (entity.isSoulState === true) continue;
      // 实体阴影配置（场景编辑器/内容定义的 shadow 块）：
      // ground=false → 整个实体无阴影（如烤肉架等发光/贴地物）；
      // bodyWidth/bodyHeight → 只按身体体型计算阴影（如主将大旗不算旗面精灵）
      const shadowProfile = entity.shadowProfile || null;
      if (shadowProfile?.ground === false) continue;
      const sprite = entity.getComponent?.('sprite');
      if (!sprite || sprite.visible === false) continue;
      const position = entity.getComponent?.('transform')?.position;
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
      if (viewBounds &&
        (position.x < viewBounds.left - pad || position.x > viewBounds.right + pad ||
         position.y < viewBounds.top - pad || position.y > viewBounds.bottom + pad)) {
        continue;
      }
      const body = this._resolveShadowBodySize(sprite, shadowProfile);
      const width = body.width;
      const height = body.height;
      // 坐/躺姿态：贴地椭圆与点光长影的形状系数（站立为 null，零回归）。
      // 进入/起身过渡期间按动画进度平滑插值，避免阴影在动作首帧整块突变。
      const postureProfile = resolveEntityPostureShadowProfile(entity, postureNow);
      this._computeShadowParamsInto(
        position.x, position.y, width, height, position.elevation || 0, light,
        params, longShadow, postureProfile
      );
      // 可调参数（shadowProfile.radius / scale / liftPx / shiftPx）与 resolveEntityShadowGround 同源
      this._applyShadowProfileAdjustments(entity, shadowProfile, params, postureProfile);
      // 长影在下、贴地影在上：长影为卵形旋转绘制（沿火-人连线发散），成本可忽略。
      // long=false → 该实体不产生点光长影（基础影保留）
      if (params.longShadow && shadowProfile?.long !== false) {
        // 点光源长影微调（shadowProfile.longShiftPx / longLiftPx）：
        // 标定基准 = 人物在点光源右侧、光-人连线水平时的对齐量——
        // longShiftPx 沿「光-人连线」作用（基准方位下即水平左右），
        // longLiftPx 沿「连线的垂直方向」作用（基准方位下即屏幕上下，正=向上）。
        // 其他方位不直接套用数值：偏移向量随光源方位自动旋转，幅度按基础影椭圆
        // 在对应方向的方向半径比缩放——椭圆各方向半径不同，水平标定值换算到
        // 斜向/竖向必须按椭圆圈收敛/放大，否则对齐随方位漂移。
        const longLiftPx = Number.isFinite(shadowProfile?.longLiftPx) ? shadowProfile.longLiftPx : 0;
        const longShiftPx = Number.isFinite(shadowProfile?.longShiftPx) ? shadowProfile.longShiftPx : 0;
        if (longLiftPx !== 0 || longShiftPx !== 0) {
          const ls = params.longShadow;
          // toward = 人物→光源 单位向量；perp = 其左法线（基准方位光在左时 = 屏幕正上）
          const towardX = -Math.cos(ls.angle);
          const towardY = -Math.sin(ls.angle);
          const perpX = -towardY;
          const perpY = towardX;
          const invRx = 1 / Math.max(1e-3, params.radiusX);
          const invRy = 1 / Math.max(1e-3, params.radiusY);
          // 椭圆方向半径比：along 的参考基准 = 水平方向半径 radiusX，across 参考 = 竖直半径 radiusY
          const scaleAlong = invRx / Math.sqrt((towardX * invRx) ** 2 + (towardY * invRy) ** 2);
          const scaleAcross = invRy / Math.sqrt((perpX * invRx) ** 2 + (perpY * invRy) ** 2);
          const along = longShiftPx * scaleAlong;
          const across = longLiftPx * scaleAcross;
          ls.x += towardX * along + perpX * across;
          ls.y += towardY * along + perpY * across;
        }
        this.drawConeShadow(ctx, params.longShadow);
      }
      ctx.globalAlpha = params.alpha;
      ctx.drawImage(
        blob,
        params.x - params.radiusX,
        params.y - params.radiusY,
        params.radiusX * 2,
        params.radiusY * 2
      );
    }
    ctx.restore();
  }
}

export default ShadowRenderer;
