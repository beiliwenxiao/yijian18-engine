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

import { describe, it, expect } from 'vitest';
import {
  ArmyCommandWheel,
  ARMY_WHEEL_MAIN_ITEMS
} from './ArmyCommandWheel.js';

const SEVEN_FORMATIONS = [
  { key: 'square', label: '方阵' },
  { key: 'line', label: '横阵' },
  { key: 'wedge', label: '锋矢' },
  { key: 'crane', label: '鹤翼' },
  { key: 'fishscale', label: '鱼鳞' },
  { key: 'circle', label: '圆阵' },
  { key: 'echelon', label: '雁行' }
];

function makeWheel() {
  const wheel = new ArmyCommandWheel();
  wheel.setSources({
    formations: SEVEN_FORMATIONS,
    constructions: [{ key: 'caltrops', label: '鹿角' }, { key: 'pit', label: '挖坑' }, { key: 'fortify', label: '筑城' }]
  });
  wheel.open({ x: 200, y: 200, width: 1280, height: 720 });
  return wheel;
}

describe('ArmyCommandWheel 战场指挥轮盘', () => {
  it('一级 8 向：上=跟随主将（二级菜单）、右=全军进攻、下=移动、左=全军撤退、右上=骑兵冲锋、右下=原地防守', () => {
    expect(ARMY_WHEEL_MAIN_ITEMS.length).toBe(8);
    const wheel = makeWheel();
    const angleOf = key => ARMY_WHEEL_MAIN_ITEMS.find(item => item.key === key).angle;
    const pointAt = angle => ({
      x: 200 + Math.cos(angle * Math.PI / 180) * 90,
      y: 200 + Math.sin(angle * Math.PI / 180) * 90
    });
    for (const key of ['assault', 'move', 'retreat', 'charge', 'hold']) {
      const p = pointAt(angleOf(key));
      wheel.updatePointer(p.x, p.y);
      expect(wheel.highlighted?.key).toBe(key);
    }
    // 正上方 escort 为「跟随主将」二级菜单入口
    const escortDef = ARMY_WHEEL_MAIN_ITEMS.find(item => item.key === 'escort');
    expect(escortDef.kind).toBe('submenu');
    expect(escortDef.page).toBe('followScale');
    expect(escortDef.label).toBe('跟随主将');
  });

  it('跟随主将二级页：7 个军制档位（默认全军高亮），可选定规模并返回上级', () => {
    const wheel = makeWheel();
    wheel.setCurrentFollowScale('dui');
    wheel.enterPage('followScale', { pushCurrent: true });
    const labels = wheel.items.map(i => i.label);
    expect(labels).toEqual(['全军', '1伍', '1什', '1队', '1屯', '1曲', '1部']);
    const current = wheel.items.find(i => i.current === true);
    expect(current?.scale).toBe('dui');

    wheel.setCurrentFollowScale('all');
    const allItem = wheel.items.find(i => i.scale === 'all');
    expect(allItem.current).toBe(true);
    expect(allItem.label).toBe('全军');

    // 直接验证选项结构可供 _executeItem 消费
    expect(wheel.items.every(i => i.kind === 'followScale')).toBe(true);
    expect(wheel.backToParent()).toBe(true);
    expect(wheel.page).toBe('main');
  });

  it('移到中心死区取消高亮；关闭后不可见', () => {
    const wheel = makeWheel();
    wheel.updatePointer(260, 200); // 右 → 全军进攻
    expect(wheel.highlighted?.key).toBe('assault');
    wheel.updatePointer(204, 202); // 距中心 < 22 → 取消
    expect(wheel.highlighted).toBe(null);
    wheel.close();
    expect(wheel.visible).toBe(false);
  });

  it('指向「阵型」切入二级页，需偏离进入方向后才可选阵型', () => {
    const wheel = makeWheel();
    // 左下 135° = 阵型二级入口
    const guard = {
      x: 200 + Math.cos(135 * Math.PI / 180) * 90,
      y: 200 + Math.sin(135 * Math.PI / 180) * 90
    };
    wheel.updatePointer(guard.x, guard.y);
    expect(wheel.page).toBe('formation');
    expect(wheel.highlighted).toBe(null); // 刚切入不选中
    // 仍在进入方向附近（<22°）→ 仍不选中
    const same = {
      x: 200 + Math.cos(140 * Math.PI / 180) * 90,
      y: 200 + Math.sin(140 * Math.PI / 180) * 90
    };
    wheel.updatePointer(same.x, same.y);
    expect(wheel.highlighted).toBe(null);
    // 伏兵占首位后「圆阵」角度取实际 items 中的 angle（共 8 项：1 伏兵 + 7 阵型）
    expect(wheel.items[0].key).toBe('action:ambush');
    const itemAngle = wheel.items.find(item => item.key === 'circle').angle;
    const p = {
      x: 200 + Math.cos(itemAngle * Math.PI / 180) * 90,
      y: 200 + Math.sin(itemAngle * Math.PI / 180) * 90
    };
    wheel.updatePointer(p.x, p.y);
    expect(wheel.highlighted?.key).toBe('circle');
    expect(wheel.highlighted?.kind).toBe('formation');
  });

  it('按住时子轮回中心只清高亮留在本级；在中心释放才退回上级菜单', () => {
    const wheel = makeWheel();
    // 左下 135° = 阵型二级入口
    const guard = {
      x: 200 + Math.cos(135 * Math.PI / 180) * 90,
      y: 200 + Math.sin(135 * Math.PI / 180) * 90
    };
    wheel.updatePointer(guard.x, guard.y);
    expect(wheel.page).toBe('formation');

    // 按住时回到中心（未释放右键）：仍留在阵型子页，仅取消高亮
    wheel.updatePointer(202, 200);
    expect(wheel.visible).toBe(true);
    expect(wheel.page).toBe('formation');
    expect(wheel.highlighted).toBe(null);

    // 从中心移出仍可选子项（验证按住期间没有提前回落一级页）
    const itemAngle = -90 + (360 * 5) / 7;
    wheel.updatePointer(
      200 + Math.cos(itemAngle * Math.PI / 180) * 90,
      200 + Math.sin(itemAngle * Math.PI / 180) * 90
    );
    expect(wheel.highlighted?.key).toBe('circle');

    // 再次回到中心并释放 → 退回上级一级菜单，轮盘保持打开
    wheel.updatePointer(202, 200);
    expect(wheel.release(202, 200)).toMatchObject({ action: 'back', item: null });
    expect(wheel.visible).toBe(true);
    expect(wheel.page).toBe('main');
    expect(wheel.highlighted).toBe(null);

    // 回到一级菜单后移出可选一级项「全军进攻」
    wheel.updatePointer(290, 200);
    expect(wheel.highlighted?.key).toBe('assault');

    // 一级页中心释放 = cancel
    wheel.updatePointer(202, 200);
    expect(wheel.release(202, 200)).toMatchObject({ action: 'cancel', item: null });
  });

  it('backToParent 每次只退一级，根页返回 false', () => {
    const wheel = makeWheel();
    wheel.open({ x: 200, y: 200, page: 'banner' });
    wheel.enterPage('armyOrders', { pushCurrent: true });
    wheel.enterPage('muster', { pushCurrent: true });
    expect(wheel.page).toBe('muster');

    expect(wheel.backToParent()).toBe(true);
    expect(wheel.page).toBe('armyOrders');
    expect(wheel.backToParent()).toBe(true);
    expect(wheel.page).toBe('banner');
    expect(wheel.backToParent()).toBe(false);
  });

  it('置灰项可查询（无骑兵时骑兵冲锋置灰）', () => {
    const wheel = makeWheel();
    wheel.setDisabled(['charge']);
    expect(wheel.isDisabled('charge')).toBe(true);
    expect(wheel.isDisabled('assault')).toBe(false);
  });
});

describe('ArmyCommandWheel 主将大旗与军团调度页', () => {
  it('banner 根页为招兵 / 打扫战场 / 军团调度 / 战场建造 / 跟随主将 / 寨门开关 / 扎营，并支持 setDynamicPage 动态更新', () => {
    const wheel = new ArmyCommandWheel();
    wheel.open({ x: 200, y: 200, width: 1280, height: 720, page: 'banner' });
    expect(wheel.page).toBe('banner');
    expect(wheel.items.map(item => item.label))
      .toEqual(['招兵', '打扫战场', '军团调度', '战场建造', '跟随主将', '寨门开关', '扎营']);

    // 动态根页项：跟随中显示「停止跟随」，切为停止后显示「跟随主将」
    wheel.setDynamicPage('banner', [
      { key: 'bannerMoveMode', label: '停止跟随', kind: 'bannerMoveMode', mode: 'stop' },
      { key: 'gateSwitch', label: '寨门开关', kind: 'submenu', page: 'bannerGatePick' }
    ]);
    expect(wheel.items.map(item => item.label)).toEqual(['停止跟随', '寨门开关']);
    wheel.setDynamicPage('banner', [{ key: 'bannerMoveMode', label: '跟随主将', kind: 'bannerMoveMode', mode: 'follow' }]);
    expect(wheel.items[0]).toMatchObject({ label: '跟随主将', mode: 'follow' });
  });

  it('armyOrders 页渲染动态直达项，formation 页首项为伏兵', () => {
    const wheel = new ArmyCommandWheel();
    wheel.open({ x: 200, y: 200, page: 'armyOrders' });
    wheel.setDynamicPage('armyOrders', [
      { key: 'mapArmyRing', label: '地图军令', kind: 'mapArmyRing', angle: -90, disabled: false },
      { key: 'cancelArmyOrder', label: '取消军令', kind: 'cancelArmyOrder', angle: 180, disabled: true }
    ]);
    expect(wheel.items.map(item => item.key)).toEqual(['mapArmyRing', 'cancelArmyOrder']);
    expect(wheel.isDisabled('cancelArmyOrder')).toBe(true);

    wheel.enterPage('formation');
    expect(wheel.items[0]).toMatchObject({ key: 'action:ambush', kind: 'ambush' });
    expect(wheel.enterPage('armyOrderSub').page).toBe('formation');
  });
});
