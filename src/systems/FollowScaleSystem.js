/**
 * FollowScaleSystem - 跟随主将随行编制规模（纯配置与计算，无 IO 副作用）
 *
 * 编制对齐 2026-12-31 用户拍板新军制：
 * 伍 5（伍长）→ 什 10（什长）→ 队 50（队率/都伯）→ 屯 100（屯长）→ 曲 500（军侯）→ 部 1000（校尉）。
 * 菜单顺序：全军（默认）/ 1伍 / 1什 / 1队 / 1屯 / 1曲 / 1部。
 * 规则（已与用户拍板）：
 * - 仅在己方营地/城池内可切换规模（野外切换不改规模但仍照常执行跟随主将）；
 * - 留守兵严格吃本营粮仓、粮仓空了按与军团完全一致的断粮/逃散规则减员；切档绝不回血/回士气/复活兵员；
 * - 随行按实际带出人数吃粮；伍/什/队（5/10/50 <100）为小股自由档，屯/曲/部（100/500/1000 ≥100）为大军队疲劳档。
 */

export const FOLLOW_SCALE_DEFS = Object.freeze([
  Object.freeze({ key: 'all', label: '全军', size: null, desc: '本地全部可用兵力随行' }),
  Object.freeze({ key: 'wu', label: '1伍', size: 5, desc: '一伍 5 人（伍长）· 小股自由' }),
  Object.freeze({ key: 'shi', label: '1什', size: 10, desc: '一什 10 人（什长）· 小股自由' }),
  Object.freeze({ key: 'dui', label: '1队', size: 50, desc: '一队 50 人（队率/都伯）· 小股自由' }),
  Object.freeze({ key: 'tun', label: '1屯', size: 100, desc: '一屯 100 人（屯长）· 成建制军队' }),
  Object.freeze({ key: 'qu', label: '1曲', size: 500, desc: '一曲 500 人（军侯）· 成建制军队' }),
  Object.freeze({ key: 'bu', label: '1部', size: 1000, desc: '一部 1000 人（校尉）· 成建制军队' })
]);

export function normalizeFollowScale(key) {
  const k = String(key || '');
  return FOLLOW_SCALE_DEFS.some(d => d.key === k) ? k : 'all';
}

export function getFollowScaleDef(key) {
  const norm = normalizeFollowScale(key);
  return FOLLOW_SCALE_DEFS.find(d => d.key === norm) || FOLLOW_SCALE_DEFS[0];
}

/** 计算目标随行人数：'all' 取本地全部可用；指定档位取 min(档位上限, 本地实际可用)，不出现负值或超兵员。 */
export function resolveTargetFollowCount(scaleKey, localAvailable) {
  const total = Math.max(0, Math.floor(Number(localAvailable) || 0));
  const def = getFollowScaleDef(scaleKey);
  if (def.size == null) return total;
  return Math.min(def.size, total);
}

/**
 * 按比例把 roster 缩放到 target 人（最大余数法，各项不超原编制数且总和严格等于目标整数）。
 */
export function apportionRoster(roster, targetCount, maxByKey = null) {
  const target = Math.max(0, Math.floor(Number(targetCount) || 0));
  const entries = [];
  if (roster && typeof roster === 'object' && !Array.isArray(roster)) {
    for (const [k, v] of Object.entries(roster)) {
      const n = Math.max(0, Math.floor(Number(v) || 0));
      if (n > 0) entries.push({ key: k, available: n });
    }
  }
  const totalAvailable = entries.reduce((s, e) => s + e.available, 0);
  if (entries.length === 0) return target > 0 ? { melee: target } : {};
  const want = Math.min(target, totalAvailable);
  if (want <= 0) return {};

  const raw = entries.map(e => {
    const exact = (e.available / totalAvailable) * want;
    const cap = maxByKey && Number.isFinite(Number(maxByKey[e.key])) ? Math.max(0, Math.floor(Number(maxByKey[e.key]))) : e.available;
    return { key: e.key, value: Math.min(cap, Math.floor(exact)), frac: exact - Math.floor(exact) };
  });
  let assigned = raw.reduce((s, r) => s + r.value, 0);
  const order = [...raw].sort((a, b) => (b.frac - a.frac) || a.key.localeCompare(b.key));
  let guard = 0;
  while (assigned < want && guard < 10000) {
    guard += 1;
    let advanced = false;
    for (const r of order) {
      const limit = maxByKey && Number.isFinite(Number(maxByKey[r.key])) ? Math.max(0, Math.floor(Number(maxByKey[r.key]))) : entries.find(e => e.key === r.key).available;
      if (r.value < limit && assigned < want) { r.value += 1; assigned += 1; advanced = true; }
    }
    if (!advanced) break;
  }
  const out = {};
  for (const r of raw) if (r.value > 0) out[r.key] = r.value;
  return out;
}

export default FOLLOW_SCALE_DEFS;
