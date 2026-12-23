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
  ARMY_WHEEL_MAIN_ITEMS,
  ARMY_WHEEL_BANNER_ITEMS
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

  it('子轮盘回到中心未释放仍留在本级；在中心释放才退回上级菜单', () => {
    const wheel = makeWheel();
    // 左下 135° = 阵型二级入口
    const guard = {
      x: 200 + Math.cos(135 * Math.PI / 180) * 90,
      y: 200 + Math.sin(135 * Math.PI / 180) * 90
    };
    wheel.updatePointer(guard.x, guard.y);
    expect(wheel.page).toBe('formation');

    // 回到中心但未释放：仍留在阵型子页，仅取消高亮
    wheel.updatePointer(202, 200);
    expect(wheel.visible).toBe(true);
    expect(wheel.page).toBe('formation');
    expect(wheel.highlighted).toBe(null);

    // 从中心移出仍可选子项（验证没有提前回落一级页）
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

    // 一级页中心释放 = cancel（由调用方关闭）
    wheel.updatePointer(202, 200);
    expect(wheel.release(202, 200)).toMatchObject({ action: 'cancel', item: null });
  });

  it('置灰项可查询（无骑兵时骑兵冲锋置灰）', () => {
    const wheel = makeWheel();
    wheel.setDisabled(['charge']);
    expect(wheel.isDisabled('charge')).toBe(true);
    expect(wheel.isDisabled('assault')).toBe(false);
  });
});

describe('ArmyCommandWheel 主将大旗页（banner）', () => {
  function makeBannerWheel() {
    const wheel = new ArmyCommandWheel();
    wheel.open({ x: 200, y: 200, width: 1280, height: 720, page: 'banner' });
    return wheel;
  }

  it('banner 页 2 向：上=跟随主将 / 下=停在原地；中心释放保持本页（cancel）', () => {
    expect(ARMY_WHEEL_BANNER_ITEMS.map(item => item.mode)).toEqual(['follow', 'hold']);
    const wheel = makeBannerWheel();
    expect(wheel.page).toBe('banner');
    expect(wheel.items.length).toBe(2);
    wheel.updatePointer(200, 132); // 正上 → 跟随主将
    expect(wheel.highlighted?.mode).toBe('follow');
    wheel.updatePointer(200, 268); // 正下 → 停在原地
    expect(wheel.highlighted?.mode).toBe('hold');
    // 中心释放：大旗页不是子页，不退回 main，返回 cancel 且页面不变（调用方保持待机）
    wheel.updatePointer(202, 200);
    expect(wheel.release(202, 200)).toMatchObject({ action: 'cancel', item: null });
    expect(wheel.page).toBe('banner');
  });

  it('banner 页指针移出环外取消高亮（点环外空白不误选方向项）', () => {
    const wheel = makeBannerWheel();
    wheel.updatePointer(200, 268);
    expect(wheel.highlighted?.key).toBe('hold');
    wheel.updatePointer(200, 420); // 距圆心 220 > radius + slop
    expect(wheel.highlighted).toBe(null);
  });
});
