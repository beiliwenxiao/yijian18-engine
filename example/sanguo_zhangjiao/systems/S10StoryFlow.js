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
 ************************************************************
 * 三国张角传 - P4.1 S10 广城外围剧情检查点编排
 ************************************************************/

import { SceneFlowCoordinator } from '../../../src/core/scene/SceneFlowCoordinator.js';

const cloneData = value => value == null ? value : JSON.parse(JSON.stringify(value));

const s10StoryMethods = {
  async _commitS10StoryCheckpoint({ checkpointId, prepare, successTitle, successMessage }) {
    if (this.currentSceneId !== 'S10' || this._s10StoryBusy || typeof prepare !== 'function') return false;
    const blackboard = this.gameLoader?.blackboard;
    const beforeStory = cloneData(blackboard?.get?.('storyState') || {});
    if (!blackboard) return false;
    const prepared = prepare(beforeStory);
    if (prepared?.idempotent) {
      this._showScreenTip(prepared.message || successMessage, { title: successTitle });
      return true;
    }
    if (!prepared?.ok || !prepared.storyState) {
      this._showScreenTip(prepared?.message || '当前剧情条件不足。', { title: prepared?.title || '尚不能继续' });
      return false;
    }

    this._s10StoryBusy = true;
    blackboard.set('storyState', prepared.storyState);
    try {
      const saved = await this.requestAutoSave({ reason: 'checkpoint', checkpointId, sceneId: 'S10' });
      if (!saved?.ok) throw new Error(saved?.message || saved?.errors?.[0]?.message || 'checkpointFailed');
      this._showScreenTip(successMessage, { title: successTitle });
      return true;
    } catch (error) {
      blackboard.set('storyState', beforeStory);
      this._showScreenTip(`剧情检查点保存失败：${error?.message || error}，状态已回滚。`, { title: '提交失败' });
      return false;
    } finally {
      this._s10StoryBusy = false;
    }
  },

  async commitS10ZhangJiaoDeath() {
    return this._commitS10StoryCheckpoint({
      checkpointId: 'checkpoint.S10.zhangJiaoDeath',
      successTitle: '八月·张角病逝',
      successMessage: '帐中没有军令，只有药味。张角已经病逝；这是不可救援、不可逆转的历史事件。',
      prepare: before => {
        const existing = before.historicalEvents?.['history.zhangjiao.death'];
        if (existing?.committed === true) {
          return { idempotent: true, message: '张角病逝已经写入历史，不存在救援倒计时，也不能重复改写。' };
        }
        if (before.messengerRecallReceived !== true) {
          return { ok: false, message: '尚未收到冀州急召，不能提前进入张角病逝事件。' };
        }
        const event = {
          id: 'history.zhangjiao.death',
          committed: true,
          sceneId: 'S10',
          month: 8,
          rescuable: false,
          operationId: 'story:S10:zhangJiaoDeath'
        };
        return {
          ok: true,
          storyState: {
            ...before,
            month: Math.max(8, Math.floor(Number(before.month) || 0)),
            visitedScenes: [...new Set([...(before.visitedScenes || []), 'S10'])],
            historicalEvents: { ...(before.historicalEvents || {}), [event.id]: event },
            zhangJiaoDied: true,
            zhangJiaoRescueAvailable: false,
            pendingSceneId: null,
            lastCheckpointId: 'checkpoint.S10.zhangJiaoDeath'
          }
        };
      }
    });
  },

  async acknowledgeS10TemporaryCamp() {
    return this._commitS10StoryCheckpoint({
      checkpointId: 'checkpoint.S10.temporaryCamp',
      successTitle: '临时营地评估',
      successMessage: '这里能挡住小股官兵，但离水源远、只能住几天，也不适合筑城。必须拔营沿溪寻找新址。',
      prepare: before => {
        if (before.s10TemporaryCamp?.evaluated === true) {
          return { idempotent: true, message: '临时营地已经评估：可短住、可挡小股官兵，但缺水且不可筑城。' };
        }
        if (before.historicalEvents?.['history.zhangjiao.death']?.committed !== true) {
          return { ok: false, message: '先进入病帐，完成张角病逝事件。' };
        }
        return {
          ok: true,
          storyState: {
            ...before,
            s10TemporaryCamp: {
              evaluated: true,
              active: true,
              canResistSmallRaid: true,
              nearWater: false,
              suitableForConstruction: false,
              maxStayDays: 3,
              continuedFromSpecialFaint: !!before.lastSpecialFaintRescueType,
              rescueType: before.lastSpecialFaintRescueType || null,
              operationId: 'story:S10:temporaryCamp'
            },
            lastCheckpointId: 'checkpoint.S10.temporaryCamp'
          }
        };
      }
    });
  },

  async completeS10CampRelocation() {
    const committed = await this._commitS10StoryCheckpoint({
      checkpointId: 'checkpoint.S10.campRelocation',
      successTitle: '沿溪新址',
      successMessage: '临时营地已经拔除。队伍沿溪找到可长期取水的新址，营建阶段现已开放。',
      prepare: before => {
        if (before.s10CampRelocation?.completed === true) {
          return { idempotent: true, message: '队伍已经沿溪迁至新址，重复交互不会再次推进月份或改变状态。' };
        }
        if (before.s10TemporaryCamp?.evaluated !== true) {
          return { ok: false, message: '先检查临时营地，确认缺水与不可筑城的限制。' };
        }
        return {
          ok: true,
          storyState: {
            ...before,
            s10TemporaryCamp: { ...before.s10TemporaryCamp, active: false },
            s10CampRelocation: {
              completed: true,
              fromSiteId: 'site.s10.temporaryCamp',
              toSiteId: 'site.s10.creekConstruction',
              waterAccess: true,
              suitableForConstruction: true,
              operationId: 'story:S10:campRelocation'
            },
            // B3 根据地：沿溪新营归玩家（第二个营，与 S02 的 camp.s02.field 并存）。
            // 归属事实由任务步骤 state.transaction `story.s10.camp.handover` 写入（单一写入点），
            // 这里只做运行时登记，保证军营容器与粮草账本立即可用。
            constructionSiteUnlocked: true,
            constructionSiteId: 'site.s10.creekConstruction',
            lastCheckpointId: 'checkpoint.S10.campRelocation'
          }
        };
      }
    });
    if (committed !== true) return committed;
    // 运行时落归属：军营注册进粮草账本，军营段粮草条与军团层入口随之可用（种子已在 logistics.camps）
    const ledger = this.scene?.foodLedgerSystem;
    if (ledger?.registerCamp) {
      const armyId = this.scene.s02ArmyRescueCoordinator?._playerArmyId?.()
        || this.scene.playerArmyId || 'army.player.escort';
      const storyNow = this.gameLoader?.blackboard?.get?.('storyState') || {};
      const completedLevel = storyNow.s10Construction?.completed === true ? 2 : 1;
      // 营心世界坐标（S10 溪畔迁营：营火/拒马/栅栏/箭塔围合区域中心；块偏移换算）
      const sceneOffset = this.scene?._worldLoadResult?.worldIndex?.getOffset?.('S10') || { x: 0, y: 0 };
      ledger.registerCamp({
        campId: 'camp.s10.creek', level: completedLevel, stock: null,
        ownerArmyId: armyId, ownerFactionId: 'player',
        position: { x: 520 + (Number(sceneOffset.x) || 0), y: 220 + (Number(sceneOffset.y) || 0) },
        sceneId: 'S10'
      });
      if (completedLevel >= 2) {
        // 施工已完成直接登记 L2：同时套用 L2 蓝图布局（对比叠加，任务建成的营火/箭塔不重复生成）。
        this.scene?.s02ArmyRescueCoordinator?.campFoundation?.applyCampLevelByBlueprint?.('camp.s10.creek', 2, {
          silent: true,
          taskBuiltKeys: ['campfire', 'barricade', 'simpleWall', 'arrowTower']
        });
      }
      // S10 新营是独立据点（营地）：军团与它一对一绑定；S02 旧营的库存不自动搬迁或共享。
      // nodeId = 大地图逻辑节点（据点自有 id，供军令引用，不与场景 id 混用）。
      ledger.bindArmySettlement?.(armyId, {
        id: 'camp.s10.creek', kind: 'camp', nodeId: 'city.s10', name: '广宗城外大营'
      });
    }
    this.scene?.syncCampContainers?.();
    return true;
  }
};

export class S10StoryCoordinator extends SceneFlowCoordinator {
  constructor(scene) {
    super(scene, s10StoryMethods, { name: 'S10StoryCoordinator' });
  }
}

export default S10StoryCoordinator;