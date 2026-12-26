/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-27
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * S02ZhangjiaoRetinue - 张角随从实体与技能装备装配（B3-13 从 S02ArmyRescueFlow 抽出的张角随从子模块）。
 *
 * 覆盖：张角实体创建与去重、武器装备穿戴、张角专属技能同步。
 * 状态字段（张角实体引用、装备序号等）仍归 S02ArmyRescueCoordinator：本类通过注入的 `host` 引用
 * 读写原宿主字段与方法，原类保留同名薄委托（含私有方法名）以兼容测试与外部调用。
 */
export class S02ZhangjiaoRetinue {
  /** @param {S02ArmyRescueCoordinator} host 原协调器宿主 */
  constructor(host) {
    this.host = host;
  }

  /**
   * 惰性创建（或复用）附身用张角玩家形实体：静态方向图 + 玩家全套组件，
   * 加入场景实体集后由全系统（渲染/碰撞/AI）正常对待。
   */
  _ensureZhangjiaoEntity(protagonist) {
    const host = this.host;
    const scene = host.scene;
    // 实体级缓存（独立于 _possession）：release 后留驻营地，再附身复用同一实体
    if (host._zhangjiaoEntity && host._zhangjiaoEntity.isDead !== true && host._zhangjiaoEntity.isDying !== true) {
      host._syncZhangjiaoSkills(protagonist, host._zhangjiaoEntity);
      return host._zhangjiaoEntity;
    }
    if (!scene.entityFactory?.createPlayer) return null;
    const anchor = protagonist?.getComponent?.('transform')?.position || { x: 420, y: 330 };
    // 武将属性单源：hero.zhangjiao 注册表（library heroes[]），缺失回退裁定默认值
    const heroStats = scene.gameLoader?.getRegistry?.('heroes')?.get?.('hero.zhangjiao')?.stats || null;
    const zhangjiao = scene.entityFactory.createPlayer({
      id: 'zhangjiao-possessed',
      name: '张角',
      class: 'strategist',
      spriteSheet: 'skeleton.zhangjiao',
      spriteConfig: {
        isStatic: true,
        width: 96,
        height: 96
      },
      level: 3,
      position: { x: anchor.x + 48, y: anchor.y + 16 },
      // ⑨ 起事 = 张角 + 20 信众 vs 县尉 100 兵单波（设计锁定结构）：胜利条件是全灭 100 兵，
      // 原 120 血/攻 12 的对拼数学下我方 ~17s 被团灭（实测信众 20s 全灭）——大贤良师
      // level 3 BOSS 级面板对齐可赢线：EHP×2、单体 DPS×1.7，信众增强见 army.s02.column overrides
      // （2026-12-12 M1：战斗四维维持裁定直填快照，不开 deriveFromAttributes，可赢线不变）
      // M2 怒气：mp/maxMp 不再配置（上限恒 100、战斗外恒 0，StatsComponent 锁定）
      stats: {
        maxHp: 240,
        hp: 240,
        attack: 14,
        defense: 5,
        speed: 100,
        // 六项核心属性（2026-12-12 D3 改键）：读英雄注册表（library heroes[].hero.zhangjiao.stats
        // 新六键资质）保持数据单源；力量66/智力78/统御98 沿用裁定值兜底，其余回退引擎默认
        attributes: {
          strength: Number(heroStats?.strength) || 66,
          agility: Number(heroStats?.agility) || 10,
          constitution: Number(heroStats?.constitution) || 10,
          leadership: Number(heroStats?.leadership) || 98,
          intelligence: Number(heroStats?.intelligence) || 78,
          politics: Number(heroStats?.politics) || 10
        }
      },
      equipment: {},
      inventorySlots: 8,
      inventory: []
    });
    if (!zhangjiao) return null;
    // 椭碰撞规格与主角同源（presentationProfile.actors.player，DemoPlayerFactory.configurePlayer）
    scene._playerFactory?.configurePlayer?.(scene, zhangjiao);
    // 自动技能（批次 B 第 4 条，2026-12-12 用户裁定）：被切换为小兵时（activateAI 后）
    // 由 EnemySkillDirector 按 aiProfile.attackActions 逐帧调度——符水治疗优先、火焰掌
    // （strategist 经典技能）次之、普攻兜底；操控中（deactivateAI）不触发，剧情待命不受影响。
    zhangjiao.aiProfile = {
      ...(zhangjiao.aiProfile || {}),
      attackActions: [
        { id: 'zhangjiao_talisman_water', type: 'skill', skillId: 'talisman_water', intervalSeconds: 12 },
        { id: 'zhangjiao_flame_palm', type: 'skill', skillId: 'flame_palm', intervalSeconds: 5 },
        { id: 'zhangjiao_basic', type: 'basic', intervalSeconds: 2 }
      ]
    };
    zhangjiao.name = '张角';
    // 附身时左上角 HUD 头像切张角（PlayerStatusHUD 按 entity.avatarImageId 每帧
    // 同步 Manifest；交权还原主角绑定时自动切回主角头像）
    zhangjiao.avatarImageId = 's09.character.zhangjiao';
    // 职业显示名（用户裁定：张角职业=大贤良师；PlayerInfoPanel classTitle 优先于类型映射）
    zhangjiao.classTitle = '大贤良师';
    // 全身装备 + 随身药水（2026-12-01 用户裁定）
    host._outfitZhangjiao(zhangjiao);
    // 读档恢复将领个人背包/装备（M2-1）：存档 generals 段暂存于 scene，实体重建后
    // 按 entityId 回填——覆盖 _outfitZhangjiao 的默认 outfit（存档事实优先）；旧档无段跳过
    const savedGenerals = Array.isArray(scene._savedGeneralsState) ? scene._savedGeneralsState : null;
    const savedSelf = savedGenerals?.find(entry => entry?.entityId === zhangjiao.id) || null;
    if (savedSelf) {
      const inv = zhangjiao.getComponent?.('inventory');
      const eq = zhangjiao.getComponent?.('equipment');
      const resolveDef = id => scene.gameLoader?.definitionRepository?.get('items', id)
        || scene.gameLoader?.definitionRepository?.get('equipment', id);
      if (inv) {
        inv.setDefinitionResolver?.(resolveDef);
        inv.loadItems(Array.isArray(savedSelf.inventory) ? savedSelf.inventory : []);
        if (savedSelf.ledger && typeof inv.loadLedger === 'function') inv.loadLedger(savedSelf.ledger);
      }
      if (eq) {
        for (const slot of Object.keys(eq.slots)) eq.slots[slot] = null;
        eq.setDefinitionResolver?.(resolveDef);
        eq.loadEquipment(savedSelf.equipment || {});
      }
    }
    // 旧将领档的主手/副手工具先归位，再把随身包并入队伍背包；
    // 此时实体自己的 inventory 仍存在，退回背包不会丢物品。
    const generalInventory = zhangjiao.getComponent?.('inventory') || null;
    const generalEquipment = zhangjiao.getComponent?.('equipment') || null;
    if (generalEquipment && scene.equipmentSystem?.normalizeEquippedLifeTools) {
      scene.equipmentSystem.normalizeEquippedLifeTools(zhangjiao, { inventory: generalInventory });
    }
    // 张角只有装备栏（2026-12-12 用户裁定「全队共用一个背包」）：创建流程自带的随身背包
    // （随身药水、旧档随身包物品）并入队伍背包后移除；附身操控时再持有队伍背包实例
    host.teamBag.absorbLegacyInventory(zhangjiao);
    scene.context?.entities?.add?.(zhangjiao);
    host._zhangjiaoEntity = zhangjiao;
    host._syncZhangjiaoSkills(protagonist, zhangjiao);
    return zhangjiao;
  }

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
  _outfitZhangjiao(zhangjiao) {
    const host = this.host;
    const scene = host.scene;
    const registry = scene.gameLoader?.getRegistry?.('items');
    const equipmentSlots = [
      ['mainhand', 'weapon.peachwood_staff'],
      ['armor', 'equipment.s02.taiping_robe'],
      ['helmet', 'equipment.s02.taiping_crown'],
      ['pants', 'equipment.s02.dao_legwraps'],
      ['boots', 'equipment.s02.cloud_shoes'],
      ['accessory', 'equipment.s02.taiping_pouch']
    ];
    for (const [slot, itemId] of equipmentSlots) {
      const item = registry?.get?.(itemId);
      if (!item) {
        console.warn(`[S02ArmyRescueFlow] 张角装备定义缺失：${itemId}`);
        continue;
      }
      if (scene.equipmentSystem?.equipItem) scene.equipmentSystem.equipItem(zhangjiao, slot, item);
      else zhangjiao.getComponent?.('equipment')?.equip?.(slot, item);
    }
    const inventory = zhangjiao.getComponent?.('inventory');
    const potions = [
      { id: 'consumable.red_potion', quantity: 10 },
      { id: 'consumable.blue_potion', quantity: 10 }
    ]
      .map(entry => ({ item: registry?.get?.(entry.id), quantity: entry.quantity }))
      .filter(entry => entry.item);
    if (inventory && potions.length === 2) {
      const result = scene.inventoryTransactions?.commit?.({
        type: 'batchAdd',
        inventory,
        entries: potions,
        allowPartial: false,
        operationId: `story:s02:zhangjiao-loadout:${++host._outfitSeq}`
      });
      if (!result?.ok) console.warn('[S02ArmyRescueFlow] 张角随身药水入包失败', result);
    } else {
      console.warn('[S02ArmyRescueFlow] 张角随身药水装配失败：背包或物品定义缺失', {
        inventory: Boolean(inventory),
        defined: potions.length
      });
    }
  }

  /**
   * 张角技能装配（2026-11-29 用户裁定收敛）：快捷栏只有 3 个技能槽（按键 3/4/5），
   * 6/7 是回血/打坐专用槽——张角只装配三只标志技能（寒冰指/火焰掌/烈焰掌），
   * 固定占满 3/4/5（无需解锁/装配，不是主角的技能集，切回主角自然不再显示）；
   * 6/7 槽（skills[3]/[4]）保持为空，不再显示错误技能。
   * 直接从技能注册表装配（不依赖主角解锁进度）；排除打坐/疗伤。
   * 新建与缓存复用两条路径都调用。
   */
  _syncZhangjiaoSkills(protagonist, zhangjiao) {
    const host = this.host;
    const to = zhangjiao?.getComponent?.('combat');
    if (!to) return false;
    // 固有技能标记：进度树重投影（syncUnlockedClassSkills）见到此标记直接跳过，
    // 否则战斗中击杀升级触发 onChange 会把三只技能当「旧职业遗留」剥掉（2026-12-01 修复）
    zhangjiao._intrinsicSkillLoadout = true;
    const registry = host.scene.gameLoader?.skillRegistry || null;
    const SKILL_ORDER = ['ice_finger', 'flame_palm', 'inferno_palm'];
    const previousCooldowns = new Map(to.skillCooldowns || []);
    to.skills = [];
    to.skillCooldowns = new Map();
    to.skillLoadout = [];
    let loaded = 0;
    for (const skillId of SKILL_ORDER) {
      const definition = registry?.get?.(skillId) || null;
      if (!definition) continue;
      const view = typeof definition.resolveVariant === 'function'
        ? definition.resolveVariant(null)
        : definition;
      to.addSkill({
        id: view.id,
        name: view.name,
        description: view.description,
        type: view.category,
        category: view.category,
        targeting: view.targeting,
        ...view.params,
        manaCost: view.costs?.mp || 0,
        staminaCost: view.costs?.stamina || 0,
        effectType: view.vfx?.effect || view.id
      });
      to.skillLoadout.push(view.id);
      if (previousCooldowns.has(view.id)) to.skillCooldowns.set(view.id, previousCooldowns.get(view.id));
      loaded += 1;
    }
    zhangjiao.availableSkillIds = SKILL_ORDER.filter(id => registry?.has?.(id));
    return loaded > 0;
  }
}
