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

import { Logger } from '../Logger.js';
import { UILayoutLoader } from '../../ui/UILayoutLoader.js';
import { PanelLayoutLoader } from '../../ui/PanelLayoutLoader.js';
import { ItemIconRenderer } from '../../ui/ItemIconRenderer.js';
import { InteractionChoiceView } from '../../ui/InteractionChoiceView.js';
import { EntityInspectPanel, INSPECT_PANEL_TOP_Y } from '../../ui/EntityInspectPanel.js';
import { BattleInfoPanel } from '../../ui/BattleInfoPanel.js';
import { PlayerResourceBars } from '../../ui/PlayerResourceBars.js';
import { BossStatusHud } from '../../ui/BossStatusHud.js';
import { TaskJournalPanel } from '../../ui/TaskJournalPanel.js';
import { BattleReportPanel } from '../../ui/BattleReportPanel.js';
import { buildBattleSnapshot } from './BattleInfoAdapter.js';
import { DialogueChoiceBox } from '../../ui/DialogueChoiceBox.js';
import { CompanionListPanel } from '../../ui/CompanionListPanel.js';
import { PanelPositionStore } from '../PanelPositionStore.js';
import { InputHints } from '../input/InputHints.js';
import { sceneHasPlayerStronghold } from './PlayerStronghold.js';
import { resolveCommandRoute } from '../../systems/CommandIntentRouter.js';
import {
  ARMY_STANCE_LABELS,
  aggregateArmyDefinition,
  countArmyRoster,
  evaluateSupplyLane,
  querySupplyDays,
  resolveCommanderText
} from '../../systems/ArmyProject.js';

/** Boss 状态 HUD 显示距离（像素）：玩家靠近到该距离内即显示最近的存活 Boss 状态栏。 */
const BOSS_HUD_SHOW_RANGE = 720;

/** 大地图右上角预备兵兵源标签（人口兵源类资源 key → 中文名）。 */
const MAP_RESERVE_LABELS = Object.freeze({
  devout_villager: '虔诚的村民',
  devout_citizen: '虔诚的市民',
  farmer: '种田农民',
  peasant: '种田农民',
  artisan: '手工工匠',
  craftsman: '手工工匠'
});
/** 预备兵明细固定列出的四类兵源（为 0 也展示，便于看清构成），其余兵源键追加在后。 */
const MAP_RESERVE_PRIMARY_KEYS = Object.freeze(['devout_villager', 'devout_citizen', 'farmer', 'artisan']);
const MAP_RESERVE_ALIAS_KEYS = Object.freeze({ peasant: 'farmer', craftsman: 'artisan' });

/**
 * 大地图右上角资源栏只读投影：
 * - 粮食 = 己方各来源存粮合计（城池官仓、营地粮仓、通用仓存粮、军团随身粮袋、车队存粮、背包粮食），
 *   浮窗按来源列明细，各明细之和恒等于主数字。粮仓建筑为唯一库存粮真源（camp.stock.food /
 *   city.resources.food 仅为镜像，绝不叠加）；不受剧情补给授予门槛限制。
 *   （军团面板里的“军粮”保持其原有按军团来源加总口径，不在此处改动。）
 * - 军饷/军功与军团面板资源行同源（缺失时回退背包/军功系统）；
 *   预备兵 = 人口兵源池合计（虔诚的村民、虔诚的市民、种田农民、手工工匠等营地仓兵源类资源）。
 */
function resolveWorldMapResources(scene) {
  let supplies = null;
  try {
    supplies = scene.context?.ui?.legionPanel?.getSupplies?.() || null;
  } catch {
    supplies = null;
  }
  const inventory = scene.playerEntity?.getComponent?.('inventory');
  const toNumber = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  const toCount = value => Math.max(0, Math.floor(toNumber(value, 0)));
  const ledger = scene.foodLedgerSystem || null;

  const playerFactions = new Set(['player']);
  const rawPlayerFaction = scene.playerEntity?.faction || scene.playerEntity?.factionId || null;
  if (rawPlayerFaction != null) playerFactions.add(String(rawPlayerFaction));

  // 己方军团集合（随身粮袋 / 车队货舱归属判定）
  const ownArmyIds = new Set();
  if (scene.playerArmyId != null) ownArmyIds.add(String(scene.playerArmyId));
  if (ledger?.armies?.values) {
    for (const army of ledger.armies.values()) {
      if (army?.id != null && playerFactions.has(String(army.factionId))) ownArmyIds.add(String(army.id));
    }
  }
  for (const unit of (scene.armyOrderSystem?.listUnits?.() || [])) {
    const uid = unit?.id ?? unit?.unitId;
    if (uid != null && playerFactions.has(String(unit.factionId))) ownArmyIds.add(String(uid));
  }

  // 己方营地 / 城池集合（直接读底层 Map 引用，避免 listCities() 深拷贝开销）
  const defaultCampId = scene.campFoundation?.campId ? String(scene.campFoundation.campId) : null;
  const ownCampIds = new Set();
  const ownCityIds = new Set();
  if (ledger?.camps?.values) {
    for (const camp of ledger.camps.values()) {
      if (!camp?.campId) continue;
      const campId = String(camp.campId);
      const ownerFaction = camp.ownerFactionId ?? null;
      const isOwn = (ownerFaction != null && playerFactions.has(String(ownerFaction)))
        || camp.ownerArmyId != null
        || ownerFaction == null
        || (defaultCampId && campId === defaultCampId);
      if (isOwn) ownCampIds.add(campId);
    }
  }
  const registerCityIfOwn = (id, factionId) => {
    if (id == null || !playerFactions.has(String(factionId))) return;
    ownCityIds.add(String(id));
  };
  const adminCities = scene.cityAdministrationService?.cities;
  if (adminCities?.values) {
    for (const city of adminCities.values()) registerCityIfOwn(city?.id, city?.factionId);
  } else {
    for (const city of (scene.cityAdministrationService?.listCities?.() || [])) {
      registerCityIfOwn(city?.id, city?.factionId);
    }
  }
  const locationStates = scene.gameLoader?.blackboard?.get?.('locationStates');
  if (Array.isArray(locationStates)) {
    for (const entry of locationStates) {
      if (!entry?.id) continue;
      if (entry.kind === 'city' || String(entry.id).startsWith('city.')) {
        registerCityIfOwn(entry.id, entry.factionId ?? entry.ownerFactionId);
      }
    }
  }

  // ① 城池官仓与营地粮仓：唯一真源为 ledger.granaries（按宿主 campId 区分城池/营地）
  let cityGranaryRaw = 0;
  let campGranaryRaw = 0;
  if (ledger?.granaries?.values) {
    for (const g of ledger.granaries.values()) {
      const hostId = String(g?.campId ?? '');
      if (ownCityIds.has(hostId)) cityGranaryRaw += toNumber(g.food, 0);
      else if (ownCampIds.has(hostId)) campGranaryRaw += toNumber(g.food, 0);
    }
  }

  // ② 通用仓物品存粮：只收真实物品栈容器（Array.isArray(inv.slots)，排除 stock 镜像适配器），按引用去重
  let generalStashRaw = 0;
  let generalStashCopperRaw = 0;
  const cs = scene.context?.services?.containerInventories || null;
  if (cs && typeof cs.resolve === 'function') {
    const ownHostIds = new Set([...ownCityIds, ...ownCampIds]);
    const stashIds = new Set();
    for (const hid of ownHostIds) {
      stashIds.add(`city-stash:${hid}`);
      stashIds.add(`camp-stash:${hid}`);
    }
    if (cs.entries instanceof Map) {
      for (const key of cs.entries.keys()) {
        const k = String(key);
        if (!k.startsWith('city-stash:') && !k.startsWith('camp-stash:')) continue;
        const hostId = k.slice(k.indexOf(':') + 1);
        if (ownHostIds.has(hostId)) stashIds.add(k);
      }
    }
    const seenStash = new Set();
    for (const id of stashIds) {
      const inv = cs.resolve(id);
      if (!inv || seenStash.has(inv) || !Array.isArray(inv.slots) || typeof inv.getItemCount !== 'function') continue;
      seenStash.add(inv);
      generalStashRaw += toNumber(inv.getItemCount('resource.food'), 0);
      generalStashCopperRaw += toNumber(inv.getLedgerCount?.('currency.copper'), 0);
    }
  }

  // ③ 军团随身粮袋：army.supply.food（按军团 id 去重）
  let armyBagRaw = 0;
  const seenBagArmy = new Set();
  if (ledger?.armies?.values) {
    for (const army of ledger.armies.values()) {
      const id = army?.id != null ? String(army.id) : null;
      if (!id || seenBagArmy.has(id) || !ownArmyIds.has(id)) continue;
      seenBagArmy.add(id);
      armyBagRaw += toNumber(army.supply?.food, 0);
    }
  }
  for (const unit of (scene.armyOrderSystem?.listUnits?.() || [])) {
    const id = (unit?.id ?? unit?.unitId) != null ? String(unit?.id ?? unit?.unitId) : null;
    if (!id || seenBagArmy.has(id) || !ownArmyIds.has(id) || !unit?.supply) continue;
    seenBagArmy.add(id);
    armyBagRaw += toNumber(unit.supply.food, 0);
  }

  // ④ 车队货舱存粮与车载军饷（玩家车队 + 归属己方军团的载具，按货舱引用去重）
  let cartFoodRaw = 0;
  let cartCopperRaw = 0;
  const seenCargo = new Set();
  const pc = scene.s02ArmyRescueCoordinator?.playerConvoy || scene.playerConvoy || null;
  if (pc?.carts?.values) {
    for (const cart of pc.carts.values()) {
      if (!cart || cart.destroyed === true || !cart.cargo || seenCargo.has(cart.cargo)) continue;
      seenCargo.add(cart.cargo);
      cartFoodRaw += toNumber(cart.cargo.getItemCount?.('resource.food'), 0);
      cartCopperRaw += toNumber(cart.cargo.getItemCount?.('currency.copper'), 0)
        + toNumber(cart.cargo.getLedgerCount?.('currency.copper'), 0);
    }
  }
  for (const entity of (scene.entityStore?.all || [])) {
    const cargo = entity?.getComponent?.('cargo');
    if (!cargo || seenCargo.has(cargo) || entity.destroyed === true || entity.isDead === true) continue;
    const ownerArmy = entity.ownerArmyId || entity.assignedArmyId || entity.getComponent?.('vehicle')?.ownerArmyId || null;
    if (ownerArmy != null && ownArmyIds.has(String(ownerArmy))) {
      seenCargo.add(cargo);
      cartFoodRaw += toNumber(cargo.getItemCount?.('resource.food'), 0);
      cartCopperRaw += toNumber(cargo.getItemCount?.('currency.copper'), 0)
        + toNumber(cargo.getLedgerCount?.('currency.copper'), 0);
    }
  }

  const foodBreakdown = [
    { key: 'cityGranary', label: '城池官仓', count: toCount(cityGranaryRaw) },
    { key: 'campGranary', label: '营地粮仓', count: toCount(campGranaryRaw) },
    { key: 'generalStash', label: '通用仓存粮', count: toCount(generalStashRaw) },
    { key: 'armyBag', label: '军团随身粮袋', count: toCount(armyBagRaw) },
    { key: 'carts', label: '车队存粮', count: toCount(cartFoodRaw) },
    { key: 'pack', label: '背包粮食', count: toCount(inventory?.getItemCount?.('resource.food')) }
  ];
  const food = foodBreakdown.reduce((sum, item) => sum + item.count, 0);

  // 军饷（铜钱）与粮食一样落到明确物理来源：随身钱袋 ledger + 运货车/车载铜钱货格 + 通用仓钱账
  const packCopper = toCount(toNumber(inventory?.getLedgerCount?.('currency.copper'), 0)
    + toNumber(inventory?.getItemCount?.('currency.copper'), 0));
  const cartCopper = toCount(cartCopperRaw);
  const stashCopper = toCount(generalStashCopperRaw);
  const copperBreakdown = [
    { key: 'pack', label: '随身钱袋', count: packCopper },
    { key: 'carts', label: '运货车存饷', count: cartCopper },
    { key: 'generalStash', label: '通用仓存饷', count: stashCopper }
  ];
  const copper = packCopper + cartCopper + stashCopper;
  const merit = Math.max(0, Math.floor(toNumber(supplies?.merit,
    toNumber(scene.militaryMeritSystem?.getAmount?.(), toNumber(scene.militaryMeritSystem?.amount, 0)))));

  const configKeys = Array.isArray(ledger?.config?.uncappedStockResources) ? ledger.config.uncappedStockResources : [];
  const candidateKeys = new Set([...MAP_RESERVE_PRIMARY_KEYS, ...configKeys, ...Object.keys(MAP_RESERVE_LABELS)]);
  const totals = new Map();
  if (ledger?.camps?.values) {
    for (const camp of ledger.camps.values()) {
      if (!camp?.stock || !ownCampIds.has(String(camp.campId))) continue;
      for (const rawKey of candidateKeys) {
        const count = Math.floor(toNumber(camp.stock[rawKey], 0));
        if (count <= 0) continue;
        const key = MAP_RESERVE_ALIAS_KEYS[rawKey] || rawKey;
        totals.set(key, (totals.get(key) || 0) + count);
      }
    }
  }
  const itemRegistry = scene.gameLoader?.getRegistry?.('items') || null;
  const labelFor = key => MAP_RESERVE_LABELS[key]
    || itemRegistry?.get?.(key)?.name
    || itemRegistry?.get?.(`resource.${key}`)?.name
    || String(key).replace(/^resource\./, '');
  const orderedKeys = [...MAP_RESERVE_PRIMARY_KEYS];
  for (const key of configKeys) {
    const canonical = MAP_RESERVE_ALIAS_KEYS[key] || key;
    if (!orderedKeys.includes(canonical)) orderedKeys.push(canonical);
  }
  for (const key of totals.keys()) {
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  }
  let reserve = 0;
  const reserveBreakdown = orderedKeys.map(key => {
    const count = totals.get(key) || 0;
    reserve += count;
    return { key, label: labelFor(key), count };
  });

  return {
    food,
    foodBreakdown,
    copper,
    copperBreakdown,
    merit,
    reserve,
    reserveBreakdown
  };
}

/**
 * 内容库主角定义读取（与 DemoPlayerFactory.applyLibraryDefinition 同选择口径）：
 * 选角 ID 命中优先，否则回退 id='player' 的默认主角定义。
 * @returns {Object|null} library.players 条目；内容库未就绪返回 null
 */
function libraryPlayersDefinition(scene, selectedChar) {
  const players = scene?.gameLoader?.project?.library?.players;
  if (!Array.isArray(players) || players.length === 0) return null;
  return players.find(entry => entry?.id === selectedChar?.id)
    || players.find(entry => entry?.id === 'player')
    || null;
}

/**
 * ScenePanelLayout - 场景 Canvas UI 布局协调器（框架级）
 *
 * 负责编辑器配置的加载、窗口缩放重排、PC 功能按钮定位与背包打开时
 * DOM 触屏控件的让位。面板实例和具体 UI 回调仍由调用场景持有。
 */
export class ScenePanelLayout {
  /**
   * @param {Object} scene
   * @param {Object} [hudDependencies] HUD 组合所需的 UI 类和项目数据依赖。
   */
  constructor(scene, hudDependencies = {}) {
    this.scene = scene;
    this.hudDependencies = hudDependencies;
    this._requestedIconKeys = new Set();
    this._screenHudRects = {
      timeWeatherBadge: null,
      combatStateBadge: null,
      taskTracker: null,
      supplyReadout: null,
      armyBadge: null
    };
    this._onboardingComponentStates = new Map();
    /** 大地图军团摘要缓存（getArmySummary 逐帧惰性拉取，250ms TTL 防每帧重扫实体） */
    this._armySummaryCache = null;
    this._armySummaryCacheAt = 0;
    /** debug 全显按钮沿状态（updatePanelHover 沿检测用） */
    this._debugButtonsForced = false;
    /** 最近一次渐进 UI 投影（debug 关闭沿时重放恢复教学语义） */
    this._lastOnboardingProjection = null;
    // UI 编辑器保存后的布局热重载（免刷新页面）：重跑 applyUILayout（含 applyPanelLayout
    // 面板观感）。防抖 300ms——编辑器一次保存可能写多个文件；dispose 移除监听。
    this._onLayoutChangedBound = event => {
      const sources = Array.isArray(event?.detail?.sources) ? event.detail.sources : [];
      const imageIds = Array.isArray(event?.detail?.imageIds) ? event.detail.imageIds : [];
      clearTimeout(this._layoutReloadTimer);
      this._layoutReloadTimer = setTimeout(() => {
        if (!this.scene) return;
        // 骨骼资产缓存一并清空：面板/资产编辑保存后立绘等骨架立即按新 JSON 重建
        // （渲染每帧 getSkeletonAsset 未命中自动重载，正在使用的组件自然换新）。
        this.scene.assetManager?.clearSkeletonAssets?.();
        // 骨骼编辑器覆盖部件图：清对应图片缓存（remove 含在途/失败记录失效，下帧按新图重载）
        for (const imageId of imageIds) this.scene.assetManager?.remove?.(imageId);
        // 纯骨架/图片变更（骨骼编辑器保存）：清缓存即可，布局 JSON 未变不重跑 applyUILayout；
        // 布局类源（UI 编辑器/面板编辑器保存）照旧重跑布局与面板观感。
        const layoutTouched = sources.length === 0
          || sources.includes('uilayout') || sources.includes('panellayout');
        if (layoutTouched) this.applyUILayout();
      }, 300);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('yijian18:ui-layout-changed', this._onLayoutChangedBound);
    }
    // 弹窗面板位置存档段（2026-12-01 用户裁定：保存进度时也保存面板位置）：
    // 拖动释放 → PanelPositionStore（localStorage 即时缓存）→ 存档 capture 取 serialize()；
    // 读档 restore 整表替换并应用到已注册的可拖面板。required:false——旧存档无此段不校验失败。
    scene.sceneRuntime?.registerSnapshotProvider?.('uiPanels', {
      snapshot: () => ({ positions: PanelPositionStore.serialize() }),
      restore: section => {
        PanelPositionStore.restore(section?.positions || {});
        const companionRect = scene.uiLayoutLoader?.getRect?.('companionListPanel',
          scene.logicalWidth, scene.logicalHeight) || null;
        for (const element of scene.uiClickHandler?.uiElements || []) {
          if (element.draggable !== true || !element.panelId) continue;
          const cached = PanelPositionStore.get(element.panelId);
          if (!cached) continue;
          if (element.panelId === 'companionList') {
            // 旧存档的纯坐标没有平台/布局信息：不直接套到当前平台，布局帧会按
            // 当前移动布局定位，避免跨端传送；其他面板保持原有恢复行为。
            if (!this._isPanelCacheCurrent(element.panelId, cached, companionRect)) continue;
          }
          element.x = cached.x;
          element.y = cached.y;
        }
      },
      required: false
    });
  }

  /** 移除布局热重载监听（场景资源释放时调用；场景对象复用时实例不变，重复调用安全）。 */
  dispose() {
    clearTimeout(this._layoutReloadTimer);
    if (typeof window !== 'undefined' && this._onLayoutChangedBound) {
      window.removeEventListener('yijian18:ui-layout-changed', this._onLayoutChangedBound);
    }
  }

  /**
   * 让所有物品图标（背包、装备槽、拾取弹窗、快捷栏）能使用内容定义的稳定资源 ID。
   * 图片缺失时按需加载一次，本帧仍回退到既有手绘画法，避免闪烁或重复请求。
   */
  installItemIconResolver() {
    const scene = this.scene;
    const requested = this._requestedIconKeys;
    ItemIconRenderer.setImageResolver(stableId => {
      const manager = scene.assetManager;
      if (!manager || !stableId) return null;
      const resolved = manager.resolveManifestAsset?.(stableId, '2d') || null;
      const key = resolved?.key || stableId;
      const asset = manager.getAsset?.(key);
      if (asset) return asset;
      const url = resolved?.url;
      if (url && !requested.has(key) && typeof manager.loadImage === 'function') {
        requested.add(key);
        Promise.resolve(manager.loadImage(key, url)).catch(() => requested.delete(key));
      }
      return null;
    });
    return () => {
      ItemIconRenderer.setImageResolver(null);
      requested.clear();
    };
  }

  /**
   * 创建并注册场景 HUD。具体 UI 类型与项目配置均通过依赖注入提供，
   * 保持框架层不依赖任何示例项目。
   * @param {Object} [hudDependencies] 可选的本次组合依赖，会覆盖构造时传入的同名依赖。
   */
  composeHud(hudDependencies = {}) {
    const scene = this.scene;
    const {
      BackpackPanel,
      BottomControlBar,
      PlayerStatusHUD,
      IconButton,
      DialogueBox,
      NotificationSystem,
      ItemGainedPopup,
      GamepadPanel,
      GamepadCombatController,
      SkillWheelOverlay,
      Minimap,
      WorldMapPanel,
      SelectedCharacterStore,
      PortraitsConfig
    } = { ...this.hudDependencies, ...hudDependencies };

    // 统一背包面板：属性、装备槽和物品栏均由同一外框承载。
    // 内部操作继续复用原有 PlayerInfoPanel / InventoryPanel 的事件流。
    const invOpts = scene.uiStrategy.getInventoryOptions ? scene.uiStrategy.getInventoryOptions() : null;
    // 将领层：scene.getLegionGenerals()（本期张角一人，结构按将领列表预留）——
    // 独立 CompanionListPanel 的数据源（选中 → 背包左区显示该将领装备/属性）
    const getCompanionEntities = () => {
      try {
        const legionGenerals = scene.context?.ui?.legionPanel?.getGenerals?.();
        const source = Array.isArray(legionGenerals) ? legionGenerals : (scene.getLegionGenerals?.() || []);
        return source.map(entry => entry?.entity || entry).filter(Boolean);
      } catch (error) {
        return [];
      }
    };
    // 物品 tooltip 悬停延迟（秒）：默认 0.5s 手感偏钝，收紧到 0.2s（0 = 即时显示）
    const backpackInventoryOptions = {
      ...(invOpts || {}),
      tooltipDelay: 0.2,
      // 战略物资账本展示名（物品定义 ledgerLabel 字段：粮草/饷银等不占槽位的数值资源）
      getLedgerLabel: itemId => scene.gameLoader?.getRegistry?.('items')?.get?.(itemId)?.ledgerLabel || null
    };
    scene.backpackPanel = new BackpackPanel({
      x: Math.round((scene.logicalWidth - 972) / 2),
      y: Math.max(10, scene.logicalHeight - 100 - 520),
      width: 972,
      height: 520,
      visible: false,
      inventoryOptions: backpackInventoryOptions,
      isMobileLayout: scene.isMobileLayout === true || invOpts?.showTooltip === false,
      onAttributeAllocate: () => {
        Logger.log('BaseGameScene: 属性加点按钮被点击');
      },
      // 八项属性行右侧「+」：加点账本与属性写回由经验流承担（升级发点、统御计入统兵）
      // 2026-12-12 六项合并：属性行改力量/敏捷/体质/统御/谋略/政治，「资质+加点」经账本拆分
      onAllocateAttributePoint: attribute => scene.sanguoExperienceFlow?.allocateAttributePoint?.(attribute),
      onResetAttributePoints: () => scene.sanguoExperienceFlow?.resetAttributePoints?.(),
      getAvailableAttributePoints: () => scene.sanguoExperienceFlow?.getAvailableAttributePoints?.() ?? 0,
      getAttributeAllocated: attribute => scene.sanguoExperienceFlow?.getAllocatedAttribute?.(attribute) ?? 0,
      // M4.5 武力比例弹窗选择 → 经验流写回 stats.mightRatio 并刷新派生
      onMightRatioSelect: share => scene.sanguoExperienceFlow?.setMightRatio?.(share),
      onEquipmentClick: (slotType, button, options) => scene._handleEquipmentSlotClick(slotType, button, options),
      onItemUse: (item, healAmount, manaAmount) => scene.onItemUsed(item, healAmount, manaAmount),
      onEquipmentChange: (messages, info) => scene.onEquipmentChanged(messages, info),
      canUseItem: () => {
        const player = scene.playerEntity;
        const allowed = scene.canPerformPlayerAction?.('item.use', player)
          ?? (player?.isDead !== true && player?.isSoulState !== true);
        if (!allowed) {
          const soulState = player?.isSoulState === true || Boolean(scene.playerSoulRespawn?.pending);
          scene._showScreenTip?.(soulState ? '灵魂状态无法使用物品' : '当前状态无法使用物品');
        }
        return allowed;
      },
      onIntent: (intentType, payload, options) => scene.submitItemIntent(intentType, payload, options),
      // 转移目标（M2-6 将领独立背包）：已入编将领中有 inventory 组件的实体（排除当前操控者）
      getProjection: () => scene.getItemLifecycleProjection?.(),
      // 拖拽落下失败提示（M4-4）：目标放不下 / 类型不符时物品留在原处并提示
      notify: (message, type) => scene.notificationSystem?.addNotification?.(message, type),
      // 立绘部件由场景渲染（2D 场景注入；其他场景缺省时面板画占位剪影）
      renderPortrait: (ctx, rect, entity) => scene.renderCharacterPortrait?.(ctx, rect, entity) === true
    });
    // 保持旧场景和物品弹窗的调用兼容：三个入口均控制同一个组合面板。
    scene.inventoryPanel = scene.backpackPanel;
    scene.playerInfoPanel = scene.backpackPanel;
    scene.equipmentPanel = scene.backpackPanel;
    if (scene.uiStrategy.layoutBackpackPanel) {
      scene.uiStrategy.layoutBackpackPanel(scene.backpackPanel, scene.logicalWidth, scene.logicalHeight);
    }

    // 军团指挥条面板：五档命令条/状态行（兵力 xx/yy 可统兵）/将领层。
    // 与背包面板完全独立：开关不联动，仅数据交互——选中状态唯一事实源在
    // backpackPanel.selectedCompanionEntity；可见性由 SceneCompanionSquadFlow 统一驱动
    // （有军团时显示 / 指挥条按钮手动开关），定位由 _layoutCompanionListPanel 统一驱动。
    scene.companionListPanel = new CompanionListPanel({
      x: Math.max(4, scene.backpackPanel.x - 132),
      y: scene.backpackPanel.y,
      width: 132,
      height: scene.backpackPanel.height,
      visible: false,
      getCompanionEntities,
      getPlayer: () => scene.playerEntity,
      system: scene.companionSquadSystem,
      // 兵力口径：alive = 军团存活，capacity = 统兵上限（yy = 100 × 统兵上限）
      getCompanionStats: () => {
        const system = scene.companionSquadSystem;
        return {
          count: system?.getMemberCount?.() ?? 0,
          capacity: system?.getCapacity?.() ?? null,
          alive: scene.armyCommandFlow?.countAliveLegion?.() ?? null
        };
      },
      getSelected: () => scene.backpackPanel?.selectedCompanionEntity ?? null,
      onSelect: entity => scene.backpackPanel?.selectCompanion(entity),
      // 点击将领格=切换操控该将领（2026-12-10 用户裁定）：返回 true 已切换（面板保持
      // 打开）；门禁失败返回 false 回落查看装备语义
      onControlGeneral: entity => {
        const coordinator = scene.s02ArmyRescueCoordinator;
        const result = typeof coordinator?.switchGeneral === 'function'
          ? coordinator.switchGeneral(entity)
          : scene.switchControlledGeneral?.(entity);
        return result?.ok === true;
      },
      // 「曾经拥有」标签（右上角）：用过但已离开 / 已故的将领（记录而非实体）。
      // 选中事实源在 backpackPanel.selectedFormerGeneral，与现任将领的选中互斥。
      getFormerGenerals: () => {
        try {
          return scene.getFormerGenerals?.() || [];
        } catch (error) {
          return [];
        }
      },
      getSelectedFormerGeneral: () => scene.backpackPanel?.selectedFormerGeneral ?? null,
      onSelectFormerGeneral: record => scene.backpackPanel?.selectFormerGeneral(record),
      // 面板内关闭按钮（✕）：记录手动收起（自动显示不抢回），与亲卫队按钮 toggleHud 同语义
      onClose: () => scene.companionSquadFlow?.notifyPanelClosed?.(),
      // 成员头像：实体 avatarImageId（Manifest 稳定 ID）经 AssetManager 懒解析
      getAssetManager: () => scene.assetManager || null
    });
    // 合并面板注入装配流（命令条五档/可见性/滚轮由流统一驱动）
    scene.companionSquadFlow?.attachHud?.(scene.companionListPanel);

    // 底部控制栏
    const barOptions = scene.uiStrategy.getBottomControlBarOptions();
    scene.bottomControlBar = new BottomControlBar({
      x: 0,
      y: scene.logicalHeight - 100,
      width: scene.logicalWidth,
      height: 100,
      visible: scene.uiStrategy.isBottomControlBarVisible(),
      // 平台差异由 UI 策略决定（移动端隐藏血球/蓝球和数字快捷键）
      showOrbs: barOptions.showOrbs,
      showHotkeyNumbers: barOptions.showHotkeyNumbers,
      now: () => scene.simulationClock?.now?.() ?? performance.now(),
      getAssetManager: () => scene.assetManager || null,
      // 触屏长按技能槽装配：读取 InputManager 触摸按住状态做短按/长按判定
      inputProvider: () => scene.inputManager || null,
      // debug 模式：全部技能/药水槽强制可见可点（调试功能按钮）
      // 调试面板打开 → 全部槽位强制可见/可点，方便调试
      // （信号=调试面板 DOM 打开态，非 scene.debugMode——后者是运行时配置 debug，可能常开）
      isDebugMode: () => scene.debugPanel?.visible === true,
      onSkillClick: (skill) => {
        scene.onSkillClicked(skill);
      },
      // 技能槽右键：打开技能装配选择列表（3 槽自由组合）
      onSkillSlotRightClick: (slotIndex) => {
        scene._ensureCombatActions?.().openSkillLoadoutPicker?.(slotIndex)
          || scene.notificationSystem?.addNotification?.('尚无已解锁技能可供装配', 'info');
      },
      onPotionUse: (potionType) => {
        scene.usePotionFromHotbar(potionType);
      },
      // heal 槽右键：打开恢复类消耗品选择列表（Shift+1 为快速循环切换）
      onHealSlotRightClick: () => {
        scene._ensureCombatActions?.().openHealItemPicker?.()
          || scene.notificationSystem?.addNotification?.('背包里没有可用的恢复类消耗品', 'info');
      },
      // 教学高亮一次性熄灭：高亮槽位首次被点击时回调
      onOnboardingComponentActivated: (componentId) => {
        scene.notifyOnboardingControlActivated?.(componentId);
      }
    });

    // 玩家状态 HUD（左上角：头像 + 昵称 + 血条 + 蓝条）——由 UI 策略决定是否显示
    const selectedChar = SelectedCharacterStore.get();
    let avatarSrc = null;
    if (selectedChar && (selectedChar.previewImage || selectedChar.assetImage)) {
      const rel = selectedChar.previewImage ||
        (selectedChar.assetImage && selectedChar.assetImage.path);
      if (rel) {
        avatarSrc = scene.assetManager && scene.assetManager.resolveAssetPath
          ? scene.assetManager.resolveAssetPath(rel.replace(/^assets\//, ''))
          : rel;
      }
    }
    // 内容库主角头像兜底：选角预览缺失时用 library.players[].avatar（HUD/亲卫列表同源）。
    // 内容库就绪时序不定，用惰性 provider 逐帧轻查（HUD 内部解析到 URL 即停止）。
    const libraryAvatarImageId = avatarSrc ? null : String(
      libraryPlayersDefinition(scene, selectedChar)?.avatar || ''
    ).trim() || null;
    scene.playerStatusHUD = new PlayerStatusHUD({
      x: 10,
      y: 10,
      width: 230,
      height: 78,
      visible: scene.uiStrategy.isPlayerStatusHUDVisible(),
      avatarSrc,
      avatarImageId: libraryAvatarImageId,
      getLibraryAvatarImageId: avatarSrc ? null
        : () => String(libraryPlayersDefinition(scene, selectedChar)?.avatar || '').trim() || null,
      getAssetManager: () => scene.assetManager || null,
      // 骨骼头像（统一入口）：玩家骨架头部实时画进圆框，失败回退静态图链
      renderAvatar: (ctx, rect, entity, options) => scene.renderCharacterAvatar?.(ctx, rect, entity, options) === true
    });

    // 对话框 - 居中显示（移动端缩小宽度）
    const dialogueBoxWidth = scene.isMobileLayout ? 500 : 700;
    const dialogueBoxHeight = scene.isMobileLayout ? 170 : 230;
    scene.dialogueBox = new DialogueBox({
      x: (scene.logicalWidth - dialogueBoxWidth) / 2,
      y: scene.isMobileLayout
        ? (scene.logicalHeight - dialogueBoxHeight - 60)
        : (scene.logicalHeight - dialogueBoxHeight) / 2,
      width: dialogueBoxWidth,
      height: dialogueBoxHeight,
      visible: false,
      zIndex: 200,
      dialogueSystem: scene.dialogueSystem,
      portraits: PortraitsConfig,
      // 内容库对话头像回退链：NPC 交互实体 dialogueAvatar → 主角 dialogueAvatar
      getAssetManager: () => scene.assetManager || null,
      getPlayerEntity: () => scene.playerEntity || null,
      // 节点 portrait 键 → 说话者实体解析（2026-12-21 张角骨骼头像）：demo 场景实现
      // resolveDialoguePortraitEntity，键指向带骨架实体时骨骼头像优先于静态配置
      getEntityByPortraitKey: key => scene.resolveDialoguePortraitEntity?.(key) || null,
      // 骨骼头像（统一入口）：节点未显式配 portrait 且实体带骨架组件时，
      // 对话框/旁白头像画实时骨骼取景（NPC 对话传交互实体），失败回退静态图链
      renderAvatar: (ctx, rect, entity, options) => scene.renderCharacterAvatar?.(ctx, rect, entity, options) === true,
      onDialogueEnd: () => {
        Logger.log('BaseGameScene: 对话结束');
        scene.dialogueBox?.setActiveEntityPortrait?.(null);
      }
    });

    // 对话选项弹窗：与文本框拆分的独立 UI，位置大小由 UI 编辑器 dialogue-choices 配置
    scene.dialogueChoiceBox = new DialogueChoiceBox({
      dialogueSystem: scene.dialogueSystem,
      x: Math.round((scene.logicalWidth - 420) / 2),
      y: scene.isMobileLayout
        ? scene.logicalHeight - 320
        : Math.round((scene.logicalHeight - 230) / 2) + 250,
      width: 420,
      height: 120,
      visible: false,
      zIndex: 210,
      audioManager: scene.audioManager || null
    });
    scene.dialogueBox.setChoiceBox(scene.dialogueChoiceBox);

    // PC 端只保留一个背包按钮；属性与装备已在背包内合并展示。
    if (!scene.isMobileLayout) {
      scene.bagButton = new IconButton({
        x: 946, y: 640, width: 50, height: 50,
        icon: 'backpack', label: '背包', hintAction: 'bag',
        onClick: () => { if (scene.backpackPanel) scene.backpackPanel.toggle(); }
      });
      // 指挥：开关军团指挥条（五档全员一档 + 兵力 + 将领层）——排在系统设置按钮前面
      // 入口门控由场景 canOpenArmyCommand 统一提供（现口径：面板始终可打开，无队员展示空态）；
      // 场景未提供该方法时退回据点判定（B1 契约）。
      scene.armyButton = new IconButton({
        x: 1002, y: 640, width: 50, height: 50,
        icon: 'army', label: '指挥', hintAction: 'army',
        onClick: () => {
          const allowed = scene.canOpenArmyCommand ? scene.canOpenArmyCommand() : sceneHasPlayerStronghold(scene);
          if (allowed) scene.toggleArmyCommandHud?.();
        }
      });
      // 军团：开关军团面板（将领区 / 兵种名册 / 战略指令 / 征兵；2026-11-27 军团信息收敛入口）
      // 场景未装配军团面板（无 armies 编制的场景）时 no-op。
      scene.legionButton = new IconButton({
        x: 1058, y: 640, width: 50, height: 50,
        icon: 'army', label: '军团', hintAction: 'legion',
        onClick: () => { scene.toggleArmyList?.(); }
      });
      scene.questButton = new IconButton({
        x: 1114, y: 640, width: 50, height: 50,
        icon: 'quest', label: '任务', hintAction: 'quest',
        onClick: () => { scene.toggleTaskJournal?.(); }
      });
      scene.settingsButton = new IconButton({
        x: 1170, y: 640, width: 50, height: 50,
        icon: 'settings', label: '系统设置', hintAction: 'settings',
        onClick: () => scene.openSystemMenu?.()
      });
      // 攻击：按朝向打一次（PC 普攻默认鼠标左键；按钮同时用于显示键鼠/手柄攻击键提示）
      scene.attackButton = new IconButton({
        x: 610, y: 640, width: 50, height: 50,
        icon: 'attack', label: '攻击', hintAction: 'attack',
        onClick: () => { scene.attackByFacing?.(); }
      });
      // 跳跃：读取当前键盘/摇杆方向，未输入方向时原地起跳
      scene.jumpButton = new IconButton({
        x: 666, y: 640, width: 50, height: 50,
        icon: 'jump', label: '跳跃', hintAction: 'jump',
        onClick: () => { scene.enqueueLocomotionInput?.('jump'); }
      });
      // 轻功（按下进入瞄准，左键在射程内确认瞬移）
      scene.flightButton = new IconButton({
        x: 722, y: 640, width: 50, height: 50,
        icon: 'flight', label: '轻功', hintAction: 'flight',
        onClick: () => { scene.enterPCAimMode('flight'); }
      });
      // 投掷（按下进入瞄准，左键在射程内确认投掷）
      scene.throwButton = new IconButton({
        x: 778, y: 640, width: 50, height: 50,
        icon: 'throwIcon', label: '投掷', hintAction: 'throw',
        onClick: () => { scene.enterPCAimMode('throw'); }
      });
      // 格挡（按下激活格挡防护）
      scene.blockButton = new IconButton({
        x: 666, y: 640, width: 50, height: 50,
        icon: 'block', label: '格挡', hintAction: 'block',
        onClick: () => { scene.activateBlock(); }
      });
      // 闪避（闪向鼠标方向 3 个身位，冷却与格挡一致）——缺省位在系统设置右侧
      // （UI 编辑器 pc-dodge 条目同坐标；无条目时停在此处，不与背包/亲卫队重叠）
      scene.dodgeButton = new IconButton({
        x: 796, y: 610, width: 40, height: 40,
        icon: 'dodge', label: '闪避', hintAction: 'dodge',
        onClick: () => { scene.dodgeByPointer?.(); }
      });
      // 动作循环按钮（Z：蹲→爬→坐→躺→站）+ 打滚按钮（无键盘热键，触屏/鼠标点按）
      scene.sitButton = new IconButton({
        x: 1058, y: 640, width: 50, height: 50,
        icon: '姿', label: '动作', hintAction: 'sit',
        onClick: () => { scene.cyclePlayerPosture?.(); }
      });
      scene.lieButton = new IconButton({
        x: 1114, y: 640, width: 50, height: 50,
        icon: '滚', label: '打滚',
        onClick: () => { scene.performGroundRoll?.(); }
      });
    }

    // 左下角系统文字提示（拾取/装备等）：底锚贴底部控制栏（栏顶 = logicalHeight - 100）上方
    scene.notificationSystem = new NotificationSystem({
      x: 10,
      width: 300,
      height: 200,
      anchorBottom: scene.logicalHeight - 104
    });

    // 获得物品弹窗（食物/装备：图标 + 属性对比 + 装备/放入背包）
    const popupW = 320;
    scene.itemGainedPopup = new ItemGainedPopup({
      x: (scene.logicalWidth - popupW) / 2,
      width: popupW,
      // 底边紧贴底部控制栏（栏顶 = logicalHeight - 100）上方
      anchorBottom: scene.logicalHeight - 100
    });

    // 同一位置存在多个空间交互时使用独立的底部选择窗，不复用物品弹窗业务状态。
    scene.interactionChoiceView = new InteractionChoiceView({
      x: Math.round((scene.logicalWidth - 420) / 2),
      width: 420,
      anchorBottom: scene.logicalHeight - 100
    });

    // 实体信息弹窗（点选物体后的弹窗：名称/类型/属性/描述，缺条目不显示）。
    // 位置 UI 编辑器可编辑（PC UI/Android UI 页签「属性弹窗」entity-inspect 条目）：
    // 逐帧惰性读布局（编辑器保存热重载/分辨率变化自动跟随），无条目回退运行时默认
    // （屏幕中上部居中）。信息聚合经 selection.inspect 注入——
    // 面板不依赖场景装配时序（创建早于 selection）。
    scene.entityInspectPanel = new EntityInspectPanel({
      canvasWidth: scene.logicalWidth,
      setLayoutRectProvider: () => {
        const layoutLoader = scene.uiLayoutLoader;
        if (layoutLoader?.loaded !== true) return null;
        return layoutLoader.getRect('entity-inspect', scene.logicalWidth, scene.logicalHeight);
      },
      inspect: entity => scene.entitySelection?.inspect?.(entity) || null
    });

    // 战场信息弹窗（军团战斗中的战场态势总览，2026-12-07）：屏幕中上部，敌我战力/兵力 +
    // 双方将领存活；显示时机由 renderCombatStateUI 每帧 setVisible 驱动（与「军团战斗中」
    // 徽章同一判定）；快照经 buildBattleSnapshot 惰性聚合（面板内 250ms TTL 缓存）；
    // 位置 UI 编辑器「battle-info」条目可编辑（无条目回退贴顶居中）。
    scene.battleInfoPanel = new BattleInfoPanel({
      canvasWidth: scene.logicalWidth,
      topAnchor: 8,
      getCanvasWidth: () => scene.logicalWidth,
      getSnapshot: () => buildBattleSnapshot({
        entities: scene.entityStore?.all || [],
        playerEntity: scene.playerEntity || null,
        legionId: scene.playerArmyId || scene.armyCommandFlow?.system?.getPlayerArmyId?.() || '',
        generalEntities: scene.getLegionGenerals?.() || [],
        inCombat: scene.combatSystem?.isInCombat?.() === true,
        armyAlive: scene.armyCommandFlow?.system?.hasAliveUnits?.() === true
      }),
      setLayoutRectProvider: () => {
        const layoutLoader = scene.uiLayoutLoader;
        if (layoutLoader?.loaded !== true) return null;
        return layoutLoader.getRect('battle-info', scene.logicalWidth, scene.logicalHeight);
      }
    });

    // 玩家怒气（橘红）/体力（橙黄）条（2026-12-18 用户裁定）：不再上头顶；
    // UI 编辑器条目 rage-bar / stamina-bar 提供位置、宽高与内容（文字/配色/数值开关），
    // 无条目时回退底部按钮条左侧/右侧上方动态锚点（_resolveBottomBarBounds）。
    scene.playerResourceBars = new PlayerResourceBars({
      getPlayer: () => scene.playerEntity || null,
      getAnchorBounds: () => this._resolveBottomBarBounds(),
      getLayout: id => this._resolveResourceBarLayout(id),
      // 与战斗/冷却计时同基准（仿真时钟优先，保证暂停/变速一致）
      now: () => scene.simulationClock?.now?.() ?? performance.now()
    });

    // Boss 血条与技能条（2026-12-18 用户裁定）：与物品信息框（EntityInspectPanel）同槽位
    // （E 键提示条下方），宽度接近半屏；属性信息弹窗可见时向下让位，避免重叠。
    scene.bossStatusHud = new BossStatusHud({
      canvasWidth: scene.logicalWidth,
      topAnchor: INSPECT_PANEL_TOP_Y,
      getCanvasWidth: () => scene.logicalWidth,
      getTopY: () => this._resolveBossHudTopY(),
      getTarget: () => this._resolveBossHudTarget()
    });

    // 手柄面板（Xbox 360）：HUD 常驻指示 + 完整映射图（调试面板的手柄按钮打开）
    scene.gamepadPanel = new GamepadPanel({
      inputManager: scene.inputManager,
      x: (scene.logicalWidth - 460) / 2,
      y: (scene.logicalHeight - 360) / 2,
      width: 460,
      height: 360,
      visible: false
    });

    // 手柄战斗控制器：处理 RT攻击/RB技能/LB轮盘/Y轻按跳跃与长按轻功/B投掷/LT格挡
    scene.gamepadCombat = new GamepadCombatController();
    // 环形技能轮盘（LB 按住弹出）
    scene.skillWheelOverlay = new SkillWheelOverlay({
      canvasWidth: scene.logicalWidth,
      canvasHeight: scene.logicalHeight,
      getAssetManager: () => scene.assetManager || null
    });

    // 任务总览：只读 TaskGraph 当前实例；与任务追踪 HUD 共用同一事实源。
    scene.taskJournalPanel = new TaskJournalPanel({
      getTasks: () => {
        const graph = scene.context?.services?.taskGraph || scene.taskGraphProjectionView?.getTaskGraph?.() || null;
        const actorId = scene.taskGraphProjectionView?.getActorId?.()
          || scene.context?.player?.entity?.id || scene.playerEntity?.id || null;
        return graph?.getProjection?.(actorId, { includeUntracked: true }) || [];
      },
      getBounds: () => ({ width: scene.logicalWidth, height: scene.logicalHeight })
    });
    scene.toggleTaskJournal = () => scene.taskJournalPanel?.toggle?.() === true;
    Object.assign(scene.context.ui, { taskJournal: scene.taskJournalPanel });
    scene.uiClickHandler.registerElement(scene.taskJournalPanel);

    // 历史战报：独立战报存储的只读列表/详情（模块 17）
    scene.battleReportPanel = new BattleReportPanel({
      getReports: () => scene.battleReportSystem?.listReports?.() || [],
      getReport: id => scene.battleReportSystem?.getReport?.(id) || null,
      getBounds: () => ({ width: scene.logicalWidth, height: scene.logicalHeight })
    });
    scene.toggleBattleReport = () => scene.battleReportPanel?.toggle?.() === true;
    Object.assign(scene.context.ui, { battleReport: scene.battleReportPanel });
    scene.uiClickHandler.registerElement(scene.battleReportPanel);

    // 注册 UI 元素到 UIClickHandler
    scene.uiClickHandler.registerElement(scene.skillWheelOverlay);
    scene.uiClickHandler.registerElement(scene.interactionChoiceView);
    scene.uiClickHandler.registerElement(scene.entityInspectPanel);
    scene.uiClickHandler.registerElement(scene.itemGainedPopup);
    scene.uiClickHandler.registerElement(scene.gamepadPanel);
    scene.uiClickHandler.registerElement(scene.backpackPanel);
    scene.uiClickHandler.registerElement(scene.companionListPanel);
    scene.uiClickHandler.registerElement(scene.bottomControlBar);
    scene.uiClickHandler.registerElement(scene.dialogueBox);
    scene.uiClickHandler.registerElement(scene.dialogueChoiceBox);
    if (scene.bagButton) scene.uiClickHandler.registerElement(scene.bagButton);
    if (scene.settingsButton) scene.uiClickHandler.registerElement(scene.settingsButton);
    if (scene.armyButton) scene.uiClickHandler.registerElement(scene.armyButton);
    if (scene.legionButton) scene.uiClickHandler.registerElement(scene.legionButton);
    if (scene.questButton) scene.uiClickHandler.registerElement(scene.questButton);
    if (scene.jumpButton) scene.uiClickHandler.registerElement(scene.jumpButton);
    if (scene.flightButton) scene.uiClickHandler.registerElement(scene.flightButton);
    if (scene.throwButton) scene.uiClickHandler.registerElement(scene.throwButton);
    if (scene.blockButton) scene.uiClickHandler.registerElement(scene.blockButton);
    if (scene.attackButton) scene.uiClickHandler.registerElement(scene.attackButton);
    if (scene.dodgeButton) scene.uiClickHandler.registerElement(scene.dodgeButton);
    if (scene.sitButton) scene.uiClickHandler.registerElement(scene.sitButton);
    if (scene.lieButton) scene.uiClickHandler.registerElement(scene.lieButton);
    const interactionChoiceView = scene.interactionChoiceView;
    scene.resourceScope?.track(() => {
      interactionChoiceView.close();
      scene.uiClickHandler?.unregisterElement?.(interactionChoiceView);
      if (scene.interactionChoiceView === interactionChoiceView) scene.interactionChoiceView = null;
    });

    // 注册面板到 UISystem（统一管理悬停；倒计时由 SceneHudUpdater 逐帧驱动）
    scene.uiSystem.registerPanel('itemGainedPopup', scene.itemGainedPopup);
    scene.uiSystem.registerPanel('backpack', scene.backpackPanel);
    scene.uiSystem.registerPanel('companionList', scene.companionListPanel);
    scene.uiSystem.registerPanel('bottomControl', scene.bottomControlBar);
    scene.uiSystem.registerPanel('dialogue', scene.dialogueBox);
    scene.uiSystem.registerPanel('dialogueChoices', scene.dialogueChoiceBox);

    // PC 功能按钮初始居中（随屏幕宽度自动对齐）
    this.layoutPCFunctionButtons(scene.logicalWidth, scene.logicalHeight);

    // 大地图（M 键）：全屏模态覆盖层，数据全部惰性拉取，避免缓存世界/玩家引用。
    scene.worldMapPanel = new WorldMapPanel({
      x: 0,
      y: 0,
      width: scene.logicalWidth,
      height: scene.logicalHeight,
      visible: false
    });
    scene.worldMapPanel.setDataProviders({
      getWorldIndex: () => scene._worldIndex || scene.context?.world?.worldIndex || null,
      getRegionId: () => scene._worldRegion?.id || scene.context?.world?.region?.id || null,
      getPlayer: () => scene.playerEntity?.getComponent?.('transform')?.position || null,
      getPlayerFactionId: () => scene.playerEntity?.faction || scene.playerEntity?.factionId || null,
      getSceneId: () => scene.currentSceneId || null,
      getCityStates: () => (scene.gameLoader?.blackboard?.get?.('locationStates') || [])
        .filter(entry => entry?.kind === 'city' || String(entry?.id || '').startsWith('city.')),
      getProject: () => scene.gameLoader?.project || null,
      // 4A：逻辑路径层（唯一通行判定 + 派生投影）与军团状态
      getArmyStates: () => scene.armyOrderSystem?.listUnits?.() || [],
      // 军团浮层摘要（ArmyProject 共享投影：名称/主将/构成/粮道/存粮/姿态）
      getArmySummary: armyId => this._armyWorldSummary(scene, armyId),
      getWorldLogic: () => {
        const logic = scene.worldRouteLayer?.logic || null;
        const lairs = scene.banditLairSystem;
        if (!logic || !lairs?.definitions) return logic;
        // 仅做 UI 投影：剿灭期移除“匪方”归属，重建后自动恢复；不改 worldLogic 源定义。
        return {
          ...logic,
          nodes: (Array.isArray(logic.nodes) ? logic.nodes : []).map(node => {
            if (node?.kind !== 'banditLair') return node;
            const active = lairs.isActive?.(node.id, lairs.getDay?.()) !== false;
            return active ? node : { ...node, ownerFactionId: null, inactive: true };
          })
        };
      },
      // 补给点存量标注（粮道二期 B）：军营/粮仓走账本 camps，城池走 cityStates（ref.id 映射）
      getSupplyStock: nodeId => {
        const key = String(nodeId || '');
        const camp = scene.foodLedgerSystem?.camps?.get?.(key);
        if (camp) {
          return { food: Math.floor(Number(camp?.stock?.food) || 0), capacity: Number(camp?.capacity) || null };
        }
        const logic = scene.worldRouteLayer?.logic;
        const node = Array.isArray(logic?.nodes) ? logic.nodes.find(entry => String(entry?.id) === key) : null;
        const refId = node?.ref?.id != null ? String(node.ref.id) : null;
        const city = refId
          ? (scene.gameLoader?.blackboard?.get?.('locationStates') || []).find(entry => String(entry?.id) === refId)
          : null;
        if (city?.resources?.food != null) {
          return { food: Math.floor(Number(city.resources.food) || 0), capacity: null };
        }
        return null;
      },
      // M4：城池人口日耗粮与辖区产业完好度摘要（供据点抽屉展示，读 cityAdmin 真实计算结果）
      getCityHinterlandSummary: cityId => {
        const admin = scene.cityAdministrationService || null;
        if (!admin?.getCity || !cityId) return null;
        const city = admin.getCity(cityId);
        if (!city) return null;
        const pop = Math.max(0, Number(city.population?.total) || 0);
        const perCapita = Math.max(0, Number(admin.config?.population?.dailyFoodPerCapita) || 0);
        const upkeep = Math.ceil(pop * perCapita);
        const food = Math.max(0, Number(city.resources?.food) || 0);
        const foodDays = upkeep > 0 ? Math.round((food / upkeep) * 10) / 10 : null;
        const hinterland = (admin.listCityHinterland?.(cityId) || []).map(item => {
          const s = item.state || {};
          const tag = s.storyDamageTag ? '封路' : (Number(s.damageRatio) > 0.01 ? `损${Math.round(Number(s.damageRatio) * 100)}%` : '正常');
          return `${item.site.name || item.site.kind}${tag}${item.controlled ? '' : '(失控)'}`;
        });
        return { dailyFoodUpkeep: upkeep, foodDays, hinterlandText: hinterland.join('、') };
      },
      getRoutePreview: region => scene.worldRouteLayer?.buildPreview?.(region) || null,
      getOrderDefinitions: () => scene.armyOrderSystem?.orderDefinitions || null,
      // 底图：region.backgroundImage 的工程路径由 AssetManager 统一解析成可加载 URL
      resolveAssetUrl: src => (
        scene.assetManager?.resolveAssetPath
          ? scene.assetManager.resolveAssetPath(src)
          : src
      ),
      // 4C：撞见遭遇时的四选确认（逻辑判定已在场景层暂停，面板只负责展示与回传选择）
      getPendingEncounter: () => scene.armyOrderFlow?.getPendingEncounter?.() || null,
      // 围城摘要（2026-12-03 攻城制）：当前游戏日供浮层画进度
      getDay: () => Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || 1,
      // 建筑前 NPC（首次实地交互解锁；大地图点选复用同一套对话/命令）
      getNpcMarkers: () => scene.buildingNpcFlow?.getMapMarkers?.() || [],
      // 勘探经济 M2：已探明矿点/产业标记（读 storyState.prospected，未探明绝不返回）
      getResourceMapMarkers: () => {
        const flow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
        return flow?.getResourceMapMarkers?.() || [];
      },
      // 军团抽屉：复用 ARPG 层真实军团面板实例（嵌入渲染 + 交互转发）
      getLegionPanel: () => scene.context?.ui?.legionPanel || null,
      // 右上角资源栏：粮食（斗，明细列各来源）/军饷（铜钱）/军功/预备兵（人）
      getMapResources: () => resolveWorldMapResources(scene),
      // 人事抽屉：将领名册（scene.getLegionGenerals 实体 → 只读名称投影）
      getLegionGenerals: () => {
        try {
          return (scene.getLegionGenerals?.() || []).filter(Boolean).map(entity => {
            const nameComponent = entity.getComponent?.('name');
            return {
              id: String(entity.id || ''),
              name: String(nameComponent?.name || nameComponent?.displayName || entity.name || '将领')
            };
          });
        } catch {
          return [];
        }
      }
    });
    scene.worldMapPanel.setHandlers({
      onSelect: marker => {
        scene.selectedWorldMarker = marker;
      },
      // 指令环 → 权威命令网关（unit.order）；面板只提供目标坐标，不判定通行。
      onCommand: command => this._issueWorldCommand(scene, command),
      // 建筑 NPC：未解锁给提示，已解锁打开同一套对话（业务仍走 bnp.execute）
      onNpcSelect: marker => scene.buildingNpcFlow?.interact?.({ npcId: marker?.npcId, source: 'map' }),
      // 四选 → SceneArmyOrderFlow.decideEncounter（唯一写 armyStates 的入口）
      onEncounterDecide: payload => scene.armyOrderFlow?.decideEncounter?.(payload),
      // 围城「亲自介入」→ 事件广播（战斗协调器据 unitId/nodeId 创建场景战斗）
      onSiegeIntervene: payload => scene.publishApplicationEvent?.('army.siegeInterveneRequested', payload),
      // 大地图抽屉快捷入口 → 复用现有面板/系统菜单（true=已打开，大地图随机关闭）
      onOpenPanel: kind => {
        try {
          if (kind === 'legion' && typeof scene.toggleArmyList === 'function') {
            scene.toggleArmyList();
            return true;
          }
          if (kind === 'battleReport' && typeof scene.toggleBattleReport === 'function') {
            scene.toggleBattleReport();
            return true;
          }
          if (kind === 'companion' && typeof scene.toggleArmyCommandHud === 'function') {
            scene.toggleArmyCommandHud();
            return true;
          }
          if (kind === 'system' && typeof scene.openSystemMenu === 'function') {
            scene.openSystemMenu();
            return true;
          }
        } catch {
          return false;
        }
        return false;
      },
      // 多选「撤退」→ 撤销军团当前战略指令（权威网关 unit.order.cancel）
      onCancelOrder: marker => {
        const unitId = marker?.id;
        if (!unitId) return { ok: false, code: 'unknownUnit' };
        const gateway = scene.sceneRuntime?.commandGateway;
        if (!gateway?.execute) return null;
        scene._worldOrderSequence = (Number(scene._worldOrderSequence) || 0) + 1;
        return gateway.execute({
          intentType: 'unit.order.cancel',
          actorRef: scene.playerEntity?.id || 'world-map',
          operationId: `world-order-cancel:${scene.currentSceneId || 'map'}:${scene._worldOrderSequence}`,
          payload: { unitId }
        });
      }
    });

    // 右侧小地图（以真实地图为基础，缩小到10%）
    const minimapSize = 150;
    scene.minimap = new Minimap({
      x: scene.logicalWidth - minimapSize - 10,
      y: 10,
      width: minimapSize,
      height: minimapSize,
      scale: 0.1,
      visible: true,
      // 右上角「M」按钮：打开大地图
      onOpenWorldMap: () => scene.worldMapPanel?.open(),
      // 中地图（扩展态）标记点击：打开大地图并选中军团旗/城池节点/场景锚点
      // （与大地图同源数据的另一个操作入口，2026-12-05 用户裁定）
      onWorldMarkerClick: marker => {
        scene.worldMapPanel?.selectMarkerById?.(marker?.kind, marker?.id);
      },
      // 小地图点击定位：相机移动到对应世界位置（视野框随动）；玩家移动后由 SceneHudUpdater 释放并平滑回到跟随
      onSeekWorldPosition: position => {
        const camera = scene.camera;
        if (!camera || scene.flightSystem?.isPlayerFlying?.()) return;
        const transform = scene.playerEntity?.getComponent?.('transform');
        const playerPos = transform?.position;
        scene.cameraSeek = {
          active: true,
          playerX: playerPos?.x ?? position.x,
          playerY: playerPos?.y ?? position.y
        };
        camera.externalControl = true;
        camera.setPosition(position.x, position.y);
      }
    });
    // 记录右边锚点（resize 后重新定位用）
    scene.minimap._anchorRight = scene.logicalWidth - 10;
    // 重置点击定位观察状态（UI 重建后旧状态作废，避免释放逻辑悬挂）
    scene.cameraSeek = null;
    // HUD 组合只同步引用和世界边界；静态缩略图由区域激活提交后显式建立。
    scene._terrainBinding.updateMinimap(scene.minimap);
    // 扩展态世界标记数据源（与 M 键大地图同源）：逻辑节点（城/关/桥/渡/岔/营）+
    // 军团状态 + 通行边线 + 场景锚点（sceneId 标签，当前场景高亮）
    scene.minimap.setWorldMapProviders?.({
      getLogicNodes: () => Array.from(scene.worldRouteLayer?.nodes?.values?.() || []),
      getArmyStates: () => scene.armyOrderSystem?.listUnits?.() || [],
      getRouteEdges: () => {
        const region = scene._worldRegion || scene._worldIndex?.getRegion?.(scene._currentRegionIndex ?? 0) || null;
        const preview = scene.worldRouteLayer?.buildPreview?.(region);
        return preview?.edges || [];
      },
      getSceneAnchors: () => {
        const region = scene._worldIndex?.getRegion?.(scene._worldRegion?.id)
          || scene._worldIndex?.getRegion?.(scene._currentRegionIndex ?? 0)
          || null;
        return (region?.cells || []).filter(cell => cell?.loadable);
      },
      getCurrentSceneId: () => scene.currentSceneId || null
    });
    if (scene._worldIndex) {
      scene.minimap.setWorldIndex(scene._worldIndex, scene._worldRegion?.id);
    }

    // 应用 UI 编辑器保存的布局（百分比 → 逻辑坐标），覆盖默认位置/大小
    scene._applyUILayout();
    // HUD 组合是异步布局加载前的首个稳定表现出口；重放已派生投影，
    // 避免配置先加载完成时新建控件短暂以默认状态闪现。
    this.applyOnboardingUiProjection(scene._lastOnboardingUiProjection);
  }

  /** 将相机、核心系统和 HUD 面板绑定到当前玩家实体。 */
  bindPlayer(player = this.scene.playerEntity, options = {}) {
    const scene = this.scene;
    const { syncCameraPosition = true, log = true } = options || {};
    scene.playerEntity = player || null;

    if (player) {
      const transform = player.getComponent?.('transform');
      if (transform && scene.camera) {
        scene.camera.setTarget?.(transform);
        if (syncCameraPosition) {
          const position = transform.position || transform;
          scene.camera.setPosition?.(position.x, position.y);
        }
      }
    } else {
      scene.camera?.setTarget?.(null);
    }

    scene.combatSystem?.setPlayerEntity?.(player || null);
    scene.movementSystem?.setPlayerEntity?.(player || null);
    scene.backpackPanel?.setEntity?.(player || null);
    scene.backpackPanel?.setInputManager?.(scene.inputManager || null);
    scene.bottomControlBar?.setEntity?.(player || null);
    scene.playerStatusHUD?.setPlayer?.(player || null);

    if (player && log) Logger.log('BaseGameScene: UI面板已绑定到玩家实体');
    return Boolean(player);
  }

  async applyUILayout() {
    const scene = this.scene;
    try {
      await InputHints.load('config/');
      scene.uiLayoutLoader = new UILayoutLoader({ basePath: 'config/' });
      const loaded = await scene.uiLayoutLoader.load();
      if (loaded) {
        const width = scene.logicalWidth;
        const height = scene.logicalHeight;
        const loader = scene.uiLayoutLoader;

        if (scene.backpackPanel) loader.applyToCanvasPanel('backpackPanel', scene.backpackPanel, width, height);
        // 独立亲卫列表面板：UI 编辑器 companionListPanel 矩形（位置+宽高）优先，
        // 由 _layoutCompanionListPanel 每帧应用；无条目时才跟随背包左侧、纵向等高。

        const buttons = this._pcFunctionButtons();
        scene._pcFnFromEditor = Object.keys(buttons).some(id => loader.getPct(id));
        if (scene._pcFnFromEditor) {
          for (const [id, button] of Object.entries(buttons)) {
            if (button) loader.applyToCanvasPanel(id, button, width, height);
          }
        }

        this._applyBottomControlLayout(loader, width, height);
        this._applyHudLayout(loader, width, height);
        this._applyScreenHudLayout(loader, width, height);
        // 对话框四种演出形态的布局矩形（UI 编辑器「对话框」组件；未配置时 DialogueBox 用内置默认）
        scene.dialogueBox?.setLayoutRects?.({
          narration: loader.getRect('dialogue-narration', width, height),
          portrait: loader.getRect('dialogue-portrait', width, height),
          halfBody: loader.getRect('dialogue-halfbody', width, height),
          fullBody: loader.getRect('dialogue-fullbody', width, height)
        });
        // 对话选项弹窗布局（UI 编辑器「选项弹窗」组件）
        scene.dialogueChoiceBox?.setLayoutRect?.(loader.getRect('dialogue-choices', width, height));
        // 亲卫队面板定位同步（合并面板由 _layoutCompanionListPanel 统一驱动）
        scene.companionSquadFlow?.onResize(width, height);
        // PC 功能按钮热键以布局 JSON（属性栏「热键」）为权威：解绑/重注册 + 同步按钮提示
        (scene._inputBindings || scene.context?.input?.bindings)?.applyLayoutHotkeys?.(loader);
      }
    } catch (error) {
      console.warn('BaseGameScene: 应用 UI 布局失败', error);
    }

    scene.backpackPanel?.layout();
    if (!scene._pcFnFromEditor) this.layoutPCFunctionButtons(scene.logicalWidth, scene.logicalHeight);
    await this.applyPanelLayout();
  }

  async applyPanelLayout() {
    const scene = this.scene;
    try {
      const loader = new PanelLayoutLoader({ basePath: 'config/' });
      const loaded = await loader.load();
      const definition = loaded ? loader.getPanel('backpackPanel') : null;
      if (definition && scene.backpackPanel?.applyPanelLayout) {
        scene.backpackPanel.applyPanelLayout(definition);
      }
      // 对话框四种形态的内部布局（面板编辑器 dialogue-* 面板；按 boxType 键传递）
      if (loaded && scene.dialogueBox?.applyDialoguePanelLayouts) {
        scene.dialogueBox.applyDialoguePanelLayouts({
          narration: loader.getPanel('dialogue-narration') || null,
          portrait: loader.getPanel('dialogue-portrait') || null,
          halfBody: loader.getPanel('dialogue-halfbody') || null,
          fullBody: loader.getPanel('dialogue-fullbody') || null
        });
      }
      // 玩家 HUD 面板观感（面板编辑器「玩家HUD」面板：底板/金边/昵称/双条配色字号）
      const hudPanelDefinition = loaded ? loader.getPanel('hudPanel') : null;
      if (hudPanelDefinition) {
        scene.playerStatusHUD?.applyPanelDefinition?.(hudPanelDefinition);
      }
      // 亲卫队面板观感（面板编辑器「亲卫列表」面板：命令条/状态行/成员格/滚动条）
      const companionListPanelDefinition = loaded ? loader.getPanel('companionListPanel') : null;
      if (companionListPanelDefinition) {
        scene.companionListPanel?.applyPanelDefinition?.(companionListPanelDefinition);
        // 观感定义会给外框宽度兜底（面板编辑器设计宽）；UI 编辑器矩形（位置+大小）优先，立即回套
        this._layoutCompanionListPanel();
      }
    } catch (error) {
      console.warn('BaseGameScene: 面板布局加载失败，使用默认', error);
    }
  }

  layoutPCFunctionButtons(width, height) {
    const buttons = Object.values(this._pcFunctionButtons()).filter(Boolean);
    if (buttons.length === 0) return;
    const buttonWidth = buttons[0].width || 50;
    const gap = 6;
    let x = Math.round((width - (buttons.length * buttonWidth + (buttons.length - 1) * gap)) / 2);
    const y = Math.round(height - 80);
    for (const button of buttons) {
      button.x = x;
      button.y = y;
      x += buttonWidth + gap;
    }
  }

  /**
   * 大地图指令环 → 权威命令（unit.order）。只做载荷整形；
   * 路线规划与通行判定全部由 ArmyOrderSystem/WorldRouteLayer 在执行时承担。
   */
  _issueWorldCommand(scene, command) {
    // 勘探经济 M2：utility「勘探」走显式 intent army.survey → surveyOrder → ResourceSurveyFlow，绝不走 unit.order 九键
    if (command && command.tab === 'orders' && (command.key === 'survey' || command.intent === 'army.survey')) {
      const surveyUnitId = command.marker?.id || null;
      const tx = Number(command.target?.x);
      const ty = Number(command.target?.y);
      const route = resolveCommandRoute({
        intent: 'army.survey',
        unitId: surveyUnitId,
        target: { domain: 'mapPoint', x: tx, y: ty }
      });
      if (!route.ok) {
        scene._showScreenTip?.(route.message || '勘探目标无效', { title: '勘探' });
        return route;
      }
      const flow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
      if (!flow?.startSurveyFromRoute) {
        scene._showScreenTip?.('勘探系统尚未就绪。', { title: '勘探' });
        return { ok: false, code: 'surveyUnavailable' };
      }
      return flow.startSurveyFromRoute(route);
    }
    if (!command || command.tab !== 'orders' || !command.marker) return null;
    const unitId = command.marker.id;
    if (!unitId) return null;
    // 玩家对军团改下非勘探命令：立即按 orderReplaced 中断该军团进行中的远勘（不强行拉走）
    scene.resourceSurveyFlow?.service?.handleExternalOrderForUnit?.(unitId);
    const targetMarker = command.targetMarker || null;
    const target = command.target ? { ...command.target } : null;
    // 城池卡「攻击」别名：target.cityId 与逻辑节点互认（WorldRouteLayer.resolveTarget 归一）
    if (target && targetMarker?.kind === 'city' && targetMarker.id) {
      target.cityId = targetMarker.id;
    }
    // 逻辑节点标记（含村镇/关隘/城池）：带 nodeId 供攻城/围城/劫掠目标解析
    if (target && targetMarker?.id != null && target.nodeId == null) {
      target.nodeId = String(targetMarker.id);
    }
    scene._worldOrderSequence = (Number(scene._worldOrderSequence) || 0) + 1;
    const gateway = scene.sceneRuntime?.commandGateway;
    if (!gateway?.execute) return null;
    return gateway.execute({
      intentType: 'unit.order',
      actorRef: scene.playerEntity?.id || 'world-map',
      operationId: `world-order:${scene.currentSceneId || 'map'}:${scene._worldOrderSequence}`,
      payload: {
        unitId,
        order: command.key,
        target
      }
    });
  }

  /**
   * 大地图军团浮层摘要（ArmyProject 共享投影，250ms TTL 缓存）。
   * 面板逐帧惰性拉取；此处聚合注册表/账本/路径层，保证场景详情面板与大地图同源。
   */
  _armyWorldSummary(scene, armyId) {
    const now = Date.now();
    if (!this._armySummaryCache) this._armySummaryCache = new Map();
    if (now - this._armySummaryCacheAt > 250) {
      this._armySummaryCache.clear();
      this._armySummaryCacheAt = now;
    }
    const key = String(armyId || '');
    if (this._armySummaryCache.has(key)) return this._armySummaryCache.get(key);
    const summary = this._computeArmyWorldSummary(scene, key);
    this._armySummaryCache.set(key, summary);
    return summary;
  }

  _computeArmyWorldSummary(scene, armyId) {
    const state = scene.armyOrderSystem?.getUnit?.(armyId) || null;
    if (!state || state.kind !== 'army') return null;
    const registries = scene.gameLoader?.registries || null;
    const def = registries?.armies?.get?.(armyId) || null;
    const composition = aggregateArmyDefinition(def, { enemies: registries?.enemies || null });
    const rosterInfo = countArmyRoster(scene.entityStore, armyId);
    const supplyLane = evaluateSupplyLane({
      position: state.position,
      factionId: state.factionId,
      routeLayer: scene.worldRouteLayer || null,
      armyStates: scene.armyOrderSystem?.listUnits?.() || []
    });
    // 粮道路径坐标（B 批大地图可视化）：路径节点 id → 世界坐标，面板哑渲染只认 {x,y}
    const routeNodes = scene.worldRouteLayer?.nodes || null;
    const supplyPathNodes = Array.isArray(supplyLane?.pathNodeIds) && routeNodes?.get
      ? supplyLane.pathNodeIds.map(nodeId => {
          const node = routeNodes.get(String(nodeId));
          const x = Number(node?.position?.x);
          const y = Number(node?.position?.y);
          return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
        }).filter(Boolean)
      : [];
    const supply = querySupplyDays(scene.foodLedgerSystem, armyId);
    // 自备粮仓判定（与 FoodLedgerSystem.deliverFromCamp 找仓口径一致）：名下仓或绑定据点仓存在即自建仓补粮，
    // 该链路不受世界粮道 laneRatio 影响，反制手段为焚仓/截车/烧田（20 文档 §4.2 UI 明示）。
    const boundSettlement = scene.foodLedgerSystem?.getArmy?.(armyId)?.boundSettlement || state.boundSettlement || null;
    let hasOwnCamp = false;
    if (scene.foodLedgerSystem?.camps?.values) {
      for (const camp of scene.foodLedgerSystem.camps.values()) {
        if (!camp) continue;
        const owned = camp.ownerArmyId != null && String(camp.ownerArmyId) === String(armyId);
        const boundMatch = Boolean(boundSettlement) && (boundSettlement.kind === 'camp'
          ? String(camp.campId) === String(boundSettlement.id)
          : (camp.settlementId != null && String(camp.settlementId) === String(boundSettlement.id)));
        if (owned || boundMatch) { hasOwnCamp = true; break; }
      }
    }
    const commanderState = scene.resolveArmyCommanderState?.({ unit: state, side: 'panel' }) || null;
    const runtimeHeroId = state.commanderHeroId || commanderState?.heroId || null;
    const runtimeHero = (runtimeHeroId ? registries?.heroes?.get?.(runtimeHeroId) : null)
      || commanderState?.hero
      || null;
    let commanderText = runtimeHero?.name
      || (runtimeHeroId ? String(runtimeHeroId) : resolveCommanderText(def, { heroes: registries?.heroes || null }));
    if (commanderState && commanderState.hasCommander === false) {
      commanderText = '空缺（攻防×0.8 · 士气-30）';
    } else if (commanderState?.playerControlled === true && !state.commanderHeroId) {
      commanderText = `${commanderText}（亲自接管）`;
    }
    return {
      name: def?.name || state.name || armyId,
      commanderText,
      commanderState,
      capacity: composition.capacity > 0 ? composition.capacity : null,
      units: composition.units,
      stanceLabel: rosterInfo.stance ? (ARMY_STANCE_LABELS[rosterInfo.stance] || rosterInfo.stance) : null,
      supplyLane,
      supplyPathNodes,
      hasOwnCamp,
      supplyDays: supply ? supply.days : null,
      day: Number(scene.gameLoader?.blackboard?.get?.('storyState')?.day) || null
    };
  }

  /** 返回只读使用的屏幕 HUD 像素矩形；矩形只在布局加载或 resize 时更新。 */
  getScreenHudRect(id) {
    return this._screenHudRects[id] || null;
  }

  /** 渐进 UI 状态仅控制表现与 UI 点击，不保存任何任务或剧情事实。 */
  applyOnboardingUiProjection(projection = {}) {
    const scene = this.scene;
    const states = projection?.states || {};
    // 缓存投影：debug 关闭（沿）时重放恢复教学语义
    this._lastOnboardingProjection = projection;
    this._onboardingComponentStates.clear();
    // 调试面板打开：渐进 UI 投影全部强制可见/可点（调试需要所有按钮在手）。
    // 信号=调试面板 DOM 打开态；scene.debugMode 是运行时配置 debug（可能常开），不做全显信号。
    const debugAllVisible = scene.debugPanel?.visible === true;
    for (const [componentId, state] of Object.entries(states)) {
      this._onboardingComponentStates.set(componentId, {
        visible: debugAllVisible || state?.visible !== false,
        enabled: debugAllVisible || state?.enabled !== false,
        highlighted: state?.highlighted === true,
        hintAction: state?.hintAction || null
      });
    }

    const getState = componentId => this._onboardingComponentStates.get(componentId) || {
      visible: true, enabled: true, highlighted: false, hintAction: null
    };
    const canvasButtons = {
      'pc-attack': scene.attackButton,
      'pc-block': scene.blockButton,
      'pc-dodge': scene.dodgeButton,
      'pc-jump': scene.jumpButton,
      'pc-flight': scene.flightButton,
      'pc-throw': scene.throwButton,
      'pc-bag': scene.bagButton,
      'pc-army': scene.armyButton,
      'pc-legion': scene.legionButton,
      'pc-quest': scene.questButton,
      'pc-settings': scene.settingsButton,
      'pc-sit': scene.sitButton,
      'pc-lie': scene.lieButton
    };
    for (const [componentId, button] of Object.entries(canvasButtons)) {
      if (!button) continue;
      const state = getState(componentId);
      button.visible = state.visible;
      button.onboardingEnabled = state.enabled;
      button.onboardingHighlighted = state.highlighted;
      button.onboardingHintAction = state.hintAction || null;
      // 教学高亮一次性熄灭：高亮按钮首次被点击时回调
      button.onboardingComponentId = componentId;
      button.onOnboardingComponentActivated = (componentId2) => {
        scene.notifyOnboardingControlActivated?.(componentId2);
      };
    }

    const hudComponentIds = ['hud-panel'];
    for (const componentId of hudComponentIds) {
      scene.playerStatusHUD?.setOnboardingComponentState?.(componentId, getState(componentId));
    }
    if (scene.playerStatusHUD && !scene.playerStatusHUD.setOnboardingComponentState) {
      scene.playerStatusHUD.visible = hudComponentIds.some(componentId => getState(componentId).visible);
    }
    if (scene.minimap) scene.minimap.visible = getState('minimap').visible;
    for (const componentId of [
      'pc-hp-orb', 'pc-mp-orb', 'pc-potion1', 'pc-potion2', 'pc-skill1', 'pc-skill2', 'pc-skill3', 'pc-skill4', 'pc-skill5'
    ]) {
      scene.bottomControlBar?.setOnboardingComponentState?.(componentId, getState(componentId));
    }

    // Android Web 使用 DOM 事件接收同一投影；微信小游戏没有 DOM 时只保留 Canvas 路径。
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('yijian18:onboarding-ui', { detail: { states } }));
    }
    return true;
  }

  isOnboardingComponentVisible(componentId) {
    return this._onboardingComponentStates.get(componentId)?.visible !== false;
  }

  onResize(width, height) {
    const scene = this.scene;
    scene.logicalWidth = width;
    scene.logicalHeight = height;
    if (scene.isometricRenderer) {
      scene.isometricRenderer.canvasWidth = width;
      scene.isometricRenderer.canvasHeight = height;
    }
    if (scene.camera) {
      scene.camera.width = width;
      scene.camera.height = height;
    }
    this._resizeBottomControl(width, height);
    if (scene.itemGainedPopup) scene.itemGainedPopup.anchorBottom = height - 100;
    if (scene.interactionChoiceView) scene.interactionChoiceView.anchorBottom = height - 100;
    if (scene.notificationSystem) scene.notificationSystem.anchorBottom = height - 104;
    this._resizePCButtons(width, height);
    this._resizeBackpack(width, height);
    if (scene.playerStatusHUD && scene.uiStrategy?.layoutPlayerStatusHUD) {
      scene.uiStrategy.layoutPlayerStatusHUD(scene.playerStatusHUD, width, height);
    }
    this._resizeScreenHud(width, height);
    // 双可选链：旧编组 HUD 退役后 SceneArmyCommandFlow 无 onResize（可选链只防 null 不防方法缺失）
    scene.armyCommandFlow?.onResize?.(width, height);
  }

  syncTouchControlsForBackpack() {
    const scene = this.scene;
    if (typeof document === 'undefined' || !document.body) return;
    const isOpen = !!scene.backpackPanel?.visible;
    if (scene._touchControlsDimmed === isOpen) return;
    scene._touchControlsDimmed = isOpen;
    document.body.classList.toggle('backpack-open', isOpen);
  }

  /** 场景退出时恢复由背包面板设置的 DOM 触控状态。 */
  clearTouchControlsForBackpack() {
    const scene = this.scene;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('backpack-open');
    }
    scene._touchControlsDimmed = false;
  }

  updatePanelHover() {
    const scene = this.scene;
    this.syncTouchControlsForBackpack();
    // 调试面板全显按钮（沿检测）：打开时把教学渐进 UI 藏掉的功能按钮/槽位全部拉回
    // （信号=调试面板 DOM 打开态，沿触发免每帧赋值）；关闭时重放缓存投影恢复教学语义。
    const debugActive = scene.debugPanel?.visible === true;
    if (debugActive !== this._debugButtonsForced) {
      this._debugButtonsForced = debugActive;
      // Android DOM 按钮跟随（TouchControlsCore 监听后重跑 applyUILayoutToDom）
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('yijian18:debug-panel-toggled'));
      }
      if (debugActive) {
        for (const button of Object.values(this._pcFunctionButtons())) {
          if (!button) continue;
          button.visible = true;
          button.onboardingEnabled = true;
        }
        for (const slot of scene.bottomControlBar?.skillSlots || []) {
          slot.visible = true;
          slot.enabled = true;
        }
        if (scene.bottomControlBar) scene.bottomControlBar._renderSignature = null;
      } else if (this._lastOnboardingProjection) {
        this.applyOnboardingUiProjection(this._lastOnboardingProjection);
      }
    }
    const mouse = scene.inputManager.getMousePosition();
    // 面板拖拽推进（2026-12-01 用户裁定：按住标题拖动弹窗面板）：
    // 拖拽中每帧跟随鼠标（视口 clamp），左键抬起沿结束并缓存位置（localStorage 即时缓存，
    // 存档由 uiPanels 快照段随保存进度持久化）。
    const dragViewport = { width: scene.logicalWidth, height: scene.logicalHeight };
    if (scene.uiClickHandler?.isPanelDragging?.()) {
      scene.uiClickHandler.handlePanelDragMove(mouse.x, mouse.y, dragViewport);
    }
    const panelDragPressed = scene.inputManager.isMouseButtonDown
      ? scene.inputManager.isMouseButtonDown(0)
      : scene.inputManager.mouse?.isDown;
    if (!panelDragPressed) {
      const released = scene.uiClickHandler?.handlePanelDragRelease?.();
      if (released?.panelId) {
        const layoutRect = released.panelId === 'companionList'
          ? scene.uiLayoutLoader?.getRect?.('companionListPanel', scene.logicalWidth, scene.logicalHeight)
          : null;
        PanelPositionStore.set(released.panelId, released.x, released.y, {
          platform: scene.uiStrategy?.platform || 'desktop',
          logicalWidth: Math.round(scene.logicalWidth || 0),
          logicalHeight: Math.round(scene.logicalHeight || 0),
          layoutSignature: this._companionLayoutSignature(layoutRect)
        });
      }
    }
    scene.uiSystem.updateHover(mouse.x, mouse.y);
    for (const button of Object.values(this._pcFunctionButtons())) {
      button?.handleMouseMove(mouse.x, mouse.y);
    }
    if (scene.backpackPanel?.visible) scene.backpackPanel.handleMouseMove(mouse.x, mouse.y);
    const isPressed = scene.inputManager.isMouseButtonDown
      ? scene.inputManager.isMouseButtonDown(0)
      : scene.inputManager.mouse?.isDown;
    if (!isPressed && scene.backpackPanel?.scrollbarDragging) scene.backpackPanel.endScrollbarDrag();
    // 拖拽互传（M4-4，2026-12-07 D8/D11）：左键/触屏松开沿转发给背包面板——拖拽落下，
    // 或「按下未拖动」的延迟点击。按下登记只在按住态存在，故未按住即视为已松开。
    if (!isPressed && scene.backpackPanel?.hasPendingDragPress) {
      scene.backpackPanel.handleMouseRelease(mouse.x, mouse.y);
    }
  }

  _pcFunctionButtons() {
    const scene = this.scene;
    return {
      'pc-attack': scene.attackButton,
      'pc-block': scene.blockButton,
      'pc-dodge': scene.dodgeButton,
      'pc-jump': scene.jumpButton,
      'pc-flight': scene.flightButton,
      'pc-throw': scene.throwButton,
      'pc-bag': scene.bagButton,
      'pc-army': scene.armyButton,
      'pc-legion': scene.legionButton,
      'pc-quest': scene.questButton,
      'pc-settings': scene.settingsButton,
      'pc-sit': scene.sitButton,
      'pc-lie': scene.lieButton
    };
  }

  /**
   * 玩家资源条（rage-bar / stamina-bar）的 UI 编辑器布局条目：
   * 位置+宽高取自 UILayoutLoader.getRect，内容字段（text / barColor / showText）取自原条目。
   * 无布局文件或条目缺失返回 null（调用方回退动态锚点与默认内容）。
   */
  _resolveResourceBarLayout(id) {
    const scene = this.scene;
    const loader = scene.uiLayoutLoader;
    if (loader?.loaded !== true) return null;
    const rect = loader.getRect(id, scene.logicalWidth, scene.logicalHeight);
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
    const raw = loader.getComponent?.(id) || {};
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      text: typeof raw.text === 'string' ? raw.text : null,
      barColor: typeof raw.barColor === 'string' ? raw.barColor : '',
      showText: raw.showText !== false
    };
  }

  /**
   * 底部按钮条 + PC 功能按钮的可见包围盒（玩家怒气/体力条的锚点）：
   * 左侧上方 = 怒气条、右侧上方 = 体力条。无可锚定控件时返回 null（不绘制）。
   */
  _resolveBottomBarBounds() {
    const scene = this.scene;
    const bar = scene.bottomControlBar;
    if (!bar || bar.visible === false) return null;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    const slotBounds = bar.getButtonsBounds?.() || null;
    if (slotBounds) {
      left = Math.min(left, slotBounds.left);
      right = Math.max(right, slotBounds.right);
      top = Math.min(top, slotBounds.top);
    }
    for (const button of Object.values(this._pcFunctionButtons())) {
      if (!button || button.visible === false) continue;
      const bx = Number(button.x);
      const by = Number(button.y);
      const bw = Number(button.width);
      const bh = Number(button.height);
      if (![bx, by, bw, bh].every(Number.isFinite) || bw <= 0 || bh <= 0) continue;
      left = Math.min(left, bx);
      right = Math.max(right, bx + bw);
      top = Math.min(top, by);
    }
    if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
    return { left, right, top };
  }

  /** Boss 状态 HUD 顶边：与物品信息框同高；属性信息弹窗可见时叠在其下方，避免重叠。 */
  _resolveBossHudTopY() {
    const inspect = this.scene.entityInspectPanel;
    if (inspect?.visible === true
      && Number.isFinite(Number(inspect.y)) && Number.isFinite(Number(inspect.height))) {
      return inspect.y + inspect.height + 8;
    }
    return INSPECT_PANEL_TOP_Y;
  }

  /** Boss 判定口径与 HUD/小地图标记一致（isBoss 或 tags 含 boss）。 */
  _isBossHudTarget(entity) {
    return entity?.isBoss === true || (Array.isArray(entity?.tags) && entity.tags.includes('boss'));
  }

  /**
   * Boss 状态 HUD 目标：选中的 Boss 优先，否则取最近的存活 Boss；
   * 仅在交战中 / Boss 已进入攻击编排 / 靠近玩家 / 被选中时显示（避免远处 Boss 常驻）。
   */
  _resolveBossHudTarget() {
    const scene = this.scene;
    const selected = scene.entitySelection?.selectedEntity || null;
    if (selected && this._isBossHudTarget(selected)
      && selected.isDead !== true && selected.isDying !== true) {
      return selected;
    }
    const enemies = scene.entityStore?.enemies || [];
    const playerPos = scene.playerEntity?.getComponent?.('transform')?.position || null;
    let best = null;
    let bestDistance = Infinity;
    for (const enemy of enemies) {
      if (!enemy || !this._isBossHudTarget(enemy)) continue;
      if (enemy.isDead === true || enemy.isDying === true || enemy.plotDowned === true) continue;
      const stats = enemy.getComponent?.('stats');
      if (!stats || !(Number(stats.maxHp) > 0)) continue;
      const position = enemy.getComponent?.('transform')?.position;
      const distance = playerPos && position
        && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))
        ? Math.hypot(position.x - playerPos.x, position.y - playerPos.y) : 0;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = enemy;
      }
    }
    if (!best) return null;
    const engaged = scene.combatSystem?.isInCombat?.() === true
      || (Array.isArray(best.attackActionCountdowns) && best.attackActionCountdowns.length > 0);
    return engaged || bestDistance <= BOSS_HUD_SHOW_RANGE ? best : null;
  }

  _applyBottomControlLayout(loader, width, height) {
    const bar = this.scene.bottomControlBar;
    if (!bar) return;
    const definitions = {
      hpOrb: loader.getRect('pc-hp-orb', width, height),
      mpOrb: loader.getRect('pc-mp-orb', width, height),
      potion1: loader.getRect('pc-potion1', width, height),
      potion2: loader.getRect('pc-potion2', width, height),
      skill1: loader.getRect('pc-skill1', width, height),
      skill2: loader.getRect('pc-skill2', width, height),
      skill3: loader.getRect('pc-skill3', width, height),
      skill4: loader.getRect('pc-skill4', width, height),
      skill5: loader.getRect('pc-skill5', width, height)
    };
    if (Object.values(definitions).some(Boolean)) bar.applySubLayout(definitions);
    else loader.applyToCanvasPanel('bottomControlBar', bar, width, height);
  }

  _applyHudLayout(loader, width, height) {
    const hud = this.scene.playerStatusHUD;
    if (!hud) return;
    const rect = loader.getRect('hud-panel', width, height);
    if (rect) {
      // 玩家 HUD 是独立面板：位置/大小随 UI 布局条目，内部布局（头像/昵称/双条）由组件按尺寸推导
      hud.hiddenByLayout = false;
      hud.setPanelRect(rect);
    } else {
      // 布局文件存在但 hud-panel 被删除 → 整个 HUD 不显示（与编辑器一致）；
      // 未使用 UI 编辑器布局的项目（无布局文件）不走本分支，仍显示内置面板
      hud.hiddenByLayout = true;
    }
  }

  _applyScreenHudLayout(loader, width, height) {
    const scene = this.scene;
    const minimap = scene.minimap;
    const minimapRect = loader?.getRect?.('minimap', width, height) || null;
    const isMinimapLayoutManaged = Boolean(minimap && minimapRect);

    minimap?.setLayoutManaged?.(isMinimapLayoutManaged);
    if (minimap) {
      // 逻辑分辨率宽度：小地图双击扩展态的尺寸计算依据
      minimap.setLogicalWidth?.(width);
      // 扩展中间态（双击）不被布局/锚定覆盖尺寸；缩回后由本流程重新归位。
      // 但位置仍要钳回视口内（2026-12-12 修复：军团面板自动展开小地图后窗口缩小，
      // 展开态留在旧绝对坐标上溢出屏幕右侧，看起来像「小地图消失」）。
      if (minimap.expanded) {
        minimap.x = Math.min(Math.max(minimap.x, 4), Math.max(4, width - minimap.width - 4));
        minimap.y = Math.min(Math.max(minimap.y, 4), Math.max(4, height - minimap.height - 4));
      } else if (isMinimapLayoutManaged) {
        loader.applyToCanvasPanel('minimap', minimap, width, height);
      } else {
        minimap._anchorRight = width - 10;
        minimap.x = width - minimap.width - 10;
        minimap.y = 10;
      }
    }

    const minimapX = Number.isFinite(minimap?.x) ? minimap.x : width - 160;
    const minimapY = Number.isFinite(minimap?.y) ? minimap.y : 10;
    const minimapW = Number.isFinite(minimap?.width) ? minimap.width : 150;
    const minimapH = Number.isFinite(minimap?.height) ? minimap.height : 150;
    // 大地图是全屏覆盖层：随逻辑分辨率同步尺寸并夹紧滚动。
    if (scene.worldMapPanel) {
      scene.worldMapPanel.setSize(width, height);
      scene.worldMapPanel.refreshLayout();
    }
    this._screenHudRects.timeWeatherBadge = loader?.getRect?.('timeWeatherBadge', width, height) || {
      x: minimapX - 160,
      y: minimapY,
      width: 150,
      height: 54
    };
    this._screenHudRects.combatStateBadge = loader?.getRect?.('combatStateBadge', width, height) || {
      x: Math.max(4, minimapX - 90),
      y: minimapY + 62,
      width: 80,
      height: 30
    };
    // 资源读数行（粮草/饷钱）：小地图左侧、战斗状态徽章之下（默认位随小地图锚定，UI 编辑器可覆盖）
    this._screenHudRects.supplyReadout = loader?.getRect?.('supplyReadout', width, height) || {
      x: Math.max(4, minimapX - 160),
      y: minimapY + 96,
      width: 150,
      height: 30
    };
    // 军团徽章：小地图正下方贴底（宽度对齐小地图，UI 编辑器可覆盖）
    this._screenHudRects.armyBadge = loader?.getRect?.('armyBadge', width, height) || {
      x: minimapX,
      y: minimapY + minimapH + 6,
      width: Math.max(150, minimapW),
      height: 30
    };
    // 正式任务 HUD 只接受 UIEditor 布局，不在运行时维护固定位置事实。
    this._screenHudRects.taskTracker = loader?.getRect?.('taskTracker', width, height) || null;
  }

  _resizeScreenHud(width, height) {
    this._applyScreenHudLayout(this.scene.uiLayoutLoader, width, height);
  }

  _resizeBottomControl(width, height) {
    const bar = this.scene.bottomControlBar;
    if (!bar) return;
    bar.width = width;
    bar.x = 0;
    bar.y = height - bar.height;
    // UI 编辑器子控件布局优先（与 applyUILayout 同口径）：resize 不丢编辑器摆放的技能槽/药水槽位置；
    // 无编辑器条目时才走居中推导兜底
    const loader = this.scene.uiLayoutLoader;
    if (loader) {
      const definitions = {
        hpOrb: loader.getRect('pc-hp-orb', width, height),
        mpOrb: loader.getRect('pc-mp-orb', width, height),
        potion1: loader.getRect('pc-potion1', width, height),
        potion2: loader.getRect('pc-potion2', width, height),
        skill1: loader.getRect('pc-skill1', width, height),
        skill2: loader.getRect('pc-skill2', width, height),
        skill3: loader.getRect('pc-skill3', width, height),
        skill4: loader.getRect('pc-skill4', width, height),
        skill5: loader.getRect('pc-skill5', width, height)
      };
      if (Object.values(definitions).some(Boolean)) {
        bar.applySubLayout(definitions);
        return;
      }
    }
    const slotSize = bar.skillSlots[0]?.size || 40;
    const gap = 6;
    // 兜底居中：无子布局时复位标记（背景条恢复整体绘制）
    bar._hasSubLayout = false;
    const totalWidth = bar.skillSlots.length * slotSize + (bar.skillSlots.length - 1) * gap;
    const startX = width / 2 - totalWidth / 2 + slotSize / 2;
    bar.skillSlots.forEach((slot, index) => { slot.x = startX + index * (slotSize + gap); });
    // 血球/蓝球已下线（血量/蓝量由左上角玩家 HUD 面板承载），仅在 showOrbs 开启时维护位置
    if (!bar.showOrbs) return;
    const radius = bar.hpOrb.radius;
    bar.hpOrb.x = width / 2 - totalWidth / 2 - 10 - radius;
    bar.mpOrb.x = width / 2 + totalWidth / 2 + 10 + radius;
  }

  _resizePCButtons(width, height) {
    const scene = this.scene;
    if (!scene._pcFnFromEditor || !scene.uiLayoutLoader) return this.layoutPCFunctionButtons(width, height);
    for (const [id, button] of Object.entries(this._pcFunctionButtons())) {
      if (button) scene.uiLayoutLoader.applyToCanvasPanel(id, button, width, height);
    }
  }

  _resizeBackpack(width, height) {
    const scene = this.scene;
    const panel = scene.backpackPanel;
    if (!panel) return;
    const loader = scene.uiLayoutLoader;
    // 位置：用户拖动缓存优先（2026-12-01 面板拖动）；无缓存才按编辑器矩形/默认居中重排
    const cached = panel.panelId ? PanelPositionStore.get(panel.panelId) : null;
    if (loader?.getPct?.('backpackPanel')) {
      const layoutX = panel.x;
      const layoutY = panel.y;
      loader.applyToCanvasPanel('backpackPanel', panel, width, height);
      if (cached && (panel.x !== layoutX || panel.y !== layoutY)) {
        panel.x = cached.x;
        panel.y = cached.y;
      }
    } else if (!cached) {
      panel.x = Math.max(10, Math.round((width - panel.width) / 2));
      panel.y = Math.max(10, height - 100 - panel.height);
    }
    panel.layout();
    this._layoutCompanionListPanel();
  }

  /** 指挥面板当前 UI 矩形签名；布局编辑器改动后旧拖动缓存自动失效。 */
  _companionLayoutSignature(rect) {
    if (!rect) return '';
    return [rect.x, rect.y, rect.width, rect.height].map(value => Math.round(Number(value) || 0)).join(',');
  }

  /** 拖动/存档位置是否属于当前平台、视口与 UI 布局；旧的纯 x/y 缓存一律不适用。 */
  _isPanelCacheCurrent(panelId, cached, rect = null) {
    if (!cached) return false;
    if (cached.platform !== (this.scene.uiStrategy?.platform || 'desktop')) return false;
    if (Number(cached.logicalWidth) !== Math.round(this.scene.logicalWidth || 0)) return false;
    if (Number(cached.logicalHeight) !== Math.round(this.scene.logicalHeight || 0)) return false;
    if (panelId === 'companionList' && rect
      && cached.layoutSignature !== this._companionLayoutSignature(rect)) return false;
    return true;
  }

  /**
   * 亲卫队面板布局：UI 编辑器 companionListPanel 矩形优先（编辑器所见 = 游戏所得）；
   * 无条目时跟随背包左侧、纵向等高（面板编辑器定义宽度经 applyPanelDefinition 生效）。
   */
  _layoutCompanionListPanel() {
    const scene = this.scene;
    const panel = scene.companionListPanel;
    if (!panel) return;
    panel.layout?.();
    // 拖动进行中：位置由拖拽通道驱动，布局流不得回写——否则每帧被拉回缓存/编辑器位置，
    // 拖动看不出位移；释放时拖拽通道已把落点写入缓存，下一帧自然按缓存定位。
    if (scene.uiClickHandler?.getDraggedPanel?.() === panel) return;
    // 有 UI 编辑器矩形时：只接受同平台、同逻辑视口的拖动缓存；旧存档/桌面缓存
    // 是另一套绝对坐标，不能覆盖安卓布局。没有编辑器条目时保留原跟随背包行为。
    const cached = panel.panelId ? PanelPositionStore.get(panel.panelId) : null;
    const rect = scene.uiLayoutLoader?.getRect?.('companionListPanel', scene.logicalWidth, scene.logicalHeight) || null;
    const cacheMatchesLayout = this._isPanelCacheCurrent(panel.panelId, cached, rect);
    if (rect) {
      panel.width = rect.width;
      panel.height = rect.height;
      if (cacheMatchesLayout) {
        panel.x = cached.x;
        panel.y = cached.y;
      } else {
        panel.x = rect.x;
        panel.y = rect.y;
      }
    } else if (cacheMatchesLayout) {
      panel.x = cached.x;
      panel.y = cached.y;
    } else {
      panel.followPanel(scene.backpackPanel);
      this._syncCompanionListHeight();
    }
  }

  /** 亲卫列表高度/纵位强制对齐背包面板（编辑器矩形与此冲突时以背包为准）。 */
  _syncCompanionListHeight() {
    const scene = this.scene;
    const panel = scene.companionListPanel;
    const backpack = scene.backpackPanel;
    if (!panel || !backpack) return;
    panel.y = backpack.y;
    panel.height = backpack.height;
    panel.layout?.();
  }
}

export default ScenePanelLayout;
