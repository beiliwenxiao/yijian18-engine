/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-06
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

/**
 * UnitCombatModifiers - 兵种克制与阵型加成（纯函数，无状态）
 *
 * 兵种克制（P4b 定稿最小版，见 .trae/specs/military-supply-strategy/decisions.md §3）：
 * - 骑兵压制一切非骑兵（唯一跨类规则），唯一例外 = 枪兵反骑；
 * - 无大类三角，其余兵种两两 1.0；表外组合一律 1.0。
 *
 * 阵型加成（模块 5 §3.2 最小版）：阵型只提供数值修正、阵型之间无克制（P3 定稿）。
 * 四种阵型的攻/防乘算系数与 ArmyCommandSystem 的站位形状一一对应。
 */

/** 默认克制表：攻方兵种 → { 目标兵种: 倍率, default: 兜底倍率 }；缺表/缺格 = 1.0。
 *  P4b：骑兵压制一切非骑兵（1.25），唯一例外枪兵反骑（0.8），同类不互克（1.0）。 */
export const DEFAULT_UNIT_COUNTER_TABLE = Object.freeze({
  cavalry: Object.freeze({ spear: 0.8, cavalry: 1.0, default: 1.25 }),
  spear: Object.freeze({ cavalry: 1.3 })
});

/**
 * 阵型档位（2026-12-06 用户裁定：指挥条五档按钮下增一排阵型按钮，控制 NPC 站位；
 * 2026-12-08 第三轮裁定：列阵改名横阵、鹤翼/鱼鳞/雁行按新形态定义，新增三路纵队——共八阵）。
 * - square      方阵：整队网格（原有默认站位）
 * - line        横阵：宽横列（原名列阵，全向防御）
 * - wedge       锋矢：前窄后宽三角（锥形突破）
 * - crane       鹤翼：如仙鹤展开双翅的两翼（前伸包夹）
 * - fishscale   鱼鳞：士兵分散一些，排成椭圆（层叠持久）
 * - circle      圆阵：环形（被围/断后防守）
 * - echelon     雁行：S 形或一字形（远程输出）
 * - three_lanes 三路纵队：三路分列（新增，取自旧战役「三路纵队」）
 * 形状生成在 ArmyCommandSystem（按阵型朝向旋转）；战斗加成见 DEFAULT_FORMATION_COMBAT。
 */
export const ARMY_FORMATIONS = Object.freeze([
  Object.freeze({ key: 'square', label: '方阵', tip: '整队网格，均衡基准，无额外加成' }),
  Object.freeze({ key: 'line', label: '横阵', tip: '宽横列展开，全向防御提升' }),
  Object.freeze({ key: 'wedge', label: '锋矢', tip: '前窄后宽锥形，正面突破，侧翼偏弱' }),
  Object.freeze({ key: 'crane', label: '鹤翼', tip: '如仙鹤展翅，两翼前伸包夹，中路防御偏弱' }),
  Object.freeze({ key: 'fishscale', label: '鱼鳞', tip: '士兵分散排成椭圆，层层接战，耐久提升' }),
  Object.freeze({ key: 'circle', label: '圆阵', tip: '环形收缩防守，机动较缓' }),
  Object.freeze({ key: 'echelon', label: '雁行', tip: '排成 S 形或一字形，远程输出优先' }),
  // uiHidden：指挥面板阵型条不展示（2026-12-12 用户裁定：三路纵队是任务专用阵型）；
  // 任务/剧情仍可直接 system.setFormation('three_lanes')，合法性表（ARMY_FORMATION_KEYS）不变
  Object.freeze({ key: 'three_lanes', label: '三路纵队', tip: '三路分列前进，兼顾正面与两翼', uiHidden: true })
]);

/** 阵型 key 集合（合法性判定）。 */
export const ARMY_FORMATION_KEYS = new Set(ARMY_FORMATIONS.map(item => item.key));

/**
 * 阵型战斗加成（乘算）：方阵为基准 1.0，其余阵型按模块 5 §3.2 的定位给攻/防偏置。
 * - 列阵 line：全向防御 +10%（正面抗冲不进此乘算层）
 * - 锋矢 wedge：突破定位——攻击 +15%，侧翼薄弱防御 -5%
 * - 鹤翼 crane：包围定位——攻击 +12%，中路薄弱防御 -10%
 * - 鱼鳞 fishscale：持久定位——接战耐久 +15%（防御向）
 * - 圆阵 circle：防守定位——全向防御 +25%（机动 -30% 是站位代价，不进战斗乘算）
 * - 雁行 echelon：远程输出定位——攻击 +10%，防御不变
 * - 三路纵队 three_lanes：三路分列——攻防均衡，机动略快（站位分三路，不另给乘算）
 */
export const DEFAULT_FORMATION_COMBAT = Object.freeze({
  square: Object.freeze({ attack: 1, defense: 1 }),
  line: Object.freeze({ attack: 1, defense: 1.1 }),
  wedge: Object.freeze({ attack: 1.15, defense: 0.95 }),
  crane: Object.freeze({ attack: 1.12, defense: 0.9 }),
  fishscale: Object.freeze({ attack: 1, defense: 1.15 }),
  circle: Object.freeze({ attack: 1, defense: 1.25 }),
  echelon: Object.freeze({ attack: 1.1, defense: 1 }),
  three_lanes: Object.freeze({ attack: 1.05, defense: 1.05 })
});

/**
 * 解析兵种克制倍率（攻方 → 守方）。
 * @param {string} attackerClass - 攻方兵种（'melee'/'ranged'/'cavalry'/'spear'/…，空串 = 未声明）
 * @param {string} targetClass - 守方兵种
 * @param {Object} [table] - 克制表（缺省 DEFAULT_UNIT_COUNTER_TABLE）
 * @returns {number} 倍率（表外组合 1.0）
 */
export function resolveCounterMultiplier(attackerClass = '', targetClass = '', table = DEFAULT_UNIT_COUNTER_TABLE) {
  const attacker = String(attackerClass || '').trim();
  const target = String(targetClass || '').trim();
  if (!attacker || !target) return 1;
  const row = table[attacker];
  if (!row || typeof row !== 'object') return 1;
  if (Number.isFinite(Number(row[target]))) return Number(row[target]);
  if (Number.isFinite(Number(row.default))) return Number(row.default);
  return 1;
}

/**
 * 解析阵型战斗加成（攻/防乘算系数）。
 * @param {string} formationKey - 阵型 key（square/wedge/crane/echelon；未知回退方阵基准）
 * @param {Object} [table] - 加成表（缺省 DEFAULT_FORMATION_COMBAT）
 * @returns {{attack:number, defense:number}}
 */
export function resolveFormationCombat(formationKey = 'square', table = DEFAULT_FORMATION_COMBAT) {
  const row = table[String(formationKey || '').trim()] || table.square;
  return { attack: Number(row?.attack) || 1, defense: Number(row?.defense) || 1 };
}

export default { resolveCounterMultiplier, resolveFormationCombat, DEFAULT_UNIT_COUNTER_TABLE, DEFAULT_FORMATION_COMBAT };
