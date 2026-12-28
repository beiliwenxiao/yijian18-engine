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
  it('一级 8 向：上=跟随将领、右=全军进攻、下=移动、左=全军撤退、右上=骑兵冲锋、右下=原地防守', () => {
    expect(ARMY_WHEEL_MAIN_ITEMS.length).toBe(8);
    const wheel = makeWheel();
    const angleOf = key => ARMY_WHEEL_MAIN_ITEMS.find(item => item.key === key).angle;
    const pointAt = angle => ({
      x: 200 + Math.cos(angle * Math.PI / 180) * 90,
      y: 200 + Math.sin(angle * Math.PI / 180) * 90
    });
    for (const key of ['escort', 'assault', 'move', 'retreat', 'charge', 'hold']) {
      const p = pointAt(angleOf(key));
      wheel.updatePointer(p.x, p.y);
      expect(wheel.highlighted?.key).toBe(key);
    }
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
    // 转到第 6 项方向（167.14°）→ 命中 index 5 = 圆阵
    const itemAngle = -90 + (360 * 5) / 7;
    const p = {
      x: 200 + Math.cos(itemAngle * Math.PI / 180) * 90,
      y: 200 + Math.sin(itemAngle * Math.PI / 180) * 90
    };
    wheel.updatePointer(p.x, p.y);
    expect(wheel.highlighted?.key).toBe('circle');
    expect(wheel.highlighted?.kind).toBe('formation');
  });

  it('子页进入中心死区无需释放即直接退回上级菜单；停留在中心不连续跳级', () => {
    const wheel = makeWheel();
    // 左下 135° = 阵型二级入口
    const guard = {
      x: 200 + Math.cos(135 * Math.PI / 180) * 90,
      y: 200 + Math.sin(135 * Math.PI / 180) * 90
    };
    wheel.updatePointer(guard.x, guard.y);
    expect(wheel.page).toBe('formation');

    // 回到中心（未释放右键）→ 立即退回一级菜单
    wheel.updatePointer(202, 200);
    expect(wheel.lastCenterBack).toBe(true);
    expect(wheel.visible).toBe(true);
    expect(wheel.page).toBe('main');
    expect(wheel.highlighted).toBe(null);

    // 回到一级菜单后移出可选一级项「全军进攻」
    wheel.updatePointer(290, 200);
    expect(wheel.highlighted?.key).toBe('assault');

    // 一级页中心移动只清高亮，不触发退回
    wheel.updatePointer(202, 200);
    expect(wheel.lastCenterBack).toBe(false);
    expect(wheel.page).toBe('main');
    expect(wheel.release(202, 200)).toMatchObject({ action: 'cancel', item: null });
  });

  it('多级子页连续回到中心时逐层退回，离开中心后再进中心才继续退', () => {
    const wheel = makeWheel();
    wheel.open({ x: 200, y: 200, page: 'banner' });
    wheel.enterPage('armyOrders', { pushCurrent: true });
    wheel.enterPage('armyOrderSub', { pushCurrent: true });
    expect(wheel.page).toBe('armyOrderSub');

    // 第一次进中心：只退一级到 armyOrders，停在中心不继续退
    wheel.updatePointer(200, 200);
    expect(wheel.page).toBe('armyOrders');
    wheel.updatePointer(203, 200);
    expect(wheel.page).toBe('armyOrders');

    // 离开中心再进中心：再退一级到 banner
    wheel.updatePointer(260, 200);
    wheel.updatePointer(200, 200);
    expect(wheel.page).toBe('banner');
  });

  it('置灰项可查询（无骑兵时骑兵冲锋置灰）', () => {
    const wheel = makeWheel();
    wheel.setDisabled(['charge']);
    expect(wheel.isDisabled('charge')).toBe(true);
    expect(wheel.isDisabled('assault')).toBe(false);
  });
});

describe('ArmyCommandWheel 主将大旗无独立右键页', () => {
  it('不再提供 banner 页：指定 page=banner 回退一级指挥轮盘', () => {
    const wheel = new ArmyCommandWheel();
    wheel.open({ x: 200, y: 200, width: 1280, height: 720, page: 'banner' });
    expect(wheel.page).toBe('main');
    expect(wheel.items.map(item => item.key)).toEqual(ARMY_WHEEL_MAIN_ITEMS.map(item => item.key));
    expect(wheel.setBannerMode).toBeUndefined();
  });
});
