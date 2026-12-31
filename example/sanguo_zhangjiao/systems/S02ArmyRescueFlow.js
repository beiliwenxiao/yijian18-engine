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
 * S02ArmyRescueCoordinator - S02 废弃营地「山道救援」流程协调器（M4）
 *
 * 剧情编排归任务中心（触发器/对话/quest 数据），本协调器只承接
 * scenario.command 的军团救援操作（见 SanguoDomainCommandFacade 路由）：
 * - army.rescue.faint  —— 主角昏倒：置位倒地状态（禁用玩家操作，等待剧情裁决）
 * - army.rescue.begin  —— 张角选择「救他」：注册搬运目标与救援目标点，
 *                          开放担架载具玩法（ArmyCommandSystem 搬运编排：
 *                          士兵走近伤员触发框自动挂载，玩家驾驶担架回营地）
 * - army.rescue.awaken —— 伤者被抬回营地触发区：解除倒地状态，衔接苏醒过场
 * - army.march         —— 军团剧情行军（M2 军队路过）：沿触发器给的场景局部
 *                          路径点行军入画，到点停并 fire armyMarchArrived 剧情事件
 *
 * 搬运完成由 ArmyCommandSystem.onRescueComplete 回调驱动本类触发
 * enterRegion 剧情事件（regionId 归触发器数据所有）。
 */
import { S02RitualFlow, S02_HERO_RECRUITS, S02_HERO_PLACEMENT_PREFIX, S02_BEGGAR_PLACEMENT_ID, S02_YELLOW_CHILD_PLACEMENT_ID } from './S02RitualFlow.js';
import { S02BattleFlow } from './S02BattleFlow.js';
import { celebrateRecruitedFollowers } from './SanguoUnitCelebration.js';
import { CampFoundationFlow } from './CampFoundationFlow.js';
import { DEFAULT_FENCE_GATE_IMAGE_ID, DEFAULT_FENCE_GATE_OPEN_IMAGE_ID, DEFAULT_FENCE_GATE_LIMIT } from '../../../src/core/blueprint/BlueprintFenceGeometry.js';
import { resolveSceneSpatialGeometry } from '../../../src/core/scene/SceneSpatialGeometry.js';
import { CampBuildPanel } from '../../../src/ui/CampBuildPanel.js';
import { CampSitePanel } from '../../../src/ui/CampSitePanel.js';
import { LegionPanel } from '../../../src/ui/LegionPanel.js';
import { HeroHandbookPanel } from '../../../src/ui/HeroHandbookPanel.js';
import { projectHeroHandbook } from '../../../src/systems/HeroHandbook.js';
import { resolveCommandCap } from '../../../src/systems/CompanionSquadSystem.js';
import { hasClip } from '../../../src/animation/AnimationActionResolver.js';
import { resolveTrophyTier } from '../../../src/systems/MilitaryMeritSystem.js';
import { PlayerConvoyFlow } from './PlayerConvoyFlow.js';
import { FarmIrrigationFlow } from './FarmIrrigationFlow.js';
import { TeamBagFlow } from './TeamBagFlow.js';
import { FramePhase } from '../../../src/core/scene/GameSceneRuntime.js';
import { S02ZhangjiaoRetinue } from './S02ZhangjiaoRetinue.js';
import { S02GeneralRosterFlow } from './S02GeneralRosterFlow.js';
import { S02CampDecreeProduction } from './S02CampDecreeProduction.js';
import { S02ArmyCommandFlow } from './S02ArmyCommandFlow.js';

/** 旧玩家军在粮草账本里的键（一张名册前；仅用于旧存档迁移，见 _adoptLegacyPlayerArmy）。 */
const LEGACY_PLAYER_ARMY_ID = 'army.player.escort';
/**
 * 受伤 debuff 分档（M3.6）：只削生存不削输出。
 * M4 行军段赠药（severe→light）/包扎（light→痊愈）逐档恢复；story.s09.treatment 终点痊愈。
 */
const S02_WOUND_TIERS = {
  severe: { maxHpMul: 0.75, speedMul: 0.85, label: '重伤在身' },
  light: { maxHpMul: 0.9, speedMul: 1, label: '伤势减轻' }
};

export class S02ArmyRescueCoordinator {
  constructor(scene) {
    if (!scene) throw new TypeError('S02ArmyRescueCoordinator requires scene');
    this.scene = scene;
    this._regionId = null;
    this._active = false;
    this._woundTier = null;
    this._factSequence = 0;
    this._openingGiftSeq = 0;
    this._outfitSeq = 0;
    this._stewardPending = new Set();
    /** 营地交接后一次性补算经营里程碑（不再逐帧/逐 0.5 秒轮询）。 */
    this._stewardProjected = false;
    this._stewardProjectionTicks = 0;
    this._stewardshipReadyPending = false;
    this._departNotified = false;
    // v3 任务链：符水/铜钱剑交互与两场战斗（⑨ 起事 / 围剿）子系统
    this.ritual = new S02RitualFlow(scene);
    // 玩家主将大旗：三将齐聚后再施粥一次、全村村民感召为虔诚的村民后才立起并接大旗招兵任务/教程；
    // 大旗招兵已完成（含读档旧档）也放行立旗。
    scene.canSpawnMainBanner = armyId => {
      const playerArmyId = String(scene.playerArmyId || scene.companionSquadSystem?.getArmyId?.() || '');
      if (!armyId || String(armyId) !== playerArmyId) return true;
      const story = scene.gameLoader?.blackboard?.get?.('storyState') || {};
      return story.s02VillagerPiousConverted === true || story.s02RecruitDone === true;
    };
    this.battle = new S02BattleFlow(scene);
    /** 玩家随行运输车（道具召唤 / 20 栏货舱 / 受击货损）。 */
    this.playerConvoy = new PlayerConvoyFlow(scene);
    /** 野外开垦屯田与水渠灌溉（全场景常驻：大旗轮盘派兵施工 → 季收军粮/灌溉加成） */
    scene.farmIrrigationFlow = new FarmIrrigationFlow(scene);
    this.farmIrrigationFlow = scene.farmIrrigationFlow;
    // 队伍背包（2026-12-12 用户裁定「全队共用一个背包，角色只有装备栏」）：格数随在册将领增减，
    // 操控将领时被操控的将领持有同一个背包实例；场景上的其他流程经 scene.teamBagFlow 读写
    this.teamBag = new TeamBagFlow(scene, { getGenerals: () => this._generals() });
    // B3-13 拆分子模块：张角随从装配 + 将领名册与附体操控（原方法保留薄委托）
    this.zhangjiaoRetinue = new S02ZhangjiaoRetinue(this);
    this.generalRoster = new S02GeneralRosterFlow(this);
    // B3-13 续批子模块：政令面板与军备生产 + 军令下达与行军扎营（原方法保留薄委托）
    this.decreeProduction = new S02CampDecreeProduction(this);
    this.armyOrderCommands = new S02ArmyCommandFlow(this);
    scene.teamBagFlow = this.teamBag;
    scene.playerConvoyFlow = this.playerConvoy;
    /** 军团详情面板当前选中的军团（列表行/徽章点击切换；缺省张角信众队） */
    this._selectedArmyId = null;

    /** 征兵实体序号（unitId 唯一化；实体不入档，防撞 id 即可） */
    this._recruitSeq = 0;
    /** 主角卧营养伤状态：躺卧中（任务对话开始后半坐） */
    this._protagonistLying = false;
    this._protagonistHalfSat = false;
    /** 营栅事实对账一次性标记（update 首帧按存档状态补交，见 _reconcileCampWalls） */
    this._campWallsReconciled = false;
    /** 营地选址偏移重放标记（读档后按 s02Camp.site 重注册组级偏移，见 _reconcileCampSiteOffset） */
    this._campSiteOffsetReconciled = false;
    /** 已挂世界输入钩子的 runtime 实例（重入重建 runtime 后按实例变化补挂，见 _ensureCampWorldInputHook） */
    this._campWorldInputRuntime = null;    /** 营地落地/升级通用编排（camp-building-plan.md M1：三件套立起/粮账登记/营帐升级） */
    this.campFoundation = new CampFoundationFlow({
      scene,
      defaultCampId: 'camp.s02.field',
      getPlayerArmyId: () => this._playerArmyId(),
      ensurePlayerArmy: () => this._ensurePlayerArmy(),
      onCampRegistered: (campId, pos) => {
        this._campSupplyCampId = campId;
        if (pos) this._campSupplyPosition = pos;
      },
      // 栅栏成圈/调整/破口修补/读档对账后重对齐启程交互区（锚定环上实际主门位置）
      onFenceUpdated: () => this._applyCampSiteOffset(),
      campLaidEvent: 'armyCampLaid',
      campLaidTip: { text: '营地扎立完成：篝火燃起，全军就地驻守。', title: '扎营' },
      batches: [
        // 功能建筑/营门/营地三件套（火堆/制皮木支架/小庇护所）随 s02CampLaid 立即立起。
        // S02 任务期物品（粥棚桌/施粥大锅/粥棚/稻草铺）随扎营退场（2026-12-10 用户裁定）。
        // 营寨内容本体已迁 TPL-S02-camp.json 模板场景（M3），group 名/事实门不变；
        // 栅栏不再走「8 秒后固定 20 段营栅」批次——程序化成圈见 _buildCampSiteFence（D4-A）。
        { fact: 'story.s02.camp.laid', groups: ['S02-camp-buildings'], delayMs: 0,
          tombstones: [
            { id: 'S02-porridge-table', reason: 's02CampLaid' },
            { id: 'S02-porridge-cauldron', reason: 's02CampLaid' },
            { id: 'S02-building-porridge-shed', reason: 's02CampLaid' },
            { id: 'S02-straw-bed', reason: 's02CampLaid' }
          ] }
      ],
      tentUpgrade: {
        siteId: 'site.s02.barracks_tent',
        definitionId: 'construction.barracks_tent_upgrade',
        shelterPlacementId: 'camp-shelter',
        tentGroup: 'S02-camp-tent',
        tentFact: 'story.s02.barracksTentBuilt',
        campLaidFact: 's02CampLaid',
        builtFactKey: 's02BarracksTentBuilt'
      },
      // M2 营建（camp-building-plan.md：锚点吸附选址 + 栅栏环）：
      // 单体建筑清单（弓箭坊/营房/粮仓/箭塔；铁匠铺由剧情播种，不进营建菜单）；
      // 栅栏六材质（木栅栏/拒马/土垒/石垒/城墙/城墙·小；视觉与血量来自工程内容库 library.fenceStyles，本文件只配建造成本），一次成圈 + 调整模式。
      // 营地大小（2026-12-22 用户裁定扩大 3 倍）：原 260 → 780（选址档 540/660/780）。
      campRadius: 780,
      buildables: [
        { key: 'bowyery', definitionId: 'construction.camp.bowyery', name: '弓箭坊',
          buildingType: 'generic', width: 128, height: 96, footprint: { w: 96, h: 60 },
          stationId: 'station.camp.bowyery' },
        { key: 'barracks', definitionId: 'construction.camp.barracks', name: '营房',
          buildingType: 'barracks', width: 128, height: 96, footprint: { w: 100, h: 60 },
          barracks: true },
        { key: 'granary', definitionId: 'construction.camp.granary', name: '粮仓',
          buildingType: 'generic', width: 120, height: 90, footprint: { w: 90, h: 60 },
          granary: true },
        // 模块 15：箭塔入口迁至政令页（viaDecree → 营建页不列，政令页「造箭塔」触发同一选址流程）
        { key: 'arrowTower', definitionId: 'construction.camp.arrow_tower', name: '箭塔',
          buildingType: 'tower', controllable: true, width: 112, height: 156, footprint: { w: 88, h: 70 },
          towerCombat: { attackRange: 300, attackDamage: 18, attackInterval: 1.4 }, viaDecree: true },
        // 2026-12-08 用户裁定：S02 模板补上 S10 四件套里缺的两项（营火、拒马）；
        // 拒马在此是单体建筑，与下方「成圈」栅栏材质里的拒马样式并存
        { key: 'campfire', definitionId: 'construction.camp.campfire', name: '营火',
          buildingType: 'generic', width: 96, height: 80, footprint: { w: 80, h: 48 } },
        { key: 'barricade', definitionId: 'construction.camp.barricade', name: '拒马',
          buildingType: 'generic', width: 128, height: 72, footprint: { w: 112, h: 42 } },
        // 模块 15 · M15-6：训练骑兵前置建筑（营建页选址建造）
        { key: 'trainingGround', definitionId: 'construction.camp.training_ground', name: '训练场',
          buildingType: 'generic', width: 128, height: 96, footprint: { w: 100, h: 60 } }
      ],
      // M4 工位视觉映射：虚拟/剧情工位的站位放置物（民夫就位与工位锚点来源）
      stationViews: {
        'site.s02.forge': 'camp-smithy',
        'site.s02.workshop': 'camp-workshop',
        'site.s02.tannery': 'camp-tanning-rack'
      },
      // M5 后勤：粮仓扩容/营房驻军容量参数 + 脚夫矿线（矿点→营地，决策 6 运输环节）
      // M7：战争避难点（火堆 placement——民夫开战回火堆边躲避）
      logistics: {
        granaryCapacityBonus: 500,
        garrisonPerBarracks: 100,
        shelterPoint: { placementId: 'camp-fire' },
        // 勘探经济 M1（承接 M4）：停用旧脚夫虚空矿线（45s→iron:4 无源入仓）；
        // 场景摆件 S02-camp-mine-point 已由 TPL-S02-camp.json 永久关闭 spawnWhen 并做旧档墓碑清理。
        minePoint: null
      },
      fence: {
        // 栅栏材质资产化（2026-12-25）：视觉参数（名称/贴图/门贴图/宽高/段长/厚度/血量）
        // 全部来自工程内容库 library.fenceStyles（内容库「栅栏材质」可编辑换美术），
        // 这里只保留 S02 场景的建造成本覆盖（maxHp 等数值由内容库/内置默认提供）。
        styles: {
          wood: { costs: [{ itemId: 'resource.wood', quantity: 24 }] },
          barricade: { costs: [{ itemId: 'resource.wood', quantity: 18 }, { itemId: 'resource.iron', quantity: 4 }] },
          wall: { costs: [{ itemId: 'resource.wood', quantity: 10 }, { itemId: 'resource.iron', quantity: 8 }] },
          stone: { costs: [{ itemId: 'resource.wood', quantity: 12 }, { itemId: 'resource.iron', quantity: 16 }] },
          cityWall: { costs: [{ itemId: 'resource.wood', quantity: 14 }, { itemId: 'resource.iron', quantity: 24 }] },
          cityWallSmall: { costs: [{ itemId: 'resource.wood', quantity: 12 }, { itemId: 'resource.iron', quantity: 18 }] }
        },
        defaultRadius: 220,
        gateLimit: DEFAULT_FENCE_GATE_LIMIT,
        gateImageId: DEFAULT_FENCE_GATE_IMAGE_ID,
        gateOpenImageId: DEFAULT_FENCE_GATE_OPEN_IMAGE_ID,
        // 战后修复栅栏：材料 + 铜钱（铜钱走战略物资账本 currency.copper，材料走背包物品）
        repairCosts: {
          damaged: [{ itemId: 'resource.wood', quantity: 2 }, { itemId: 'currency.copper', quantity: 10 }],
          destroyed: [{ itemId: 'resource.wood', quantity: 6 }, { itemId: 'currency.copper', quantity: 30 }]
        }
      },
      // 营心回退（M3 程序化栅栏/读档对账）：campFoundation.position 运行态丢失时
      // 用 authored 锚+块偏移兜底（旧档无 site 的读档补圈落回原固定营心）。
      resolveCampCenterFallback: () => {
        const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
        return {
          x: S02ArmyRescueCoordinator.CAMP_CONTENT_ANCHOR.x + (offset.x || 0),
          y: S02ArmyRescueCoordinator.CAMP_CONTENT_ANCHOR.y + (offset.y || 0)
        };
      },
      // 建筑蓝图营地等级（2026-12-23 规格）：蓝图来自 game.project.buildingBlueprints；S02 战后
      // 营地交接自动执行 L1→L2（资源从营地仓扣，缺口由剧情补给兜底，不阻断流程）。
      blueprints: () => scene.gameLoader?.project?.buildingBlueprints || null,
      // S02 建筑/装饰/营帐布局由建筑蓝图实例驱动（蓝图单一来源）；剧情专属物仍由模板叠加。
      blueprintContentMode: 'blueprint',
      storyLevelUpgrade: {
        factKey: 's02CampHandover',
        values: ['joined', 'independent'],
        toLevel: 2,
        campId: 'camp.s02.field'
      },
      levelContent: {
        2: {
          facts: ['story.s02.camp.level2'],
          verifyFact: 's02CampL2',
          tombstones: ['camp-shelter'],
          groups: ['S02-camp-buildings', 'S02-camp-staff', 'S02-camp-decor', 'S02-camp-tent'],
          performanceMs: 2400
        },
        3: {
          facts: ['story.s02.camp.level3'],
          verifyFact: 's02CampL3',
          groups: ['S02-camp-buildings'],
          performanceMs: 2400
        }
      },
      campUpgradeConfig: {
        transportFeeBase: 20,
        transportFeePerUnit: 2,
        emergencyMoraleThreshold: 50,
        performanceMs: 2400,
        transportAmbushChance: 0.06,
        transportAmbushLossRatio: 0.25,
        ...(scene.gameLoader?.project?.logistics?.campUpgrade || {})
      }
    });
    // 渲染管线 renderCampBuildOverlay 层经 scene.campFoundation 取实例画建造 ghost
    // （选址虚线营寨/栅栏环预览/E 键工事提示）；漏挂时虚线框永不渲染（提示照发但无图）。
    scene.campFoundation = this.campFoundation;
    // 营建面板（军营营帐交互入口）：模态，与军团面板同级；快照/操作直连 CampFoundationFlow。
    // S10 走固定工位模式（营火 / 拒马 / 栅栏 / 箭塔四行）：供数与开工改由 S10ConstructionCoordinator 承担。
    const campBuildPanel = new CampBuildPanel({
      x: 300,
      y: 150,
      getSnapshot: () => (this._isS10CampPanelScene()
        ? scene.s10ConstructionCoordinator.getCampPanelSnapshot()
        : this._getCampBuildPanelSnapshot()),
      onStartPlacement: key => (this._isS10CampPanelScene()
        ? scene.s10ConstructionCoordinator.startFromCampPanel(key)
        : this.campFoundation.startBuildPlacement(key)),
      onBuildFence: (styleKey, options) => this.campFoundation.startFencePlacement(styleKey, options || {}),
      onSetFenceDraft: patch => this.campFoundation.setFenceDraft(patch),
      onEnterAdjust: () => this.campFoundation.enterFenceAdjust(),
      onConfirmBuild: () => this.campFoundation.confirmBuildMode(),
      onCancelBuild: () => this.campFoundation.cancelBuildMode(),
      onUpgradeCamp: () => this.campFoundation.requestCampUpgrade({ campId: this._activeCampPanelCampId() }),
      onDispatchCampTransport: () => this.campFoundation.requestCampUpgradeTransport({ campId: this._activeCampPanelCampId() }),
      onEmergencyCampTransfer: () => this.campFoundation.requestCampUpgradeEmergencyRemote({ campId: this._activeCampPanelCampId() }),
      onAutoCampTransport: () => this.campFoundation.setupCampUpgradeAutoRoute({ campId: this._activeCampPanelCampId() }),
      getDecreeSnapshot: () => this.getDecreeSnapshot(),
      onDecreeAction: key => this.executeDecreeAction(key)
    });
    scene.uiClickHandler?.registerElement?.(campBuildPanel);
    if (scene.context?.ui) scene.context.ui.campBuild = campBuildPanel;
    // 扎营选址面板（2026-12-11 营地选址）：令旗交互/军团指令 camp 双入口统一参数端
    const campSitePanel = new CampSitePanel({
      x: 290,
      y: 586,
      width: 700,
      getViewportSize: () => ({ width: scene.logicalWidth || 1280, height: scene.logicalHeight || 720 }),
      getSnapshot: () => this.campFoundation.getCampSiteSnapshot(),
      getSiteSurveyPreview: input => (this.scene.resourceSurveyFlow || this.scene._getResourceSurveyFlow?.())?.getSiteSurveyPreview?.(input) || null,
      onSetDraft: patch => this.campFoundation.setCampSiteDraft(patch),
      onConfirm: () => this._confirmCampSite(),
      onCancel: () => this._cancelCampSite()
    });
    scene.uiClickHandler?.registerElement?.(campSitePanel);
    if (scene.context?.ui) scene.context.ui.campSite = campSitePanel;
    // 小地图侧 HUD：资源读数（粮草/饷钱）+ 军团徽章（张角信众队 ×N）
    this._installStatusBadges();
  }

  /**
   * 军团面板（「军团」按钮入口：资源行 / 军团单行 / 将领卡 / 兵种名册 / 战略指令 / 征兵）。
   * 右侧原有的资源读数与军团徽章条已删除（2026-12-12 用户裁定：军团面板已承载这些功能，
   * SceneStatusBadgesView 不再注入 providers——框架级视图按零回归约定整块不渲染）。
   * 协调器为全场景共享实例——providers 内按 currentSceneId 门控，其他场景整块不渲染。
   */
  _installStatusBadges() {
    const scene = this.scene;
    // 军团面板（模态，背包同级）：一张名册合并原军团列表 + 军团详情；军团 id 取配置（companionRule.armyId）
    // 注意：本协调器在场景构造函数里创建，此时玩法系统尚未装配（scene.playerArmyId /
    // companionSquadSystem 都还不存在）——军团 id 不能在构造期缓存，必须在每次投影/下令时解析。
    this._selectedArmyId = '';
    // 资源读数与军团徽章投影（军团面板单行与资源行唯一数据源；右侧 HUD 已删除不再消费）
    this._supplyReadout = () => {
      if (scene.currentSceneId !== 'S02') return null;
      const story = scene.gameLoader?.blackboard?.get?.('storyState') || {};
      // 张角交托补给（story.s02.supply.granted）之前不显示资源读数
      if (story.s02SupplyGranted !== true) return null;
      const inventory = scene.playerEntity?.getComponent?.('inventory');
      if (!inventory) return null;
      const merit = Math.max(0, Math.floor(Number(scene.militaryMeritSystem?.getAmount?.()) || 0));
      // 模块 21：军粮=粮食、军饷=铜钱同概念，展示去重后的实持总量（粮仓+背包实物+车队+通用仓），链可用另列
      const chain = scene.supplyChain || scene.foodLedgerSystem?.supplyChain || null;
      if (chain) {
        const armyId = this._playerArmyId() || scene.playerArmyId || null;
        const ownHostIds = [];
        const ledger = scene.foodLedgerSystem;
        if (ledger?.camps) {
          for (const camp of ledger.camps.values()) {
            if (camp?.ownerFactionId === 'player' || camp?.ownerArmyId != null) ownHostIds.push(String(camp.campId));
          }
        }
        const summary = chain.summarizeScope({
          armyIds: armyId ? [String(armyId)] : [], hostIds: ownHostIds, includePlayerPack: true, label: 'player-total'
        });
        return {
          food: Math.floor(Number(summary.owned?.food) || 0),
          copper: Math.floor(Number(summary.owned?.copper) || 0),
          forage: Math.max(0, Math.floor(Number(summary.owned?.forage) || 0)),
          chainFood: Math.floor(Number(summary.chainAvailable?.food) || 0),
          daysOfFood: summary.daysOfFood,
          merit
        };
      }
      const foodItems = typeof inventory.getItemCount === 'function' ? inventory.getItemCount('resource.food') : 0;
      return {
        food: foodItems,
        copper: inventory.getLedgerCount ? (inventory.getLedgerCount('currency.copper') || 0) : 0,
        merit
      };
    };
    this._armyBadge = () => {
      if (scene.currentSceneId !== 'S02') return null;
      // 兵力徽章 = 军团全部存活兵力（一张名册：玩家士兵统一军团 id）
      const count = scene.armyCommandFlow?.countAliveLegion?.() || 0;
      return count > 0 ? { label: '张角信众队', unit: '黄巾信众', count } : null;
    };
    const handbookPanel = new HeroHandbookPanel({
      x: Math.max(80, scene.logicalWidth - 680),
      y: 150,
      getEntries: () => {
        const prisoners = scene.prisonerSystem || null;
        return projectHeroHandbook(scene.gameLoader?.getRegistry?.('heroes') || [], {
          heroStates: prisoners?.heroStates || null,
          encounters: prisoners?.handbookEncounters || null
        });
      },
      getRankLabel: rankId => scene.gameLoader?.getRegistry?.('ranks')?.get?.(rankId)?.title || rankId,
      getSkillName: skillId => scene.gameLoader?.getRegistry?.('skills')?.get?.(skillId)?.name || skillId,
      getAssetManager: () => scene.assetManager || null,
      onClose: () => { armyPanel._handbookOpen = false; }
    });
    scene.uiClickHandler?.registerElement?.(handbookPanel);
    if (scene.context?.ui) scene.context.ui.heroHandbook = handbookPanel;
    const armyPanel = new LegionPanel({
      getArmyInfo: () => {
        if (scene.currentSceneId !== 'S02') return null;
        this._selectedArmyId = this._playerArmyId();
        if (!this._selectedArmyId) return null;
        const info = this._projectArmyInfo(this._selectedArmyId);
        if (!info) return null;
        // 扎营按钮：第一场战斗（县兵问罪战，s02RevoltConfirmed）后解锁（2026-12-05 用户裁定）——
        // 起事之前无处安营，面板置灰；下令路径另有兜底提示。
        const campLocked = this._storyFact('s02RevoltConfirmed') !== true;
        const stances = Array.isArray(info.stances)
          ? info.stances.map(stance => stance.key === 'camp' && campLocked
            ? { ...stance, disabled: true }
            : stance)
          : info.stances;
        return { ...info, stances };
      },
      getGenerals: () => this._generals(),
      onSelectGeneral: entity => scene.backpackPanel?.selectCompanion(entity),
      onStanceSelect: key => this._issueArmyCommand(this._playerArmyId(), key),
      // 头像卡（与将军面板同款）：avatarImageId → AssetManager 懒解析
      getAssetManager: () => scene.assetManager || null,
      // 开启位置：UI 编辑器 legionPanel 条目（拖动缓存 > 布局矩形 > 锚点回退，面板内分级）
      getLayoutRect: () => scene.uiLayoutLoader?.getRect?.('legionPanel', scene.logicalWidth, scene.logicalHeight) || null,
      // 锚点回退 = 军团徽章布局矩形（armyBadge 编辑器条目已删除，布局层仍保留计算兜底）
      getAnchorRect: () => scene.context?.ui?.layout?.getScreenHudRect?.('armyBadge') || null,
      getBounds: () => ({ width: scene.logicalWidth, height: scene.logicalHeight }),
      // 资源行 + 军团条目行（右侧 HUD 同源投影；面板内不自我抑制）
      getSupplies: () => this._supplyReadout(),
      getArmyBadge: () => this._armyBadge(),
      getPrisonerInfo: () => {
        const armyId = this._playerArmyId();
        const prisoners = scene.prisonerSystem;
        if (!armyId || !prisoners) return null;
        const visited = scene.resolveVisitedPrisonCity?.({ maxDistance: 320 }) || null;
        const cityRefs = visited?.ok === true
          ? [visited.cityId, ...(Array.isArray(visited.refs) ? visited.refs : [])]
            .filter(Boolean).map(String)
          : [];
        const cityPrison = cityRefs.length > 0
          ? (prisoners.consolidateCityPrisons?.({
            cityIds: cityRefs, canonicalCityId: visited.cityId || cityRefs[0]
          }) || prisoners.listCityPrisons?.()
            .find(entry => cityRefs.includes(String(entry.cityId))) || null)
          : null;
        // 无城市监狱（如 S02 营地）：回退随军俘虏池，允许在此释放/处决/押送；
        // atCity=false 时不提供「提回」，D11 的抵达城市限制仍由城市命令把关。
        const pool = cityPrison || prisoners.getPool?.(armyId) || null;
        const heroIds = cityPrison
          ? (cityPrison.heroes || [])
          : (prisoners.listHeroPrisoners?.(armyId) || []);
        const heroes = heroIds.map(heroId => {
          const info = prisoners.getHeroInfo?.({ heroId }) || {};
          const quote = prisoners.getHeroRansom?.(heroId);
          const state = prisoners.getHeroState?.(heroId) || {};
          return {
            heroId,
            name: info.name || heroId,
            ransom: quote?.amount ?? null,
            protected: info.protected === true,
            inTransit: false,
            status: state.status || 'captured'
          };
        });
        const playerFactionId = String(prisoners.config?.playerFactionId || 'yellow_turban');
        const escortHeroIds = new Set();
        for (const escort of prisoners.listEscorts?.() || []) {
          for (const heroId of escort.heroIds || []) escortHeroIds.add(String(heroId));
        }
        const ownCapturedHeroes = [];
        for (const state of prisoners.heroStates?.values?.() || []) {
          if (state?.status !== 'captured') continue;
          if (String(state.originFactionId || '') !== playerFactionId) continue;
          const info = prisoners.getHeroInfo?.({ heroId: state.heroId }) || {};
          const quote = prisoners.getHeroRansom?.(state.heroId);
          ownCapturedHeroes.push({
            heroId: state.heroId,
            name: info.name || state.heroId,
            ransom: quote?.amount ?? null,
            captorFactionId: state.factionId || null,
            inTransit: escortHeroIds.has(String(state.heroId))
          });
        }
        return {
          armyId,
          cityId: cityPrison?.cityId || null,
          atCity: Boolean(cityPrison),
          visitedCity: visited?.ok === true,
          targetArmies: (scene.armyOrderSystem?.listUnits?.() || [])
            .filter(unit => unit.kind === 'army' && unit.prisonerEscort !== true
              && String(unit.factionId) === 'yellow_turban')
            .map(unit => ({ armyId: unit.id, manpower: unit.manpower })),
          count: cityPrison ? cityPrison.count : (prisoners.getPrisoners?.(armyId) || 0),
          capacity: prisoners.getCapacity?.(armyId)
            ?? Math.max(8, Math.floor((scene.companionSquadSystem?.getCommandCap?.() || 0) / 10)),
          prisonCityId: cityPrison?.cityId || pool?.prisonCityId || null,
          nextPrisonRecruitDay: cityPrison?.nextPrisonRecruitDay || null,
          heroes,
          ownCapturedHeroes
        };
      },
      onPrisonerAction: (action, payload) => {
        const typeMap = {
          send: 'prisoner.sendToPrison',
          release: 'prisoner.release',
          execute: 'prisoner.execute',
          heroRecruit: 'prisoner.heroRecruit',
          heroRelease: 'prisoner.heroRelease',
          heroExecute: 'prisoner.heroExecute',
          heroRansomAccept: 'prisoner.heroRansomAccept',
          ownHeroRansom: 'prisoner.heroRansom',
          extract: 'prisoner.extractFromCity',
          cityRelease: 'prisoner.cityRelease',
          cityExecute: 'prisoner.cityExecute'
        };
        const type = typeMap[action];
        if (!type || !scene.executePrisonerAction) return;
        Promise.resolve(scene.executePrisonerAction(type, payload)).then(result => {
          if (result?.ok === false) {
            const messages = {
              heroProtected: '该武将受剧情保护，不能处置。',
              heroInTransit: '武将正在押送途中，抵达后才能处置或赎回。',
              insufficientPrisoners: '俘虏数量不足。',
              noPrisoners: '没有可押送的俘虏。',
              mustVisitPrisonCity: '必须亲自抵达该城市监狱后才能办理。',
              targetArmyRequired: '请选择提回后的目标军团。',
              legionFull: '领兵上限已满，无法继续招降。',
              insufficientCopper: '铜钱不足，无法支付赎金。可攻回关押城市营救，或筹钱后再来。',
              heroNotPrisoner: '该武将已不在押。',
              ransomFundsUnavailable: '对方势力资金不足，无法支付赎金。'
            };
            scene._showScreenTip?.(messages[result.code] || `操作未完成：${result.code || '未知原因'}`,
              { title: '俘虏' });
          }
        });
      },
      getCampInfo: () => this.getCampManagementSnapshot(),
      onCampAction: (action, payload) => this.executeCampManagementAction(action, payload),
      getMeritInfo: () => this.getMilitaryMeritSnapshot(),
      onMeritAction: (action, payload) => this.executeMilitaryMeritAction(action, payload),
      onOpenHandbook: () => {
        if (!handbookPanel.visible) {
          // 小屏/移动端钳制：图鉴面板完整落在逻辑画布内，避免开在屏外。
          const boundsWidth = Number(scene.logicalWidth) || 0;
          const boundsHeight = Number(scene.logicalHeight) || 0;
          const desiredX = armyPanel.x + armyPanel.width + 12;
          const desiredY = armyPanel.y;
          handbookPanel.x = boundsWidth > 0
            ? Math.max(8, Math.min(Math.max(8, boundsWidth - handbookPanel.width - 8), desiredX))
            : Math.max(8, desiredX);
          handbookPanel.y = boundsHeight > 0
            ? Math.max(8, Math.min(Math.max(8, boundsHeight - handbookPanel.height - 8), desiredY))
            : Math.max(8, desiredY);
        }
        handbookPanel.toggle?.();
        armyPanel._handbookOpen = handbookPanel.visible === true;
      }
    });
    armyPanel.x = Math.max(320, scene.logicalWidth - 392);
    armyPanel.y = 172;
    Object.assign(scene.context.ui, { legionPanel: armyPanel });
    scene.uiClickHandler?.registerElement?.(armyPanel);
    // 模块 18：军功兑换精锐兵源（复用既有征兵生成链路，只负责生成，不扣粮饷）
    scene.militaryMeritGrantSoldier = () => {
      if (scene.currentSceneId !== 'S02') return { ok: false, code: 'sceneUnsupported' };
      if (scene.armyCommandFlow?.getLegionAdmission?.().ok !== true) {
        return { ok: false, code: 'legionFull' };
      }
      const spawned = this._spawnRecruit();
      return spawned?.ok === true ? spawned : { ok: false, code: spawned?.code || 'spawnFailed' };
    };
    // 模块 18：军功兑换战马（复用既有购马生成链路，只负责生成，不扣军饷）
    scene.militaryMeritGrantHorse = ({ index = 0 } = {}) => {
      if (scene.currentSceneId !== 'S02') return { ok: false, code: 'sceneUnsupported' };
      const armyId = this._playerArmyId();
      const base = this._armyCentroid(armyId) || scene.playerEntity?.getComponent?.('transform')?.position || null;
      const origin = base ? { x: base.x + (index % 5) * 28, y: base.y + 24 } : null;
      const spawned = this.playerConvoy?.spawnHorse?.({ position: origin });
      return spawned?.ok === true ? spawned : { ok: false, code: spawned?.code || 'horseSpawnFailed' };
    };
    scene.toggleArmyList = () => {
      armyPanel.toggle();
      // 军团操作弹出中地图（2026-12-05 用户裁定：打开面板时自动展开，方便操作）
      if (armyPanel.visible && scene.minimap) scene.minimap.expanded = true;
    };
    scene.resourceScope?.track(() => {
      scene.uiClickHandler?.unregisterElement?.(armyPanel);
      scene.toggleArmyList = null;
      if (scene.context?.ui?.legionPanel === armyPanel) scene.context.ui.legionPanel = null;
    });
    // 将领层：本期张角一人（附身时张角即当前操控实体，选中 = 背包回张角展示）
    scene.getLegionGenerals = () => this._generals().map(general => general.entity).filter(Boolean);
    // 「曾经拥有」：用过但已离开 / 已故的将领（记录而非实体，见 _formerGenerals）
    scene.getFormerGenerals = () => this._formerGenerals();
  }

  /**
   * 将领层（2026-12-03 用户裁定：玩家列为将领一员）：
   * - 张角：抉择前=唯一将领（S02 开场附身主线，玩家不可选）；加入线=保留（可继续附身）；
   *   不加入线=玩家自立门户，张角不再是玩家方将领（不能直接操作）。
   * - 玩家：进行到「是否加入黄巾」抉择后入列成为可选将领（两分支均入列——无论选择，
   *   剩余黄巾众都并入玩家军团，玩家都是自己势力的主将）。
   * 选中态取背包唯一事实源；选中玩家 = 背包左区显示主角装备/属性。
   */
  _generals(...args) { return this.generalRoster._generals(...args); }

  /**
   * 「曾经拥有」：用过但已离开或已故的将领（2026-12-08 用户裁定）。他们是记录而不是实体——
   * 张角病逝或离开后实体已不在场，列表、置灰头像与故事说明只靠剧情事实驱动：
   * - 张角病逝（zhangJiaoDied）：已故；
   * - 不加入黄巾、玩家自立门户（s02AllegianceIndependent）：已离开；若其后病逝，按已故计。
   * 其他将领目前没有「离开 / 阵亡」的剧情事实可读，暂不进此列表。
   */
  _formerGenerals(...args) { return this.generalRoster._formerGenerals(...args); }

  /** 每帧 tick（SanguoSceneLifecycleCoordinator 的 S02 分支调用）：推进施粥采集/巡查倒计时、围剿补员与斩将判定、待选目标指令。 */
  update(deltaTime) {
    // debugMode 长帧日志子段探针（updateAfterSceneRuntime 聚合热点拆到具体子系统）
    const profile = this.scene.debugMode === true && this.scene._framePerformanceProfile?.current
      ? this.scene._framePerformanceProfile.current
      : null;
    let probeAt = profile ? performance.now() : 0;
    const mark = key => {
      if (!profile) return;
      const now = performance.now();
      profile[key] = now - probeAt;
      probeAt = now;
    };
    this._ensureCampWorldInputHook();
    this.ritual.update(deltaTime);
    mark('s02Ritual');
    this.battle.update(deltaTime);
    mark('s02Battle');
    this._projectStewardOnce();
    if (this._stewardProjectionTicks > 0) {
      this._stewardProjectionTicks -= 1;
      this._projectStewardMilestones();
    }
    mark('s02Steward');
    this._tickProtagonistHalfSit();
    this._assertProtagonistLyingPose();
    mark('s02Posture');
    this._updateCampConstructionRuntime(deltaTime);
    mark('s02CampConstruction');
    // M2 营建：首帧实体对账 + 工事/生产/后勤推进（世界输入在 AFTER_SCENE 钩子）
    this.campFoundation.update(deltaTime);
    this._defensePrepClock = (this._defensePrepClock || 0) + Math.max(0, Number(deltaTime) || 0);
    if (this._defensePrepClock >= 0.5) {
      this._defensePrepClock = 0;
      this.decreeProduction.tickDefensePrep();
    }
    this._updateCavalryTraining(deltaTime);
    mark('s02CampFoundation');
    this._reconcileCampWalls();
    this._reconcileCampSiteOffset();
    mark('s02Reconcile');
    this.teamBag.update(deltaTime);
    mark('s02TeamBag');
    this._recoverFallenGenerals();
    mark('s02RecoverGenerals');
    this._ensureRecruitedHeroEntities();
    mark('s02RecruitHeroes');
  }

  /**
   * 建造模式世界输入钩子（AFTER_SCENE 相位：小地图刷新后、inputFlow.flush 清帧前）。
   * updateAfterBase 的旧时机在清帧之后，mouse.clicked 恒为 false——左键钉住营心/
   * 右键取消等世界点击永远收不到。协调器创建于场景构造器（早于 enter() 建
   * sceneRuntime），故按 runtime 实例懒注册，重入重建 runtime 后自动补挂。
   * 军团待选指令的右键确认同为清帧后死点输入，一并挂本相位；运输车左键点车
   * 是全场景语义，由 PlayerConvoyFlow 自行懒注册（playerConvoyWorldInput）。
   */
  _ensureCampWorldInputHook() {
    const runtime = this.scene.sceneRuntime;
    if (!runtime || this._campWorldInputRuntime === runtime) return;
    this._campWorldInputRuntime = runtime;
    runtime.onFramePhase(
      FramePhase.AFTER_SCENE,
      () => this.campFoundation.handleWorldInput(),
      's02CampFoundationWorldInput'
    );
  }

  /**
   * P4 招降武将读档/回场补生：招降记录在 prisonerSystem.heroStates，场景实体不随放置点恢复，
   * 所以每帧按记录补生（已存在同 placementId 实体则跳过，含已阵亡实体）。
   */
  _ensureRecruitedHeroEntities(...args) { return this.generalRoster._ensureRecruitedHeroEntities(...args); }

  /**
   * 将领阵亡装备回收（M3-3 D7 → 2026-12-12 用户裁定「全队共用一个背包，角色只有装备栏」）：
   * 将领只有装备栏，倒地/阵亡转变时把已装备的物品转入队伍背包并提示，不丢失。
   * 回收属于内部搬动，不受格数限制；队伍背包放不下的物品留在将领身上
   * （实体不销毁时可重试，标记后不重复提示）。离队出口当前不存在，后续若加从同入口扩展。
   */
  _recoverFallenGenerals() {
    const scene = this.scene;
    if (scene.currentSceneId !== 'S02') return;
    const protagonist = this._possession?.protagonist || scene.context?.player?.entity || null;
    const zhangjiao = this._possession?.zhangjiao || this._zhangjiaoEntity || null;
    // 主角不回收（死亡走专属 soul/复活链，装备背包留在原地复活即回）；只回收将领层实体
    const candidates = [zhangjiao];
    const child = (scene.entityStore?.all || []).find(item =>
      (item?.placementId === S02_BEGGAR_PLACEMENT_ID
        || item?.placementId === S02_YELLOW_CHILD_PLACEMENT_ID)
      && item.getComponent?.('squadMember'));
    if (child) candidates.push(child);
    for (const hero of S02_HERO_RECRUITS) {
      const entity = (scene.entityStore?.all || []).find(item =>
        item?.placementId === `${S02_HERO_PLACEMENT_PREFIX}${hero.id}` && item.getComponent?.('squadMember'));
      if (entity) candidates.push(entity);
    }
    for (const entity of candidates) {
      if (!entity || entity === protagonist
        || (entity.isDying !== true && entity.isDead !== true)) continue;
      if (entity._generalFallRecoveryDone === true) continue;
      entity._generalFallRecoveryDone = true;
      const equipment = entity.getComponent?.('equipment');
      if (!equipment) continue;
      const ownerName = entity.name || '将领';
      const sources = Object.entries(equipment.slots || {})
        .filter(([, item]) => item)
        .map(([slot, item]) => ({ slot, item, quantity: item.quantity || 1 }));
      if (sources.length === 0) continue;
      // 回收目标 = 队伍背包；没有空格时先补格子（回收不受格数限制）
      const targetInventory = this.teamBag.bag();
      if (!targetInventory) continue;
      for (let index = 0; index < sources.length; index++) targetInventory.ensurePhysicalSlot?.();
      const result = scene.inventoryTransactions?.commit?.({
        type: 'batchAdd',
        inventory: targetInventory,
        entries: sources.map(({ item, quantity }) => ({ item, quantity })),
        allowPartial: true,
        internal: true,
        operationId: `story:s02:general-fall-recovery:${entity.id}:${(this._fallRecoverySeq = (this._fallRecoverySeq || 0) + 1)}`
      });
      if (result?.ok !== true) continue;
      // 入库结果按输入顺序返回、并跳过未收下的条目：按物品引用依次对回来源
      const committed = Array.isArray(result.entries) ? result.entries : [];
      let cursor = 0;
      let unplaced = 0;
      for (const source of sources) {
        const entry = committed[cursor];
        const accepted = entry?.item === source.item ? entry.accepted : 0;
        if (entry?.item === source.item) cursor += 1;
        if (accepted >= source.quantity) {
          equipment.unequip(source.slot);
          continue;
        }
        unplaced += 1;
      }
      scene._showScreenTip?.(
        unplaced > 0
          ? `${ownerName}倒下了——装备已尽量转回背包，放不下的留在其身上。`
          : `${ownerName}倒下了——装备已转回背包。`,
        { title: '随身物品回收' }
      );
    }
  }

  /**
   * 营地施工运行时推进（S02 军营营帐升级链；S10 _updateConstructionRuntime 同款）：
   * pending 将达终态时先捕获回滚快照，update(dt) 产出终态后委托 CampFoundationFlow
   * 结算（完成=事实+庇护所退场+营帐立起+营地升级+检查点）。施工期间跨场景旅行时
   * 由 S01S02SceneFlow 的 S01 侧 ticker 兜底推进，两路共用同一结算器。
   */
  _updateCampConstructionRuntime(deltaTime) {
    const scene = this.scene;
    const construction = scene.constructionSystem;
    if (!construction || scene._constructionCheckpointBusy === true) return;
    const pendingSites = construction.serialize?.()?.pending || [];
    const willReachTerminal = pendingSites.some(entry => (
      entry?.status === 'active'
      && Number(entry.elapsed) + Math.max(0, Number(deltaTime) || 0) >= Number(entry.duration)
    ));
    const rollback = willReachTerminal
      ? scene.s10ConstructionCoordinator?._captureConstructionRollback?.() || null
      : null;
    const terminal = construction.update(deltaTime);
    if (terminal.length === 0) return;
    void Promise.resolve(this.campFoundation.handleCampConstructionTerminal(terminal, rollback))
      .catch(error => {
        console.warn('[S02ArmyRescueCoordinator] 营地施工终态处理失败', error);
      });
  }

  /**
   * 营栅事实对账（幂等）：扎营已完成而营栅事实缺失（8 秒延迟提交落在存档/切场景
   * 之前的窗口丢失）时立即补交——营栅（spawnWhen s02CampWalls）不能因延迟提交
   * 丢失而永不出现。用事务 when 条件幂等（s02CampWalls 已 true 时空转）。
   */
  _reconcileCampWalls() {
    if (this._campWallsReconciled === true) return;
    const story = this._story();
    if (story.s02CampWalls === true) {
      this._campWallsReconciled = true;
      return;
    }
    if (story.s02CampLaid !== true || this.scene.currentSceneId !== 'S02') return;
    this._campWallsReconciled = true;
    // 补交营栅事实后按批 spawn（spawnMatching 幂等，spawnWhen 过滤只出未生成的营栅）
    Promise.resolve(this._submitFact('story.s02.camp.walls'))
      .then(() => Promise.resolve(
        this.scene.context?.services?.placements?.spawn?.({ group: 'S02-camp-buildings' })
      ))
      .catch(() => {});
  }

  // ─── 营地选址：组级偏移（2026-12-11） ─────────────────────────────────────

  /** 营寨内容组：随选定营心整组平移（组级偏移覆盖显式/触发器/流式三条生成路径）。 */
  static CAMP_OFFSET_GROUPS = ['S02-camp-buildings', 'S02-camp-decor', 'S02-camp-staff', 'S02-camp-tent'];

  /**
   * 营地交互区目标 id（区域对象，绑定 targetMode=id）：随选定营心整体平移——
   * 铁匠铺/军械工坊/征召处/粮仓/营门启程区。经 SceneTriggerBindingSystem
   * 目标几何偏移（setTargetOffsets）叠加，与 placements 组级偏移共用同一 delta，
   * 交互命中框/提示/任务标记同源跟随（相对布局与旧营址一致）。
   */
  static CAMP_ZONE_TARGETS = [
    'S02-zone-camp-forge',
    'S02-zone-camp-workshop',
    'S02-zone-camp-recruit',
    'S02-zone-camp-granary',
    'S02-zone-camp-depart'
  ];

  /** 营寨 authored 锚（场景局部坐标）＝旧版 army.camp 固定扎营点——delta 以此为基准保持相对布局。 */
  static CAMP_CONTENT_ANCHOR = { x: 624, y: 404 };

  /**
   * 启程区 S02-zone-camp-depart 未偏移中心（场景局部坐标：S02.json region x=400.87,y=526.85,w=110,h=70
   * 的中心 (455.87, 561.85)，已按斜 45° 菱形营地布局旋转并收拢；仅作 sceneObjects 尚未投影时的回退，
   * 主路径直接读已投影 sceneObjects 几何中心）。
   */
  static CAMP_DEPART_ZONE_LOCAL_CENTER = { x: 455.87, y: 561.85 };

  /**
   * 注册/重放营地选址偏移：delta = 选定营心(世界) − (authored 锚 + 块偏移)。
   * 幂等覆盖式注册；无 site 时清除偏移（同实例换档读档的回退语义）。
   * 营寨内容本体在 TPL-S02-camp.json 模板场景（M3），投影/生成落点由组级偏移统一平移；
   * 营地交互区（zone）经 SceneTriggerBindingSystem.setTargetOffsets 同 delta 平移。
   * @param {{world:{x:number,y:number}}|null} [siteOverride] - 显式营址（选址确认当下即注册，
   *   不等 storyState.s02Camp.site 落库——后者在施工完成 handleCampCompleted 才写入，
   *   期间 _runBatches 已按旧偏移在原锚点立起建筑 → 栅栏圈与建筑群分裂）。
   */
  _applyCampSiteOffset(siteOverride = null) {
    const scene = this.scene;
    const runtime = scene.context?.services?.placements;
    const triggerBindings = scene.context?.services?.triggerBindings || scene._sceneTriggerBindings || null;
    const site = siteOverride || this._story()?.s02Camp?.site;
    const hasSite = site && Number.isFinite(Number(site.world?.x)) && Number.isFinite(Number(site.world?.y));
    if (!hasSite) {
      if (runtime?.setGroupOffset) {
        for (const group of S02ArmyRescueCoordinator.CAMP_OFFSET_GROUPS) {
          runtime.setGroupOffset(group, null);
        }
      }
      triggerBindings?.setTargetOffsets?.(null);
      return;
    }
    const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
    const anchorWorld = {
      x: S02ArmyRescueCoordinator.CAMP_CONTENT_ANCHOR.x + (offset.x || 0),
      y: S02ArmyRescueCoordinator.CAMP_CONTENT_ANCHOR.y + (offset.y || 0)
    };
    const delta = {
      x: Number(site.world.x) - anchorWorld.x,
      y: Number(site.world.y) - anchorWorld.y
    };
    if (runtime?.setGroupOffset) {
      for (const group of S02ArmyRescueCoordinator.CAMP_OFFSET_GROUPS) {
        runtime.setGroupOffset(group, delta);
      }
    }
    // 交互区随营心平移：zone 几何是世界系（含块偏移），delta 由世界坐标相减得出、
    // 块偏移在两侧相消，故与 placements 组级偏移共用同一数值即可保持相对布局。
    // 例外（2026-12-23 统一营门口径）：启程区 S02-zone-camp-depart 在栅栏成圈后直接锚定
    // 环上实际主门中点（getPrimaryGateWorldPosition），不再只按营心 delta 平移——提示点、
    // 交互命中框与 departNow 距离判定落在同一营门上。栅栏未建成时仍按 delta 兜底。
    if (triggerBindings?.setTargetOffsets) {
      const offsets = {};
      for (const targetId of S02ArmyRescueCoordinator.CAMP_ZONE_TARGETS) {
        offsets[targetId] = delta;
      }
      const gatePos = this.campFoundation?.getPrimaryGateWorldPosition?.() || null;
      if (gatePos && Number.isFinite(gatePos.x) && Number.isFinite(gatePos.y)) {
        const baseAnchor = this._campDepartZoneBaseAnchorWorld(triggerBindings, offset);
        offsets['S02-zone-camp-depart'] = {
          x: gatePos.x - baseAnchor.x,
          y: gatePos.y - baseAnchor.y
        };
      }
      triggerBindings.setTargetOffsets(offsets);
    }
  }

  /**
   * 投影期钩子（DataDrivenPrologueScene.onProjection，能力探测调用）：读档进场景时
   * spawnLoadedChunks 早于 update 首帧——组级偏移必须在投影时就位，营寨生成才落选址点。
   */
  prepareCampSiteProjection() {
    if (this.scene.currentSceneId !== 'S02') return;
    this._applyCampSiteOffset();
    this._campSiteOffsetReconciled = true;
  }

  /** 读档重放兜底（prepareCampSiteProjection 未覆盖时 update 首帧补注册；旧档无 site=原位零回归）。 */
  _reconcileCampSiteOffset() {
    if (this._campSiteOffsetReconciled === true) return;
    if (this.scene.currentSceneId !== 'S02') return;
    const site = this._story()?.s02Camp?.site;
    if (!site?.world) return;
    this._campSiteOffsetReconciled = true;
    this._applyCampSiteOffset();
  }

  /** 启程区未叠加目标偏移前的基础锚点（世界系）：优先读 triggerBindings 已投影 sceneObjects 几何中心。 */
  _campDepartZoneBaseAnchorWorld(triggerBindings, worldOffset = { x: 0, y: 0 }) {
    const zone = (Array.isArray(triggerBindings?.sceneObjects) ? triggerBindings.sceneObjects : [])
      .find(entry => entry?.id === 'S02-zone-camp-depart');
    if (zone) {
      const geometry = resolveSceneSpatialGeometry(zone);
      if (geometry?.anchor && Number.isFinite(geometry.anchor.x) && Number.isFinite(geometry.anchor.y)) {
        return { x: geometry.anchor.x, y: geometry.anchor.y };
      }
    }
    return {
      x: S02ArmyRescueCoordinator.CAMP_DEPART_ZONE_LOCAL_CENTER.x + (Number(worldOffset?.x) || 0),
      y: S02ArmyRescueCoordinator.CAMP_DEPART_ZONE_LOCAL_CENTER.y + (Number(worldOffset?.y) || 0)
    };
  }

  /**
   * 主角是否已「清醒」：S02 开场昏迷（prologue 张角救人）期间应躺卧；
   * 苏醒对话 dialogue.s02.awakening 开始（或已播完，含读档恢复）后进入半坐。
   */
  _isProtagonistAwake() {
    const dialogueSystem = this.scene.dialogueSystem;
    if (!dialogueSystem) return false;
    const current = (typeof dialogueSystem.getCurrentDialogue === 'function'
      ? dialogueSystem.getCurrentDialogue()
      : null) || dialogueSystem.currentDialogue || null;
    if (current?.id === 'dialogue.s02.awakening') return true;
    if (typeof dialogueSystem.hasCompleted === 'function') {
      return dialogueSystem.hasCompleted('dialogue.s02.awakening') === true;
    }
    // 极简对话替身无 id/完成记录接口时沿用旧口径：对话激活即半坐
    return typeof dialogueSystem.isDialogueActive === 'function'
      && dialogueSystem.isDialogueActive() === true;
  }

  /**
   * 主角卧营养伤 → 清醒后半坐（稻草铺上半坐）：
   * 开场昏迷对话期间保持躺卧，dialogue.s02.awakening 开始后切坐姿，
   * 只执行一次；解除附身/苏醒起立时清标志回到站立链。
   * 半坐走引擎 _posture 硬状态（场景坐/躺按钮同款机制）：优先级高于 walk/idle，
   * 被外部改写时映射器逐帧对账自动拉回，不存在 hold 过期问题。
   * playAnimation('sit') 仍需调用一次——打断 stretcher 循环剪辑的离散 hold
   * （循环 hold 永不过期会提前 return 屏蔽连续链，_posture 不会被应用），
   * 之后 sit hold 480ms 过期由 _posture 钉住坐姿。
   * 资产缺 sit 剪辑时保持躺卧不进半坐。
   */
  _tickProtagonistHalfSit() {
    if (this._protagonistLying !== true || this._protagonistHalfSat === true) return;
    if (this._isProtagonistAwake() !== true) return;
    const protagonist = this._possession?.protagonist || this.scene.playerEntity;
    const sprite = protagonist?.getComponent?.('sprite');
    if (sprite) {
      // 附身期间主角不归玩家操控，残留行走标记会让映射器判「移动自动起身」清掉坐/躺硬状态
      sprite.isWalking = false;
      sprite.isStopping = false;
    }
    const asset = protagonist?.getComponent?.('skeleton')?.skeletonAsset || null;
    if (!asset || !hasClip(asset, 'sit')) return;
    protagonist._posture = 'sit';
    sprite?.playAnimation?.('sit');
    this._protagonistHalfSat = true;
  }

  /**
   * 躺卧看护（读档对账、苏醒误触发等未知路径兜底）：附身期间主角应保持
   * 躺卧（stretcher）或半坐（_posture='sit' 硬状态，映射器自会逐帧对账，
   * 此处只补被外部清掉的标志）。躺卧段任何系统误播 idle/walk 都会把主角
   * 拽回站立——每帧轻查当前剪辑，被连续状态覆盖即拉回躺卧姿态；一次性
   * 演出剪辑（attack 等离散动作）不打断。附身期间主角不可操作，先清掉
   * 残留的 isWalking/isStopping，避免映射器按「移动自动起身」清掉坐/躺姿态。
   */
  _assertProtagonistLyingPose() {
    if (this._protagonistLying !== true || !this._possession) return;
    const protagonist = this._possession.protagonist || this.scene.playerEntity;
    const sprite = protagonist?.getComponent?.('sprite');
    if (!sprite) return;
    // 躺卧/半坐期间钉在稻草铺铺面锚点：防止放置投影未就绪时的兜底坐标、碰撞分离或位置残留把主角留在铺外
    const anchor = this.generalRoster?._resolveStrawBedPosition?.();
    const transform = protagonist.getComponent?.('transform');
    if (anchor && transform?.position) {
      if (Math.abs(transform.position.x - anchor.x) > 0.5) transform.position.x = anchor.x;
      if (Math.abs(transform.position.y - anchor.y) > 0.5) transform.position.y = anchor.y;
      const movement = protagonist.getComponent?.('movement');
      if (movement?.velocity) {
        movement.velocity.x = 0;
        movement.velocity.y = 0;
      }
    }
    sprite.isWalking = false;
    sprite.isStopping = false;
    const asset = protagonist?.getComponent?.('skeleton')?.skeletonAsset || null;
    let target = (this._protagonistHalfSat === true || this._isProtagonistAwake() === true) ? 'sit' : 'stretcher';
    if (target === 'sit' && (!asset || !hasClip(asset, 'sit'))) target = 'stretcher';
    if (target === 'sit' && protagonist._posture !== 'sit') {
      protagonist._posture = 'sit';
    } else if (target !== 'sit' && protagonist._posture === 'sit') {
      protagonist._posture = '';
    }
    if (!asset || !hasClip(asset, target)) return;
    const current = String(sprite.currentAnimation || '');
    if (current === target) return;
    if (current && !/^(idle|walk|stand_from_)(_|$)/.test(current)) return;
    sprite.playAnimation?.(target);
  }

  /**
   * 军团信息投影（详情面板数据源）：聚合口径收敛到 ArmyProject 共享投影——
   * 兵力构成（army 定义 + 兵种名册）+ 总兵力（在册 + 后备）+ 可统兵（(统率+官职)×50）
   * + 同屏/后备 + 当前状态 + 主将中文名 + 战略指令五按钮（进攻/防守/运输/移动/扎营）。
   */
  _projectArmyInfo(...args) { return this.armyOrderCommands._projectArmyInfo(...args); }

  /**
   * 军团军令（战略层，模块 15：一级 4 项 出征（二级六项）/ 驻守 / 运输 / 扎营）：
   * - 出征→行军：进入右键选点（军团移动到该点驻守，复用 startMarch）；
   * - 出征→攻击/攻城/围城/劫掠：打开大地图进入目标点选（下一次点目标即下达 unit.order）；
   * - 出征→伏兵：就地隐蔽（场景内按树木容量藏兵，复用 _issueAmbush）；
   * - 驻守：军团名册切 hold（原地驻守、警戒圈接战）；
   * - 运输：打开军团面板「营地」页做营地运输调度；
   * - 扎营：营地选址（复用 enterCampSiteSelection）。
   * 造车/购马/造箭塔/征兵/训练骑兵已迁入营地面板政令页（CampBuildPanel）。
   */
  _issueArmyCommand(...args) { return this.armyOrderCommands._issueArmyCommand(...args); }

  // ─── 营地政令（模块 15 · M15-3：与营建面板同一面板的政令页） ──────────────

  /** 政令页是否可执行：营地已立 + 当前在 S02 营地场景 + 人在营地范围内（需在营地内整备）。 */
  _decreeAvailability(...args) { return this.decreeProduction._decreeAvailability(...args); }

  /** 政令价格表（资源缺口文案 + 成本说明共用；缺料按实际持有量算差多少）。 */
  _decreeCostText(...args) { return this.decreeProduction._decreeCostText(...args); }

  /** 政令资源缺口：返回 [{label, amount}]（amount = 还差多少）。 */
  _decreeMissing(...args) { return this.decreeProduction._decreeMissing(...args); }

  /**
   * 政令页快照（CampBuildPanel 数据源）：资源行 + 政令行 + 已拥有计数。
   * 行结构 { key, name, detail, buttonLabel, disabled, reason }。
   * 工坊器械（M15-7 本期不做）不列入政令行，扩展记录仅保留在规格文档。
   */
  getDecreeSnapshot(...args) { return this.decreeProduction.getDecreeSnapshot(...args); }

  /**
   * M15-6 政令行：购马具（军饷 150）+ 训练骑兵（1 步兵+1 马匹+1 马具+1 武器→1 骑兵）。
   * 训练队列按训练场计容量（每座默认 1 批 5 人），逐人完成；行内显示训练进度与剩余时间。
   */
  _decreeTrainingRows(...args) { return this.decreeProduction._decreeTrainingRows(...args); }

  /** 政令页按钮执行（CampBuildPanel.onDecreeAction）：预检在快照置灰 + 执行层兜底。 */
  executeDecreeAction(...args) { return this.decreeProduction.executeDecreeAction(...args); }

  // ─── M15-6：购马具 + 训练骑兵（政令） ─────────────────────────────────────

  /** 政令失败退还战略物资（ledger 加回；失败仅记录告警，不阻断错误提示）。 */
  _refundLedger(...args) { return this.decreeProduction._refundLedger(...args); }

  /** 马具购买：军饷 150 换 1 套马具入背包（扣款与入包分两步，入包失败退还军饷）。 */
  buyHarness(...args) { return this.decreeProduction.buyHarness(...args); }

  /** 训练队列（storyState.cavalryTraining.queue；跨场景/读档保留进度）。 */
  _cavalryTrainingQueue(...args) { return this.decreeProduction._cavalryTrainingQueue(...args); }

  _setCavalryTrainingQueue(...args) { return this.decreeProduction._setCavalryTrainingQueue(...args); }

  /** 可训练为骑兵的步兵候选：玩家军团存活近战实体（排除已在本队列预约的）。 */
  _trainingCandidates(...args) { return this.decreeProduction._trainingCandidates(...args); }

  /** 训练消耗的武器：背包中第一件武器类物品（subType weapon/bow 或 type weapon）。 */
  _trainingWeaponEntry(...args) { return this.decreeProduction._trainingWeaponEntry(...args); }

  /**
   * 训练骑兵（政令）：预检 ≥1 训练场/营地内/步兵/战马/马具/武器/队列空位 →
   * 原子扣减（马具+武器走 inventoryTransactions，战马实体移除）→ 入队列排队计时；
   * 逐人完成时把预约步兵改为 unitClass='cavalry' 并同步粮耗。
   */
  trainCavalry(...args) { return this.decreeProduction.trainCavalry(...args); }

  /**
   * 每帧推进训练队列（S02 协调器 update 调用；deltaTime 秒）：
   * 每座训练场一条训练道并行，道内逐人完成（队首计时）；无可用步兵时保留进度等待补员。
   */
  _updateCavalryTraining(...args) { return this.decreeProduction._updateCavalryTraining(...args); }

  /** 单个士兵训练完成：把预约步兵改为骑兵（unitClass='cavalry'）并同步后勤粮耗口径。 */
  _completeCavalryTraining(...args) { return this.decreeProduction._completeCavalryTraining(...args); }

  /**
   * 营地选址（2026-12-11，扎营双入口统一：令旗交互 s02.camp.select / 军团指令 camp）：
   * 选外形与尺寸 → 虚线半透明 ghost 跟随鼠标 → 左键钉住营心 → 面板「确认扎营」
   * → campArmy(选中点)。合法性由 CampFoundationFlow 校验：营缘近水源
   * （semanticRole water：村中水井/村南小溪，waterNearRadius 120px）且不入阻挡。
   */
  enterCampSiteSelection(...args) { return this.armyOrderCommands.enterCampSiteSelection(...args); }

  /** 选址面板「确认扎营」：世界落点 → 场景局部归一 → campArmy（契约同 army.camp 传参）。 */
  _confirmCampSite(...args) { return this.armyOrderCommands._confirmCampSite(...args); }

  /** 选址面板「取消」/关闭按钮：退出选址模式并收面板，不落任何事实。 */
  _cancelCampSite(...args) { return this.armyOrderCommands._cancelCampSite(...args); }

  /** 场景内可藏身物体（树木等）计数：扫当前场景切片对象（swayTree 树木）与树名实体。 */
  _countSceneTrees(...args) { return this.armyOrderCommands._countSceneTrees(...args); }

  /**
   * 伏兵（2026-12-10 用户裁定）：所有场景可用；容量按场景树木计数（1 棵树藏 10 人），
   * 容量内的就近兵力进入埋伏（隐藏、不被索敌，AOE/受击仍可伤害），超出容量的兵力
   * 保持可见（assault 接敌）。伏兵只是隐藏部分兵力——敌人探查到的兵力随之减少。
   */
  _issueAmbush(...args) { return this.armyOrderCommands._issueAmbush(...args); }

  /**
   * 造车（2026-12-10 运输车重做）：木材 60 + 铁料 10 → 军团质心旁生成运输车实体
   * （不进背包；可制造、可损毁）。材料原子扣减；生成失败全额退还。
   */
  _craftConvoy(...args) { return this.decreeProduction._craftConvoy(...args); }

  /**
   * 购马（2026-12-10 马匹来源）：军饷 600 买一匹战马，军团质心旁生成实体。
   * 马不进背包：闲置无骑手时按 140px 计入运输车牵引（1 匹 100%、2 匹 200%）。
   * 扣款走 story.s02.horse.buy 原子事务，结算未通过不生成（与征兵同式）。
   */
  buyHorse(...args) { return this.decreeProduction.buyHorse(...args); }

  /**
   * 缠斗：读取我方总兵力与当前战役敌方存活兵力，按 1.3 / 0.8 分界选姿态。
   * 敌方兵力取 BattlefieldRuntime 快照（factions.*.alive）；非战斗场景读不到时按「兵力相当」稳住。
   */
  _applySkirmishStance(...args) { return this.armyOrderCommands._applySkirmishStance(...args); }

  /** 缠斗复评（update 每帧调用；仅战斗中且指令仍生效时每 5 秒一次）。 */
  _tickSkirmish(...args) { return this.armyOrderCommands._tickSkirmish(...args); }

  /** 军团实体：squadMember.armyId = 军团 id 命中（一张名册：玩家士兵统一军团 id；存活过滤）。 */
  _armyEntities(...args) { return this.armyOrderCommands._armyEntities(...args); }

  /** 世界坐标 → 场景局部坐标（减去当前场景的块偏移）。 */
  _worldToSceneLocal(...args) { return this.armyOrderCommands._worldToSceneLocal(...args); }

  /** 军团质心（扎营落点；无实体时回退玩家位置）。 */
  _armyCentroid(...args) { return this.armyOrderCommands._armyCentroid(...args); }

  // ─── 军团征兵（战斗完成后可用，粮草10+铜钱1000征一人）──────

  /** 征兵入口（军团面板按钮）：战斗中拒绝；军团满员拒绝（不允许超上限）；资源不足提示；
   *  成功扣资源并生成 1 名信众入列。 */
  recruitSoldier(...args) { return this.decreeProduction.recruitSoldier(...args); }

  /**
   * 生成征兵实体：黄巾信众走友军管线（spawnCompanionMember），squadMember 挂军团 id
   * （companionRule.armyId；一张名册——入列前已由 recruitSoldier 校验统兵上限）。
   * 生成后立即 syncUnits（注册 + 入列不必等下一帧）。
   */
  _spawnRecruit(...args) { return this.decreeProduction._spawnRecruit(...args); }

  prepareDefenseSupplies(...args) { return this.decreeProduction.prepareDefenseSupplies(...args); }
  formArchersFromWarehouse(...args) { return this.decreeProduction.formArchersFromWarehouse(...args); }
  openCampDecreePanel(...args) { return this.decreeProduction.openCampDecreePanel(...args); }

  /** 军团 id（companionRule.armyId；场景未装配名册时为空串）。 */
  _playerArmyId() {
    return this.scene.playerArmyId || this.scene.companionSquadSystem?.getArmyId?.() || '';
  }

  /** 锅边/木箱交互推进（trg_s02_ritual_serve → s02.ritual.step）。 */
  ritualStep() {
    return this.ritual.step();
  }

  /** ⑨ 起事开战（100 兵单波整组入场，无补员）。 */
  startRevolt() {
    return this.battle.startRevolt();
  }

  /** ⑨ 收尾：县尉逃走。 */
  finishRevolt() {
    return this.battle.finishRevolt();
  }

  /** 围剿开战：总池 1000 / 同屏上限 2000 / 占位补员。 */
  startRaid(params = {}) {
    return this.battle.startRaid(params);
  }

  /** 围剿读档恢复（不重置兵力池）。 */
  resumeRaid() {
    return this.battle.resumeRaid();
  }

  /** 围剿失败收尾：停补员、清场。 */
  defeatRaid() {
    return this.battle.defeat();
  }

  /** 递告一段落：县尉入场（兵由 trg_s02_accusation_spawn 生成）。 */
  startAccusation() {
    this.scene._showScreenTip?.('县尉踹翻了大锅。四条罪状，一条条砸了下来。', { title: '县尉问罪' });
    return { ok: true };
  }

  /**
   * 加入线：一次招募 80 黄巾。
   *
   * 注意：本方法运行在 scenario.command 的状态锁内，**不能再等待** gateway 提交
   * state.transaction（同 stateId 嵌套会自等死锁）。事实由触发器
   * trg_s02_recruit_yellow 以兄弟步骤先行提交，这里只做副作用。
   */
  recruitYellow() {
    if (this._storyFact('s02RecruitDone') === true) return { ok: true, idempotent: true };
    const spawn = this.scene.context?.services?.placements?.spawn?.({ group: 'S02-army-yellow80', authoritative: true });
    // 入列的黄巾信众：挥拳 + 头顶「苍天已死、黄天当立」（与触发器的 spawnPlacements 竞态时按放置点前缀兜底）
    Promise.resolve(spawn)
      .then(result => {
        if (result?.ok !== true) return;
        const spawned = Array.isArray(result.entities) ? result.entities : [];
        const entities = spawned.length > 0
          ? spawned
          : (this.scene.entityStore?.all || []).filter(entity =>
            String(entity?.placementId || '').startsWith('S02-army-yellow80-'));
        celebrateRecruitedFollowers(this.scene, entities);
      })
      .catch(() => {});
    this._stewardProjectionTicks = Math.max(this._stewardProjectionTicks, 30);
    this.scene._showScreenTip?.('八十名黄巾信众当场入列。', { title: '招兵' });
    return { ok: true, recruited: 80 };
  }

  /**
   * 不加入线：一次招募兵员（入列受军团总兵力把关：可统兵 = (统率+官职)×50，
   * 同屏满员的部分编入后备）。事实由 trg_s02_recruit_guard 以兄弟步骤提交；
   * 本方法只回族编制与副作用。
   */
  recruitGuard() {
    if (this._storyFact('s02RecruitDone') === true) return { ok: true, idempotent: true };
    const stats = this.scene.playerEntity?.getComponent?.('stats');
    const command = Number(stats?.command ?? stats?.getStat?.('command')) || 0;
    const squad = this.scene.companionSquadSystem || null;
    const squadCap = Number(squad?.getCommandCap?.());
    const cap = Number.isFinite(squadCap) && squadCap > 0
      ? squadCap
      : resolveCommandCap({ command, rankValue: this._guardRankValue() });
    this.scene.context?.services?.placements?.spawn?.({ group: 'S02-army-guard', authoritative: true });
    this._stewardProjectionTicks = Math.max(this._stewardProjectionTicks, 30);
    this.scene._showScreenTip?.(`一次入列（可统兵 ${cap}，由统率与官职决定）。`, { title: '招兵' });
    return { ok: true, cap };
  }

  /** 主将大旗招兵：所有未招募信众一次性全部入列并全员挥拳喊口号（纯副作用，事务由触发器提交）。 */
  recruitAllFollowers() {
    return this.ritual.recruitAllFollowers();
  }

  /** 首招后募兵（消耗虔诚村民池；纯账本+实体操作，可由 UI 直接调用）。 */
  musterFollowers(payload = {}) {
    return this.ritual.musterWithDevout(payload);
  }

  /** 启动 6 秒招兵/募兵加载条（完成后再结算）。 */
  startBannerMusterChannel(options = {}) {
    return this.ritual.startMusterChannel(options);
  }

  getMusterPlan(enemyId, tier) {
    return this.ritual.getMusterPlan(enemyId, tier);
  }

  getMusterPool() {
    return this.ritual.musterPool();
  }

  getDevoutVillagerCount() {
    return this.ritual.devoutVillagerCount();
  }

  // ─── 背包入仓（2026-12-05 用户裁定：背包的钱/粮需入仓库才变为军粮/军饷）──────

  /**
   * 背包入仓（粮仓交互 trg_s02_camp_granary 在打开军营存粮面板前顺带执行）：
   * 个人钱包（stats.gold 铜钱）与物品栏粮食（resource.food）一次性转入军团账本
   * （currency.copper=军饷 / resource.food=军粮）。同单位不同钱包——个人随身
   * 与军团补给分账，入仓是军团军粮/军饷的来源补充方式。
   */
  depositToWarehouse() {
    const player = this.scene.playerEntity;
    const inventory = player?.getComponent?.('inventory');
    const stats = player?.getComponent?.('stats');
    if (!inventory?.addLedger) return { ok: false, code: 'inventoryMissing' };
    let copper = 0;
    let food = 0;
    // 个人钱包铜钱 → 军饷（全量入仓，tip 明报）
    const gold = Math.max(0, Math.floor(Number(stats?.gold) || 0));
    if (gold > 0 && stats) {
      stats.gold = 0;
      copper = gold;
      inventory.addLedger('currency.copper', gold);
    }
    // 物品栏粮食 → 军粮（多槽位合并转入）
    for (const stack of inventory.slots || []) {
      const quantity = Math.floor(Number(stack?.quantity) || 0);
      if (stack?.item?.id !== 'resource.food' || quantity <= 0) continue;
      if (inventory.removeItem('resource.food', quantity) !== false) {
        food += quantity;
      }
    }
    if (food > 0) inventory.addLedger('resource.food', food);
    if (copper > 0 || food > 0) {
      this.scene._showScreenTip?.(`入仓：军粮 +${food}，军饷 +${copper}。`, { title: '粮仓' });
    } else {
      this.scene._showScreenTip?.('背包没有可入仓的粮食或铜钱。', { title: '粮仓' });
    }
    this._stewardProjectionTicks = Math.max(this._stewardProjectionTicks, 30);
    this._projectStewardMilestones();
    return { ok: true, food, copper };
  }

  _story() {
    return this.scene.gameLoader?.blackboard?.get?.('storyState') || {};
  }

  _storyFact(key) {
    return this.scene.gameLoader?.blackboard?.get?.('storyState')?.[key];
  }

  /** 官职值：story.playerRank.value > ranks[rankId].value > 白身 0。 */
  _guardRankValue() {
    const loader = this.scene.gameLoader;
    const story = loader?.blackboard?.get?.('storyState') || {};
    const rank = story.playerRank;
    if (rank && Number.isFinite(Number(rank.value))) return Number(rank.value);
    const rankId = rank?.rankId || loader?.project?.companionRule?.initialRankId;
    return Number(loader?.getRegistry?.('ranks')?.get?.(rankId)?.value) || 0;
  }

  _submitFact(definitionId, payload = {}) {
    const gateway = this.scene.sceneRuntime?.commandGateway;
    const actorRef = this.scene.playerEntity?.id;
    if (!gateway || !actorRef) return { ok: false, code: 'commandGatewayUnavailable' };
    return gateway.execute({
      intentType: 'state.transaction',
      actorRef,
      operationId: `story:${definitionId}:s02flow:${++this._factSequence}`,
      payload: { definitionId, ...payload }
    });
  }

  // ─── 发展段 N0~N6（营地到手后的留守经营） ─────────────────────────────────

  /** 里程碑提交（幂等：storyState 已写或本帧已提交则跳过）。 */
  markSteward(definitionId) {
    const key = String(definitionId).split('.').pop();
    const flags = { store: 's02StewardStore', craft: 's02StewardCraft', muster: 's02StewardMuster', supply: 's02StewardSupply' };
    const flag = flags[key];
    if (!flag) return;
    if (this._storyFact(flag) === true || this._stewardPending.has(flag)) return;
    this._stewardPending.add(flag);
    this._submitFact(definitionId);
  }

  /** 即刻启程：营门交互直接跳过经营（0 日），写 N5 急报事实。 */
  departNow() {
    const handover = this._storyFact('s02CampHandover');
    if (handover !== 'joined' && handover !== 'independent') {
      return { ok: false, code: 'campNotHandedOver' };
    }
    if (this._storyFact('s02StewardshipReady') === true) return { ok: true, idempotent: true };
    const transform = this.scene.playerEntity?.getComponent?.('transform');
    if (!transform) return { ok: false, code: 'playerUnavailable' };
    // 营门统一口径（2026-12-23）：蓝图不再摆放内圈 camp-gate，营门只由环上门位边生成；
    // 位置直接取栅栏环主门中点（与启程交互区 S02-zone-camp-depart 偏移锚点同源）。
    const gate = this.campFoundation?.getPrimaryGateWorldPosition?.() || null;
    if (!gate) {
      this.scene._showScreenTip?.('栅栏营门尚未立起，暂时无法从营门启程。', { title: '即刻启程' });
      return { ok: false, code: 'gateNotBuilt' };
    }
    const dx = Number(transform.position?.x) - gate.x;
    const dy = Number(transform.position?.y) - gate.y;
    if (dx * dx + dy * dy > 130 * 130) return { ok: false, code: 'notNearGate' };
    this._stewardshipReadyPending = true;
    Promise.resolve(this._submitFact('story.s02.stewardship.ready'))
      .then(result => { if (result?.ok === false) this._stewardshipReadyPending = false; })
      .catch(() => { this._stewardshipReadyPending = false; });
    this.scene._showScreenTip?.('你放下营中事务，命亲卫整队——即刻南下。', { title: '即刻启程' });
    return { ok: true };
  }

  /**
   * 营地交接后只补算一次经营里程碑（建筑完工/招兵/入仓事件会另行触发同一方法）。
   * 「四项达两项」的门槛已回到任务数据（state.condition），这里只负责把世界态投影成事实。
   */
  _projectStewardOnce() {
    if (this._stewardProjected || this.scene.currentSceneId !== 'S02') return;
    if (this._storyFact('s02CampHandover') !== 'joined'
      && this._storyFact('s02CampHandover') !== 'independent') return;
    this._stewardProjected = true;
    this._projectStewardMilestones();
  }

  /** 世界态 → 经营里程碑事实（muster 兵员 / supply 备粮）；重复提交由 markSteward 去重。 */
  _projectStewardMilestones() {
    const handover = this._storyFact('s02CampHandover');
    if (handover !== 'joined' && handover !== 'independent') return;
    if (this._storyFact('s02StewardshipReady') === true || this._stewardshipReadyPending) return;
    // 围剿失败：营地残破，跳过 N1~N4，只留急报与应召
    if (this._storyFact('s02RaidFailed') === true) {
      if (!this._departNotified) {
        this._departNotified = true;
        this._stewardshipReadyPending = true;
        Promise.resolve(this._submitFact('story.s02.stewardship.ready'))
          .then(result => { if (result?.ok === false) this._stewardshipReadyPending = false; })
          .catch(() => { this._stewardshipReadyPending = false; });
        this.scene._showScreenTip?.('营地残破，仓廪一空。信使来报：广宗告急，即刻南下。', { title: '急报' });
      }
      return;
    }
    const units = [...(this.scene.armyCommandFlow?.system?.units?.values?.() || [])];
    const guards = units.filter(unit => {
      const entity = unit?.entity;
      if (!entity || entity.isDead === true) return false;
      return String(entity.faction || entity.factionId || '') === 'player';
    }).length;
    if (guards >= 5) this.markSteward('story.s02.steward.muster');
    const camp = this.scene.foodLedgerSystem?.getCamp?.('camp.s02.field');
    if ((Number(camp?.stock?.food) || 0) >= 15) this.markSteward('story.s02.steward.supply');
  }

  /** 主角昏倒：置位倒地状态（对话锁输入之外的长效操作禁用）并开启剧情保护（敌人停止索敌）。 */
  faint() {
    const scene = this.scene;
    scene.playerDowned = true;
    const player = scene.playerEntity;
    if (player) player.plotDowned = true;
    const movement = player?.getComponent?.('movement');
    if (movement) movement.velocity = { x: 0, y: 0 };
    // 离散动作接线：平躺待搬运（循环剪辑保持，苏醒时切回）
    player?.getComponent?.('sprite')?.playAnimation?.('stretcher');
    return { ok: true };
  }

  /**
   * 开始救援搬运：注册倒地主角为搬运目标，开放军团指挥玩法。
   * @param {{regionId?: string, goalX?: number, goalY?: number}} params
   */
  beginArmyRescue({ regionId = null, goalX = null, goalY = null } = {}) {
    const scene = this.scene;
    const player = scene.playerEntity;
    if (!player) return { ok: false, code: 'playerUnavailable' };
    if (this._active) return { ok: true, idempotent: true };
    const system = scene.armyCommandFlow?.system;
    if (!system) return { ok: false, code: 'armyCommandUnavailable' };
    this._active = true;
    this._regionId = regionId || null;
    scene.playerDowned = true;
    if (player) player.plotDowned = true;
    const movement = player.getComponent?.('movement');
    if (movement) movement.velocity = { x: 0, y: 0 };
    // goal 是场景本地坐标（触发器数据），必须先投影到世界坐标再交给搬运逻辑，
    // 否则 _updateRescueMission 会以本地坐标对比世界坐标，拖动方向与距离全错。
    let goal = null;
    if (Number.isFinite(Number(goalX)) && Number.isFinite(Number(goalY))) {
      const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
      goal = { x: Number(goalX) + (offset.x || 0), y: Number(goalY) + (offset.y || 0) };
    }
    system.setRescueTarget(player, { goal, regionId: this._regionId });
    system.onRescueComplete = payload => this._handleRescueComplete(payload);
    system.onRescueInterrupt = payload => this._handleRescueInterrupt(payload);
    // 担架载具：挂载=伤员登上担架接管移动（玩家驾驶组合体）；解散=伤员重新倒地等待再挂载
    system.onCarryStart = () => this._handleCarryStart();
    system.onCarryEnd = () => this._handleCarryEnd();
    scene._showScreenTip?.(
      '指挥信众走近伤员周围的触发框，两人将自动抬起担架；随后由你亲自驾驶担架返回营地。',
      { title: '军团指挥' }
    );
    return { ok: true, regionId: this._regionId, goal };
  }

  /** 担架挂载：两名士兵成为「载具」，伤员恢复移动输入亲自驾驶组合体。 */
  _handleCarryStart() {
    const scene = this.scene;
    scene.playerDowned = false;
    const player = scene.playerEntity;
    if (player) player.plotDowned = false;
    scene._showScreenTip?.('担架已就位：用 WASD 抬着伤员返回营地。', { title: '担架载具' });
  }

  /** 担架解散（遇敌/担架兵折损）：伤员重新倒地，等待士兵重新走近触发框。 */
  _handleCarryEnd() {
    const scene = this.scene;
    scene.playerDowned = true;
    const player = scene.playerEntity;
    if (player) {
      player.plotDowned = true;
      const movement = player.getComponent?.('movement');
      if (movement && movement.velocity) movement.velocity = { x: 0, y: 0 };
    }
  }

  /** 苏醒：解除倒地状态（含剧情保护）并清理搬运任务（剧情链由触发器数据继续）。 */
  awakenFromRescue() {
    const scene = this.scene;
    scene.playerDowned = false;
    if (scene.playerEntity) {
      scene.playerEntity.plotDowned = false;
      // 清半坐硬状态（_posture='sit' 由 _tickProtagonistHalfSit 置位）：
      // 映射器逐帧对账会把主角钉回坐姿，苏醒起立必须先清
      scene.playerEntity._posture = '';
      scene.playerEntity._postureStandFrom = '';
      // 离散动作接线：苏醒起立（释放 stretcher 循环 hold）。force 必须——躺卧期间
      // 移动系统每帧写 currentAnimation='idle'，非 force 请求会被去重守卫吞掉
      scene.playerEntity.getComponent?.('sprite')?.playAnimation?.('idle', true);
    }
    // 苏醒：清躺卧/半坐标志
    this._protagonistLying = false;
    this._protagonistHalfSat = false;
    this.generalRoster?._standEntityUp?.(scene.playerEntity);
    scene.armyCommandFlow?.system?.clearRescueTarget?.();
    this._active = false;
    // 开场赠礼（2026-12-01 用户裁定）：张角当面送主角红瓶×10 + 蓝瓶×10
    this._grantOpeningGift();
    return { ok: true };
  }

  /**
   * 苏醒开场赠礼（2026-12-01 用户裁定）：红瓶×10 + 蓝瓶×10 直发主角背包。
   * 直发原因：附身期间 canonical 事务的 inventory 取 playerEntity（张角），
   * 走数据事务会错投附身体；幂等 = storyState.s02OpeningGift 事实
   * （story.s02.opening.gift，先入包后记账，随存档走）。
   */
  _grantOpeningGift() {
    const scene = this.scene;
    const protagonist = this._possession?.protagonist || scene.playerEntity;
    if (!protagonist) return { ok: false, code: 'playerUnavailable' };
    if (scene.gameLoader?.blackboard?.get?.('storyState')?.s02OpeningGift === true) {
      return { ok: true, idempotent: true };
    }
    const inventory = protagonist.getComponent?.('inventory');
    const registry = scene.gameLoader?.getRegistry?.('items');
    const entries = [
      { id: 'consumable.red_potion', quantity: 10 },
      { id: 'consumable.blue_potion', quantity: 10 }
    ]
      .map(entry => ({ item: registry?.get?.(entry.id), quantity: entry.quantity }))
      .filter(entry => entry.item);
    if (!inventory || entries.length < 2) {
      console.warn('[S02ArmyRescueFlow] 开场赠礼失败：主角背包或物品定义缺失', {
        inventory: Boolean(inventory),
        defined: entries.length
      });
      return { ok: false, code: 'openingGiftUnavailable' };
    }
    const result = scene.inventoryTransactions?.commit?.({
      type: 'batchAdd',
      inventory,
      entries,
      allowPartial: false,
      operationId: `story:s02:opening-gift:${++this._openingGiftSeq}`
    });
    if (!result?.ok) {
      console.warn('[S02ArmyRescueFlow] 开场赠礼入包失败', result);
      return { ok: false, code: result?.code || 'openingGiftCommitFailed' };
    }
    Promise.resolve(this._submitFact('story.s02.opening.gift')).catch(() => {});
    scene._showScreenTip?.('张角把两只药囊塞进行囊：红瓶 ×10（回复生命）、蓝瓶 ×10（回复法力）。', { title: '张角的赠礼' });
    return { ok: true };
  }

  /**
   * 受伤 debuff（M3.6）：按 storyState.s02Wounded 档位修正主角生存属性。
   * 分档：severe（HP 上限 ×0.75、移速 ×0.85）→ light（HP 上限 ×0.9）→ treated（无）。
   * 只削生存不削输出——行军段遭遇战难度由「军团护航 + 逐档恢复」消化（M4 赠药/包扎节点）。
   * 幂等：首次应用快照基准值到实体 _woundBaseStats，重入先还原再按档重乘；
   * 档位是 storyState 事实（自动入档），读档后由 trg_s02_wound_restore 重放本方法。
   */
  applyWoundModifiers() {
    const scene = this.scene;
    const player = scene.playerEntity;
    if (!player) return { ok: false, code: 'playerUnavailable' };
    const tier = scene.gameLoader?.blackboard?.get?.('storyState')?.s02Wounded;
    const def = S02_WOUND_TIERS[tier];
    if (!def) return { ok: true, idempotent: true, tier: tier || null };
    const stats = player.getComponent?.('stats');
    if (!stats) return { ok: false, code: 'statsUnavailable' };
    if (!player._woundBaseStats) {
      player._woundBaseStats = { maxHp: stats.maxHp, speed: stats.speed };
    }
    const base = player._woundBaseStats;
    stats.maxHp = Math.max(1, Math.round(base.maxHp * def.maxHpMul));
    stats.speed = Math.round(base.speed * def.speedMul);
    if (Number.isFinite(stats.hp) && stats.hp > stats.maxHp) stats.hp = stats.maxHp;
    this._woundTier = tier;
    const position = player.getComponent?.('transform')?.position;
    scene.floatingTextManager?.add?.({
      x: position?.x || 0,
      y: (position?.y || 0) - 60,
      text: `【${def.label}】`,
      fontSize: 14,
      duration: 2600,
      velocity: { x: 0, y: -18 },
      fadeStart: 1600
    });
    return { ok: true, tier, maxHp: stats.maxHp, speed: stats.speed };
  }

  /** 伤势痊愈（story.s09.treatment / M4 包扎节点复用）：还原基准属性并清除快照。 */
  treatWound() {
    const scene = this.scene;
    const player = scene.playerEntity;
    const base = player?._woundBaseStats;
    if (player && base) {
      const stats = player.getComponent?.('stats');
      if (stats) {
        stats.maxHp = base.maxHp;
        stats.speed = base.speed;
      }
      player._woundBaseStats = null;
      const position = player.getComponent?.('transform')?.position;
      scene.floatingTextManager?.add?.({
        x: position?.x || 0,
        y: (position?.y || 0) - 60,
        text: '【伤势痊愈】',
        fontSize: 14,
        duration: 2600,
        velocity: { x: 0, y: -18 },
        fadeStart: 1600
      });
    }
    this._woundTier = null;
    return { ok: true };
  }

  /** 搬运完成：触发 enterRegion 剧情事件（苏醒触发区由触发器数据接手）。 */
  _handleRescueComplete(payload = {}) {
    const scene = this.scene;
    this._active = false;
    const regionId = payload.regionId || this._regionId;
    scene._showScreenTip?.('士兵们把伤者抬回了营地。', { title: '救援' });
    if (!regionId) return;
    scene.gameLoader?.triggerSystem?.fire?.('enterRegion', { regionId });
  }

  /** 搬运中断（遇敌）：放下伤员迎战，士兵走近伤员触发框后自动重新挂载（§担架载具）。 */
  _handleRescueInterrupt() {
    this.scene._showScreenTip?.(
      '遭遇敌人！担架解散，士兵放下伤员迎战；战斗结束后走近伤员即可重新抬起担架。',
      { title: '搬运中断' }
    );
  }

  /**
   * 军团剧情行军（army.march）：沿路径点行军入画，到点停。
   * 路线来源二选一：显式 waypoints（场景局部坐标，一次性剧情覆盖）优先；
   * 否则按 routeId 查场景剧情路径库（scene._scenePathMap，场景 JSON 顶层 paths，
   * 已投影世界坐标）。抵达终点后 fire armyMarchArrived 剧情事件（prologue 等
   * 后续链由触发器数据接管）。
   * @param {{armyId?: string, routeId?: string, waypoints?: Array<{x:number,y:number}>}} params
   */
  marchArmy(...args) { return this.armyOrderCommands.marchArmy(...args); }

  // ─── M3 扎营 + 操控张角（possession） ─────────────────────────────────────

  /** 扎营作业进行中（幂等防重入）。 */
  _campActive = false;
  /** possession 激活状态（{protagonist, zhangjiao}；null=未附身）。 */
  _possession = null;

  /**
   * 剧情军团定向补注册（幂等）：syncUnits 只登记玩家军（owner!=='player' 的编制被跳过），
   * 张角麾下编制（荒村黄巾八十 army.s02.yellow80）要随军扎营/围剿时按 armyId 定向登记，
   * 与 marchArmy 对信众队的处理同源。spawn 全程同步，实体已在 entityStore 即可调用。
   */
  _registerStoryArmy(armyId) {
    const system = this.scene.armyCommandFlow?.system;
    if (!system?.registerUnit || !armyId) return 0;
    let registered = 0;
    for (const entity of this.scene.entityStore?.all || []) {
      const member = entity?.getComponent?.('squadMember');
      if (member?.armyId !== armyId) continue;
      if (system.registerUnit(entity, member)) registered += 1;
    }
    return registered;
  }

  /**
   * 张角军团解散并入玩家军团（2026-12-03 用户裁定，两分支均生效）：围剿结束后，
   * 剩余黄巾众（army.s02.yellow80 等剧情军）armyId 改写为玩家军团 id 并注册指挥，
   * 原军团名册清空即解散。幂等：非该军成员零操作；读档后实体按 placement 重建
   * （armyId 回到剧情军），resumeRaid/update 沿 story.s02RaidRepeled 事实重放本方法。
   * @returns {number} 并入人数
   */
  absorbStoryArmy(armyId) {
    const scene = this.scene;
    const legionId = this._playerArmyId();
    const system = scene.armyCommandFlow?.system;
    if (!armyId || !legionId || armyId === legionId || !system?.registerUnit) return 0;
    let absorbed = 0;
    for (const entity of scene.entityStore?.all || []) {
      const member = entity?.getComponent?.('squadMember');
      if (member?.armyId !== armyId) continue;
      if (entity.isDead === true || entity.isDying === true) continue;
      member.armyId = legionId;
      system.registerUnit(entity, member);
      absorbed += 1;
    }
    if (absorbed > 0) scene.armyCommandFlow?.syncUnits?.();
    return absorbed;
  }

  /**
   * 军团扎营（army.camp）：全军切原地防守 → 环绕营地倒计时施工 →
   * 完成后 fire armyCampLaid 剧情事件（装饰生成/事实提交/围剿预警由触发器数据接管）。
   * @param {{x?: number, y?: number}} [params] - 营地坐标（场景局部，缺省玩家脚下）
   */
  campArmy(...args) { return this.armyOrderCommands.campArmy(...args); }

  /**
   * 张角举事：破旧村落升级为扎营军营（scenario.command: s02.uprising）。
   *
   * 幂等：粮草营地容器升级为 2 级 + 铁匠铺/军械工坊播种「已完工」结构——
   * 建造系统 structures 是 productionSystem.getStationRecipes 解析工位的唯一依据，
   * 播种后 station.forge.anvil / station.workshop.carpenter 可直接出配方。
   * 军营建筑实体（铁匠铺/工坊/征召处/粮仓/兵营/营栅/营门）由任务步骤
   * spawnPlacements(S02-camp-buildings) 生成，避免建筑外观与工位数据双写。
   */
  /** 当前营建面板所绑定的营地 id（S10 固定工位面板 → camp.s10.creek；否则 S02 主营地）。 */
  _activeCampPanelCampId() {
    if (this._isS10CampPanelScene()) return 'camp.s10.creek';
    return this.campFoundation?.campId || 'camp.s02.field';
  }

  /** 营建面板快照附加：同一 camp.stock 粮草/木/铁余量与一行外勤采掘只读摘要（M3 §4.2 / §7.3）。 */
  _getCampBuildPanelSnapshot() {
    const base = this.campFoundation.getPanelSnapshot();
    if (!base || typeof base !== 'object') return base;
    const campId = this._activeCampPanelCampId?.() || this.campFoundation.campId || null;
    const stock = this.scene.foodLedgerSystem?.getCamp?.(campId)?.stock || null;
    const porterSnap = this.campFoundation.getCampVeinWorkSnapshot?.(campId) || null;
    const intOf = v => Math.max(0, Math.floor(Number(v) || 0));
    return {
      ...base,
      stockSummary: stock ? { food: intOf(stock.food), wood: intOf(stock.wood), iron: intOf(stock.iron) } : null,
      porterSummary: porterSnap ? { summaryText: porterSnap.summaryText, unlocked: porterSnap.unlocked } : null
    };
  }

  _nextVeinPorterOpId(campId) {
    this._veinPorterOpSeq = (Number(this._veinPorterOpSeq) || 0) + 1;
    return `vein-porter:${campId}:${this._veinPorterOpSeq}`;
  }

  /** 跨场景营地管理快照（军团面板「营地」页）：所有玩家营地等级/缺口/升级状态。 */
  getCampManagementSnapshot() {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    const foundation = this.campFoundation;
    if (!ledger?.listCamps || !foundation) return { camps: [] };
    const campNames = { 'camp.s02.field': '荒村营地', 'camp.s10.creek': '溪畔营地' };
    const currentSceneId = scene.currentSceneId || null;
    const camps = [];
    for (const camp of ledger.listCamps({ ownerFactionId: 'player' })) {
      if (!camp?.campId) continue;
      const snapshot = foundation.getCampUpgradeSnapshot({ campId: camp.campId });
      if (!snapshot) continue;
      const levelBlueprint = foundation.getCampBlueprint(snapshot.level);
      camps.push({
        ...snapshot,
        campId: camp.campId,
        name: campNames[camp.campId] || camp.campId,
        current: Boolean(camp.sceneId && currentSceneId && camp.sceneId === currentSceneId),
        blueprintName: levelBlueprint?.name || `L${snapshot.level}`
      });
    }
    camps.sort((a, b) => (Number(b.current) - Number(a.current)) || a.campId.localeCompare(b.campId));
    // M4：己方非围城城池采购候选（附带实时库存与单价供 UI 显示，围城中城池排除）
    const cityAdmin = scene.cityAdministrationService || null;
    const playerFactionId = String(cityAdmin?.config?.market?.playerFactionId || 'yellow_turban');
    const prices = cityAdmin?.config?.market?.prices || { food: 3, wood: 4, iron: 10 };
    const purchaseCities = [];
    if (cityAdmin?.listCities) {
      for (const city of cityAdmin.listCities({ factionId: playerFactionId }) || []) {
        if (!city?.id || city.status === 'UNDER_SIEGE') continue;
        purchaseCities.push({
          cityId: city.id,
          name: city.name || city.id,
          stock: {
            food: Math.max(0, Math.floor(Number(city.resources?.food) || 0)),
            wood: Math.max(0, Math.floor(Number(city.resources?.wood) || 0)),
            iron: Math.max(0, Math.floor(Number(city.resources?.iron) || 0))
          },
          prices
        });
      }
    }
    const targetCampId = (camps.find(item => item.current) || camps[0])?.campId || foundation.campId || null;
    const surveyFlow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
    const survey = surveyFlow?.getCampSurveyUiSnapshot?.(targetCampId) || null;
    const veinWork = foundation.getCampVeinWorkSnapshot?.(targetCampId) || null;
    if (veinWork) veinWork.campId = targetCampId;
    return { camps, purchaseCities, survey, veinWork };
  }

  /** 军团面板「营地」页动作：升级 / 一键调度（多源调货）/ 单趟 / 自动运输 / 紧急调粮 / 城池采购（跨场景按 campId 操作）。 */
  executeCampManagementAction(action, payload = {}) {
    const scene = this.scene;
    const foundation = this.campFoundation;
    const campId = payload?.campId || foundation?.campId || 'camp.s02.field';
    // 勘探经济 M2：初勘补勘 / 远勘派遣 / 取消远勘（自带流程内提示，标 tipShown 防重复弹错）
    const surveyFlow = scene.resourceSurveyFlow || scene._getResourceSurveyFlow?.() || null;
    if (action === 'initialProspect' || action === 'toggleSurveyDispatchMode' || action === 'startSurvey' || action === 'cancelSurvey' || action === 'viewProspectedSites') {
      let out = { ok: false, code: 'surveyUnavailable', tipShown: true };
      if (action === 'initialProspect' && surveyFlow) {
        out = surveyFlow.commitCampInitialProspect(campId, {});
      } else if (action === 'toggleSurveyDispatchMode' && surveyFlow) {
        out = surveyFlow.toggleSurveyDispatchMode();
      } else if (action === 'startSurvey' && surveyFlow) {
        const personal = payload.personal === true;
        const unitId = payload.unitId || surveyFlow.resolveSelectedArmyId?.() || surveyFlow.resolvePlayerArmyId?.() || null;
        out = surveyFlow.enterSceneSurveyPickMode({ unitId: personal ? null : unitId, personal: personal || !unitId });
      } else if (action === 'cancelSurvey' && surveyFlow) {
        out = surveyFlow.service?.cancelSurvey?.(String(payload.surveyId || '')) || { ok: false, code: 'surveyUnavailable' };
      } else if (action === 'viewProspectedSites') {
        const panel = scene.worldMapPanel;
        const markers = surveyFlow?.getResourceMapMarkers?.() || [];
        if (panel?.open) {
          // 优先镜头定位到第一处未采空的野外矿脉（没有则产业情报点或普通打开），保证点开即见标记
          const focus = markers.find(m => m.mode === 'direct' && !m.depleted) || markers[0] || null;
          if (focus && typeof panel.openAtWorld === 'function') {
            panel.openAtWorld(focus.x, focus.y);
          } else {
            panel.open();
          }
          const hint = markers.length > 0
            ? `大地图已标出 ${markers.length} 处已探明矿脉/产业情报（圆形或方框图标）`
            : '尚未探明矿脉，可在营地页勘察周边或派队远勘';
          scene._showScreenTip?.(hint, { title: '已探明矿点' });
          out = { ok: true, opened: true, markers: markers.length };
        } else {
          out = { ok: false, code: 'worldMapUnavailable', codeMessage: '大地图当前不可用，已探明矿图标会在世界加载后显示' };
        }
      }
      return Promise.resolve({ ...out, tipShown: true });
    }
    if (!foundation) return Promise.resolve({ ok: false, code: 'campFoundationUnavailable' });
    let result;
    if (action === 'upgrade') result = foundation.requestCampUpgrade({ campId });
    else if (action === 'dispatch') result = foundation.requestCampUpgradeTransport({ campId });
    else if (action === 'manual') {
      result = foundation.requestCampManualTransportForUpgrade({
        campId,
        sourceCampId: payload.sourceCampId ?? null,
        sourceCityId: payload.sourceCityId ?? null,
        sourceKind: payload.sourceKind ?? null
      });
    } else if (action === 'autoRoute') {
      result = foundation.setupCampUpgradeAutoRoute({
        campId,
        sourceCampId: payload.sourceCampId ?? null,
        sourceCityId: payload.sourceCityId ?? null,
        sourceKind: payload.sourceKind ?? null
      });
    } else if (action === 'emergency') {
      result = foundation.requestCampUpgradeEmergencyRemote({ campId, armyId: payload.armyId ?? null, resource: payload.resource || 'food' });
    } else if (action === 'purchase') {
      result = foundation.requestCityPurchaseForCamp({
        cityId: payload.cityId,
        targetCampId: payload.targetCampId || campId,
        resourceKey: payload.resourceKey || 'iron',
        quantity: payload.quantity ?? 10,
        operationId: payload.operationId ?? null
      });
    } else if (action === 'cityTransport') {
      result = foundation.requestCityToCampTransport({
        cityId: payload.cityId || payload.sourceCityId,
        targetCampId: payload.targetCampId || campId,
        items: payload.items || payload.entries
      });
    } else if (action === 'veinPorterAdd' || action === 'veinPorterRemove' || action === 'veinPorterRecallAll' || action === 'veinPorterAdjust') {
      const delta = action === 'veinPorterAdd' ? 1 : (action === 'veinPorterRemove' ? -1 : (payload.delta ?? 0));
      result = foundation.adjustCampVeinPorter({
        campId,
        placementId: payload.placementId || null,
        delta,
        clearAll: action === 'veinPorterRecallAll' || payload.clearAll === true,
        operationId: payload.operationId || this._nextVeinPorterOpId(campId)
      });
    } else return Promise.resolve({ ok: false, code: 'unknownCampAction' });
    return Promise.resolve(result).then(outcome => {
      if (outcome?.ok === false && outcome.tipShown !== true) {
        const messages = {
          campUpgradeResourcesMissing: '营地仓库资源不足，可使用「单趟」「一键调度」或「从城池采购」。',
          campUpgradeRequirementUnmet: '营地升级前置条件未满足。',
          maxCampLevel: '营地已达最高等级。',
          campUpgradeBusy: '营地升级处理中，请稍候。',
          noTransportSource: '本方其他营地与己方城池暂无本次缺口资源。',
          noTransportSourceStock: '货源没有本次升级缺口资源。'
        };
        scene._showScreenTip?.(
          outcome.hint || outcome.codeMessage || messages[outcome.code] || `营地操作未完成：${outcome.code || '未知原因'}`,
          { title: '营地' }
        );
      }
      return outcome;
    });
  }

  /** 军团面板「军功」页数据：余额 + 个人无限货架 + 军队营地批次限量 + 兑换 + 可上交战旗。 */
  getMilitaryMeritSnapshot() {
    const scene = this.scene;
    const system = scene.militaryMeritSystem || null;
    if (!system) return null;
    const campId = this.campFoundation?.campId || scene.campFoundation?.campId || 'camp.s02.field';
    const campLevel = Math.max(1, Math.floor(Number(scene.foodLedgerSystem?.getCamp?.(campId)?.level) || 1));
    const view = system.getShopView({ campId, campLevel });
    const inventory = scene.playerEntity?.getComponent?.('inventory') || null;
    const slots = Array.isArray(inventory?.slots) ? inventory.slots : [];
    const trophies = [];
    for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
      const item = slots[slotIndex]?.item || null;
      if (!item) continue;
      const isTrophy = String(item.definitionId || item.id || '') === 'item.main_banner_trophy'
        || item.militaryMerit === true
        || (Array.isArray(item.tags) && item.tags.includes('militaryMerit'));
      if (!isTrophy) continue;
      const tier = resolveTrophyTier({ tier: item.bannerTier, customName: item.customName || item.name });
      trophies.push({
        slotIndex,
        name: item.customName || item.name || '主将大旗',
        tier,
        merit: Math.max(0, Math.floor(Number(system.config.trophyTurnIn?.[tier]) || 0)),
        sellPrice: Math.max(0, Math.floor(Number(system.config.trophySell?.[tier]) || 0))
      });
    }
    return { ...view, campId, campLevel, trophies };
  }

  /** 军团面板「军功」页动作：购买（个人/军需）/ 兑换铜钱军饷 / 战旗上交。 */
  executeMilitaryMeritAction(action, payload = {}) {
    const scene = this.scene;
    const execute = scene.executeMilitaryMeritCommand;
    if (typeof execute !== 'function') return Promise.resolve({ ok: false, code: 'meritCommandUnavailable' });
    let request;
    if (action === 'buyPersonal' || action === 'buyPersonalMax' || action === 'buyArmy') {
      const campId = payload.campId ?? this.campFoundation?.campId ?? 'camp.s02.field';
      request = execute('merit.purchase', {
        entryId: payload.entryId,
        source: payload.source,
        quantity: 1,
        buyMax: action === 'buyPersonalMax' || payload.buyMax === true,
        campId
      });
    } else if (action === 'exchange') {
      request = execute('merit.exchange', {
        target: payload.target || 'copper',
        merit: Math.max(1, Math.floor(Number(payload.merit) || 10))
      });
    } else if (action === 'turnInTrophy') {
      request = execute('merit.turnInTrophy', { slotIndex: payload.slotIndex });
    } else if (action === 'sellTrophy') {
      request = execute('merit.sellTrophy', { slotIndex: payload.slotIndex });
    } else {
      return Promise.resolve({ ok: false, code: 'unknownMeritAction' });
    }
    return Promise.resolve(request).then(result => {
      if (result?.ok === false) {
        const messages = {
          insufficientMerit: '军功不足，无法购买或兑换。',
          campLevelLocked: '营地等级不足，尚未解锁该军备。',
          batchLimitExceeded: '该军备本批次已售罄，等待下一批次补充。',
          inventoryFull: '背包已满，无法领取军功商品。',
          trophyNotFound: '背包中没有可上交或出售的主将大旗。',
          legionFull: '军团已满员，无法兑换兵源。',
          horseGrantUnavailable: '当前场景无法发放战马。',
          horseSpawnFailed: '战马未能生成，购买未扣军功。',
          exchangeNotAllowed: '军功仅可单向兑换铜钱/军饷，不可反向兑换。',
          exchangeDailyCapReached: result.message || '今日军功兑换已达上限或超出剩余日额度。',
          grantDefinitionMissing: '商品物品定义缺失，购买未扣军功。'
        };
        scene._showScreenTip?.(messages[result.code] || result.message || `军功操作未完成：${result.code || '未知原因'}`, { title: '军功' });
        return result;
      }
      if (action === 'turnInTrophy' && result?.ok === true) {
        scene._showScreenTip?.(`献旗赏功：军功 +${result.merit || 0}（当前军功 ${result.balance ?? '?'}）。`, { title: '军功' });
      } else if (action === 'sellTrophy' && result?.ok === true) {
        scene._showScreenTip?.(`出售战旗：铜钱 +${result.copper || 0}。`, { title: '军功' });
      } else if (action === 'exchange' && result?.ok === true) {
        const label = result.target === 'armyPay' ? '军饷' : '铜钱';
        scene._showScreenTip?.(`军功 -${result.merit || 0}，兑换${label} +${result.gained || 0}。`, { title: '军功' });
      } else if (result?.ok === true) {
        scene._showScreenTip?.(`军功购买成功：${result.entry?.name || result.entryId} ×${result.quantity || 1}（军功 -${result.cost || 0}）。`, { title: '军功' });
      }
      return result;
    });
  }

  upgradeCamp() {
    const scene = this.scene;
    const campId = this._campSupplyCampId || 'camp.s02.field';
    // 粮草营地升级为 2 级（幂等）：登记编排归 CampFoundationFlow（M1 泛化）；
    // 缺省营心兜底沿旧值（举事升级可先于扎营发生）——局部 (560,400) 按块偏移转世界坐标，
    // 与粮账 camp.position 世界系同口径（registerFieldCamp 同步写粮账营地标）。
    if (!this._campSupplyPosition) {
      const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
      this._campSupplyPosition = { x: 560 + (offset.x || 0), y: 400 + (offset.y || 0) };
    }
    this.campFoundation.registerFieldCamp(this._campSupplyPosition, { level: 2 });
    const construction = scene.constructionSystem;
    const seeded = construction?.seedStructures?.([
      { siteId: 'site.s02.forge', definitionId: 'construction.forge' },
      { siteId: 'site.s02.workshop', definitionId: 'construction.workshop' }
    ]) || { structures: [], skipped: [] };
    scene.syncCampContainers?.();
    scene.syncWarLogisticsState?.();
    return { ok: true, campId, structures: seeded.structures, skipped: seeded.skipped };
  }

  /** 打开军团团队框（征召处交互：查看部队/下达五档命令统一入口）。 */
  openArmyOrders() {
    const scene = this.scene;
    const flow = scene.armyCommandFlow;
    if (!flow?.system) {
      scene._showScreenTip?.('军团尚未成军。', { title: '征召处' });
      return { ok: false, code: 'armyCommandUnavailable' };
    }
    if (!flow.system.hasAliveUnits?.()) {
      scene._showScreenTip?.('营中暂无可用兵马。', { title: '征召处' });
      return { ok: false, code: 'noUnits' };
    }
    // 新口径：亲卫队团队框有成员自动显示；被手动收起时从这里拉起
    if (scene.companionSquadFlow?.hud?.visible !== true) scene.companionSquadFlow?.toggleHud?.();
    return { ok: true };
  }

  /**
   * 营地落成 → 军营粮草容器入库（M9 9B）。
   * 权威库存在 FoodLedgerSystem 的营账上，容器注册表只提供易失适配器。
   * M1 泛化：登记编排归 CampFoundationFlow（S02 保留营地 id/坐标字段的唯一所有权）。
   */
  _registerFieldCamp(pos = null) {
    return this.campFoundation.registerFieldCamp(pos);
  }

  /** 庇护所→军营营帐升级入口（construction.command construction.start.s02 路由到此）。 */
  startBarracksTentUpgrade(params = {}) {
    return this.campFoundation.startBarracksTentUpgrade(params);
  }

  /** 施工终态委托（S01S02SceneFlow construction ticker 产出 terminal 后调用）。 */
  handleCampConstructionTerminal(terminalResults, rollback = null) {
    return this.campFoundation.handleCampConstructionTerminal(terminalResults, rollback);
  }

  /** S10 的营建面板按固定工位模式供数（四件套位置固定，不走 S02 的自由选址）。 */
  _isS10CampPanelScene() {
    return this.scene.currentSceneId === 'S10';
  }

  /** 营建面板开关（军营营帐交互路由 camp.openBuild 到此；S10 未开工的工位交互也走这里）。 */
  toggleCampBuildPanel() {
    const panel = this.scene.context?.ui?.campBuild;
    if (!panel) {
      this.scene._showScreenTip?.('营建面板尚未装配。', { title: '营建' });
      return { ok: false, code: 'panelUnavailable' };
    }
    if (this._isS10CampPanelScene()) {
      // S10 没有「扎营」总门：迁营未完成时面板内提示，开工前置由既有施工校验把关
      panel.toggle();
      return { ok: true, visible: panel.visible };
    }
    return this.campFoundation.toggleBuildPanel();
  }

  /** 粮仓存取 UI（粮仓交互路由 s02.openCampStorage 到此）。 */
  openCampStorage() {
    return this.campFoundation.openCampStorage();
  }

  /**
   * 玩家军团入粮草账本（营地 ownerArmyId 指向它；一张名册：账本军团 id = companionRule.armyId，
   * 与大地图 armyStates 同一键，避免同一批士兵在账本里双份粮耗）。
   * 不注册则 `_resolveSupplyArmy` 永远 armyUnavailable：粮仓转运打不开、粮草条军团段为空。
   * 兵额以实兵为准（armyCommandFlow 存活单位），无军队时退回统率上限。
   * 旧存档迁移：账本里旧玩家军条目（army.player.escort）的编制/粮草转到军团 id 下，旧条目清零。
   */
  _ensurePlayerArmy() {
    const scene = this.scene;
    const ledger = scene.foodLedgerSystem;
    if (!ledger?.registerArmy) return null;
    const legionId = this._playerArmyId();
    if (!legionId) return null;
    const existing = ledger.getArmy?.(legionId);
    if (existing) {
      this._adoptLegacyPlayerArmy(ledger, legionId, existing);
      // 老档升级：补开玩家军团日结自动补给（据点 → 运输车 → 背包 扣缴顺序）
      ledger.registerArmy({ id: legionId, supply: { autoResupply: true } });
      return ledger.getArmy?.(legionId) || existing;
    }
    const legacy = legionId !== LEGACY_PLAYER_ARMY_ID ? ledger.getArmy?.(LEGACY_PLAYER_ARMY_ID) : null;
    const aliveUnits = [...(scene.armyCommandFlow?.system?.units?.values?.() || [])]
      .filter(unit => unit?.entity && unit.entity.isDead !== true && unit.entity.isDying !== true).length;
    const fallback = Number(scene.companionSquadSystem?.getCapacity?.()) || 10;
    const count = Math.max(1, aliveUnits || fallback);
    const registered = ledger.registerArmy({
      id: legionId,
      name: scene.gameLoader?.registries?.armies?.get?.(legionId)?.name || '军团',
      factionId: 'player',
      control: 'player',
      // 旧存档：沿用旧条目的编制与存粮（同一批士兵换键不换账）
      roster: legacy?.roster || { soldier: count },
      manpower: legacy ? Math.max(0, Number(legacy.manpower) || 0) : count,
      supply: { food: Number(legacy?.supply?.food) || 0, autoResupply: true }
    });
    this._adoptLegacyPlayerArmy(ledger, legionId, registered?.ok ? registered.army : null);
    return registered?.ok ? registered.army : null;
  }

  /**
   * 补给扣缴顺序中末段（据点 → 运输车 → 背包，2026-12-10）：据点划扣后的缺口，
   * 先从随军运输车货舱、再从玩家背包把 resource.food 缴入军团随身粮（真实扣减）。
   * 仅玩家军团；返回 null = 非玩家军团（装配层回退粮道口径）。
   */
  supplyFromConvoyAndPack(armyId, want) {
    const need = Math.max(0, Math.floor(Number(want) || 0));
    if (need <= 0) return 0;
    const legionId = this._playerArmyId();
    if (!legionId || String(armyId) !== String(legionId)) return null;
    let delivered = 0;
    const take = (container, remaining) => {
      let pulled = 0;
      while (pulled < remaining) {
        const have = Math.max(0, Number(container?.getItemCount?.('resource.food')) || 0);
        if (have <= 0) break;
        const amount = Math.min(have, remaining - pulled);
        container.removeItem?.('resource.food', amount);
        pulled += amount;
      }
      return pulled;
    };
    for (const cart of this.playerConvoy?.carts?.values?.() || []) {
      if (cart.destroyed === true || delivered >= need) break;
      delivered += take(cart.cargo, need - delivered);
    }
    if (delivered < need) {
      delivered += take(this.scene.playerEntity?.getComponent?.('inventory'), need - delivered);
    }
    return delivered;
  }

  /** 旧存档迁移：旧玩家军条目（army.player.escort）有编制时清零（账本无删除 API，零编制即零消耗）。 */
  _adoptLegacyPlayerArmy(ledger, legionId, legion) {
    if (!legionId || legionId === LEGACY_PLAYER_ARMY_ID || !legion) return;
    const legacy = ledger.getArmy?.(LEGACY_PLAYER_ARMY_ID);
    if (!legacy) return;
    const roster = legacy.roster && typeof legacy.roster === 'object' ? legacy.roster : {};
    const manpower = Math.max(0, Number(legacy.manpower) || 0);
    if (manpower > 0 || Object.values(roster).some(value => Number(value) > 0)) {
      ledger.registerArmy({
        id: legionId,
        roster,
        manpower,
        supply: { food: Number(legacy.supply?.food) || 0 }
      });
    }
    ledger.registerArmy({ id: LEGACY_PLAYER_ARMY_ID, roster: {}, manpower: 0, supply: { food: 0 } });
  }

  /** 玩家/剧本可操作的军团（V3：营地 ownerArmyId 优先，再退回旧 faction 过滤）。 */
  _resolveSupplyArmy(campId = null) {
    const ledger = this.scene.foodLedgerSystem;
    // 兜底：营地已注册但军团缺失（例如营地落成回调与粮草账本实例切换错位）时补注册一次。
    if (!this._playerArmyEnsured) {
      this._ensurePlayerArmy();
      this._playerArmyEnsured = Boolean(ledger?.getArmy?.(this._playerArmyId()));
    }
    const armies = ledger?.armies instanceof Map ? [...ledger.armies.values()] : [];
    const camp = ledger?.getCamp?.(campId || this._campSupplyCampId || 'camp.s02.field');
    // 旧存档：营地归属仍是旧玩家军键（一张名册前注册的营）时按军团解析
    const rawOwnerId = camp?.ownerArmyId ? String(camp.ownerArmyId) : '';
    const ownerArmyId = rawOwnerId === LEGACY_PLAYER_ARMY_ID ? (this._playerArmyId() || rawOwnerId) : rawOwnerId;
    if (ownerArmyId) {
      const owner = armies.find(army => String(army?.id || '') === ownerArmyId);
      if (owner) return owner;
    }
    return armies.find(army => String(army?.factionId || '') === 'yellow_turban' && army?.control !== 'ai')
      || armies.find(army => army?.control !== 'ai')
      || null;
  }

  /**
   * 打开军营粮草面板（scenario.command: camp.openTransfer）。
   * 左「军团粮草」右「军营存粮」，转移走 FoodLedgerSystem.deposit/withdraw。
   */
  openCampSupply({ campId = null } = {}) {
    const scene = this.scene;
    const view = scene.cargoTransferView;
    const resolvedCampId = campId || this._campSupplyCampId || 'camp.s02.field';
    const adapter = scene.resolveCampContainer?.(resolvedCampId) || null;
    if (!view || !adapter) {
      scene._showScreenTip?.('军营粮草暂不可访问。', { title: '军营' });
      return { ok: false, code: 'campUnavailable', campId: resolvedCampId };
    }
    const army = this._resolveSupplyArmy(resolvedCampId);
    if (!army) {
      scene._showScreenTip?.('没有可调度的军团粮草。', { title: '军营' });
      return { ok: false, code: 'armyUnavailable', campId: resolvedCampId };
    }
    scene._campSupplyContext = { campId: resolvedCampId, armyId: army.id, adapter };
    view.open(adapter.buildSnapshot({ army }));
    return { ok: true, campId: resolvedCampId, armyId: army.id };
  }

  /** CargoTransferView 命令（军营模式）：仅在面板打开且上下文匹配时处理。 */
  handleCampSupplyCommand(command = {}) {
    const scene = this.scene;
    const context = scene._campSupplyContext;
    const view = scene.cargoTransferView;
    if (!context || !view?.visible) return false;
    if (command.type === 'close') {
      view.close();
      scene._campSupplyContext = null;
      return true;
    }
    if (command.type !== 'transfer') return true;
    const ledger = scene.foodLedgerSystem;
    const result = context.adapter.transfer({
      armyId: context.armyId,
      direction: command.direction,
      itemId: command.itemId,
      quantity: command.quantity
    });
    if (result?.ok) {
      scene.syncFoodLedgerArmies?.();
      scene.syncWarLogisticsState?.();
      this.markSteward('story.s02.steward.store');
      this._stewardProjectionTicks = Math.max(this._stewardProjectionTicks, 30);
      this._projectStewardMilestones();
    }
    const army = ledger?.getArmy?.(context.armyId) || null;
    const failureText = {
      insufficientSupply: '军团粮草不足。',
      insufficientCampStock: '军营存粮不足。',
      campCapacityExceeded: '军营仓容已满。',
      unknownArmy: '军团不存在。',
      unknownCamp: '军营不存在。',
      invalidQuantity: '数量无效。',
      unsupportedResource: '军营目前只收粮草。'
    };
    view.setBusy?.(false);
    view.setSnapshot?.(context.adapter.buildSnapshot({
      army,
      direction: command.direction,
      statusMessage: result?.ok
        ? (command.direction === 'toInventory' ? '已从军营取回粮草。' : '已将军团粮草存入军营。')
        : (failureText[result?.code] || '转移未完成。'),
      statusType: result?.ok ? 'info' : 'error'
    }));
    return true;
  }

  /**
   * 将领切换操控（2026-12-10 用户裁定）：指挥面板点击将领格=切换操控任意将领
   * （张角/招募将领/玩家本体）。被切换者自动「小兵化」：挂军团 SquadMember（幂等）
   * + 姿态 hold + AI 激活（听军团命令自动作战）；新操控者走 bindPlayer 总绑定并
   * 脱离 AI 指挥。门禁与附身一致：张角受自立门户/病逝限制。
   */
  switchGeneral(...args) { return this.generalRoster.switchGeneral(...args); }

  /**
   * 附身张角（army.possess）：玩家操控实体从主角切到大贤良师。
   * bindPlayer 总绑定原语一次切换 playerEntity/相机/战斗/移动/背包/底栏/状态 HUD，
   * 近战系统单独补绑；主角置 plotDowned 观战（碰撞跳过 + AI 索敌免疫，不播倒地动画）。
   */
  possessCommander(...args) { return this.generalRoster.possessCommander(...args); }

  /** 解除附身（army.possess.release）：绑定还原主角，张角实体留驻营地。 */
  releaseCommander(...args) { return this.generalRoster.releaseCommander(...args); }

  /**
   * 兵败溃退（army.raid.defeat）：官军去而复返前清场——两波敌 placement 写
   * 带 refreshAt 的墓碑（到期释放重新可生成），张角/全军回满血，全军收拢回营。
   * 复活位置与昏迷结算由 PlayerDefeatService 特殊昏迷链负责（触发器走兵败旁白）。
   * @param {{regroupX?: number, regroupY?: number}} [params] - 全军收拢点（场景局部）
   */
  handleRaidDefeat({ regroupX = null, regroupY = null } = {}) {
    const scene = this.scene;
    const runtime = scene.context?.services?.placements || null;
    if (runtime) {
      const raidPlacements = (runtime.placements || []).filter(placement => (
        placement?.group === 'S02-raid-vanguard' || placement?.group === 'S02-raid-mainforce'
      ));
      const refreshAt = Date.now() + 7000; // 7 秒后墓碑释放，触发器 wait 8s 后重刷前锋
      for (const placement of raidPlacements) {
        runtime.tombstonePlacement?.(placement.id, { reason: 'raidDefeat', refreshAt });
      }
    }
    const system = scene.armyCommandFlow?.system;
    if (system) {
      for (const unit of system.units.values()) {
        const entity = unit.entity;
        if (!entity || entity.isDead === true || entity.isDying === true) continue;
        const stats = entity.getComponent?.('stats');
        if (stats) stats.hp = stats.maxHp;
      }
      // 全军收拢回营地中心（场景局部坐标 → 世界）
      if (Number.isFinite(Number(regroupX)) && Number.isFinite(Number(regroupY))) {
        const offset = scene._worldLoadResult?.worldIndex?.getOffset?.(scene.currentSceneId) || { x: 0, y: 0 };
        const goal = { x: Number(regroupX) + (offset.x || 0), y: Number(regroupY) + (offset.y || 0) };
        for (const unit of system.units.values()) {
          const command = unit.entity?.getComponent?.('commandState');
          if (!command) continue;
          command.goal = { ...goal };
          command.post = { ...goal };
        }
      }
    }
    // 张角回满血（昏迷结算 revivePlayer 已复活；这里兜底满状态整军再战）
    const zhangjiao = this._possession?.zhangjiao || scene.playerEntity;
    const zStats = zhangjiao?.getComponent?.('stats');
    if (zStats) zStats.hp = zStats.maxHp;
    scene._showScreenTip?.('整军再战：官军暂时退去，稍候将卷土重来。', { title: '兵败溃退' });
    return { ok: true };
  }

  /**
   * 惰性创建（或复用）附身用张角玩家形实体：静态方向图 + 玩家全套组件，
   * 加入场景实体集后由全系统（渲染/碰撞/AI）正常对待。
   */
  _ensureZhangjiaoEntity(...args) { return this.zhangjiaoRetinue._ensureZhangjiaoEntity(...args); }

  /**
   * 大贤良师全身装备 + 随身药水（2026-12-01 用户裁定）：
   * - 装备六件（mainhand 桃木杖 / armor 太平道袍 / helmet 黄天道冠 / pants 道缚裤 /
   *   boots 云履 / accessory 太平符囊）走 EquipmentSystem.equipItem——加成差量
   *   同步进 live stats（直调组件只改 bonusStats）；骨架未预建防具槽位故无换装
   *   表现，属性生效（既有 P1 语义）。
   * - 红瓶×10 + 蓝瓶×10 直入张角背包：附身期间快捷栏药水槽读 playerEntity
   *   （=张角）的背包，张角有药才能在问罪/围剿战中回血回蓝。
   * 仅新建实体时调用（缓存复用路径装备/背包随实体留存）。
   */
  _outfitZhangjiao(...args) { return this.zhangjiaoRetinue._outfitZhangjiao(...args); }

  /**
   * 张角技能装配（2026-11-29 用户裁定收敛）：快捷栏只有 3 个技能槽（按键 3/4/5），
   * 6/7 是回血/打坐专用槽——张角只装配三只标志技能（寒冰指/火焰掌/烈焰掌），
   * 固定占满 3/4/5（无需解锁/装配，不是主角的技能集，切回主角自然不再显示）；
   * 6/7 槽（skills[3]/[4]）保持为空，不再显示错误技能。
   * 直接从技能注册表装配（不依赖主角解锁进度）；排除打坐/疗伤。
   * 新建与缓存复用两条路径都调用。
   */
  _syncZhangjiaoSkills(...args) { return this.zhangjiaoRetinue._syncZhangjiaoSkills(...args); }
}

export default S02ArmyRescueCoordinator;
