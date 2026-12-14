/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-12
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

/**
 * AttributeMath - 六项核心属性数学入口（唯一权威公式，纯函数无状态）
 *
 * 设计依据：.trae/specs/attribute-merge-five-core/spec.md §2/§3。
 * 供 StatsComponent / CombatResolver / 军团系统共用；随机一律走注入 RNG，
 * 本模块不含任何随机与状态（可 Golang 移植红线）。
 *
 * 六项核心属性（2026-12-12 六项合并裁定，旧八键全引擎退役）：
 *   strength 力量 / agility 敏捷 / constitution 体质 /
 *   leadership 统御 / intelligence 谋略 / politics 政治
 */

/** 六项核心属性键（面板/账本/派生公式的唯一键序）。 */
export const SIX_ATTRIBUTE_KEYS = Object.freeze([
  'strength', 'agility', 'constitution', 'leadership', 'intelligence', 'politics'
]);

/** 六项核心属性中文标签（面板/提示用）。 */
export const SIX_ATTRIBUTE_LABELS = Object.freeze({
  strength: '力量',
  agility: '敏捷',
  constitution: '体质',
  leadership: '统御',
  intelligence: '谋略',
  politics: '政治'
});

/**
 * 旧八项属性 → 新五项折算表（D1 一次性折算迁移 + M4.5 武力合并）。
 * 武力合并（2026-12-13 用户裁定）：力量+敏捷并入武力 might——账本旧键
 * strength/agility/might 全部并入 might（实际力/敏经比例拆分还原）。
 */
export const LEGACY_ATTRIBUTE_FOLD = Object.freeze({
  strength: 'might',
  agility: 'might',
  might: 'might',
  endurance: 'constitution',
  intelligence: 'intelligence',
  spirit: 'intelligence',
  politics: 'politics',
  leadership: 'leadership',
  constitution: 'constitution'
});

/**
 * 可加点五键（M4.5 武力合并）：力量/敏捷从加点面板退役（合并为武力），
 * 实际力量/敏捷 = 武力×2 按 mightRatio 拆分，加点只投武力。
 */
export const ALLOCATABLE_ATTRIBUTE_KEYS = Object.freeze([
  'might', 'constitution', 'leadership', 'intelligence', 'politics'
]);

/** 武力比例选项：力量份额（/10）——2:8 侧重敏捷 / 3:7 / 4:6 / 5:5 均分。 */
export const MIGHT_RATIO_OPTIONS = Object.freeze([2, 3, 4, 5]);

/**
 * 武力拆分（M4.5）：实际力量/敏捷 = 武力×2 按 力:敏 比例分配，敏拿余量防凑整漂移。
 * @param {number} might - 武力总值
 * @param {number} ratioStr - 力量份额（2~5，即 2:8 ~ 5:5）
 * @returns {{strength:number, agility:number}}
 */
export function applyMightSplit(might, ratioStr) {
  const total = Math.max(0, Number(might) || 0) * 2;
  const share = Math.min(5, Math.max(2, Math.floor(Number(ratioStr) || 5)));
  const strength = Math.round(total * share / 10);
  return { strength, agility: total - strength };
}

/**
 * 将领资质四档（2026-12-12 用户定稿，取代原 D11「300 点随机、单项≤100」规则）：
 *   绿 180 / 蓝 300 / 紫 420 / 红 540，分成 6 份随机分配。
 * 每份区间 = 均值 −10 ~ +19（用户例：180 点 → 每份 20~49；其余档按同规律外推）。
 * 新将领未特别说明档位时默认绿档；数据中的资质值由本规则一次性生成固化（不做运行时随机）。
 */
export const GENERAL_QUALIFICATION_TIERS = Object.freeze({
  green: Object.freeze({ total: 180, min: 20, max: 49, label: '绿' }),
  blue: Object.freeze({ total: 300, min: 40, max: 69, label: '蓝' }),
  purple: Object.freeze({ total: 420, min: 60, max: 89, label: '紫' }),
  red: Object.freeze({ total: 540, min: 80, max: 109, label: '红' })
});

/**
 * 按档位生成将领六项资质（rng 必须注入——引擎红线禁 Math.random，数据固化为明确数值）。
 * 算法：每份先取下限 min，再把余量（total − min×6）逐点随机分给未达上限 max 的项，
 * 保证总和精确等于档位点数、每份落在 [min, max]。
 * @param {'green'|'blue'|'purple'|'red'} tier - 资质档位（未知档位回退绿档）
 * @param {Function} rng - 注入随机源 () => [0,1)
 * @returns {Object} 六项资质 { strength, agility, constitution, leadership, intelligence, politics }
 */
export function generateGeneralQualifications(tier, rng) {
  const rule = GENERAL_QUALIFICATION_TIERS[tier] || GENERAL_QUALIFICATION_TIERS.green;
  const values = {};
  for (const key of SIX_ATTRIBUTE_KEYS) values[key] = rule.min;
  let remaining = rule.total - rule.min * SIX_ATTRIBUTE_KEYS.length;
  while (remaining > 0) {
    const candidates = SIX_ATTRIBUTE_KEYS.filter(key => values[key] < rule.max);
    if (candidates.length === 0) break;
    const key = candidates[Math.floor(rng() * candidates.length) % candidates.length];
    values[key] += 1;
    remaining -= 1;
  }
  return values;
}

/**
 * AOE 半径缩放系数（M3 §3.2，建议值可配平）：
 * scale = (1.2 + 1.5·L(谋略) + 1.0·L(统御)·兵势S) / 1.2。
 * 归一化保证零属性/零兵势 = 1.0（params.radius 即基准半径）；
 * 谋略/统御满配且兵势拉满 ≈ 3.08×。兵势 S ∈ [0,1]。
 * @param {Object} [input]
 * @param {number} [input.intelligence] - 谋略总值
 * @param {number} [input.leadership] - 统御总值
 * @param {number} [input.troopPressure] - 军团气势 P（L(统御)·兵势）
 * @returns {number} 半径乘数
 */
export function resolveAoeRadiusScale({ intelligence = 0, leadership = 0, troopPressure = 0 } = {}) {
  const pressure = Math.min(1, Math.max(0, Number(troopPressure) || 0));
  return (1.2 + 1.5 * compression(intelligence) + 1.0 * compression(leadership) * pressure) / 1.2;
}

/**
 * 冷却缩减乘子（M3 §3.2）：1 − 0.35·L(谋略)，缩减封顶 35%（乘子下限 0.65）。
 * @param {number} intelligence - 谋略总值
 * @returns {number} 冷却乘数（乘在技能 cooldown 上）
 */
export function resolveCooldownMultiplier(intelligence = 0) {
  return Math.max(0.65, 1 - 0.35 * compression(intelligence));
}

/**
 * 征兵成本折扣（M3 §3.3）：1 − 0.45·L(政治)，下限 0.55（政治 100 → 约 55 折）。
 * @param {number} politics - 政治总值
 * @returns {number} 成本乘数
 */
export function resolveConscriptionDiscount(politics = 0) {
  return Math.max(0.55, 1 - 0.45 * compression(politics));
}

/**
 * 俘获转化（M3 §3.3）：转化率 C = 15% + 45%·L(政治)（政治 0 → 15% 保底，100 → 60%）；
 * 俘虏 = floor(敌方战损 × C)，1 俘虏 = 1 兵力（收编后备）。
 * @param {Object} [input]
 * @param {number} [input.enemyLosses] - 敌方战损（击破敌军数）
 * @param {number} [input.politics] - 政治总值
 * @returns {{rate:number, captives:number}} 转化率与收编俘虏数
 */
export function resolveCaptiveConversion({ enemyLosses = 0, politics = 0 } = {}) {
  const losses = Math.max(0, Math.floor(Number(enemyLosses) || 0));
  const rate = 0.15 + 0.45 * compression(politics);
  return { rate, captives: Math.floor(losses * rate) };
}

/**
 * 攻击间隔乘子（M4 §3.1.2）：1 − 0.35·L(敏捷)，缩减封顶 35%（乘子下限 0.65）。
 * 坐骑机动系数暂缺（无坐骑系统），接入后乘 (1 − 0.2·机动系数)。
 * @param {number} agility - 敏捷总值
 * @returns {number} 攻击间隔乘数
 */
export function resolveAttackIntervalMultiplier(agility = 0) {
  return Math.max(0.65, 1 - 0.35 * compression(agility));
}

/**
 * 移动速度乘子（M4 §3.1.2）：1 + 0.25·L(敏捷)。装备 speed 词条走普通加值差量
 * （在派生基线之外叠加）；坐骑系数暂缺（无坐骑系统）。
 * @param {number} agility - 敏捷总值
 * @returns {number} 移速乘数
 */
export function resolveMoveSpeedMultiplier(agility = 0) {
  return 1 + 0.25 * compression(agility);
}

/**
 * 闪避冷却乘子（M4 §3.1.2）：1 − 0.25·L(敏捷)，缩减封顶 25%（乘子下限 0.75）。
 * @param {number} agility - 敏捷总值
 * @returns {number} 闪避冷却乘数
 */
export function resolveDodgeCooldownMultiplier(agility = 0) {
  return Math.max(0.75, 1 - 0.25 * compression(agility));
}

/**
 * 格挡减伤率（M4 §3.1.2）：40% + 15%·盾牌品质系数（品质 ∈ [0,1]），不挂属性（装备驱动）。
 * 被格挡的攻击按 (1 − 减伤率) 结算——由完全免疫改为品质减伤（用户公式，2026-12-12）。
 * @param {number} quality - 盾牌品质系数（0~1， rarity/5）
 * @returns {number} 减伤率 0.40~0.55
 */
export function resolveBlockReduction(quality = 0) {
  const q = Math.min(1, Math.max(0, Number(quality) || 0));
  return Math.min(0.55, Math.max(0.40, 0.40 + 0.15 * q));
}

/**
 * 护甲普攻减伤率（M4 口径缺口补齐，2026-12-15）：
 * 乘算制 D 公式保留「攻防差值制废除」裁决，护甲以**独立承伤乘区**作用于普攻——
 * 减伤率 = 40%·L(护甲)（L 压缩：护甲 8 起步 ≈9%，体质 100 时护甲 24 ≈20%，
 * 护甲 100 → 40% 封顶；装备堆甲有收益但不免疫）。
 * 技能伤害不吃护甲（看破防技能，D8 分工不变）。
 * @param {number} defense - 目标护甲总值（含装备词条）
 * @returns {number} 普攻减伤率 0~0.40
 */
export function resolveArmorReduction(defense = 0) {
  return Math.min(0.40, 0.40 * compression(defense));
}

/**
 * 看破减伤率（M4 D8）：技能减伤 = 30%·L(谋略)，封顶 30%。护甲防普攻、看破防技能。
 * @param {number} intelligence - 目标谋略总值
 * @returns {number} 技能减伤率 0~0.30
 */
export function resolveInsightReduction(intelligence = 0) {
  return Math.min(0.30, 0.30 * compression(intelligence));
}

/** L(x) 归一化分母：ln(1 + 100/12)，使 L(100)=1。 */
const COMPRESSION_DENOMINATOR = Math.log(1 + 100 / 12);

/**
 * 属性压缩函数 L(x)：x≥0 → 0~1，x>100 继续缓增（凹函数，无软帽）。
 * L(x) = ln(1 + x/12) / ln(1 + 100/12)
 * @param {number} x - 属性值（资质 + 加点）
 * @returns {number} 0~1+ 的压缩系数
 */
export function compression(x) {
  const value = Math.max(0, Number(x) || 0);
  return Math.log(1 + value / 12) / COMPRESSION_DENOMINATOR;
}

/**
 * 等级基线 B(Lv) = 10 + 3·Lv（Lv 下限 1）。
 * @param {number} level
 * @returns {number}
 */
export function levelBaseline(level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return 10 + 3 * lv;
}

/**
 * 攻击基线 A = B(Lv) + 45·L(力量｜敏捷)（按武器伤害属性分流，赤手按力量）。
 * @param {number} level
 * @param {number} primaryAttributeValue - 主伤害属性总值（力量或敏捷）
 * @returns {number} 攻击基线（浮点，调用方取整）
 */
export function deriveAttack(level, primaryAttributeValue) {
  return levelBaseline(level) + 45 * compression(primaryAttributeValue);
}

/**
 * 生命基线 HP = (50 + 10·Lv)·(0.64 + 0.5·L(体质))。
 * @param {number} level
 * @param {number} constitution
 * @returns {number} 生命基线（浮点，调用方取整）
 */
export function deriveMaxHp(level, constitution) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return (50 + 10 * lv) * (0.64 + 0.5 * compression(constitution));
}

/**
 * 护甲基线 = 8 + 16·L(体质)。
 * @param {number} constitution
 * @returns {number}
 */
export function deriveDefense(constitution) {
  return 8 + 16 * compression(constitution);
}

/**
 * 体力上限基线 = 100·(0.6 + 0.5·L(体质) + 0.2·L(敏捷))（D14 建议值）。
 * @param {number} constitution
 * @param {number} agility
 * @returns {number}
 */
export function deriveMaxStamina(constitution, agility) {
  return 100 * (0.6 + 0.5 * compression(constitution) + 0.2 * compression(agility));
}

/**
 * 背包格子总量基线 = 15 + 10·L(体质)（D14：不引入装备重量，容量走格子总量）。
 * 体质 0 → 15 格、100 → 25 格；向下取整（将领随身包 10 格固定，不走本公式）。
 * @param {number} constitution
 * @returns {number} 主背包格子总量（整数）
 */
export function deriveBackpackSlots(constitution) {
  return Math.floor(15 + 10 * compression(constitution));
}

/** 远程武器识别关键词（weaponKey/id/subType 命中即吃敏捷）。 */
const RANGED_WEAPON_KEYWORDS = ['bow', 'arrow', 'crossbow', 'dart', 'throw', 'slingshot', 'shuriken'];

/**
 * 武器伤害属性解析：显式 damageAttribute 优先（'strength'|'agility'），
 * 缺省按 subType/weaponKey/id 的远程关键词推断（弓弩/投掷类 → agility，其余 → strength）。
 * @param {Object|null} item - 武器定义/实例（主手装备）
 * @returns {'strength'|'agility'}
 */
export function resolveWeaponDamageAttribute(item) {
  if (item && typeof item === 'object') {
    const explicit = String(item.damageAttribute || '').trim().toLowerCase();
    if (explicit === 'strength' || explicit === 'agility') return explicit;
    const haystack = [item.subType, item.weaponKey, item.id, item.templateId]
      .filter(Boolean).join(':').toLowerCase();
    if (RANGED_WEAPON_KEYWORDS.some(keyword => haystack.includes(keyword))) return 'agility';
  }
  return 'strength';
}

/**
 * 旧八项属性值对象 → 新六项折算（求和并入，幂等：新六键经折算表原样落位）。
 * 用于旧档加点账本 allocated 与旧数据声明的迁移；缺失键不计入。
 * @param {Object|null} values - 旧键（或已折算的新键）值对象
 * @returns {Object} 新六键合计（缺失键为 0）
 */
export function foldLegacyAttributeValues(values = {}) {
  const folded = {};
  for (const [legacyKey, targetKey] of Object.entries(LEGACY_ATTRIBUTE_FOLD)) {
    const raw = Number(values?.[legacyKey]);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    folded[targetKey] = (folded[targetKey] || 0) + Math.max(0, Math.floor(raw));
  }
  return folded;
}

export default {
  SIX_ATTRIBUTE_KEYS,
  SIX_ATTRIBUTE_LABELS,
  ALLOCATABLE_ATTRIBUTE_KEYS,
  MIGHT_RATIO_OPTIONS,
  LEGACY_ATTRIBUTE_FOLD,
  GENERAL_QUALIFICATION_TIERS,
  compression,
  levelBaseline,
  deriveAttack,
  deriveMaxHp,
  deriveDefense,
  deriveMaxStamina,
  deriveBackpackSlots,
  resolveWeaponDamageAttribute,
  foldLegacyAttributeValues,
  generateGeneralQualifications,
  applyMightSplit,
  resolveAoeRadiusScale,
  resolveCooldownMultiplier,
  resolveConscriptionDiscount,
  resolveCaptiveConversion,
  resolveAttackIntervalMultiplier,
  resolveMoveSpeedMultiplier,
  resolveDodgeCooldownMultiplier,
  resolveBlockReduction,
  resolveArmorReduction,
  resolveInsightReduction
};
