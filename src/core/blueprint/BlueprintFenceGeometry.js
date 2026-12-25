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
 * BlueprintFenceGeometry - 营地栅栏环纯几何（框架层单一来源）
 *
 * 运行时成圈（宿主 CampFoundationFlow）与编辑器蓝图预览（editor/BlueprintFencePreview）
 * 共用同一份环顶点/段离散化/门位推导——禁止编辑器另写一份几何换算（与骨骼采样
 * 「编辑器预览必须=运行时表现」同一约定）。
 *
 * 数据模型：环 = 闭合折线顶点（世界坐标）→ 边按标准段长离散化生成段；门位边整条产出门件；
 * 角柱点随段规划返回（跳过与门位边相邻的角）。
 * 2.5D：世界 y 轴按 0.6 压缩（引擎黄金角散布/复活圈同款透视比）。
 * 全部为纯函数：输入顶点/参数，输出新数据或规划结果，不持有运行时状态。
 */

/** 圆形采样顶点数（顶点越密，近似弧线越平滑；段长离散化在边上二次切分）。 */
export const CIRCLE_VERTEX_COUNT = 12;
/** 环顶点数下限（低于 3 无法闭合）。 */
export const MIN_VERTEX_COUNT = 3;
/** 相邻顶点最小间距（px）：低于此值的移动/加点被拒绝，防止段退化重叠。 */
export const MIN_VERTEX_SPACING = 24;
/** 2.5D 纵向透视压缩比（与黄金角散布/复活圈同源）。 */
export const Y_SCALE = 0.6;
/** 斜 45° 营型归一化轮廓整体收缩系数（2026-12-24：菱形横展过宽，收 30% 让栅栏范围比原轴向环略小；继续缩小会让固定尺寸建筑超出环导致无法扎营）。 */
export const ISO45_PRESET_SHRINK = 0.7;
/** 圆营（circle 预设）原始椭圆纵横比：raw 半宽 1 × 半高 0.66，经 projectIso45 旋成斜 45° 椭圆。 */
export const ISO45_CAMP_CIRCLE_RY = 0.66;
/** 2.5D 地面贴合（transform.groundAlign）最小水平轴系数（EntityRenderer2D 与编辑器预览共用单一来源）。 */
export const GROUND_ALIGN_MIN_COS = 0.35;
/** 默认营门关门贴图 id（与运行时 fenceConfig.gateImageId 同口径）。 */
export const DEFAULT_FENCE_GATE_IMAGE_ID = 's12.structure.yamenGate';
/** 默认营门开门贴图 id（与默认关门贴图同画布 180×110）。 */
export const DEFAULT_FENCE_GATE_OPEN_IMAGE_ID = 's12.structure.yamenGateOpen';
/** 默认每环营门数上限（与运行时 fenceConfig.gateLimit 同口径）。 */
export const DEFAULT_FENCE_GATE_LIMIT = 2;
/** 玩家选址最小半径（CampSitePanel 尺寸档 540/660/780 最小档），用于蓝图环模板最小间距换算。 */
export const MIN_SITE_RADIUS = 540;
/** 玩家扎营尺寸三档（大→中→小）；地形贴合自动降档按此顺序向下尝试。 */
export const CAMP_SITE_RADIUS_TIERS = Object.freeze([780, 660, 540]);
/** 地形贴合射线安全边距（px）：栅栏环离障碍/水体/树木保持的最小净空。 */
export const TERRAIN_FIT_MARGIN = 20;
/** 地形贴合周向采样射线数（角度越密越贴合，成本线性增长；36 条兼顾贴合与选址移动响应）。 */
export const TERRAIN_FIT_ANGLE_COUNT = 36;
/** 地形贴合径向采样步长（px）。 */
export const TERRAIN_FIT_RADIAL_STEP = 24;

/** 营型预设清单（蓝图编辑器新建营型的可选标准形；label 为默认显示名）。 */
export const FENCE_SHAPE_PRESET_LIST = Object.freeze([
  Object.freeze({ id: 'circle', label: '圆营' }),
  Object.freeze({ id: 'square', label: '方营' }),
  Object.freeze({ id: 'straight', label: '直营' }),
  Object.freeze({ id: 'hexagon', label: '六角营' }),
  Object.freeze({ id: 'octagon', label: '八门营' }),
  Object.freeze({ id: 'sixflower', label: '六花营' }),
  Object.freeze({ id: 'yanyue', label: '偃月营' }),
  Object.freeze({ id: 'square_fort', label: '重垒方营' })
]);

/**
 * 营型门样式增强（2026-12-24）：门宽按材质标准段长倍率、门高按材质高度倍率，
 * 让不同营型的营门有明显体量差异（重垒方营门楼最宽最高，圆营/六花营较窄）。
 * 运行/预览门件宽度 = segmentLength × gateLengthFactor；门高 = style.height × 1.1 × gateHeightScale。
 */
export const FENCE_PRESET_GATE_VISUALS = Object.freeze({
  circle: Object.freeze({ gateLengthFactor: 1.4, gateHeightScale: 1 }),
  square: Object.freeze({ gateLengthFactor: 1.6, gateHeightScale: 1 }),
  straight: Object.freeze({ gateLengthFactor: 1.8, gateHeightScale: 1.05 }),
  hexagon: Object.freeze({ gateLengthFactor: 1.4, gateHeightScale: 1 }),
  octagon: Object.freeze({ gateLengthFactor: 1.8, gateHeightScale: 1.15 }),
  sixflower: Object.freeze({ gateLengthFactor: 1.4, gateHeightScale: 1 }),
  yanyue: Object.freeze({ gateLengthFactor: 1.7, gateHeightScale: 1.1 }),
  square_fort: Object.freeze({ gateLengthFactor: 2, gateHeightScale: 1.25 })
});

/** 解析营型门样式视觉参数（未知营型回退默认 1.6 倍门宽 / 1 倍门高）。 */
export function resolveFencePresetGateVisual(preset) {
  const key = typeof preset === 'string' && preset.trim() ? preset.trim() : '';
  const found = FENCE_PRESET_GATE_VISUALS[key] || null;
  const gateLengthFactor = Number(found?.gateLengthFactor);
  const gateHeightScale = Number(found?.gateHeightScale);
  return {
    gateLengthFactor: Number.isFinite(gateLengthFactor) && gateLengthFactor > 0 ? gateLengthFactor : 1.6,
    gateHeightScale: Number.isFinite(gateHeightScale) && gateHeightScale > 0 ? gateHeightScale : 1
  };
}

/**
 * 斜 45° 2.5D 地面投影（据点/营地/城防统一口径，绕原点）：
 * 先把屏幕坐标还原到地面（y / Y_SCALE）并顺时针旋转 45°，再按 Y_SCALE 压缩回屏幕，
 * 使矩形营寨/坞壁在屏幕上呈菱形（下缘两条边朝左下、右下），面积保持、空格容纳关系不变。
 */
export function projectIso45(x, y) {
  const px = finiteNumber(x);
  const py = finiteNumber(y);
  if (px === null || py === null) return { x: 0, y: 0 };
  return {
    x: (px - py / Y_SCALE) * Math.SQRT1_2,
    y: (px * Y_SCALE + py) * Math.SQRT1_2
  };
}

/** 斜 45° 2.5D 地面逆投影（屏幕/世界坐标还原为未旋转的地面轴向坐标）。 */
export function unprojectIso45(x, y) {
  const px = finiteNumber(x);
  const py = finiteNumber(y);
  if (px === null || py === null) return { x: 0, y: 0 };
  return {
    x: (px + py / Y_SCALE) * Math.SQRT1_2,
    y: (-px * Y_SCALE + py) * Math.SQRT1_2
  };
}

/**
 * 圆营（circle 预设）斜 45° 2.5D 投影后的连续椭圆参数（归一化：乘以营地半径即世界像素）。
 * 与 buildNormalizedFencePresetVertices('circle') 同源：原始椭圆 (1, ISO45_CAMP_CIRCLE_RY)
 * 经 projectIso45 线性变换与 ISO45_PRESET_SHRINK 收缩得到的像椭圆：
 *   a/b = 长/短半轴，rotation = 长轴朝向（弧度），cos/sin = 长轴单位向量。
 * 主将大旗影响范围（绘制与玩法判定）与营地同形同半径，统一读此常量。
 */
export const ISO45_CAMP_ELLIPSE = (() => {
  const k = ISO45_PRESET_SHRINK * Math.SQRT1_2;
  // projectIso45 线性矩阵 [[1/√2, -1/(Y_SCALE·√2)], [Y_SCALE/√2, 1/√2]] 作用于 raw 椭圆 diag(1, RY) 再乘收缩系数
  const m00 = k;
  const m01 = -k * ISO45_CAMP_CIRCLE_RY / Y_SCALE;
  const m10 = k * Y_SCALE;
  const m11 = k * ISO45_CAMP_CIRCLE_RY;
  // 像椭圆 = M 映射单位圆：半轴 = M Mᵀ 特征值平方根，long 轴方向 = 最大特征值对应特征向量
  const s00 = m00 * m00 + m01 * m01;
  const s01 = m00 * m10 + m01 * m11;
  const s11 = m10 * m10 + m11 * m11;
  const mid = (s00 + s11) / 2;
  const spread = Math.hypot((s00 - s11) / 2, s01);
  const a = Math.sqrt(mid + spread);
  const b = Math.sqrt(Math.max(1e-9, mid - spread));
  const rotation = 0.5 * Math.atan2(2 * s01, s00 - s11);
  return Object.freeze({ a, b, rotation, cos: Math.cos(rotation), sin: Math.sin(rotation) });
})();

/** 偏移 (dx,dy) 是否落在按 radius 缩放的斜 45° 圆营椭圆内（与营地半径同口径）。 */
export function isInsideIso45CampEllipse(dx, dy, radius) {
  const r = Number(radius) || 0;
  if (!(r > 0)) return false;
  const u = (dx * ISO45_CAMP_ELLIPSE.cos + dy * ISO45_CAMP_ELLIPSE.sin) / (ISO45_CAMP_ELLIPSE.a * r);
  const v = (-dx * ISO45_CAMP_ELLIPSE.sin + dy * ISO45_CAMP_ELLIPSE.cos) / (ISO45_CAMP_ELLIPSE.b * r);
  return u * u + v * v <= 1;
}

/**
 * 内置栅栏材质默认参数（工程内容库 `library.fenceStyles` 缺省/测试环境兜底）。
 * 栅栏材质已资产化到内容库（2026-12-25）：编辑器内容库「栅栏材质」可增删改贴图/尺寸/血量，
 * 解析时按 DEFAULT_FENCE_STYLES ← 内容库 fenceStyles ← 运行时覆盖（costs 等）合并，见 mergeFenceStyles。
 * 编辑器预览用纯视觉字段，不引用战斗/经济数值，也不反向依赖 demo 配置。
 */
export const DEFAULT_FENCE_STYLES = Object.freeze({
  wood: Object.freeze({
    name: '木栅栏', imageId: 's10.construction.simpleWall',
    gateImageId: 's12.structure.yamenGate', gateOpenImageId: 's12.structure.yamenGateOpen',
    width: 150, height: 100, segmentLength: 110, thickness: 12, maxHp: 120
  }),
  barricade: Object.freeze({
    name: '拒马', imageId: 's10.construction.barricade',
    gateImageId: 's12.structure.yamenGate', gateOpenImageId: 's12.structure.yamenGateOpen',
    width: 128, height: 84, segmentLength: 96, thickness: 14, maxHp: 180
  }),
  wall: Object.freeze({
    name: '土垒', imageId: 's10.construction.earthRampart',
    gateImageId: 's12.structure.yamenGate', gateOpenImageId: 's12.structure.yamenGateOpen',
    width: 150, height: 100, segmentLength: 130, thickness: 20, maxHp: 300
  }),
  stone: Object.freeze({
    name: '石垒', imageId: 's10.construction.stoneRampart',
    gateImageId: 's12.structure.yamenGate', gateOpenImageId: 's12.structure.yamenGateOpen',
    width: 150, height: 100, segmentLength: 124, thickness: 26, maxHp: 420
  }),
  cityWall: Object.freeze({
    name: '城墙', imageId: 'city.structure.wall',
    gateImageId: 'city.structure.gateArch', gateOpenImageId: 'city.structure.gateArchOpen',
    width: 160, height: 96, segmentLength: 140, thickness: 28, maxHp: 600
  }),
  cityWallSmall: Object.freeze({
    name: '城墙·小', imageId: 'city.structure.wall',
    gateImageId: 'city.structure.gateArch', gateOpenImageId: 'city.structure.gateArchOpen',
    width: 120, height: 72, segmentLength: 112, thickness: 22, maxHp: 480
  })
});

/** 栅栏材质可合并字段（内容库 fenceStyles / 运行时覆盖写入这些字段；其余附加字段如 costs 原样保留）。 */
const FENCE_STYLE_MERGE_FIELDS = ['name', 'imageId', 'gateImageId', 'gateOpenImageId', 'width', 'height', 'segmentLength', 'thickness', 'maxHp'];

/** 规范化栅栏材质清单为 [id, definition] 列表：兼容内容库数组（含 id 字段）与运行时/预览对象表。 */
function normalizeFenceStyleEntries(styles) {
  if (!styles) return [];
  if (Array.isArray(styles)) {
    return styles
      .filter(entry => entry && typeof entry === 'object' && typeof entry.id === 'string' && entry.id.trim())
      .map(entry => [entry.id.trim(), entry]);
  }
  if (typeof styles === 'object') {
    return Object.entries(styles).filter(([id, entry]) => (
      typeof id === 'string' && id.trim() && entry && typeof entry === 'object'
    ));
  }
  return [];
}

/**
 * 合并栅栏材质定义（编辑器预览 / 内容库 / 运行时共用单一来源）：
 * 内置 DEFAULT_FENCE_STYLES ← 工程内容库 `library.fenceStyles` ← 运行时覆盖（fenceConfig.styles，如 costs/数值）。
 * 只合并已定义字段：运行时覆盖未写贴图字段时不会清空内容库的 imageId / gateImageId / gateOpenImageId；
 * 内容库新增的自定义材质 id 可直接被蓝图 fenceDefaults.style / 运行时配置引用。
 * @param {Array<{id:string}>|Object<string,Object>|null} libraryStyles - 内容库 fenceStyles
 * @param {Object<string,Object>|null} runtimeOverrides - 运行时 fenceConfig.styles（数值/消耗覆盖）
 * @returns {Object<string,Object>} 合并后的材质表
 */
export function mergeFenceStyles(libraryStyles = null, runtimeOverrides = null) {
  const merged = {};
  for (const [id, style] of Object.entries(DEFAULT_FENCE_STYLES)) merged[id] = { ...style };
  const apply = (source) => {
    for (const [rawId, entry] of normalizeFenceStyleEntries(source)) {
      const id = rawId.trim();
      const next = { ...(merged[id] || {}) };
      for (const field of FENCE_STYLE_MERGE_FIELDS) {
        const value = entry[field];
        if (value === undefined || value === null || value === '') continue;
        if (typeof value === 'string') {
          if (value.trim()) next[field] = value.trim();
          continue;
        }
        const num = Number(value);
        if (Number.isFinite(num) && num > 0) next[field] = num;
      }
      // 保留附加字段（costs 等运行时/内容字段）
      for (const key of Object.keys(entry)) {
        if (key === 'id' || FENCE_STYLE_MERGE_FIELDS.includes(key)) continue;
        next[key] = entry[key];
      }
      // 关门贴图被覆盖却未给开门贴图：不沿用旧开门图，避免关/开贴图错配（解析回退关门图）
      const hasGate = typeof entry.gateImageId === 'string' && entry.gateImageId.trim();
      const hasGateOpen = typeof entry.gateOpenImageId === 'string' && entry.gateOpenImageId.trim();
      if (hasGate && !hasGateOpen) delete next.gateOpenImageId;
      merged[id] = next;
    }
  };
  apply(libraryStyles);
  apply(runtimeOverrides);
  return merged;
}

const distance = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const finiteNumber = (value) => (
  value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
    ? Number(value)
    : null
);
const round2 = (value) => Math.round(value * 100) / 100;
const round4 = (value) => Math.round(value * 10000) / 10000;

/**
 * 形状 → 顶点序列（闭合折线，世界坐标）。
 * @param {{shape:'circle'|'square'|'hexagon'|'octagon', center:{x,y}, radius:number}} spec
 * @returns {Array<[number, number]>} 顶点数组（最后一个顶点不重复首顶点，环由遍历闭合）
 */
export function buildRingVertices({ shape = 'circle', center = { x: 0, y: 0 }, radius = 200 } = {}) {
  const cx = Number(center?.x) || 0;
  const cy = Number(center?.y) || 0;
  const r = Math.max(60, Number(radius) || 200);
  const vertices = [];
  if (shape === 'square') {
    // 方形营寨：宽 2r，高 2r×0.6（2.5D 纵向压缩），四角顶点
    vertices.push([cx - r, cy - r * Y_SCALE], [cx + r, cy - r * Y_SCALE],
      [cx + r, cy + r * Y_SCALE], [cx - r, cy + r * Y_SCALE]);
    return vertices;
  }
  if (shape === 'hexagon' || shape === 'octagon') {
    // 正多边形营寨（2026-12-11 营地选址）：从正北起顺时针采样，2.5D 纵向压缩与圆/方同源
    const sides = shape === 'hexagon' ? 6 : 8;
    for (let index = 0; index < sides; index += 1) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / sides;
      vertices.push([
        Math.round((cx + Math.cos(angle) * r) * 100) / 100,
        Math.round((cy + Math.sin(angle) * r * Y_SCALE) * 100) / 100
      ]);
    }
    return vertices;
  }
  // 圆形（椭圆近似）：从正北起顺时针采样
  for (let index = 0; index < CIRCLE_VERTEX_COUNT; index += 1) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / CIRCLE_VERTEX_COUNT;
    vertices.push([
      Math.round((cx + Math.cos(angle) * r) * 100) / 100,
      Math.round((cy + Math.sin(angle) * r * Y_SCALE) * 100) / 100
    ]);
  }
  return vertices;
}

/** 顶点数/指定最小间距守卫：返回 null（合法）或拒绝原因码。 */
export function validateVertexSpacing(vertices = [], minSpacing = MIN_VERTEX_SPACING) {
  if (!Array.isArray(vertices) || vertices.length < MIN_VERTEX_COUNT) return 'tooFewVertices';
  const spacing = Math.max(1, Number(minSpacing) || MIN_VERTEX_SPACING);
  for (let index = 0; index < vertices.length; index += 1) {
    if (!Array.isArray(vertices[index])) return 'invalidVertex';
    const ax = finiteNumber(vertices[index][0]);
    const ay = finiteNumber(vertices[index][1]);
    const next = vertices[(index + 1) % vertices.length];
    const bx = Array.isArray(next) ? finiteNumber(next[0]) : null;
    const by = Array.isArray(next) ? finiteNumber(next[1]) : null;
    if (ax === null || ay === null || bx === null || by === null) return 'invalidVertex';
    if (distance(ax, ay, bx, by) < spacing) return 'vertexTooClose';
  }
  return null;
}

/** 顶点数/间距守卫（运行时标准间距 MIN_VERTEX_SPACING=24）：返回 null（合法）或拒绝原因码。 */
export function validateVertices(vertices = []) {
  return validateVertexSpacing(vertices, MIN_VERTEX_SPACING);
}

/** 门件标准宽度相对标准段长的倍率（长边整条作门会被拉成巨门，只取一段标准宽度居中放置）。 */
const GATE_LENGTH_FACTOR = 1.6;
/** 门件最小宽度（px），避免短边门过窄。 */
const GATE_MIN_LENGTH = 96;

/**
 * 环 → 段规划：边按段长离散化；门位边在该边中点居中放置一个标准宽度的门件，
 * 门两侧剩余边段继续按段长拆分为普通栅栏段（防止方营/偃月营等长边整条被渲染成拉伸巨门）。
 * @param {Object} spec
 * @param {Array<[number, number]>} spec.vertices - 闭合折线顶点（世界坐标）
 * @param {number} spec.segmentLength - 标准段长（材质造型决定）
 * @param {number[]} [spec.gateEdges] - 门位边下标集合
 * @param {number} [spec.gateLength] - 门件标准宽度（缺省 max(96, 段长×1.6)，且不超过门位边长）
 * @returns {{segments:Array, gates:Array, vertexPosts:Array, error:string|null}}
 *   segments: {x,y,angle,length,edgeIndex,pieceIndex}（中点/朝向/长度，angle 为边方向弧度）
 *   gates:    {edgeIndex,x,y,angle,length}（x/y 为门位边中点，length 为实际门宽）
 *   vertexPosts: {x,y,index}（角柱，跳过与门位边相邻的角，避免与门件重叠）
 */
export function planRingSegments({ vertices = [], segmentLength = 96, gateEdges = [], gateLength = null } = {}) {
  const error = validateVertices(vertices);
  if (error) return { segments: [], gates: [], vertexPosts: [], error };
  const length = Math.max(48, Number(segmentLength) || 96);
  const requestedGateLength = Number(gateLength);
  const gateMaxLength = Math.max(
    GATE_MIN_LENGTH,
    Number.isFinite(requestedGateLength) && requestedGateLength > 0
      ? requestedGateLength
      : length * GATE_LENGTH_FACTOR
  );
  const gateSet = new Set((Array.isArray(gateEdges) ? gateEdges : [])
    .map(edge => Math.floor(Number(edge)))
    .filter(edge => Number.isInteger(edge) && edge >= 0 && edge < vertices.length));
  const segments = [];
  const gates = [];
  const gateVertexIndexes = new Set();
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const edgeLength = distance(ax, ay, bx, by);
    const angle = Math.atan2(by - ay, bx - ax);
    if (gateSet.has(edgeIndex)) {
      const fittedGateLength = Math.min(edgeLength, gateMaxLength);
      gates.push({ edgeIndex, x: (ax + bx) / 2, y: (ay + by) / 2, angle, length: fittedGateLength });
      gateVertexIndexes.add(edgeIndex);
      gateVertexIndexes.add((edgeIndex + 1) % vertices.length);
      const remainder = edgeLength - fittedGateLength;
      if (remainder > 1e-6 && edgeLength > 0) {
        const halfRatio = (fittedGateLength / edgeLength) / 2;
        let pieceIndex = 0;
        const pushSpan = (t0, t1) => {
          const spanLength = (t1 - t0) * edgeLength;
          if (!(spanLength > 1)) return;
          const count = Math.max(1, Math.ceil(spanLength / length));
          for (let piece = 0; piece < count; piece += 1) {
            const a = t0 + (t1 - t0) * (piece / count);
            const b = t0 + (t1 - t0) * ((piece + 1) / count);
            segments.push({
              edgeIndex,
              pieceIndex,
              x: ax + (bx - ax) * (a + b) / 2,
              y: ay + (by - ay) * (a + b) / 2,
              angle,
              length: (b - a) * edgeLength
            });
            pieceIndex += 1;
          }
        };
        pushSpan(0, 0.5 - halfRatio);
        pushSpan(0.5 + halfRatio, 1);
      }
      continue;
    }
    const count = Math.max(1, Math.ceil(edgeLength / length));
    for (let piece = 0; piece < count; piece += 1) {
      const t0 = piece / count;
      const t1 = (piece + 1) / count;
      segments.push({
        edgeIndex,
        pieceIndex: piece,
        x: ax + (bx - ax) * (t0 + t1) / 2,
        y: ay + (by - ay) * (t0 + t1) / 2,
        angle,
        length: edgeLength * (t1 - t0)
      });
    }
  }
  const vertexPosts = vertices
    .map((entry, index) => ({ x: entry[0], y: entry[1], index }))
    .filter(entry => !gateVertexIndexes.has(entry.index));
  return { segments, gates, vertexPosts, error: null };
}

/** 默认门位边：取边中点最靠南（y 最大）的一条——朝向既有营门/入口方向。 */
export function defaultGateEdge(vertices) {
  if (!Array.isArray(vertices) || vertices.length < 2) return 0;
  let best = 0;
  let bestY = -Infinity;
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const midY = (ay + by) / 2;
    if (midY > bestY) {
      bestY = midY;
      best = edgeIndex;
    }
  }
  return best;
}

/**
 * 多营门默认门位：南门为基准，按边数均匀分布（受 gateLimit 限制）。
 * @param {Array<[number, number]>} vertices - 闭合折线顶点
 * @param {number} count - 期望门数（向下取整，最小 1）
 * @param {{gateLimit?:number}} [options] - 门数上限（宿主栅栏配置 fenceConfig.gateLimit 同口径）
 * @returns {number[]} 门位边下标集合
 */
export function defaultGateEdges(vertices, count = 1, { gateLimit = 2 } = {}) {
  if (!Array.isArray(vertices) || vertices.length < 2) return [0];
  const limit = Math.max(1, Number(gateLimit) || 2);
  const total = Math.max(1, Math.min(limit, vertices.length, Math.floor(Number(count) || 1)));
  const base = defaultGateEdge(vertices);
  const gates = new Set([base]);
  let step = 1;
  while (gates.size < total && step < vertices.length) {
    gates.add((base + Math.round((vertices.length * step) / total)) % vertices.length);
    step += 1;
  }
  return [...gates];
}

/**
 * 解析栅栏材质视觉参数（编辑器真贴图预览与运行时配置共用同一解析顺序）：
 * 以 mergeFenceStyles(styles) 合并（内置默认 ← 内容库 fenceStyles ← 运行时覆盖），取 styles[styleKey]；
 * 未命中回退 wood。调用方可直接传工程内容库 `library.fenceStyles` 数组或合并后的对象表。
 * 门贴图优先级：显式 gateImageId 参数 → 材质自身 gateImageId（城墙材质=城门门洞）→ 默认营门贴图；
 * 开门贴图（gateOpenImageId）同理：显式参数 → 材质自身 / 默认开门图 → 回退关门图（运行时保留旋门兜底）。
 */
export function resolveFenceVisualSpec(styleKey, styles = null, {
  gateImageId = '',
  gateOpenImageId = '',
  gateLimit = DEFAULT_FENCE_GATE_LIMIT
} = {}) {
  const requested = typeof styleKey === 'string' && styleKey.trim() ? styleKey.trim() : 'wood';
  const mergedStyles = mergeFenceStyles(styles);
  const matched = mergedStyles[requested] || null;
  const base = matched || mergedStyles.wood || DEFAULT_FENCE_STYLES.wood;
  const styleGateImageId = typeof base.gateImageId === 'string' && base.gateImageId.trim()
    ? base.gateImageId.trim()
    : '';
  const styleGateOpenImageId = typeof base.gateOpenImageId === 'string' && base.gateOpenImageId.trim()
    ? base.gateOpenImageId.trim()
    : '';
  const resolvedGateImageId = gateImageId || styleGateImageId || DEFAULT_FENCE_GATE_IMAGE_ID;
  const resolvedGateOpenImageId = gateOpenImageId
    || (gateImageId ? '' : styleGateOpenImageId)
    || resolvedGateImageId;
  return {
    styleKey: matched ? requested : 'wood',
    name: base.name || DEFAULT_FENCE_STYLES.wood.name,
    imageId: base.imageId || DEFAULT_FENCE_STYLES.wood.imageId,
    width: Number(base.width) || DEFAULT_FENCE_STYLES.wood.width,
    height: Number(base.height) || DEFAULT_FENCE_STYLES.wood.height,
    segmentLength: Math.max(48, Number(base.segmentLength) || DEFAULT_FENCE_STYLES.wood.segmentLength),
    thickness: Number(base.thickness) || DEFAULT_FENCE_STYLES.wood.thickness,
    maxHp: Number(base.maxHp) > 0 ? Number(base.maxHp) : (Number(DEFAULT_FENCE_STYLES.wood.maxHp) || 0),
    gateImageId: resolvedGateImageId,
    gateOpenImageId: resolvedGateOpenImageId,
    gateLimit: Math.max(1, Math.floor(Number(gateLimit) || DEFAULT_FENCE_GATE_LIMIT))
  };
}

/** 过滤合法门位边下标（整数、落在 [0, vertexCount) 内），去重并限制上限个数。 */
function sanitizeGateEdges(gateEdges, vertexCount, gateLimit = DEFAULT_FENCE_GATE_LIMIT) {
  const limit = Math.max(1, Math.floor(Number(gateLimit) || DEFAULT_FENCE_GATE_LIMIT));
  const result = [];
  for (const raw of Array.isArray(gateEdges) ? gateEdges : []) {
    const num = Number(raw);
    if (!Number.isInteger(num) || num < 0 || num >= vertexCount || result.includes(num)) continue;
    result.push(num);
    if (result.length >= limit) break;
  }
  return result;
}

/**
 * 序列化归一化环模板（蓝图 fenceDefaults.ringTemplate）：
 * 局部顶点相对 anchor 与 baseRadius 归一化（x/y 同除 baseRadius，保留 2.5D 纵横比）。
 * 顶点非法或间距不足 MIN_VERTEX_SPACING 时返回 null（由调用方显式提示，不写坏模板）。
 */
export function serializeFenceRingTemplate(vertices, gateEdges, { anchor = null, radius = 0 } = {}) {
  const ax = finiteNumber(anchor?.x);
  const ay = finiteNumber(anchor?.y);
  const r = finiteNumber(radius);
  if (ax === null || ay === null || r === null || !(r > 0)) return null;
  if (validateVertices(vertices) !== null) return null;
  const normalized = vertices.map(entry => [round4((Number(entry[0]) - ax) / r), round4((Number(entry[1]) - ay) / r)]);
  const gates = sanitizeGateEdges(gateEdges, normalized.length, normalized.length).sort((a, b) => a - b);
  return { vertices: normalized, gates };
}

/**
 * 归一化环模板 → 指定中心/半径下的顶点序列（等比展开）。
 * 模板缺失、坐标非有限或展开后不满足顶点数/MIN_VERTEX_SPACING 时返回 null（调用方显式处理，不静默改形）。
 */
export function resolveRingTemplateVertices(template, { center = null, radius = 0 } = {}) {
  if (!template || typeof template !== 'object' || !Array.isArray(template.vertices)) return null;
  const list = template.vertices;
  if (list.length < MIN_VERTEX_COUNT) return null;
  const cx = finiteNumber(center?.x);
  const cy = finiteNumber(center?.y);
  const r = finiteNumber(radius);
  if (cx === null || cy === null || r === null || !(r > 0)) return null;
  const mapped = [];
  for (const entry of list) {
    if (!Array.isArray(entry)) return null;
    const u = finiteNumber(entry[0]);
    const v = finiteNumber(entry[1]);
    if (u === null || v === null) return null;
    mapped.push([round2(cx + u * r), round2(cy + v * r)]);
  }
  return validateVertices(mapped) === null ? mapped : null;
}

/** 取模板中合法的门位边下标（无合法门位时返回空数组，由调用方决定是否回退默认门位）。 */
export function resolveRingTemplateGates(template, vertexCount, { gateLimit = DEFAULT_FENCE_GATE_LIMIT } = {}) {
  const count = Math.floor(Number(vertexCount) || 0);
  if (count < MIN_VERTEX_COUNT) return [];
  return sanitizeGateEdges(template?.gates, count, gateLimit);
}

/** 移动顶点（可指定最小间距，返回新数组或 null；门位边下标不变）。 */
export function moveRingVertex(vertices, index, x, y, { minSpacing = MIN_VERTEX_SPACING } = {}) {
  if (!Array.isArray(vertices) || !Number.isInteger(index) || index < 0 || index >= vertices.length) return null;
  const nx = finiteNumber(x);
  const ny = finiteNumber(y);
  if (nx === null || ny === null) return null;
  const next = vertices.map((entry, entryIndex) => (
    entryIndex === index ? [nx, ny] : [entry[0], entry[1]]
  ));
  return validateVertexSpacing(next, minSpacing) === null ? next : null;
}

/**
 * 在边上插入顶点并同步重排门位边下标（被切分的原边 e 的门位保留到前半段新边 e，>e 的门位下标 +1）。
 * 返回 { vertices, gates } 或 null。
 */
export function insertRingVertex(vertices, edgeIndex, x, y, gates = [], {
  minSpacing = MIN_VERTEX_SPACING,
  gateLimit = DEFAULT_FENCE_GATE_LIMIT
} = {}) {
  if (!Array.isArray(vertices) || !Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= vertices.length) return null;
  const [ax, ay] = vertices[edgeIndex];
  const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
  const length = distance(ax, ay, bx, by);
  const px = finiteNumber(x);
  const py = finiteNumber(y);
  if (!(length > 0) || px === null || py === null) return null;
  const t = Math.max(0.12, Math.min(0.88, (((px - ax) * (bx - ax)) + ((py - ay) * (by - ay))) / (length * length)));
  const next = vertices.map(entry => [entry[0], entry[1]]);
  next.splice(edgeIndex + 1, 0, [round2(ax + (bx - ax) * t), round2(ay + (by - ay) * t)]);
  if (validateVertexSpacing(next, minSpacing) !== null) return null;
  const remapped = [];
  for (const raw of Array.isArray(gates) ? gates : []) {
    const gate = Number(raw);
    if (!Number.isInteger(gate) || gate < 0 || gate >= vertices.length) continue;
    const mapped = gate > edgeIndex ? gate + 1 : gate;
    if (!remapped.includes(mapped)) remapped.push(mapped);
  }
  return { vertices: next, gates: sanitizeGateEdges(remapped, next.length, gateLimit) };
}

/**
 * 删除顶点并同步重排门位边下标（闭合多边形删掉顶点 i 后，原边 i-1 与原边 i 合并为新边 (i-1+n-1)%(n-1)，
 * 原边 >i 的下标 -1）。返回 { vertices, gates } 或 null（剩余不足 3 顶点或间距不达标）。
 */
export function removeRingVertex(vertices, index, gates = [], {
  minSpacing = MIN_VERTEX_SPACING,
  gateLimit = DEFAULT_FENCE_GATE_LIMIT
} = {}) {
  if (!Array.isArray(vertices) || !Number.isInteger(index) || index < 0 || index >= vertices.length) return null;
  const count = vertices.length;
  if (count - 1 < MIN_VERTEX_COUNT) return null;
  const next = vertices.filter((_, entryIndex) => entryIndex !== index).map(entry => [entry[0], entry[1]]);
  if (validateVertexSpacing(next, minSpacing) !== null) return null;
  const prevEdgeIndex = (index - 1 + count) % count;
  const mergedEdgeIndex = (index - 1 + (count - 1)) % (count - 1);
  const remapped = [];
  for (const raw of Array.isArray(gates) ? gates : []) {
    const gate = Number(raw);
    if (!Number.isInteger(gate) || gate < 0 || gate >= count) continue;
    const mapped = (gate === index || gate === prevEdgeIndex) ? mergedEdgeIndex : (gate > index ? gate - 1 : gate);
    if (!remapped.includes(mapped)) remapped.push(mapped);
  }
  return { vertices: next, gates: sanitizeGateEdges(remapped, next.length, gateLimit) };
}

/** 拾取最近顶点下标（容差外返回 -1）。 */
export function pickRingVertex(vertices, x, y, tolerance = 18) {
  if (!Array.isArray(vertices)) return -1;
  let best = -1;
  let bestDistance = Math.max(4, Number(tolerance) || 18);
  for (let index = 0; index < vertices.length; index += 1) {
    const entry = vertices[index];
    const value = distance(entry[0], entry[1], x, y);
    if (value <= bestDistance) {
      best = index;
      bestDistance = value;
    }
  }
  return best;
}

/** 拾取最近边下标（点到线段距离，容差外返回 -1）。 */
export function pickRingEdge(vertices, x, y, tolerance = 14) {
  if (!Array.isArray(vertices) || vertices.length < 2) return -1;
  let best = -1;
  let bestDistance = Math.max(4, Number(tolerance) || 14);
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
    const [ax, ay] = vertices[edgeIndex];
    const [bx, by] = vertices[(edgeIndex + 1) % vertices.length];
    const edgeLength = distance(ax, ay, bx, by);
    if (!(edgeLength > 0)) continue;
    const t = Math.max(0, Math.min(1, (((x - ax) * (bx - ax)) + ((y - ay) * (by - ay))) / (edgeLength * edgeLength)));
    const value = distance(x, y, ax + (bx - ax) * t, ay + (by - ay) * t);
    if (value <= bestDistance) {
      best = edgeIndex;
      bestDistance = value;
    }
  }
  return best;
}

// ─── 营型标准预设（归一化顶点，u/v 以 baseRadius 归一化，含 2.5D 纵压缩） ──────────

function ellipseNormalizedVertices(rx, ry, sides, startAngle = -Math.PI / 2) {
  const vertices = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = startAngle + (Math.PI * 2 * index) / sides;
    vertices.push([round4(Math.cos(angle) * rx), round4(Math.sin(angle) * ry)]);
  }
  return vertices;
}

function sixFlowerNormalizedVertices(rx, ry, innerScale = 0.93) {
  const vertices = [];
  const outer = [1, innerScale];
  for (let index = 0; index < 12; index += 1) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / 12;
    const scale = index % 2 === 0 ? outer[0] : outer[1];
    vertices.push([
      round4(Math.cos(angle) * rx * scale),
      round4(Math.sin(angle) * ry * scale)
    ]);
  }
  return vertices;
}

/**
 * 屏幕归一化轮廓 → 原始轴向坐标（projectIso45 的逆推）：
 * 使 buildNormalizedFencePresetVertices 输出精确的目标屏幕轮廓（已含 ISO45_PRESET_SHRINK）。
 * 直营/偃月营按屏幕形态直接设计（细长梭形 / 新月），避免 ground 轴向矩形在斜 45° 投影后被 bbox 纵横比锁死。
 */
function screenOutlineRaw(normalizedScreenPoints) {
  return normalizedScreenPoints.map(([x, y]) => {
    const raw = unprojectIso45(x / ISO45_PRESET_SHRINK, y / ISO45_PRESET_SHRINK);
    return [round4(raw.x), round4(raw.y)];
  });
}

/** 预设原始（屏幕轴向、未斜切）轮廓：先在轴向坐标系里定义，再统一经 projectIso45 旋成菱形。 */
function rawFencePresetVertices(key) {
  if (key === 'square') {
    return [[-0.84, -0.68], [0.84, -0.68], [0.84, 0.68], [-0.84, 0.68]];
  }
  if (key === 'straight') {
    // 直营（细长六边梭形，2026-12-25 拉长收窄）：两端收尖、上下为平行直墙；
    // 中段宽度仍覆盖 540 最小档的蓝图建筑占地（L2/L3 净空 ≥25px）。
    return screenOutlineRaw([
      [-1.15, 0], [-0.5, -0.35], [0.5, -0.35], [1.15, 0], [0.5, 0.35], [-0.5, 0.35]
    ]);
  }
  if (key === 'hexagon') return ellipseNormalizedVertices(0.92, 0.78, 6);
  if (key === 'octagon') {
    return [
      [-0.56, -0.78], [0.56, -0.78], [1.08, -0.44], [1.08, 0.44],
      [0.56, 0.78], [-0.56, 0.78], [-1.08, 0.44], [-1.08, -0.44]
    ];
  }
  if (key === 'sixflower') return sixFlowerNormalizedVertices(1.15, 0.86, 0.7);
  if (key === 'yanyue') {
    // 偃月营（细长新月，2026-12-25）：双角上翘、底弧外凸呈月牙；内凹弧位于营心上方，
    // 营心与蓝图建筑（540 最小档净空 ≥16px）仍落在环内；两门分列左下/右下外弧段（边 2、5）。
    return screenOutlineRaw([
      [-1.15, -0.52], [-1.04, -0.08], [-0.74, 0.2], [-0.34, 0.34], [0.04, 0.37],
      [0.4, 0.32], [0.72, 0.18], [1.02, -0.06], [1.15, -0.52],
      [0.9, -0.42], [0.46, -0.345], [0, -0.33], [-0.46, -0.345], [-0.9, -0.42]
    ]);
  }
  if (key === 'square_fort') {
    // 重垒方营：方体四角外凸角台 + 墙段内收台阶（角台在四角外伸）
    return [
      [-1.08, -0.8], [-0.62, -0.8], [-0.62, -0.62], [0.62, -0.62], [0.62, -0.8],
      [1.08, -0.8], [1.08, -0.46], [0.86, -0.46], [0.86, 0.46], [1.08, 0.46],
      [1.08, 0.8], [0.62, 0.8], [0.62, 0.62], [-0.62, 0.62], [-0.62, 0.8],
      [-1.08, 0.8], [-1.08, 0.46], [-0.86, 0.46], [-0.86, -0.46], [-1.08, -0.46]
    ];
  }
  return ellipseNormalizedVertices(1, ISO45_CAMP_CIRCLE_RY, 16);
}

/**
 * 预设 → 归一化环顶点（未知预设回退 circle，不返回空）。
 * 2026-12-24 轮廓差异化 + 斜 45° 2.5D：原始轮廓经 projectIso45 旋成菱形，
 * 圆营 16 边 / 方营菱形 / 直营细长六边梭 / 六角营 / 八边营 / 六花营 / 偃月营细长新月 / 重垒方营四角角台。
 */
export function buildNormalizedFencePresetVertices(preset) {
  const key = typeof preset === 'string' && preset.trim() ? preset.trim() : 'circle';
  return rawFencePresetVertices(key).map(([x, y]) => {
    const projected = projectIso45(x, y);
    return [round4(projected.x * ISO45_PRESET_SHRINK), round4(projected.y * ISO45_PRESET_SHRINK)];
  });
}

/** 各预设默认门数（2026-12-25 用户裁定：所有营地都要有左下、右下两个朝向 → 标准营型统一双门）。 */
const FENCE_PRESET_GATE_COUNTS = Object.freeze({
  circle: 2,
  square: 2,
  straight: 2,
  hexagon: 2,
  octagon: 2,
  sixflower: 2,
  yanyue: 2,
  square_fort: 2
});

/** 斜 45° 菱形默认门位方向（屏幕角度）：单门朝左下；双门分列左下、右下（所有营地标准预设均为双门）。 */
const ISO45_SINGLE_GATE_TARGET = 135;
const ISO45_DOUBLE_GATE_TARGETS = Object.freeze([135, 45]);

/** 按屏幕方向角挑选门位边（取边中点相对质心最接近目标方向且尚未占用的边）。 */
function pickIso45GateEdges(vertices, count) {
  if (!Array.isArray(vertices) || vertices.length < 3) return [0];
  let cx = 0;
  let cy = 0;
  for (const entry of vertices) {
    cx += entry[0];
    cy += entry[1];
  }
  cx /= vertices.length;
  cy /= vertices.length;
  const edges = vertices.map((entry, index) => {
    const next = vertices[(index + 1) % vertices.length];
    return {
      index,
      angle: (Math.atan2((entry[1] + next[1]) / 2 - cy, (entry[0] + next[0]) / 2 - cx) * 180) / Math.PI
    };
  });
  const targets = count >= 2 ? ISO45_DOUBLE_GATE_TARGETS : [ISO45_SINGLE_GATE_TARGET];
  const picked = [];
  for (const target of targets) {
    let best = null;
    for (const edge of edges) {
      if (picked.includes(edge.index)) continue;
      let delta = Math.abs(edge.angle - target);
      if (delta > 180) delta = 360 - delta;
      if (!best || delta < best.delta) best = { index: edge.index, delta };
    }
    if (best) picked.push(best.index);
  }
  return picked.sort((a, b) => a - b);
}

/** 预设默认门位边下标（按各自斜 45° 归一化顶点顺序；1 门朝左下，2 门朝左下+右下）。 */
export const FENCE_PRESET_DEFAULT_GATES = Object.freeze(
  Object.fromEntries(FENCE_SHAPE_PRESET_LIST.map((entry) => {
    const vertices = buildNormalizedFencePresetVertices(entry.id);
    return [entry.id, Object.freeze(pickIso45GateEdges(vertices, FENCE_PRESET_GATE_COUNTS[entry.id] || 1))];
  }))
);

/** 预设默认门位边下标数组拷贝（未知预设返回空数组，由调用方回退 defaultGateEdges）。 */
export function getFencePresetDefaultGates(preset) {
  const key = typeof preset === 'string' && preset.trim() ? preset.trim() : '';
  const gates = FENCE_PRESET_DEFAULT_GATES[key];
  return Array.isArray(gates) ? gates.slice() : [];
}

/** 预设默认显示名（未知预设回退为预设 id）。 */
export function getFencePresetLabel(preset) {
  const key = typeof preset === 'string' && preset.trim() ? preset.trim() : 'circle';
  const found = FENCE_SHAPE_PRESET_LIST.find(entry => entry.id === key);
  return found ? found.label : key;
}

/** 预设 → 世界坐标顶点（围绕 center 按 radius 等比缩放；供蓝图编辑器新建/重置营型）。 */
export function buildFencePresetVertices(preset, { center = { x: 0, y: 0 }, radius = 200 } = {}) {
  const cx = finiteNumber(center?.x);
  const cy = finiteNumber(center?.y);
  const r = Math.max(60, finiteNumber(radius) || 200);
  if (cx === null || cy === null) return [];
  return buildNormalizedFencePresetVertices(preset).map(entry => [
    round2(cx + entry[0] * r),
    round2(cy + entry[1] * r)
  ]);
}

// ─── 地形自适应营形（方案 B） ─────────────────────────────────────────────────

/** 点是否在闭合多边形内（射线法；多边形顶点为 [x,y] 或 {x,y}）。 */
export function isPointInRing(x, y, vertices) {
  if (!Array.isArray(vertices) || vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const xi = Number(vertices[i]?.[0] ?? vertices[i]?.x);
    const yi = Number(vertices[i]?.[1] ?? vertices[i]?.y);
    const xj = Number(vertices[j]?.[0] ?? vertices[j]?.x);
    const yj = Number(vertices[j]?.[1] ?? vertices[j]?.y);
    if (((yi > y) !== (yj > y))
      && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || Number.EPSILON) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const ex = bx - ax;
  const ey = by - ay;
  const len2 = ex * ex + ey * ey;
  if (!(len2 > 0)) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, (((px - ax) * ex) + ((py - ay) * ey)) / len2));
  return Math.hypot(px - (ax + ex * t), py - (ay + ey * t));
}

/** 点到闭合多边形各边的最小距离。 */
export function distanceToRingEdges(x, y, vertices) {
  if (!Array.isArray(vertices) || vertices.length < 2) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const value = distanceToSegment(x, y, Number(a[0]), Number(a[1]), Number(b[0]), Number(b[1]));
    if (value < best) best = value;
  }
  return best;
}

/** 归一化环顶点（原点为中心）沿方向 (dx,dy) 射线与多边形的最远交点距离（星形多边形即边界半径）。 */
function rayRingMaxDistance(vertices, dx, dy) {
  let best = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const ax = Number(a?.[0]);
    const ay = Number(a?.[1]);
    const ex = Number(b?.[0]) - ax;
    const ey = Number(b?.[1]) - ay;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const t = (ax * ey - ay * ex) / denom;
    const u = (ax * dy - ay * dx) / denom;
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6 && t > best) best = t;
  }
  return best;
}

/** 沿射线寻找可建最大距离：遇首个阻挡采样点后回退安全边距。 */
function rayBuildableLimit(center, dx, dy, maxDistance, sampleBuildable, margin, step) {
  if (!(maxDistance > 0)) return 0;
  const stride = Math.max(6, finiteNumber(step) || TERRAIN_FIT_RADIAL_STEP);
  const count = Math.max(1, Math.ceil(maxDistance / stride));
  for (let index = 1; index <= count; index += 1) {
    const distance = (index / count) * maxDistance;
    const x = center.x + dx * distance;
    const y = center.y + dy * distance;
    if (!sampleBuildable(x, y)) {
      return Math.max(0, distance - margin);
    }
  }
  return maxDistance;
}

/** 合并间距过近的连续顶点（优先保留离营心更近的收缩点，保证不向障碍侧扩边）。 */
function cleanupFittedVertices(points, minSpacing, center) {
  const list = points.map(point => [round2(point[0]), round2(point[1])]);
  let guard = 0;
  while (list.length > 3 && guard < 512) {
    guard += 1;
    let dropIndex = -1;
    for (let index = 0; index < list.length; index += 1) {
      const nextIndex = (index + 1) % list.length;
      const a = list[index];
      const b = list[nextIndex];
      if (distance(a[0], a[1], b[0], b[1]) >= minSpacing) continue;
      const da = Math.hypot(a[0] - center.x, a[1] - center.y);
      const db = Math.hypot(b[0] - center.x, b[1] - center.y);
      dropIndex = da >= db ? index : nextIndex;
      break;
    }
    if (dropIndex < 0) break;
    list.splice(dropIndex, 1);
  }
  return validateVertices(list) === null ? list : null;
}

function angleDelta(a, b) {
  let value = a - b;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return Math.abs(value);
}

/**
 * 地形自适应营形解析（方案 B，纯几何）：
 * 以归一化蓝图营型模板为底稿，按 sampleBuildable 射线采样地形可建边界，
 * 将模板边界径向收缩为合法星形简单多边形；保持门数、优先原模板门位方向，并校验
 * requiredPoints（蓝图放置物锚点 + 占地外扩）全部落在环内。
 *
 * @param {Object} options
 * @param {{vertices:Array<[number,number]>, gates?:number[]}} options.template - 归一化营型模板
 * @param {{x:number,y:number}} options.center - 营心世界坐标
 * @param {number} options.radius - 候选尺寸档半径（px）
 * @param {Array<{x:number,y:number}>|Array<number[]>} [options.requiredPoints] - 必须位于环内的世界点
 * @param {number} [options.gateCount=1] - 默认门数（模板无合法门位时使用）
 * @param {number} [options.gateLimit=DEFAULT_FENCE_GATE_LIMIT]
 * @param {(x:number,y:number)=>boolean} options.sampleBuildable - 点位是否可建（障碍/水体/树木/水池）
 * @param {number} [options.margin=TERRAIN_FIT_MARGIN] - 栅栏环离阻挡的安全边距
 * @param {number} [options.minSpacing=MIN_VERTEX_SPACING]
 * @param {number} [options.angleCount=TERRAIN_FIT_ANGLE_COUNT]
 * @param {number} [options.radialStep=TERRAIN_FIT_RADIAL_STEP]
 * @param {number} [options.requiredClearance=6] - requiredPoints 距环边最小净空
 * @returns {{ok:true,vertices:Array<[number,number]>,gates:number[]}|{ok:false,code:string,reason:string}}
 */
export function resolveTerrainFittedRing({
  template,
  center,
  radius,
  requiredPoints = [],
  gateCount = 1,
  gateLimit = DEFAULT_FENCE_GATE_LIMIT,
  sampleBuildable,
  margin = TERRAIN_FIT_MARGIN,
  minSpacing = MIN_VERTEX_SPACING,
  angleCount = TERRAIN_FIT_ANGLE_COUNT,
  radialStep = TERRAIN_FIT_RADIAL_STEP,
  requiredClearance = 6
} = {}) {
  const fail = (code, reason) => ({ ok: false, code, reason });
  const cx = finiteNumber(center?.x);
  const cy = finiteNumber(center?.y);
  const r = finiteNumber(radius);
  if (cx === null || cy === null || r === null || !(r > 0) || typeof sampleBuildable !== 'function') {
    return fail('terrainSamplerUnavailable', '缺少有效地形采样或营心参数');
  }
  const normalized = Array.isArray(template?.vertices) ? template.vertices : null;
  if (!normalized || normalized.length < MIN_VERTEX_COUNT) {
    return fail('fenceTemplateInvalid', '营型环模板无效（顶点不足）');
  }
  for (const entry of normalized) {
    if (!Array.isArray(entry) || finiteNumber(entry[0]) === null || finiteNumber(entry[1]) === null) {
      return fail('fenceTemplateInvalid', '营型环模板无效（顶点坐标非法）');
    }
  }
  const centerPoint = { x: cx, y: cy };
  if (!sampleBuildable(cx, cy)) {
    return fail('centerBlocked', '营心被障碍或水体占据，无法扎营');
  }

  const tv = normalized.map(entry => [Number(entry[0]), Number(entry[1])]);
  const angles = [];
  const pushAngle = (angle) => {
    let normalizedAngle = angle;
    while (normalizedAngle < -Math.PI) normalizedAngle += Math.PI * 2;
    while (normalizedAngle > Math.PI) normalizedAngle -= Math.PI * 2;
    if (angles.some(existing => Math.abs(existing - normalizedAngle) < 1e-3)) return;
    angles.push(normalizedAngle);
  };
  const rays = Math.max(12, Math.floor(Number(angleCount) || TERRAIN_FIT_ANGLE_COUNT));
  for (let index = 0; index < rays; index += 1) {
    pushAngle(-Math.PI + (Math.PI * 2 * index) / rays);
  }
  for (const entry of tv) {
    if (Math.hypot(entry[0], entry[1]) > 1e-6) pushAngle(Math.atan2(entry[1], entry[0]));
  }
  angles.sort((a, b) => a - b);

  const points = [];
  for (const angle of angles) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const templateNorm = rayRingMaxDistance(tv, dx, dy);
    if (!(templateNorm > 0)) continue;
    const templateWorld = templateNorm * r;
    const limit = rayBuildableLimit(centerPoint, dx, dy, templateWorld, sampleBuildable, margin, radialStep);
    if (!(limit > Math.max(minSpacing, 12))) {
      return fail('insufficientArea', '地形过于狭窄，无法形成合法营地环');
    }
    points.push([round2(cx + dx * limit), round2(cy + dy * limit)]);
  }
  if (points.length < MIN_VERTEX_COUNT) {
    return fail('insufficientArea', '地形过于狭窄，无法形成合法营地环');
  }
  const vertices = cleanupFittedVertices(points, minSpacing, centerPoint);
  if (!vertices) {
    return fail('insufficientArea', '地形收缩后顶点间距不足，无法形成合法营地环');
  }

  for (const rawPoint of Array.isArray(requiredPoints) ? requiredPoints : []) {
    const px = finiteNumber(Array.isArray(rawPoint) ? rawPoint[0] : rawPoint?.x);
    const py = finiteNumber(Array.isArray(rawPoint) ? rawPoint[1] : rawPoint?.y);
    if (px === null || py === null) continue;
    if (!isPointInRing(px, py, vertices) || distanceToRingEdges(px, py, vertices) < requiredClearance) {
      // 附带已拟合环，供选址 ghost 在判非法时仍画出范围虚线（否则面板报错但画面看不到环）。
      return { ok: false, code: 'placementsOutside', reason: '此处地形不足以容纳营地建筑/布局', vertices };
    }
  }

  const limit = Math.max(1, Math.floor(Number(gateLimit) || DEFAULT_FENCE_GATE_LIMIT));
  const templateGates = resolveRingTemplateGates(template, tv.length, { gateLimit: limit });
  const fallbackEdges = templateGates.length > 0
    ? templateGates
    : defaultGateEdges(tv.map(([u, v]) => [u * r, v * r]), gateCount, { gateLimit: limit });
  const desiredAngles = fallbackEdges.map((edgeIndex) => {
    const a = tv[edgeIndex];
    const b = tv[(edgeIndex + 1) % tv.length];
    return Math.atan2((a[1] + b[1]) / 2, (a[0] + b[0]) / 2);
  });
  const candidateEdges = [];
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex += 1) {
    const a = vertices[edgeIndex];
    const b = vertices[(edgeIndex + 1) % vertices.length];
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    if (!sampleBuildable(mx, my)) continue;
    candidateEdges.push({
      edgeIndex,
      angle: Math.atan2(my - cy, mx - cx)
    });
  }
  const gates = [];
  for (const desired of desiredAngles) {
    let best = null;
    for (const candidate of candidateEdges) {
      if (gates.includes(candidate.edgeIndex)) continue;
      const delta = angleDelta(candidate.angle, desired);
      if (!best || delta < best.delta) best = { ...candidate, delta };
    }
    if (!best) {
      return { ok: false, code: 'gateInvalid', reason: '地形受限导致找不到可通行的营门位置', vertices };
    }
    gates.push(best.edgeIndex);
  }
  if (gates.length === 0) {
    return { ok: false, code: 'gateInvalid', reason: '地形受限导致找不到可通行的营门位置', vertices };
  }
  return { ok: true, vertices, gates: [...new Set(gates)].sort((a, b) => a - b) };
}
