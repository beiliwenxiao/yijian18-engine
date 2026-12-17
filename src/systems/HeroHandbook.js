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

export const HERO_HANDBOOK_GROUPS = Object.freeze([
  { key: 'all', label: '全部' },
  { key: 'yellow', label: '黄巾' },
  { key: 'han', label: '官军' },
  { key: 'bandit', label: '盗匪' },
  { key: 'other', label: '其他' }
]);

/** 势力/分组归一；未声明 handbook.group 时按 factionId 推断。 */
export function resolveHeroHandbookGroup(hero) {
  const explicit = String(hero?.handbook?.group || '').trim();
  if (explicit) return explicit;
  const faction = String(hero?.factionId || '');
  if (faction === 'yellow_turban' || faction === 'player') return 'yellow';
  if (faction.startsWith('han')) return 'han';
  if (faction === 'bandit') return 'bandit';
  return 'other';
}

/**
 * 武将图鉴纯投影：只输出展示所需字段，不复制战斗数值的第二套来源。
 * @param {Iterable<Object>|Map<string,Object>} heroesInput
 * @param {Object} [options]
 * @param {string} [options.group='all']
 * @param {string} [options.query='']
 */
export function projectHeroHandbook(heroesInput, {
  group = 'all', query = '', heroStates = null, encounters = null
} = {}) {
  if (heroesInput && typeof heroesInput.all === 'function') heroesInput = heroesInput.all();
  const heroes = heroesInput instanceof Map
    ? [...heroesInput.values()]
    : (Array.isArray(heroesInput) ? heroesInput : []);
  const keyword = String(query || '').trim().toLowerCase();
  const readState = heroId => {
    if (encounters?.get && heroStates?.get) {
      return encounters.get(heroId) || heroStates.get(heroId) || null;
    }
    if (encounters?.get) return encounters.get(heroId) || null;
    if (heroStates?.get) return heroStates.get(heroId) || null;
    return encounters?.[heroId] || heroStates?.[heroId] || null;
  };
  const orderById = new Map(heroes.map((hero, index) => [
    hero.id,
    Number(hero.handbook?.order) || index + 1
  ]));
  return heroes
    .filter(hero => hero && hero.id && hero.handbook?.visible !== false)
    .map(hero => {
      const stats = hero.stats && typeof hero.stats === 'object' ? hero.stats : {};
      const state = readState(hero.id) || {};
      const encountered = state.encountered === true || state.status != null || state.lastStatus != null;
      return {
        heroId: hero.id,
        name: hero.name || hero.id,
        role: hero.handbook?.role || (hero.classId === 'commander' ? '主将' : '将领'),
        group: resolveHeroHandbookGroup(hero),
        factionId: hero.factionId || null,
        level: Math.max(1, Number(hero.level) || 1),
        rankId: hero.rankId || null,
        imageId: hero.avatar || hero.imageId || null,
        portraitImage: hero.portraitImage || hero.imageId || null,
        encountered,
        statsVisible: encountered,
        stats: encountered ? {
          strength: Number(stats.strength) || 0,
          agility: Number(stats.agility) || 0,
          constitution: Number(stats.constitution) || 0,
          leadership: Number(stats.leadership) || 0,
          intelligence: Number(stats.intelligence) || 0,
          politics: Number(stats.politics) || 0
        } : null,
        skillIds: encountered && Array.isArray(hero.skillIds) ? [...hero.skillIds] : [],
        status: state.lastStatus || state.status || null,
        collection: {
          captured: state.captured === true,
          recruited: state.recruited === true,
          executed: state.executed === true,
          ransomed: state.ransomed === true,
          released: state.released === true,
          rescued: state.rescued === true
        },
        protected: hero.capturePolicy?.protected === true
      };
    })
    .filter(entry => group === 'all' || entry.group === group)
    .filter(entry => !keyword
      || entry.name.toLowerCase().includes(keyword)
      || String(entry.role).toLowerCase().includes(keyword))
    .sort((a, b) => (orderById.get(a.heroId) || 9999) - (orderById.get(b.heroId) || 9999)
      || a.heroId.localeCompare(b.heroId));
}

export default { HERO_HANDBOOK_GROUPS, projectHeroHandbook, resolveHeroHandbookGroup };
