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
 * PlayerSkeletonStateMapper - 玩家骨骼状态映射器（完整全身骨骼方案）
 *
 * 每帧把实体连续状态映射为骨骼剪辑：
 *   死亡 > 灵魂 > 攀爬(背向) > 跳跃 > 受击 > 起身 > 格挡 > 坐/躺 > 行走(按方向) > 待机(按方向)
 * 离散动作剪辑（attack/gather/logging/mining/fishing/sleep/stretcher/jump）
 * 由各系统经 sprite.playAnimation → playClip 触发，映射器不抢占；
 * 非循环离散剪辑播完后自动回到连续状态剪辑。
 *
 * 方向表达（全身骨骼无帧表）：
 *   - 头部三态：headFront/headSide/headBack 槽位按朝向切 visible（正/侧/背）
 *   - 侧向左右：sprite.flipX 整体镜像（side 姿态 + flip=左）
 */

import { weaponKeyOf, resolveItemVisual } from './SkeletonPartResolver.js';
import { LIFE_SKILL_SLOTS } from '../ecs/components/EquipmentComponent.js';
import { createPlayerLpcFrameMapper } from './PlayerLpcFrameMapper.js';
import { isJumpClipName, resolveJumpClipName } from './SkeletonJumpClip.js';
import { resolveActionClip, resolveDiscreteClip } from './AnimationActionResolver.js';
import {
  SKELETON_HEAD_SLOT_PLAN,
  resolveDirectionKey,
  isMirroredFacing,
  resolveHeadSlotVisibility
} from './SkeletonDirection.js';

const MAPPER_CLIPS = new Set([
  'death', 'soul', 'climb_back',
  'walk_down', 'walk_up', 'walk_side',
  'walk_SE', 'walk_SW', 'walk_NE', 'walk_NW',
  'idle_down', 'idle_up', 'idle_side', 'idle_SE', 'idle_SW', 'idle_NE', 'idle_NW',
  'jump_down', 'jump_side', 'jump_up'
]);
for (const base of ['run', 'swim', 'crouch', 'crouch_walk', 'crawl', 'crawl_walk']) {
  MAPPER_CLIPS.add(base);
  for (const form of ['down', 'side', 'up', 'SE', 'SW', 'NE', 'NW']) MAPPER_CLIPS.add(`${base}_${form}`);
}
/** 支持 _posture 硬状态的四种玩家姿态（roll 走离散 mapperHold，不进此集合）。 */
const POSTURE_KEYS = new Set(['sit', 'lie', 'crouch', 'crawl']);

/** 手持位挂点骨骼（右前臂） */
const WEAPON_HAND_BONE = 'armFR';
/** 背挂位挂点骨骼（背部） */
const WEAPON_BACK_BONE = 'back';

/**
 * 解析武器槽位的 weaponKey 与位置。
 * 约定：assetId 或槽位 id 含 weapon-{key}；
 *   手持位 `weapon-{key}` / 背挂位 `weapon-{key}-back`（或挂 back 骨骼）/ 腰挂位 `weapon-{key}-waist`。
 * @returns {{key:string, pos:'hand'|'back'|'waist'}|null} 非武器槽位返回 null
 */
function parseWeaponSlot(slot) {
  const assetId = slot?.attachment?.assetId || '';
  const slotId = slot?.id || '';
  const match = assetId.match(/weapon-([a-z0-9_]+)/i) || slotId.match(/weapon-([a-z0-9_]+?)(-back|-waist)?$/i);
  if (!match) return null;
  const key = match[1];
  const isWaist = /-waist$/i.test(slotId);
  const isBack = /-back$/i.test(slotId) || slot?.bone === WEAPON_BACK_BONE;
  return { key, pos: isWaist ? 'waist' : isBack ? 'back' : 'hand' };
}

/**
 * weaponKey → 收纳位（未持握时挂哪）：
 *   单手短兵器（剑/刀/匕首）腰挂 waist；双手/长兵器与盾牌背挂 back。
 * 骨架未提供对应收纳槽时收纳态隐藏（与无槽现状一致，零回归）。
 */
const WEAPON_CARRY = {
  sword: 'waist',
  skinningKnife: 'waist',
  wolfFang: 'waist',
  axe: 'back',
  spear: 'back',
  staff: 'back',
  bow: 'back',
  shield: 'back'
};

/** 收集背包中所有武器的 weaponKey 集合（盾走 offhand 通道，不进主手武器集合）。
 *  工具（subType: tool）不进显示链（2026-12-07 用户裁定）：背包里的工具不背挂/腰挂、
 *  战斗自动上手不拔工具——「未装备不展示」，装备到生活槽后由 resolveWeaponInventory 补回。 */
function collectInventoryWeaponKeys(entity) {
  const keys = new Set();
  const inventory = entity?.getComponent?.('inventory');
  for (const stack of inventory?.slots || []) {
    if (stack?.item?.subType === 'shield') continue; // 盾不能被「战斗自动上手」拔出
    if (stack?.item?.subType === 'tool') continue;   // 工具=生活装备：未装备不展示
    const key = weaponKeyOf(stack?.item);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * 防具槽位联动约定（与武器槽 parseWeaponSlot 同风格：骨架预建 + 槽位 ID 命名约定）：
 *   EquipmentComponent 装备槽 → 骨架防具槽位组。
 *   目标槽位解析优先级：物品 skeletonPart.slots 显式声明 > 装备槽 kind 映射表（下表）。
 *   显式声明让饰品类（accessory 槽的护腕/腰带等）也能上身——物品声明即意图，零映射器改动扩展。
 *   骨架未预建对应槽位时该装备不上身（零回归，与武器收纳槽缺失同语义）。
 *   靴子左右脚各一槽位，共用同一件装备的部件图（脚部部件左右对称）。
 */
const ARMOR_EQUIP_KINDS = [
  { equipKey: 'armor', kind: 'torso' },
  { equipKey: 'pants', kind: 'skirt' },   // pants 槽接受 pants/skirt 两种 subType（见 EquipmentComponent.isValidEquipmentForSlot）
  { equipKey: 'boots', kind: 'boots' },
  { equipKey: 'helmet', kind: 'helmet' }
];
/** 护腕等饰品的可入槽位：UI 三个「饰品」栏均接受 subType=accessory，任一槽穿戴都应上身。 */
const ACCESSORY_EQUIP_SLOTS = Object.freeze(['accessory', 'trinket1', 'trinket2']);

const ARMOR_KIND_SLOT_IDS = {
  torso: ['armorTorso'],
  skirt: ['armorSkirt'],
  boots: ['armorBootL', 'armorBootR'],
  helmet: ['helmet']
};

/**
 * 解析防具装备状态（胸甲/裤裙/靴/头盔 + 各饰品槽物品）。
 * 签名（各装备槽物品标识拼接）变化才写覆盖层——与 weaponState 守卫同模式。
 * @returns {{items:Object, sig:string}}
 */
function resolveArmorState(entity) {
  const equipment = entity?.getComponent?.('equipment');
  const items = { accessories: [] };
  const sigParts = [];
  for (const { equipKey, kind } of ARMOR_EQUIP_KINDS) {
    const item = equipment?.getEquipment?.(equipKey) || null;
    items[kind] = item;
    sigParts.push(`${equipKey}=${item?.definitionId || item?.id || ''}`);
  }
  for (const slotKey of ACCESSORY_EQUIP_SLOTS) {
    const item = equipment?.getEquipment?.(slotKey) || null;
    if (item) items.accessories.push(item);
    sigParts.push(`${slotKey}=${item?.definitionId || item?.id || ''}`);
  }
  return { items, sig: sigParts.join('|') };
}

/**
 * 防具槽位联动写入实体本地覆盖层（不触碰共享资产）：
 *   目标槽位 = 物品 skeletonPart.slots 显式声明（护腕等饰品类由此上身）> 装备槽 kind 映射表；
 *   有装备且物品带部件视觉 → 换图覆盖（visible + type:image + assetId/尺寸/方向形态）；
 *   未装备 / 物品无部件绑定 / 骨架无对应槽位 → 槽位隐藏（恢复 empty 语义）。
 *   骨架级装备皮（meta.armorSkinByAsset）：同一件装备在不同骨架用贴合本骨架身形的部件图——
 *   skin 存在时 assetId/方向形态/x/y 由 skin 接管（部件图挂点=锚点，x/y 归零）；rot 不写入
 *   （沿用基础附件的骨骼自转补偿，如 foot 骨 -90° 的靴子 +90）。skin 缺失走物品原部件（零回归）。
 * @param {Object} skeletonComponent - 覆盖层宿主
 * @param {Object} asset - parseSkeletonAsset 产物（只读）
 * @param {Object} armorState - resolveArmorState 产物
 * @returns {Set<string>} 本轮写了换图覆盖（visible）的槽位集合——
 *          调用方用于清理「上次声明、本轮不再覆盖」的残留（如卸下 slots 声明的护腕）
 */
function updateArmorSlots(skeletonComponent, asset, armorState) {
  const written = new Set();
  const skins = asset.meta?.armorSkinByAsset || null;
  const writeSlot = (slotId, visual) => {
    const slot = asset.slots.find(candidate => candidate.id === slotId);
    if (!slot) return; // 骨架未预建该防具槽位（旧资产零回归）
    if (!visual) {
      skeletonComponent.setSlotOverride(slotId, { visible: false, type: 'empty', assetId: '' });
      return;
    }
    // 绘制尺寸口径：骨架槽位附件已显式声明 width/height 时以骨架为准（各骨架部件图尺寸不同：
    // 如 player-girl-002 胸甲 37×32 / 裙 51×54，而物品 skeletonPart 声明的 64×64 是通用画布口径）。
    // 覆盖层若写入物品声明宽高会把世界渲染撑成 64×64——立绘每帧剥离宽高后按附件尺寸画所以正确，
    // 实机却偏大（2026-12-18 修复）；仅当附件未声明尺寸（empty 槽位）才用物品声明宽高兜底。
    const attachment = slot.attachment || null;
    const skeletonSized = Number(attachment?.width) > 0 && Number(attachment?.height) > 0;
    const sizePatch = skeletonSized
      ? {}
      : {
        ...(visual.width > 0 ? { width: visual.width } : {}),
        ...(visual.height > 0 ? { height: visual.height } : {})
      };
    // 装备皮接管：{ front, side?, up? } → 三形态部件（斜向未配形态回退正面基准，渲染器既有口径）
    const skin = skins?.[visual.assetId] || null;
    if (skin?.front) {
      skeletonComponent.setSlotOverride(slotId, {
        visible: true,
        type: 'image',
        assetId: skin.front,
        x: 0,
        y: 0,
        ...sizePatch,
        ...((skin.side || skin.up) ? {
          directionOffsets: {
            ...(skin.side ? { side: { assetId: skin.side } } : {}),
            ...(skin.up ? { up: { assetId: skin.up } } : {})
          }
        } : {})
      });
      written.add(slotId);
      return;
    }
    skeletonComponent.setSlotOverride(slotId, {
      visible: true,
      type: 'image',
      assetId: visual.assetId,
      ...sizePatch,
      ...(visual.directionOffsets ? { directionOffsets: visual.directionOffsets } : {})
    });
    written.add(slotId);
  };

  for (const { kind } of ARMOR_EQUIP_KINDS) {
    const item = armorState.items[kind];
    const visual = resolveItemVisual(item);
    // 显式声明槽位（数组）优先；未声明回退装备槽 kind 映射表（卸下/无绑定也走映射表恢复隐藏）
    const declared = item?.skeletonPart?.slots;
    const slotIds = Array.isArray(declared) && declared.length > 0
      ? declared
      : (ARMOR_KIND_SLOT_IDS[kind] || []);
    for (const slotId of slotIds) writeSlot(slotId, visual);
  }

  // 护腕等饰品：仅物品显式声明 skeletonPart.slots 才上身（戒指/项链无声明不上身）；
  // 收集全部三个饰品槽，倒序写入让主饰品槽 accessory 在同槽冲突时优先。
  const accessories = armorState.items.accessories || [];
  const accessorySlotItems = new Map();
  for (let index = accessories.length - 1; index >= 0; index -= 1) {
    const item = accessories[index];
    const declared = item?.skeletonPart?.slots;
    if (!Array.isArray(declared) || declared.length === 0) continue;
    for (const slotId of declared) accessorySlotItems.set(slotId, item);
  }
  for (const [slotId, item] of accessorySlotItems) {
    writeSlot(slotId, resolveItemVisual(item));
  }
  return written;
}

/**
 * 解析武器来源（主手/副手装备 + 背包库存）。
 * - mainhandKey：主手装备的武器 key（未装备为空）
 * - offhandKey：副手装备的 key（盾类，用于盾槽联动）
 * - bagKeys：背包武器 key 列表（背包槽顺序，确定性，不含盾——盾不能被拔出）
 * - ownedKeys：收纳来源 = 背包武器 + 背包盾 + 已装备主手/副手武器
 *   （装备时物品移出背包，需补回，否则未持握时无处可挂）
 */
function resolveWeaponInventory(entity) {
  const equipment = entity?.getComponent?.('equipment');
  const mainhand = equipment?.getEquipment?.('mainhand');
  const mainhandKey = weaponKeyOf(mainhand) || '';
  const offhandKey = weaponKeyOf(equipment?.getEquipment?.('offhand')) || '';
  const bagKeys = [...collectInventoryWeaponKeys(entity)];
  const ownedKeys = new Set(bagKeys);
  if (mainhandKey) ownedKeys.add(mainhandKey);
  if (offhandKey) ownedKeys.add(offhandKey);
  // 生活装备槽（skinning/logging/mining/fishing）：装备的工具计入收纳来源——
  // 未持握时按 WEAPON_CARRY 挂收纳位（axe=背挂/skinningKnife=腰挂），与已装备主手同语义
  for (const slotType of LIFE_SKILL_SLOTS) {
    const key = weaponKeyOf(equipment?.getEquipment?.(slotType)) || '';
    if (key) ownedKeys.add(key);
  }
  const inventory = entity?.getComponent?.('inventory');
  for (const stack of inventory?.slots || []) {
    if (stack?.item?.subType !== 'shield') continue; // 盾的收纳来源单独补（bagKeys 已排除）
    const key = weaponKeyOf(stack?.item);
    if (key) ownedKeys.add(key);
  }
  return { mainhandKey, offhandKey, bagKeys, ownedKeys };
}

/**
 * 武器槽位联动写入实体本地覆盖层（不触碰共享资产）。
 * 共享 asset 的 attachment 全局唯一：直接改写会让同骨架的多个实体互相覆盖
 * （有斧头的 NPC 写的 visible=true 被没斧头的 NPC 写回 false）。
 * @param {Entity} entity
 * @param {Object} skeletonComponent - 覆盖层宿主
 * @param {Object} asset - parseSkeletonAsset 产物（只读）
 * @param {string} heldKey - 当前应手持的武器 key（空=不持握）
 * @param {Set<string>} ownedKeys - 收纳来源武器 key 集合（背包武器/盾 + 已装备主/副手）
 * @param {string} offhandHeldKey - 持握中的副手盾 key（战斗中；空串=盾已收纳背挂）
 */
function updateWeaponSlots(entity, skeletonComponent, asset, heldKey, ownedKeys, offhandHeldKey) {
  for (const slot of asset.slots) {
    const parsed = parseWeaponSlot(slot);
    if (!parsed) continue;
    if (!slot.attachment) continue;
    const visible = parsed.pos === 'hand'
      // 手持位：主手武器（战斗拔出/采集工具）或战斗中的副手盾（非战斗盾收背挂）
      ? parsed.key === heldKey || (offhandHeldKey !== '' && parsed.key === offhandHeldKey)
      // 收纳位：未持握 + 确实拥有 + 类别匹配（单手短兵器→腰挂；双手/长兵器/盾→背挂）
      : parsed.key !== heldKey && parsed.key !== offhandHeldKey
        && ownedKeys.has(parsed.key)
        && WEAPON_CARRY[parsed.key] === parsed.pos;
    skeletonComponent.setSlotOverride?.(slot.id, { visible });
  }
}

/**
 * @param {Entity} entity
 * @param {Object} deps - { getAssetManager }
 * @returns {(skeletonComponent: Object, deltaTime: number) => void} stateHook
 */
export function createPlayerSkeletonStateMapper(entity, { getAssetManager = null } = {}) {
  let lastClip = '';
  let mapperHold = '';
  let lastFacingKey = '';
  let lastWeaponState = ''; // 武器槽位联动守卫：heldKey|ownedKeys 签名变化才写覆盖层
  let lastArmorState = '';              // 防具槽位联动守卫：胸甲/裤裙/靴/头盔装备签名变化才写覆盖层
  let lastArmorWrittenSlots = new Set(); // 上轮写了换图覆盖的防具槽位（残留清理用：卸下 slots 声明的装备后隐藏）
  let autoDrawnKey = '';     // 战斗中自动上手的武器（进战斗瞬间主手空 → 背包里挑一把拔出）
  let wasInCombat = false;   // 上一帧是否处于战斗态（用于判定「进战斗瞬间」）
  let lastHurtAt = 0;        // 上次受击时间戳（_hurtAt 变化时强制重播 hurt，连续挨打不吞帧）
  let lpcHook = null;        // 整帧模式（LPC）映射器：按资产 meta.frameMode 分流

  return (skeletonComponent) => {
    const asset = skeletonComponent.skeletonAsset;
    if (!asset) return;
    // 整帧模式资产（meta.frameMode）：整张像素帧按状态切帧表，交给 LPC 映射器
    if (asset.meta?.frameMode === true) {
      if (!lpcHook) lpcHook = createPlayerLpcFrameMapper(entity);
      lpcHook(skeletonComponent);
      return;
    }
    const sprite = entity.getComponent?.('sprite');
    if (!sprite) return;

    // 姿态移动语义（2026-12-29 需求 26）：坐下（sit）行走仍自动起身；蹲下（crouch）/
    // 跪着爬下（crawl）/躺着（lie）行走为蠕动，保持姿态并减速 70%（MovementSystem 同步）。
    // 跳跃仍统一脱离姿态，跳跃期间不做起身过渡。
    if (entity._jumping === true) {
      entity._postureStandFrom = '';
      if (entity._posture) entity._posture = '';
    } else if (entity._posture === 'sit'
      && sprite.isWalking === true && sprite.isStopping !== true) {
      entity._posture = '';
      const standClip = resolveActionClip(asset, 'stand_from_sit', sprite.direction || 'down')?.clip || '';
      entity._postureStandFrom = 'sit';
      entity._postureStandStartedAt = performance.now();
      entity._postureStandDurationMs = Math.max(120,
        Number(asset.clips.get(standClip)?.durationMs) || 480);
    }

    // 武器槽位联动：必须先于离散剪辑保持（mapperHold）执行——
    // 采集（logging/gather）/攻击（attack）等离散动作播放期间，斧头也要正确上手/回背
    const { mainhandKey, offhandKey, bagKeys, ownedKeys } = resolveWeaponInventory(entity);
    // 战斗中背包有武器未装备 → 自动上手（拔出）。
    // 只在「进战斗瞬间」评估一次并锁定到本次战斗结束：
    //   - 进战斗时主手为空 → 从背包取第一把武器上手；
    //   - 进战斗时主手已有武器 → 不产生自动上手候选（玩家中途卸下就是空手，不自动捡回）；
    //   - 中途背包变化不换手上武器，避免武器跳变。
    const inCombat = entity._weaponDrawn === true;
    if (inCombat && !wasInCombat && !mainhandKey && bagKeys.length > 0) {
      autoDrawnKey = bagKeys[0];
    }
    if (!inCombat) autoDrawnKey = '';
    wasInCombat = inCombat;
    const combatHeldKey = mainhandKey || autoDrawnKey;
    // 持握优先级：采集工具 > 战斗中拔出（主手装备 > 进战斗时自动上手）> 空（非战斗收刀回背）
    const heldKey = entity._handToolOverride
      || (inCombat ? combatHeldKey : '')
      || '';
    // 副手盾与主手武器同规则：战斗才持握，非战斗收纳到背挂（offhandHeldKey 空串=盾已收纳）
    const offhandHeldKey = inCombat ? offhandKey : '';
    const weaponState = `${heldKey}|${offhandHeldKey}|${[...ownedKeys].sort().join(',')}`;
    if (weaponState !== lastWeaponState) {
      lastWeaponState = weaponState;
      updateWeaponSlots(entity, skeletonComponent, asset, heldKey, ownedKeys, offhandHeldKey);
    }
    // 防具槽位联动：装备签名变化才写覆盖层（穿/脱装备下一帧自动上身/卸下）；
    // 残留清理：上次换图覆盖、本轮不再覆盖的槽位（如卸下 slots 声明的护腕）写隐藏
    const armorState = resolveArmorState(entity);
    if (armorState.sig !== lastArmorState) {
      lastArmorState = armorState.sig;
      const written = updateArmorSlots(skeletonComponent, asset, armorState);
      for (const slotId of lastArmorWrittenSlots) {
        if (!written.has(slotId)) {
          skeletonComponent.setSlotOverride(slotId, { visible: false, type: 'empty', assetId: '' });
        }
      }
      lastArmorWrittenSlots = written;
    }

    // 头部槽位切换 + 侧向镜像 + 背挂换边（方向键变化时才写覆盖层，避免每帧触碰）。
    // 提取为闭包函数：跳跃 hold 保持期间也调用——空中改变方向时头部/背挂跟随变化
    const applyFacing = () => {
      const facing = sprite?.direction || 'down';
      const key = resolveDirectionKey(facing);
      // 左系朝向（left / 斜左下 SW / 斜左上 NW）默认由整体 flipX 镜像。
      // 资产声明 meta.noMirrorFacing=true 时改用各形态自己的美术（sideL/SW/NW 切片），不再镜像——
      // 一手刀一手盾这类左右不对称角色，镜像会把武器换到另一只手。
      // 混合资产（部分槽位配了专属图、部分靠镜像）无需此开关：渲染器按槽位判定，
      // 配置了专属图的形态（sideL / 与 SE/NE 异图的 SW/NW）自动免镜像，未配置的照旧镜像。
      const wantFlip = isMirroredFacing(facing) && asset.meta?.noMirrorFacing !== true;
      if (sprite.flipX !== wantFlip) sprite.flipX = wantFlip;
      // side 键下 left/right 共用剪辑与侧脸头，头的翻转依赖 facing → 守卫需区分两者
      const facingKey = key === 'side' ? `${key}|${facing}` : key;
      if (facingKey !== lastFacingKey) {
        lastFacingKey = facingKey;
        // 三态头/发槽位资产感知显隐：基准计划按形态切换；「单头槽 + directionOffsets」结构
        // （skirt-girl 系）缺 Side/Back 专用槽时回退保留正面槽——侧面/背面不再空头的头
        const hasHeadSlot = (base, form) => asset.slots.some(slot => slot.id === `${base}${form}`);
        const plan = SKELETON_HEAD_SLOT_PLAN[key];
        if (plan) {
          for (const slot of asset.slots) {
            // 背挂槽泛化判定：挂 back 骨骼即背挂（axeBack/spearBack 及未来盾牌/箭袋等），
            // 背面视角自动水平换边，策划新增背挂槽零代码；头部三态挂 head 骨骼不受影响
            const isBackMount = slot.bone === WEAPON_BACK_BONE;
            const visibility = resolveHeadSlotVisibility(key, slot.id, hasHeadSlot);
            if (visibility === null && !isBackMount) continue;
            if (!slot.attachment) continue;
            // 侧脸基准图朝左（鼻梁在左缘）：附件恒翻为「朝右基准」，
            // 最终朝向由实体 flipX 决定（右行 flip=false→朝右；左行 flip=true→镜像回朝左）
            if (slot.id === 'headSide' || slot.id === 'hairSide') {
              skeletonComponent.setSlotOverride?.(slot.id, { flipX: true });
            }
            // 背面类形态（背面 + 斜后）时背挂武器水平翻转（斧头/长矛换边：正面朝右上 → 背面朝左上）
            if (isBackMount) {
              const wantBackFlip = key === 'up' || key === 'NE' || key === 'NW';
              skeletonComponent.setSlotOverride?.(slot.id, { flipX: wantBackFlip });
              continue;
            }
            skeletonComponent.setSlotOverride?.(slot.id, { visible: visibility });
          }
        }
      }
    };

    // 外部 playClip（系统触发的离散动作：attack/gather/sleep/stretcher…）：
    //   循环剪辑保持到下一次外部切换；非循环剪辑播完自动回归连续状态映射。
    //   离散动作支持方向变体：进入保持时按当前朝向经统一解析器择优
    //   （资产有 attack_side 播方向版，只有裸 attack 播裸版）——保持期内锁朝向不跟随，
    //   连续状态（walk/idle）仍逐帧跟向。裸 walk/idle（AI/移动系统对骨骼实体的
    //   冗余触发）直接放行给连续映射接管，不进保持（避免方向升级后循环剪辑卡死转向）。
    const current = skeletonComponent.currentClip;
    if (current !== lastClip) {
      lastClip = current;
      if (MAPPER_CLIPS.has(current) || current === 'walk' || current === 'idle') {
        mapperHold = '';
      } else {
        mapperHold = current;
        const discrete = resolveDiscreteClip(asset, current, sprite?.direction || 'down');
        if (discrete && discrete.clip !== current) {
          skeletonComponent.playClip(discrete.clip);
          lastClip = discrete.clip;
        }
      }
    }
    // 移动起身（2026-12-03）：恢复操控不自动站立——坐（_posture 硬状态，hold 已过期）
    // 或躺（stretcher 循环 hold 永不过期）都由玩家行走输入打断，清标志回连续状态链。
    // 剧情苏醒等自动起身走既有 playAnimation('idle', force) 链路，不走本分支。
    if (entity._postureWakeOnMove === true && sprite.isWalking === true) {
      entity._postureWakeOnMove = false;
      entity._posture = '';
      entity._postureStandFrom = '';
      mapperHold = '';
    }
    if (mapperHold) {
      // 保持时长按实际播放的剪辑查（方向变体与裸名时长可能不同）
      const holdClip = asset.clips.get(lastClip);
      if (!holdClip || (!holdClip.loop && skeletonComponent.clipTime >= holdClip.durationMs)) {
        mapperHold = '';
      } else {
        applyFacing();
        return;
      }
    }

    // 连续状态 → 剪辑名（优先级从上到下）；剪辑名统一经 AnimationActionResolver 解析
    // （动作为主键、方向为次键：walk_SE 缺失回退 walk_down，再回退裸动作）。
    // 跳跃沿用 SkeletonJumpClip（jump_形态 → 裸 jump → null，与解析器回退链同构）——
    //   单一 jump 剪辑无法同时表达正/侧/背三种身体姿态（侧视膝盖会反关节）。
    //   剪辑播完后停在末帧（骨架组件对非循环剪辑钳制 clipTime），落地后回归行走/待机。
    const rawDirection = sprite?.direction || 'down';
    // 姿态（entity._posture）：硬状态，优先于行走/待机；缺对应剪辑的旧资产自然回退连续状态。
    const posture = POSTURE_KEYS.has(entity._posture) ? entity._posture : '';
    const isMoving = sprite.isWalking === true && sprite.isStopping !== true;
    // 受击（CombatSystem 受击结算写 entity._hurtAt 毫秒时间戳）：按 hurt 剪辑实际时长保持，
    // 移动中也能看到受击动作；剪辑缺失的资产（无 hurt）自然回退连续状态。
    const hurtClip = resolveActionClip(asset, 'hurt', rawDirection)?.clip || '';
    const hurtDurationMs = Number(asset.clips.get(hurtClip)?.durationMs) || 300;
    const hurtActive = Boolean(hurtClip) && Number(entity._hurtAt) > 0
      && performance.now() - Number(entity._hurtAt) < hurtDurationMs;
    // 起身过渡（_postureStandFrom：场景按钮/移动自动起身写入）：播放 stand_from_sit/lie
    // 系列剪辑直到剪辑结束；期间移动输入由场景抑制，避免被 walk 打断成瞬跳站立。
    const standFrom = entity._postureStandFrom === 'sit' || entity._postureStandFrom === 'lie'
      ? entity._postureStandFrom
      : '';
    const standDurationMs = Number(entity._postureStandDurationMs) || 0;
    const standElapsedMs = standFrom
      ? performance.now() - (Number(entity._postureStandStartedAt) || 0)
      : 0;
    const standActive = Boolean(standFrom) && standDurationMs > 0 && standElapsedMs < standDurationMs;
    if (standFrom && !standActive) entity._postureStandFrom = '';
    const standClip = standActive
      ? resolveActionClip(asset, `stand_from_${standFrom}`, rawDirection)?.clip || ''
      : '';
    // 格挡（entity._blocking，CombatSystem.activateBlock 置位）：动作×方向解析——
    // 资产有 block_down/side/up 播方向变体，缺格挡剪辑的旧资产自然回退行走/待机（零回归）。
    const blockClip = entity._blocking === true
      ? resolveActionClip(asset, 'block', rawDirection)?.clip || ''
      : '';
    // 姿态目标剪辑：游泳推进中播 swim；蹲/爬/躺移动播蠕动（crouch_walk / crawl_walk）；静止播姿态剪辑
    let postureClip = '';
    if (posture) {
      if (entity._waterSwimming === true) {
        postureClip = resolveActionClip(asset, 'swim', rawDirection)?.clip || '';
      } else if (isMoving && posture !== 'sit') {
        const moveAction = posture === 'crouch' ? 'crouch_walk' : 'crawl_walk';
        postureClip = resolveActionClip(asset, moveAction, rawDirection)?.clip
          || resolveActionClip(asset, posture, rawDirection)?.clip || '';
      } else {
        postureClip = resolveActionClip(asset, posture, rawDirection)?.clip || '';
      }
    }
    const runClip = (!posture && isMoving && entity._isRunning === true)
      ? (resolveActionClip(asset, 'run', rawDirection)?.clip || '')
      : '';
    let targetClip;
    if (entity.isDead || entity.isDying) targetClip = resolveActionClip(asset, 'death', rawDirection)?.clip || '';
    else if (entity.isSoulState === true) targetClip = resolveActionClip(asset, 'soul', rawDirection)?.clip || '';
    else if (entity._climbing === true) targetClip = resolveActionClip(asset, 'climb_back', rawDirection)?.clip || '';
    else if (entity._jumping === true) {
      targetClip = resolveJumpClipName(asset, resolveDirectionKey(rawDirection)) || '';
    }
    else if (hurtActive) targetClip = hurtClip;
    else if (standClip) targetClip = standClip;
    else if (blockClip) targetClip = blockClip;
    else if (postureClip) targetClip = postureClip;
    else if (runClip) targetClip = runClip;
    // isStopping（松开方向）立即回待机：骨骼模式下 SpriteComponent 帧归零逻辑不跑
    else if (isMoving) {
      targetClip = resolveActionClip(asset, 'walk', rawDirection)?.clip || '';
    } else {
      targetClip = resolveActionClip(asset, 'idle', rawDirection)?.clip || '';
    }
    if (!targetClip || !asset.clips.has(targetClip)) {
      targetClip = asset.defaultClip;
      if (!targetClip) return;
    }

    // 硬状态剪辑对账：外部 playAnimation（walk/idle 等）可能改写实际剪辑，
    // 受击/起身/姿态/跑步仍有效时把实际剪辑拉回目标（起身按真实流逝时间恢复播放进度）。
    const stateClip = hurtActive ? hurtClip : (standClip || postureClip || runClip || '');
    if (stateClip && targetClip === stateClip && skeletonComponent.currentClip !== stateClip) {
      skeletonComponent.playClip(stateClip);
      lastClip = stateClip;
      mapperHold = '';
    }
    if (standClip && targetClip === standClip) {
      const clipDuration = Number(asset.clips.get(standClip)?.durationMs) || standDurationMs;
      // 起身动画按真实时间推进：无论中间是否被外部剪辑改写，恢复后进度连续
      skeletonComponent.clipTime = Math.min(clipDuration, Math.max(0, standElapsedMs));
    }

    if (targetClip === hurtClip && hurtActive && Number(entity._hurtAt) !== lastHurtAt) {
      // 每次受击从头播放：连续挨打时即使 hurt 已是当前剪辑也重播一次（受击反馈不吞帧）
      lastHurtAt = Number(entity._hurtAt);
      skeletonComponent.playClip(hurtClip, true);
      lastClip = hurtClip;
      mapperHold = '';
    } else if (targetClip !== lastClip) {
      // 空中改朝向 → 切到对应形态剪辑时按比例保留播放进度（不重播起跳动作）
      const prev = asset.clips.get(lastClip);
      const next = asset.clips.get(targetClip);
      const jumpSwitch = prev && next && isJumpClipName(lastClip) && isJumpClipName(targetClip);
      const keepTime = jumpSwitch ? skeletonComponent.clipTime : 0;
      skeletonComponent.playClip(targetClip);
      if (jumpSwitch && next) skeletonComponent.clipTime = Math.min(keepTime, next.durationMs);
      lastClip = targetClip;
      mapperHold = '';
    }

    applyFacing();
  };
}
