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

import { BaseGameSceneBehaviors } from './BaseGameSceneBehaviors.js';
import { resolveActionClip } from '../../../src/animation/AnimationActionResolver.js';

const PLAYER_TOGGLE_POSTURES = new Set(['crouch', 'crawl', 'sit', 'lie']);
const POSTURE_DISPLAY_NAMES = Object.freeze({ crouch: '蹲下', crawl: '爬行', sit: '坐下', lie: '躺下' });

/**
 * 通用场景玩法兼容钩子。
 * 保持旧 Scene API，但将采集、死亡与世界交互从组合根分离。
 */
export class BaseGameSceneGameplayHooks extends BaseGameSceneBehaviors {
  /** 移除死亡实体（委托给 EntityLifecycleSystem）。 */
  removeDeadEntities() {
    const removed = this.entityLifecycleSystem.collectDeadEntities(this.entities);
    this.entityStore.removeMany(removed);
    return removed;
  }

  /** 处理 PC 左键点击地上物品的拾取。 */
  handlePickupClick() {
    return this._ensureWorldInteraction().handlePickupClick();
  }

  /** 移动端、手柄适配器和脚本统一交互入口。 */
  enqueueInteract(device = 'virtual') {
    return this.sceneRuntime?.inputRouter?.enqueueInteract?.(device) || null;
  }

  /** 子场景可覆盖死亡结算策略。 */
  resolvePlayerDefeatResolution() {
    return { type: 'normalDeath' };
  }

  /** 默认复活点使用当前 canonical 场景的玩家出生点；具体游戏可追加特殊营地规则。 */
  resolvePlayerRespawnPosition() {
    const sceneId = this.currentSceneId || this.editorSceneId || null;
    const spawn = sceneId
      ? this.context?.services?.placements?.getSpawnPoint?.(sceneId, 'player')
      : null;
    return spawn ? { x: spawn.x, y: spawn.y, label: `${sceneId}入口` } : null;
  }

  onPlayerDefeatResolved(result = {}) {
    const position = result.respawnPosition;
    const location = position?.label || (Number.isFinite(position?.x) && Number.isFinite(position?.y)
      ? `安全点（${Math.round(position.x)}, ${Math.round(position.y)}）`
      : '安全点');
    if (result.type === 'specialFaint') {
      this._showScreenTip(`你被救回并在${location}醒来，没有遗失物资`);
      return;
    }
    const lost = (result.stacks || []).reduce((sum, stack) => sum + stack.quantity, 0);
    this._showScreenTip(lost > 0
      ? `死亡后遗失 ${lost} 份资源，已在${location}复苏，可返回原地拾取`
      : `你在${location}重新醒来，没有遗失资源`);
  }

  /**
   * 仅表示所有世界动作都必须拒绝的硬锁；战斗状态不是硬锁，攻击和跳跃必须继续可用。
   */
  isPlayerActionLocked() {
    const player = this.playerEntity;
    return player?.isDead === true
      || player?.isSoulState === true
      || this.isPlayerDowned?.() === true
      || Boolean(this.playerSoulRespawn?.pending)
      || Boolean(this.playerDeathCountdown?.pending)
      || this.gatheringSystem?.isActiveFor?.(player) === true
      || this.waterFlowSystem?.isActiveFor?.(player) === true
      || this.dialogueSystem?.isDialogueActive?.() === true
      || this._s01s02Coordinator?.isOvernightSleepActive?.() === true
      || this._s01s02Coordinator?.isRecipeActionActiveFor?.(player) === true;
  }

  /**
   * 玩家移动专用锁：与硬锁的区别是采集进行中不锁移动——
   * 玩家走开时位移触发 GatheringSystem 的 interrupt('moved')（走开即中断采集），
   * 其余硬锁（死亡/灵魂/倒地/复活倒计时/配方动作）仍冻结移动。
   */
  isPlayerMovementLocked() {
    const player = this.playerEntity;
    return player?.isDead === true
      || player?.isSoulState === true
      || this.isPlayerDowned?.() === true
      || Boolean(this.playerSoulRespawn?.pending)
      || Boolean(this.playerDeathCountdown?.pending)
      || this.waterFlowSystem?.isActiveFor?.(player) === true
      || this.dialogueSystem?.isDialogueActive?.() === true
      || this._s01s02Coordinator?.isOvernightSleepActive?.() === true
      || this._s01s02Coordinator?.isRecipeActionActiveFor?.(player) === true;
  }

  /**
   * 剧情倒地状态（M4 S02 军团救援）：主角昏倒/被搬运期间禁用一切玩家操作；
   * 由 S02ArmyRescueCoordinator 的 faint/awaken 流程置位与解除。
   */
  isPlayerDowned() {
    return this.playerDowned === true;
  }

  /**
   * 输入设备无关的玩家动作准入。具体攻击资格继续由 canPerformBasicAttack() 负责。
   */
  canPerformPlayerAction(action, actor = this.playerEntity) {
    if (!actor || actor?.isDead === true || actor?.isSoulState === true) return false;
    if (actor === this.playerEntity && this.isPlayerActionLocked()) return false;
    if (action === 'gather' && this.combatSystem?.isInCombat?.() === true) return false;
    return true;
  }

  /** 基础攻击不与战斗态挂钩（战斗非硬锁）；死亡/灵魂等硬锁由 isPlayerActionLocked 统一拒绝。 */
  canPerformBasicAttack() {
    return true;
  }

  /** 播放玩家骨骼/精灵动画（骨骼实体转发 playClip，普通实体走帧动画）。 */
  _playPlayerAnimation(name) {
    this.playerEntity?.getComponent?.('sprite')?.playAnimation?.(name);
  }

  /** 坐/躺姿态开关：PC Z/X、HUD 按钮与 Android 触屏按钮共用入口（再按一次起身）。 */
  toggleSitPosture() {
    return this.togglePlayerPosture('sit');
  }

  toggleLiePosture() {
    return this.togglePlayerPosture('lie');
  }

  /**
   * Z 键循环切换姿态（2026-12-29 需求 26）：
   *   站立 → 蹲下 → 跪着爬下（爬行）→ 坐下 → 躺着 → 站起。
   * 河流里从「躺着」起身时不直接站立，而进入「爬行」状态。
   */
  cyclePlayerPosture() {
    if (this.isPlayerActionLocked()) return false;
    const player = this.playerEntity;
    if (!player || player.isDead === true || player.isDying === true) return false;
    const order = ['crouch', 'crawl', 'sit', 'lie'];
    const current = order.includes(player._posture) ? player._posture : '';
    if (current === 'lie') {
      this.standUpFromPosture(player);
      this._showPostureFloatText(player, player._posture === 'crawl' ? '爬行' : '站起');
      return true;
    }
    const next = current ? order[order.indexOf(current) + 1] : 'crouch';
    this.togglePlayerPosture(next);
    this._showPostureFloatText(player, POSTURE_DISPLAY_NAMES[next] || next);
    return true;
  }

  _showPostureFloatText(player, text) {
    if (!player || !text) return;
    const pos = player.getComponent?.('transform')?.position;
    if (pos && this.floatingTextManager?.addText) {
      this.floatingTextManager.addText(pos.x, (Number(pos.y) || 0) - 64, text, '#e8f4c8');
    }
  }

  /** 地上打滚：离散非循环剪辑经 mapperHold 播一次后自动回到当前姿态（站/蹲/爬/坐/躺均可打滚）。 */
  performGroundRoll() {
    if (this.isPlayerActionLocked()) return false;
    const player = this.playerEntity;
    if (!player || player.isDead === true || player.isDying === true) return false;
    if (this.waterFlowSystem?.getPhase?.(player) === 'sweeping') return false;
    player._postureStandFrom = '';
    player.getComponent?.('sprite')?.playAnimation?.('roll', true);
    this._showPostureFloatText(player, '打滚');
    return true;
  }

  /** 玩家当前是否处于河流/水体中（优先落水系统激活态，其次地形水面查询）。 */
  _isPlayerInRiverWater(player) {
    if (!player) return false;
    if (this.waterFlowSystem?.isActiveFor?.(player) === true) return true;
    const pos = player.getComponent?.('transform')?.position;
    const queryWater = this._terrainCollision?.queryWaterSurfaceAt;
    if (!pos || typeof queryWater !== 'function') return false;
    const terrains = this._terrains instanceof Map
      ? [...this._terrains.values()]
      : (Array.isArray(this._terrains) && this._terrains.length
        ? this._terrains
        : (this.terrain ? [this.terrain] : []));
    if (!terrains.length) return false;
    return Boolean(queryWater.call(this._terrainCollision, terrains, pos.x, pos.y));
  }

  /**
   * 切换玩家姿态（蹲/爬/坐/躺）。
   * 姿态由 PlayerSkeletonStateMapper 映射为对应骨骼剪辑；缺少剪辑的资产回退连续状态。
   */
  togglePlayerPosture(posture) {
    if (!PLAYER_TOGGLE_POSTURES.has(posture)) return false;
    if (this.isPlayerActionLocked()) return false;
    const player = this.playerEntity;
    if (!player || player.isDead === true || player.isDying === true) return false;
    if (player._posture === posture) {
      this.standUpFromPosture(player);
      return true;
    }
    const previous = player._posture || player._postureStandFrom || '';
    player._postureStandFrom = '';
    player._posture = posture;
    player._postureFrom = previous;
    player._postureStartedAt = performance.now();
    player._postureDurationMs = this._resolvePostureDurationMs(player, posture);
    return true;
  }

  _resolvePostureDurationMs(player, posture) {
    const asset = player?.getComponent?.('skeleton')?.skeletonAsset || null;
    const sprite = player?.getComponent?.('sprite');
    const clip = resolveActionClip(asset, posture, sprite?.direction || 'down')?.clip || posture;
    return Math.max(120,
      Number(asset?.clips?.get?.(clip)?.durationMs) || (posture === 'lie' ? 640 : 480));
  }

  /**
   * 起身：播 stand_from_sit / stand_from_lie 过渡；河流里躺着起身改为进入爬行姿态。
   */
  standUpFromPosture(player = this.playerEntity) {
    if (!player) return false;
    const posture = player._posture;
    if (!PLAYER_TOGGLE_POSTURES.has(posture)) return false;
    if (posture === 'lie' && this._isPlayerInRiverWater(player)) {
      player._posture = 'crawl';
      player._postureFrom = 'lie';
      player._postureStartedAt = performance.now();
      player._postureDurationMs = this._resolvePostureDurationMs(player, 'crawl');
      player._postureStandFrom = '';
      return true;
    }
    player._posture = '';
    // standFrom 归一为 sit/lie（映射器与场景起身锁只认这两个键，复用现成 stand_from_* 剪辑）
    const standKind = (posture === 'lie' || posture === 'crawl') ? 'lie' : 'sit';
    const asset = player.getComponent?.('skeleton')?.skeletonAsset || null;
    const sprite = player.getComponent?.('sprite');
    const action = standKind === 'lie' ? 'stand_from_lie' : 'stand_from_sit';
    const clip = resolveActionClip(asset, action, sprite?.direction || 'down')?.clip || action;
    const durationMs = Math.max(120,
      Number(asset?.clips?.get?.(clip)?.durationMs) || (standKind === 'lie' ? 640 : 480));
    player._postureStandFrom = standKind;
    player._postureStandStartedAt = performance.now();
    player._postureStandDurationMs = durationMs;
    // 兜底清理（映射器未运行/资产缺失时也保证过渡不会永久抑制移动）
    this.resourceScope?.setTimeout?.(() => {
      if (player._postureStandFrom === standKind) player._postureStandFrom = '';
    }, durationMs + 80);
    return true;
  }

  harvestByFacing({ silent = false } = {}) {
    if (!this.playerEntity || !this.gatheringSystem) return false;
    if (!this.canPerformPlayerAction('gather')) {
      if (!silent) {
        const message = this.combatSystem?.isInCombat?.() === true
          ? '战斗状态下无法采集'
          : '当前状态无法采集';
        this._showScreenTip(message);
      }
      return false;
    }
    const playerPosition = this.playerEntity.getComponent('transform')?.position;
    if (!playerPosition) return false;
    const candidates = (this.entities || [])
      .filter(entity => entity?.getComponent?.('resourceNode'))
      .map(entity => {
        const position = entity.getComponent('transform')?.position;
        return { entity, distance: position ? Math.hypot(position.x - playerPosition.x, position.y - playerPosition.y) : Infinity };
      })
      .sort((left, right) => left.distance - right.distance);
    const result = this.gatheringSystem.start({ player: this.playerEntity, nodeEntity: candidates[0]?.entity });
    if (!result.ok && !silent) {
      const toolNames = { axe: '斧头', skinningKnife: '剥皮刀' };
      const toolName = toolNames[result.toolType] || '对应工具';
      const messages = {
        gatheringBusy: '正在采集中', nodeDepleted: '资源节点已经耗尽',
        outOfRange: '附近没有可采集资源',
        toolRequired: `徒手无法采集——需要${toolName}`,
        invalidTarget: '附近没有可采集资源',
        stateRequired: result.requiredState === 'climbing' ? '需要攀爬状态才能采摘' : '当前状态无法采集'
      };
      this._showScreenTip(messages[result.code] || '暂时无法采集');
    }
    return result.ok;
  }

  onGatheringEvent(event, data = {}) {
    this.context?.presentation?.gatheringProgress?.handleEvent?.(
      event,
      data,
      this.gatheringSystem?.session?.actor || null
    );
    // 离散动作接线：按节点资源类型播放对应骨骼剪辑（wood=logging 挥斧 / iron=mining 连凿 / 其余=gather 弯腰采摘）；
    // 结束（完成/中断/取消）切回待机——循环动作剪辑的 mapperHold 不会自释放，必须显式回归。
    if (event === 'started') {
      const node = this.gatheringSystem?.session?.node || data?.node || null;
      const clipByType = { wood: 'logging', iron: 'mining', herb: 'gather', food: 'gather' };
      this._playPlayerAnimation(clipByType[node?.resourceType] || 'gather');
      return;
    }
    if (event === 'progress') return;
    if (event === 'completed' || event === 'interrupted') this._playPlayerAnimation('idle');
    this._lastGatheringProgressPercent = null;
    this._hintPresenter?.hideScreen?.('gathering');
    if (event === 'riskTriggered') {
      this._showScreenTip(data.message || '采集产生了意外动静', { title: '采集风险' });
      return;
    }
    if ((event === 'completed' || event === 'interrupted')
      && data.committed === true
      && data.idempotent !== true
      && Number(data.accepted) > 0) {
      const definition = this.gameLoader?.getRegistry?.('items')?.get?.(data.itemId) || {};
      const gainedItem = {
        ...definition,
        id: definition.id || data.itemId,
        definitionId: definition.id || data.itemId,
        name: definition.name || data.itemName || data.itemId || '资源',
        type: definition.type || 'material',
        quantity: Math.max(1, Math.floor(Number(data.accepted) || 1)),
        operationId: data.operationId || null,
        gatheringCommitted: true
      };
      try {
        this.onItemGained(gainedItem, this.playerEntity);
      } catch (error) {
        console.warn('[BaseGameSceneGameplayHooks] gathering item presentation failed', error);
      }
    }
    if (event === 'completed') {
      const itemName = data.itemName || data.itemId || '资源';
      this._showScreenTip(data.toolBroken
        ? `获得 ${itemName} ×${data.accepted}，工具已损毁`
        : `获得 ${itemName} ×${data.accepted}`);
      return;
    }
    if (event !== 'interrupted') return;
    const itemName = data.itemName || data.itemId || '资源';
    const messages = {
      moved: '位置变化导致采集中断',
      damaged: data.accepted > 0 ? `受伤中断，获得 ${itemName} ×${data.accepted}` : '受伤导致采集中断',
      cancelled: '已取消采集',
      inventoryFull: '背包已满，采集未结算',
      insufficientCapacity: '背包容量不足，采集未结算'
    };
    this._showScreenTip(messages[data.code || data.reason] || '采集已中断');
  }

  /** 左键点击地上物品的拾取检测。 */
  tryClickPickup(worldX, worldY) {
    return this._ensureWorldInteraction().tryClickPickup(worldX, worldY);
  }
}

export default BaseGameSceneGameplayHooks;
