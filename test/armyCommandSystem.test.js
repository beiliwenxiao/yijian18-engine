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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArmyCommandSystem, ARMY_SELECTION_SLOTS } from '../src/systems/ArmyCommandSystem.js';
import { SquadMemberComponent } from '../src/ecs/components/SquadMemberComponent.js';
import { CommandStateComponent, ARMY_STANCES } from '../src/ecs/components/CommandStateComponent.js';
import { ISO45_CAMP_ELLIPSE } from '../src/core/blueprint/BlueprintFenceGeometry.js';

/** 构造带 transform/movement/combat/squadMember/commandState 的最小模拟实体。 */
function makeUnit(id, { x = 0, y = 0, armyId = 'army.s02.guard', formationIndex = 0, speed = 90 } = {}) {
  const components = new Map([
    ['transform', { position: { x, y } }],
    ['movement', { speed, velocity: { x: 0, y: 0 }, setPath() {}, clearPath() {} }],
    ['combat', { attackRange: 40, attackCooldown: 1500 }],
    ['sprite', { playAnimation: vi.fn() }]
  ]);
  const entity = {
    id,
    isDead: false,
    getComponent: type => components.get(type) || null,
    addComponent: component => components.set(component.type, component)
  };
  entity.addComponent(new SquadMemberComponent({ armyId, formationIndex }));
  entity.addComponent(new CommandStateComponent({ stance: 'hold' }));
  return entity;
}

/** 构造敌对目标（野狼）。transform 为稳定对象（测试内可位移模拟敌动）。 */
function makeEnemy(id, { x = 0, y = 0 } = {}) {
  const components = { transform: { position: { x, y } } };
  return {
    id,
    type: 'enemy',
    faction: 'enemy',
    isDead: false,
    isDying: false,
    getComponent: type => components[type] || null
  };
}

describe('ArmyCommandSystem 军团指挥（M1 编组与命令）', () => {
  let system;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
  });

  it('编组注册幂等；选择槽位循环覆盖 2 槽（武将⇄全军，摊平后无分队层）', () => {
    const unitA = makeUnit('u1');
    const unitB = makeUnit('u2');
    expect(system.registerUnit(unitA, { armyId: 'army.s02.guard' })).toBe(true);
    expect(system.registerUnit(unitA, {})).toBe(false); // 幂等
    system.registerUnit(unitB, {});
    expect(system.getUnitCount()).toBe(2);

    expect(system.getSelectionSlot()).toBe('commander');
    system.cycleSelection(1);
    expect(system.getSelectionSlot()).toBe('all');
    system.cycleSelection(-1);
    expect(system.getSelectionSlot()).toBe('commander');
    // 循环回绕：连续正向 2 次回到原点
    for (let index = 0; index < ARMY_SELECTION_SLOTS.length; index++) system.cycleSelection(1);
    expect(system.getSelectionSlot()).toBe('commander');
  });

  it('选择过滤器：全军返回全部、武将返回空', () => {
    system.registerUnit(makeUnit('u1', { x: 100, y: 100 }), {});
    system.registerUnit(makeUnit('u2', { x: 200, y: 100 }), {});

    system.setSelection('all');
    expect(system.getSelectedUnits().map(unit => unit.id)).toEqual(['u1', 'u2']);
    expect(system.hasSquadSelection()).toBe(true);

    system.setSelection('commander');
    expect(system.getSelectedUnits()).toEqual([]);
    expect(system.hasSquadSelection()).toBe(false);
  });

  it('点选与框选：自定义选择命中最近单位，空框清空选择', () => {
    system.registerUnit(makeUnit('u1', { x: 100, y: 100 }), {});
    system.registerUnit(makeUnit('u2', { x: 130, y: 100 }), {});

    // 点选命中最近
    expect(system.selectUnitAt({ x: 105, y: 100 })).toBe(true);
    expect(system.getSelectedUnits().map(unit => unit.id)).toEqual(['u1']);

    // 框选命中两个
    expect(system.selectUnitsInRect({ minX: 90, minY: 90, maxX: 140, maxY: 110 })).toBe(2);
    expect(system.getSelectedUnits().length).toBe(2);

    // 空框清空回武将
    expect(system.selectUnitsInRect({ minX: 0, minY: 0, maxX: 10, maxY: 10 })).toBe(0);
    expect(system.getSelectionSlot()).toBe('commander');
    expect(system.getSelectedUnits()).toEqual([]);

    // 点空地不选中
    expect(system.selectUnitAt({ x: 999, y: 999 })).toBe(false);
  });

  it('移动下令：阵型目标点写入 commandState.goal + 全部到位即达成（无倒计时延迟）', () => {
    const unitA = makeUnit('u1', { x: 0, y: 0 });
    const unitB = makeUnit('u2', { x: 10, y: 0 });
    system.registerUnit(unitA, { armyId: 'army.s02.guard', formationIndex: 0 });
    system.registerUnit(unitB, { armyId: 'army.s02.guard', formationIndex: 1 });

    system.setSelection('all');
    const result = system.orderMove({ x: 500, y: 300 });
    expect(result.ok).toBe(true);
    expect(result.count).toBe(2);
    expect(result.duration).toBeUndefined();

    // 阵型点：两单位水平并列，间距 64（≈2 身位，2026-12-22 加宽），围绕目标点分布；
    // 2026-12-06 兵种自动站位倒挂修正：rank 0 取投影排序末位槽位（+32），并列深浅按下标破序
    const goalA = unitA.getComponent('commandState').goal;
    const goalB = unitB.getComponent('commandState').goal;
    expect(goalA.x).toBeCloseTo(500 + 32);
    expect(goalB.x).toBeCloseTo(500 - 32);
    expect(Math.abs(goalA.y - goalB.y)).toBeLessThan(0.01);

    // 未到位 → 未达成（即使推进大量时间，用户裁定取消倒计时延迟）
    const order = system.getActiveOrder();
    expect(order.done).toBe(false);
    system.update(10);
    expect(order.done).toBe(false);

    // 全部到位 → 立即达成
    unitA.getComponent('transform').position = { x: goalA.x, y: goalA.y };
    unitB.getComponent('transform').position = { x: goalB.x, y: goalB.y };
    system.update(0.016);
    expect(order.done).toBe(true);
  });

  it('无选择时下令拒绝；tryHandleMoveOrder 仅在编组选择+右键未处理时接管', () => {
    system.registerUnit(makeUnit('u1', { x: 0, y: 0 }), {});
    system.setSelection('commander');
    expect(system.orderMove({ x: 100, y: 100 }).ok).toBe(false);

    const clicks = [];
    const inputManager = {
      isMouseClicked: () => clicks.at(-1)?.down ?? false,
      getMouseButton: () => clicks.at(-1)?.button ?? 0,
      isMouseClickHandled: () => clicks.at(-1)?.handled ?? false,
      getMousePosition: () => ({ x: 50, y: 50 }),
      getMouseWorldPosition: () => ({ x: 500, y: 300 }),
      markMouseClickHandled: () => { clicks.at(-1).handled = true; }
    };
    system.setInputManager(inputManager);
    const camera = { screenToWorld: (x, y) => ({ x: x + 450, y: y + 250 }) };

    // 武将选择 → 不接管
    system.setSelection('commander');
    clicks.push({ down: true, button: 2, handled: false });
    expect(system.tryHandleMoveOrder(camera)).toBe(false);

    // 编组选择 + 右键未处理 → 接管并标记 handled
    system.setSelection('all');
    expect(system.tryHandleMoveOrder(camera)).toBe(true);
    expect(clicks.at(-1).handled).toBe(true);
    expect(system.getActiveOrder().goal).toEqual({ x: 500, y: 300 });

    // 已处理的点击不重复接管
    expect(system.tryHandleMoveOrder(camera)).toBe(false);
  });
});

describe('ArmyCommandSystem 姿态机（M2）', () => {
  let system;
  let combatSystem;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
    combatSystem = { performAttack: vi.fn() };
    system.setCombatSystem(combatSystem);
  });

  it('applyStance：写入选中单位 commandState，hold 记录驻守点；未知/无选择拒绝', () => {
    const unit = makeUnit('u1', { x: 120, y: 80 });
    system.registerUnit(unit, {});
    system.setSelection('all');

    const miss = system.applyStance('assault');
    expect(miss).toEqual({ ok: true, count: 1, stance: 'assault' });
    expect(unit.getComponent('commandState').stance).toBe('assault');
    expect(system.getSelectionSlot()).toBe('commander'); // M5：发完自动回武将

    // hold 记录驻守点为当前位置（重新选择后再发）
    system.setSelection('all');
    expect(system.applyStance('hold').ok).toBe(true);
    expect(unit.getComponent('commandState').stance).toBe('hold');
    expect(unit.getComponent('commandState').post).toEqual({ x: 120, y: 80 });

    // 未知姿态 / 无选择
    system.setSelection('commander');
    expect(system.applyStance('assault').ok).toBe(false);
    system.setSelection('all');
    expect(system.applyStance('no.such').ok).toBe(false);
  });

  it('全速进攻：警戒内敌人 → 追击（速度 1.25x）；进攻击程内 → 停下走正规攻击', () => {
    const unit = makeUnit('u1', { x: 0, y: 0 });
    system.registerUnit(unit, {});
    system.setSelection('all');
    system.applyStance('assault');

    const enemy = makeEnemy('wolf1', { x: 200, y: 0 });
    system.setEnemies([enemy]);
    system.updateStances();

    // 追击：velocity 朝敌人，幅度 = 90 × 1.25
    let velocity = unit.getComponent('movement').velocity;
    expect(velocity.x).toBeCloseTo(112.5);
    expect(velocity.y).toBeCloseTo(0);

    // 接敌：距离 30 ≤ 40+8 → 停止 + performAttack（走正规击杀链）
    enemy.getComponent('transform').position = { x: 30, y: 0 };
    system.updateStances();
    velocity = unit.getComponent('movement').velocity;
    expect(velocity.x).toBe(0);
    expect(velocity.y).toBe(0);
    expect(combatSystem.performAttack).toHaveBeenCalledWith(unit, enemy, expect.any(Number));
  });

  it('原地防守：敌进攻击程接战，超出驻守点脱离半径则脱锁回归', () => {
    const unit = makeUnit('u1', { x: 100, y: 100 });
    system.registerUnit(unit, {});
    system.setSelection('all');
    system.applyStance('hold'); // post = (100,100)

    // 敌进入攻击范围（30 ≤ 40+8）→ 接战
    const enemyNear = makeEnemy('wolf1', { x: 130, y: 100 });
    system.setEnemies([enemyNear]);
    system.updateStances();
    expect(combatSystem.performAttack).toHaveBeenCalled();

    // 敌距驻守点 400 > 320 脱离半径 → 无视威胁，回归驻守点（单位先位移模拟追出）
    combatSystem.performAttack.mockClear();
    unit.getComponent('transform').position = { x: 300, y: 100 };
    const enemyFar = makeEnemy('wolf2', { x: 500, y: 100 });
    system.setEnemies([enemyFar]);
    system.updateStances();
    const velocity = unit.getComponent('movement').velocity;
    expect(velocity.x).toBeLessThan(0); // 朝驻守点（西）移动
    expect(combatSystem.performAttack).not.toHaveBeenCalled();
  });

  it('缓慢推进：向目标移动速度 0.6x；快速逃命：远离敌人 1.5x 且不攻击', () => {
    const unitA = makeUnit('u1', { x: 0, y: 0 });
    system.registerUnit(unitA, {});
    system.setSelection('all');
    system.applyStance('advance');
    system.setSelection('all'); // M5：applyStance 后选择已清空，重新选择再下令

    // 无敌情、有移动目标 → 0.6x 推进
    system.orderMove({ x: 300, y: 0 });
    system.updateStances();
    expect(unitA.getComponent('movement').velocity.x).toBeCloseTo(54); // 90 × 0.6

    // 快速逃命：敌在西侧 → 向东逃离 1.5x，不攻击
    const unitB = makeUnit('u2', { x: 100, y: 100 });
    system.registerUnit(unitB, { armyId: 'army.b' });
    system.setSelection('all');
    system.applyStance('flee');
    const enemy = makeEnemy('wolf1', { x: 40, y: 100 });
    system.setEnemies([enemy]);
    system.updateStances();
    const velocity = unitB.getComponent('movement').velocity;
    expect(velocity.x).toBeGreaterThan(0); // 远离（向东）
    expect(Math.hypot(velocity.x, velocity.y)).toBeCloseTo(135); // 90 × 1.5
    expect(combatSystem.performAttack).not.toHaveBeenCalled();
  });

  it('getSelectedStance：选中单位姿态一致才返回；命令面板按钮点击应用姿态', () => {
    const unitA = makeUnit('u1', { x: 0, y: 0 });
    const unitB = makeUnit('u2', { x: 20, y: 0 });
    system.registerUnit(unitA, {});
    system.registerUnit(unitB, { armyId: 'army.s02.guard', formationIndex: 1 });
    system.setSelection('all');
    expect(system.getSelectedStance()).toBe('hold');

    system.applyStance('flee');
    // M5：姿态指令后自动回武将（选择清空），姿态数据仍写在单位上
    expect(system.getSelectionSlot()).toBe('commander');
    expect(unitA.getComponent('commandState').stance).toBe('flee');

    // HUD 姿态按钮点击 → applyStance（按钮位置由 render 生成，此处直接注入模拟）
    const hud = {
      _stanceButtons: ARMY_STANCES.map((stance, index) => ({
        stanceKey: stance.key,
        x: index * 80, y: 0, width: 76, height: 28
      })),
      handleMouseClick(x, y, button) {
        if (button !== 'left') return false;
        for (const item of this._stanceButtons) {
          if (x >= item.x && x <= item.x + item.width && y >= item.y && y <= item.y + item.height) {
            system.applyStance(item.stanceKey);
            system.pendingStance = item.stanceKey;
            return true;
          }
        }
        return false;
      }
    };
    system.setSelection('all');
    expect(hud.handleMouseClick(80 + 10, 14, 'left')).toBe(true); // 第 2 个按钮 = 原地防守
    expect(unitA.getComponent('commandState').stance).toBe('hold');
    expect(system.getSelectionSlot()).toBe('commander'); // 发完指令自动回武将
    expect(hud.handleMouseClick(0, 14, 'right')).toBe(false); // 非左键不消费
  });
});

describe('ArmyCommandSystem 特殊命令收口（任务驱动建造）', () => {
  let system;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
    const unitA = makeUnit('u1', { x: 0, y: 0 });
    const unitB = makeUnit('u2', { x: 20, y: 0 });
    system.registerUnit(unitA, {});
    system.registerUnit(unitB, { armyId: 'army.s02.guard', formationIndex: 1 });
    system.setSelection('all');
  });

  it('守城姿态：applyStance 接受 garrison（大脱离半径驻守）', () => {
    expect(system.applyStance('garrison').ok).toBe(true);
    // M5：applyStance 后自动回武将，但姿态数据写在单位上
    expect(system.getSelectionSlot()).toBe('commander');
    expect(system.units.get('u1').entity.getComponent('commandState').stance).toBe('garrison');
  });

  it('startConstruction：任务驱动建造流（士兵到位→施工倒计时→完成回调）', () => {
    const completions = [];
    system.onConstructionComplete = (commandKey, pos, def) => completions.push({ commandKey, pos, def });

    expect(system.startConstruction('no.such', { x: 300, y: 200 }).ok).toBe(false); // 未知命令
    const placed = system.startConstruction('caltrops', { x: 300, y: 200 });
    expect(placed.ok).toBe(true);
    expect(placed.phase).toBe('moving');
    const job = system.constructionJob;
    expect(job.phase).toBe('moving');
    expect(job.builders).toEqual(['u1', 'u2']);
    expect(system.isBlockedAt(300, 200)).toBe(false); // 未完成不阻挡

    // 士兵未到位 → 停留 moving
    system.updateConstruction(1);
    expect(job.phase).toBe('moving');

    // 士兵到位 → building 倒计时
    for (const id of job.builders) {
      const unit = system.units.get(id);
      const goal = unit.entity.getComponent('commandState').goal;
      unit.entity.getComponent('transform').position = { x: goal.x, y: goal.y };
    }
    system.updateStances(); // 建造覆盖：builder 站定（velocity 0）
    expect(unit0VelocityZero(system)).toBe(true);
    system.updateConstruction(1);
    expect(job.phase).toBe('building');

    // 倒计时结束 → 完成回调 + 工程物阻挡生效
    system.updateConstruction(job.total + 0.1);
    expect(system.constructionJob).toBe(null);
    expect(completions).toHaveLength(1);
    expect(completions[0].commandKey).toBe('caltrops');
    expect(system.constructions).toHaveLength(1);
    expect(system.isBlockedAt(300, 200)).toBe(true);
    expect(system.isBlockedAt(400, 300)).toBe(false);
  });

  function unit0VelocityZero(system) {
    for (const unit of system.units.values()) {
      const velocity = unit.entity.getComponent('movement').velocity;
      if (velocity.x !== 0 || velocity.y !== 0) return false;
    }
    return true;
  }
});

/** 构造倒地伤员（玩家主角，M4 搬运目标）。 */
function makeBody(id, { x = 0, y = 0 } = {}) {
  const components = new Map([
    ['transform', { position: { x, y } }],
    ['movement', { speed: 150, velocity: { x: 0, y: 0 } }],
    ['sprite', { playAnimation: vi.fn() }]
  ]);
  return {
    id,
    type: 'player',
    faction: 'player',
    isDead: false,
    isDying: false,
    getComponent: type => components.get(type) || null
  };
}

describe('ArmyCommandSystem 搬运玩法（担架载具：触发框招募 + 玩家驾驶）', () => {
  let system;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
    system.registerUnit(makeUnit('u1', { x: 0, y: 0 }), {});
    system.registerUnit(makeUnit('u2', { x: 24, y: 0 }), { armyId: 'army.s02.guard', formationIndex: 1 });
    system.setSelection('all');
  });

  it('搬运目标注册：setRescueTarget/clearRescueTarget；无效实体拒绝', () => {
    const body = makeBody('body', { x: 200, y: 100 });
    expect(system.setRescueTarget(body, { goal: { x: 500, y: 300 }, regionId: 'S02-camp-rescue' })).toBe(true);
    expect(system.getRescueTarget().entity).toBe(body);
    expect(system.getRescueTarget().goal).toEqual({ x: 500, y: 300 });
    expect(system.getRescueTarget().carrying).toBe(false);

    expect(system.setRescueTarget(null, {})).toBe(false);
    system.clearRescueTarget();
    expect(system.getRescueTarget()).toBe(null);
  });

  it('触发框招募：两名士兵走近伤员 → 自动挂载（无需救援指令）；仅一人不挂载', () => {
    const body = makeBody('body', { x: 200, y: 0 });
    system.setRescueTarget(body, { goal: { x: 600, y: 0 }, regionId: 'S02-camp-rescue' });

    // 两名士兵都远离触发框（96 半径外）→ 不挂载
    system.units.get('u1').entity.getComponent('transform').position = { x: 20, y: 0 };
    system.units.get('u2').entity.getComponent('transform').position = { x: 320, y: 0 };
    const starts = [];
    system.onCarryStart = payload => starts.push(payload);
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(false);
    expect(starts).toHaveLength(0);

    // u2 走进触发框，u1 仍在框外 → 仅 1 人不挂载
    system.units.get('u2').entity.getComponent('transform').position = { x: 230, y: 0 };
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(false);

    // u1 也走近 → 自动挂载：两名最近士兵成为担架兵
    system.units.get('u1').entity.getComponent('transform').position = { x: 190, y: 0 };
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(true);
    expect(starts).toHaveLength(1);
    expect(system.getRescueTarget().bearers).toEqual(['u1', 'u2']);
    for (const id of ['u1', 'u2']) {
      const command = system.units.get(id).entity.getComponent('commandState');
      expect(command.carryState).toBe('carrying');
      expect(command.stance).toBe('rescue');
    }
  });

  it('搬运态（玩家驾驶）：伤员不被自动拖动；担架兵按航向左右刚性贴位；抵达 → onRescueComplete', () => {
    const body = makeBody('body', { x: 200, y: 0 });
    system.setRescueTarget(body, { goal: { x: 600, y: 0 }, regionId: 'S02-camp-rescue' });
    system.units.get('u1').entity.getComponent('transform').position = { x: 190, y: 0 };
    system.units.get('u2').entity.getComponent('transform').position = { x: 230, y: 0 };
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(true);

    // 玩家未输入（速度 0）→ 组合体不自动移动；担架兵按默认航向 (1,0) 左右贴位
    system.update(0.5);
    expect(body.getComponent('transform').position.x).toBe(200); // 无拖拽：等待玩家驾驶
    const u1Transform = system.units.get('u1').entity.getComponent('transform').position;
    const u2Transform = system.units.get('u2').entity.getComponent('transform').position;
    expect(u1Transform.y).toBeCloseTo(18); // 航向 (1,0) → 侧向 (0,1)：u1 右侧、u2 左侧
    expect(u2Transform.y).toBeCloseTo(-18);
    expect(u1Transform.x).toBeCloseTo(200);
    expect(u2Transform.x).toBeCloseTo(200);

    // 玩家驾驶：伤员自行移动到目标点附近（30 半径内）→ 完成回调 + 担架兵转 hold + 任务清空
    const completions = [];
    system.onRescueComplete = payload => completions.push(payload);
    body.getComponent('transform').position = { x: 585, y: 0 };
    system.update(0.016);
    expect(completions).toHaveLength(1);
    expect(completions[0].regionId).toBe('S02-camp-rescue');
    expect(system.getRescueTarget()).toBe(null);
    for (const id of ['u1', 'u2']) {
      const command = system.units.get(id).entity.getComponent('commandState');
      expect(command.stance).toBe('hold');
      expect(command.carryState).toBe(null);
    }
  });

  it('搬运遇敌中断：担架解散、伤员重新倒地（onCarryEnd）；士兵切原地防守', () => {
    const body = makeBody('body', { x: 200, y: 0 });
    system.setRescueTarget(body, { goal: { x: 600, y: 0 } });
    system.units.get('u1').entity.getComponent('transform').position = { x: 190, y: 0 };
    system.units.get('u2').entity.getComponent('transform').position = { x: 230, y: 0 };
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(true);

    // 敌人进入担架兵警戒半径（160）→ 解散挂载
    const ends = [];
    const interrupts = [];
    system.onCarryEnd = () => ends.push(true);
    system.onRescueInterrupt = payload => interrupts.push(payload);
    system.setEnemies([makeEnemy('scavenger', { x: 300, y: 0 })]);
    system.update(0.016);
    expect(interrupts).toHaveLength(1);
    expect(ends).toHaveLength(1);
    expect(system.getRescueTarget().carrying).toBe(false);
    expect(body.getComponent('transform').position.x).toBe(200); // 伤员留在原地
    for (const id of ['u1', 'u2']) {
      const command = system.units.get(id).entity.getComponent('commandState');
      expect(command.stance).toBe('hold'); // 切原地防守自动战斗
      expect(command.carryState).toBe(null);
    }

    // 战后士兵重新走近触发框 → 自动再次挂载（无需重新下令）
    system.setEnemies([]);
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(true);
  });

  it('担架兵折损致不足两人 → 解散担架并触发 onCarryEnd', () => {
    const body = makeBody('body', { x: 200, y: 0 });
    system.setRescueTarget(body, { goal: { x: 600, y: 0 } });
    system.units.get('u1').entity.getComponent('transform').position = { x: 190, y: 0 };
    system.units.get('u2').entity.getComponent('transform').position = { x: 230, y: 0 };
    system.update(0.1);
    expect(system.getRescueTarget().carrying).toBe(true);

    const ends = [];
    system.onCarryEnd = () => ends.push(true);
    system.units.get('u2').entity.isDead = true;
    system.update(0.016);
    expect(ends).toHaveLength(1);
    expect(system.getRescueTarget().carrying).toBe(false);
    expect(system.units.get('u1').entity.getComponent('commandState').stance).toBe('hold');
  });

  it('伤员消失/死亡 → 搬运任务自动清理', () => {
    const body = makeBody('body', { x: 200, y: 0 });
    system.setRescueTarget(body, { goal: { x: 600, y: 0 } });
    system.applyStance('rescue');

    body.isDead = true;
    system.update(0.016);
    expect(system.getRescueTarget()).toBe(null);
  });
});

describe('ArmyCommandSystem M5 简化改造（预设+偶尔覆盖）', () => {
  let system;
  let combatSystem;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
    combatSystem = { performAttack: vi.fn() };
    system.setCombatSystem(combatSystem);
    const unitA = makeUnit('u1', { x: 0, y: 0 });
    const unitB = makeUnit('u2', { x: 24, y: 0 });
    system.registerUnit(unitA, {});
    system.registerUnit(unitB, { armyId: 'army.s02.guard', formationIndex: 1 });
  });

  it('escort 默认跟随：无武将退化为驻守；有武将则回归武将周围阵型点', () => {
    // 无武将：退化为驻守（post=当前位置）
    system.setSelection('all');
    system.applyStance('escort');
    system.updateStances();
    expect(system.units.get('u1').entity.getComponent('commandState').stance).toBe('escort');
    expect(system.units.get('u1').entity.getComponent('movement').velocity.x).toBe(0);

    // 有武将：远离跟随点 → 朝武将移动（跟随点已外推到最小跟随距离 64，方向仍指向武将侧）
    const commander = makeBody('commander', { x: 300, y: 0 });
    system.setCommanderProvider(() => commander);
    system.units.get('u1').entity.getComponent('transform').position = { x: 0, y: 0 };
    system.units.get('u2').entity.getComponent('transform').position = { x: 10, y: 0 };
    system.updateStances();
    const velocity = system.units.get('u1').entity.getComponent('movement').velocity;
    expect(velocity.x).toBeGreaterThan(0); // 武将在东侧 → 向东跟随
    expect(velocity.x).toBeGreaterThan(90); // 外推后 x 分量略低于满速 94.5 但仍以横向为主
  });

  it('escort 接战：敌进入攻击范围且未拉离武将 → 站定攻击', () => {
    const commander = makeBody('commander', { x: 0, y: 0 });
    system.setCommanderProvider(() => commander);
    system.setSelection('all');
    system.applyStance('escort');
    const unit = system.units.get('u1').entity;
    unit.getComponent('transform').position = { x: 30, y: 0 };
    const enemy = makeEnemy('wolf', { x: 50, y: 0 });
    system.setEnemies([enemy]);
    system.updateStances();
    expect(unit.getComponent('movement').velocity.x).toBe(0);
    expect(combatSystem.performAttack).toHaveBeenCalled();
  });

  it('orderIntent 语义化：点敌=进攻、点地=驻守、点武将=集结，发完自动回武将', () => {
    const commander = makeBody('commander', { x: 0, y: 0 });
    system.setCommanderProvider(() => commander);
    const enemy = makeEnemy('wolf', { x: 400, y: 0 });
    system.setEnemies([enemy]);

    // 点敌 → assault，goal=敌位置，自动回武将
    system.setSelection('all');
    const assault = system.orderIntent({ x: 395, y: 5 });
    expect(assault).toMatchObject({ ok: true, intent: 'assault', count: 2 });
    expect(system.units.get('u1').entity.getComponent('commandState').stance).toBe('assault');
    expect(system.units.get('u1').entity.getComponent('commandState').goal).toEqual({ x: 400, y: 0 });
    expect(system.getSelectionSlot()).toBe('commander'); // 发完回武将

    // 点地 → hold，goal=post=点击点
    system.setSelection('all');
    const hold = system.orderIntent({ x: 500, y: 200 });
    expect(hold.intent).toBe('hold');
    const holdCommand = system.units.get('u1').entity.getComponent('commandState');
    expect(holdCommand.stance).toBe('hold');
    expect(holdCommand.post).toEqual({ x: 500, y: 200 });
    expect(system.getSelectionSlot()).toBe('commander');

    // 点武将附近 → 集结回归 escort
    system.setSelection('all');
    const regroup = system.orderIntent({ x: 30, y: 10 });
    expect(regroup.intent).toBe('regroup');
    const regroupCommand = system.units.get('u1').entity.getComponent('commandState');
    expect(regroupCommand.stance).toBe('escort');
    expect(regroupCommand.goal).toBe(null);
    expect(system.getSelectionSlot()).toBe('commander');
  });

  it('resolveIntentAt / executeIntentForUnits：纯判定与 orderIntent 一致，可对指定单位免选中下令', () => {
    const commander = makeBody('commander', { x: 0, y: 0 });
    system.setCommanderProvider(() => commander);
    const enemy = makeEnemy('wolf', { x: 400, y: 0 });
    system.setEnemies([enemy]);
    expect(system.resolveIntentAt({ x: 395, y: 5 }).intent).toBe('assault');
    expect(system.resolveIntentAt({ x: 500, y: 300 }).intent).toBe('hold');
    expect(system.resolveIntentAt({ x: 10, y: 5 }).intent).toBe('regroup');

    // 未调用 setSelection：executeIntentForUnits 直接对传入单位生效（军队模式 A 确认路径）
    const units = [...system.units.values()].map(unit => unit.entity);
    const result = system.executeIntentForUnits({ x: 500, y: 300 }, units);
    expect(result).toMatchObject({ ok: true, intent: 'hold', count: 2 });
    expect(system.units.get('u1').entity.getComponent('commandState').stance).toBe('hold');
    expect(system.getSelectionSlot()).toBe('commander'); // 不改选择槽
  });

  it('orderIntent 跳过 rescue 姿态单位（搬运任务优先）', () => {
    const commander = makeBody('commander', { x: 0, y: 0 });
    system.setCommanderProvider(() => commander);
    system.units.get('u1').entity.getComponent('commandState').stance = 'rescue';
    system.setSelection('all');

    const result = system.orderIntent({ x: 500, y: 300 });
    expect(result.ok).toBe(true);
    expect(result.count).toBe(1); // 只有 u2 受命
    expect(system.units.get('u1').entity.getComponent('commandState').stance).toBe('rescue'); // 保持搬运
  });

  it('orderIntent 点倒地伤员 → 救援意图：受命单位切 rescue 接近，搬运编排接管', () => {
    const body = makeBody('body', { x: 300, y: 0 });
    system.setRescueTarget(body, { goal: { x: 600, y: 0 }, regionId: 'S02-camp-rescue' });
    system.setSelection('all');

    const result = system.orderIntent({ x: 295, y: 5 }); // 点击伤员附近
    expect(result).toMatchObject({ ok: true, intent: 'rescue', count: 2 });
    for (const unit of system.units.values()) {
      const command = unit.entity.getComponent('commandState');
      expect(command.stance).toBe('rescue');
      expect(command.goal).toEqual({ x: 300, y: 0 });
    }
    expect(system.getSelectionSlot()).toBe('commander'); // 发完自动回武将

    // ≥2 人贴身 → 搬运启动（现有编排接管）
    system.units.get('u1').entity.getComponent('transform').position = { x: 280, y: 0 };
    system.units.get('u2').entity.getComponent('transform').position = { x: 320, y: 0 };
    system.update(0.2);
    expect(system.getRescueTarget().carrying).toBe(true);
  });

  it('Tab 循环：cycleSquadSelection 武将⇄全军（摊平后两层）', () => {
    // 用户裁定：军队无命令时可快速切回武将本身；分队层已作废
    expect(system.getSelectionSlot()).toBe('commander');
    const sequence = [];
    for (let i = 0; i < 4; i++) sequence.push(system.cycleSquadSelection());
    expect(sequence).toEqual(['all', 'commander', 'all', 'commander']);
  });

  it('手柄命令循环：cycleCommandStance 仅编组选中有效，收敛可见 5 姿态（不含 rescue/flee）', () => {
    // 手柄指挥态 RB 键走此方法（§11.1.6 M5-3 按住 LB 指挥）
    expect(system.cycleCommandStance()).toBeNull(); // 未选中编组 → 无效

    system.setSelection('all');
    expect(system.cycleCommandStance()).toBe('escort');           // 首按落在"跟随"
    expect(system.cycleCommandStance()).toBe('assault');
    expect(system.cycleCommandStance()).toBe('hold');
    expect(system.cycleCommandStance()).toBe('advance');
    expect(system.cycleCommandStance()).toBe('retreat');
    expect(system.cycleCommandStance()).toBe('escort');           // 回绕
    expect(system.cycleCommandStance(-1)).toBe('retreat');        // 反向
    // 姿态循环不得进入剧情/紧急专用姿态
    const legal = new Set(['escort', 'assault', 'hold', 'advance', 'retreat']);
    for (let i = 0; i < 10; i++) expect(legal.has(system.cycleCommandStance())).toBe(true);
  });
});

describe('ArmyCommandSystem 当前操控者与变阵安全（2026-12-17）', () => {
  it('玩家操控的武将不接受整军姿态/行军，姿态机也不覆盖其玩家移动速度', () => {
    const system = new ArmyCommandSystem({});
    const armyId = 'army.player';
    const general = makeUnit('general', { x: 100, y: 100, armyId, formationIndex: 90 });
    const soldier = makeUnit('soldier', { x: 120, y: 100, armyId, formationIndex: 1 });
    system.registerUnit(general, { armyId, formationIndex: 90 });
    system.registerUnit(soldier, { armyId, formationIndex: 1 });
    system.setCommanderProvider(() => general);

    const generalCommand = general.getComponent('commandState');
    generalCommand.stance = 'hold';
    generalCommand.post = { x: 100, y: 100 };
    general.getComponent('movement').velocity = { x: 120, y: 0 };

    const stanceResult = system.applyStanceToArmy(armyId, 'assault');
    expect(stanceResult.count).toBe(1);
    expect(generalCommand.stance).toBe('hold');
    expect(soldier.getComponent('commandState').stance).toBe('assault');

    const marchResult = system.startMarch({ armyId, waypoints: [{ x: 500, y: 500 }] });
    expect(marchResult.count).toBe(1);
    expect(generalCommand.goal).toBe(null);

    system.updateStances();
    expect(general.getComponent('movement').velocity).toEqual({ x: 120, y: 0 });
  });

  it('变阵以当前武将为阵心，阵位推出安全圈；hold 驻点不随武将后续移动', () => {
    const system = new ArmyCommandSystem({});
    const armyId = 'army.player';
    const general = makeBody('general', { x: 300, y: 200 });
    const soldierA = makeUnit('a', { x: 0, y: 0, armyId, formationIndex: 0 });
    const soldierB = makeUnit('b', { x: 10, y: 0, armyId, formationIndex: 1 });
    system.registerUnit(soldierA, { armyId, formationIndex: 0 });
    system.registerUnit(soldierB, { armyId, formationIndex: 1 });
    system.setPlayerArmyId(armyId);
    system.setCommanderProvider(() => general);

    system.setFormation('line');
    const commands = [soldierA, soldierB].map(entity => entity.getComponent('commandState'));
    const xs = commands.map(command => command.post.x).sort((a, b) => a - b);
    // 横阵原槽位为武将左右 ±22，均落入 56px 安全圈；沿径向推到 ±56。
    expect(xs[0]).toBeCloseTo(244);
    expect(xs[1]).toBeCloseTo(356);
    for (const command of commands) {
      expect(Math.hypot(command.post.x - 300, command.post.y - 200)).toBeGreaterThanOrEqual(55.99);
      const transform = [...system.units.values()]
        .find(unit => unit.entity.getComponent('commandState') === command)
        .entity.getComponent('transform');
      transform.position = { x: command.post.x, y: command.post.y };
    }

    // 未选择「跟随」：武将离开后，士兵仍守本次变阵的驻点。
    const beforePosts = commands.map(command => ({ ...command.post }));
    general.getComponent('transform').position = { x: 900, y: 700 };
    system.updateStances();
    expect(commands.map(command => command.post)).toEqual(beforePosts);
  });
});

describe('ArmyCommandSystem 战前预设（M5-3 per 军默认战术姿态）', () => {
  let system;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
  });

  it('setArmyPreset 校验：未知军与非法姿态拒绝，合法写入（摊平后按 armyId 键控）', () => {
    // 缺省全部跟随
    expect(system.getArmyPresets()).toEqual({});
    expect(system.setArmyPreset('army.s02.column', 'assault')).toEqual({ ok: true });
    expect(system.getArmyPreset('army.s02.column')).toBe('assault');
    expect(system.setArmyPreset('', 'assault').ok).toBe(false);       // 未知军（空 id）
    expect(system.setArmyPreset('army.s02.column', 'flee').ok).toBe(false);   // flee 不入预设
    expect(system.setArmyPreset('army.s02.column', 'rescue').ok).toBe(false); // rescue 剧情专用
  });

  it('applySquadPresets：开战按预设切姿态（assault 索敌 / hold 就地驻守；未声明预设缺省 hold 驻守）', () => {
    const colA = makeUnit('u1', { x: 0, y: 0, armyId: 'army.a' });
    const colB = makeUnit('u2', { x: 20, y: 0, armyId: 'army.b' });
    const colC = makeUnit('u3', { x: 40, y: 0, armyId: 'army.c' });
    system.registerUnit(colA, { armyId: 'army.a', formationIndex: 0 });
    system.registerUnit(colB, { armyId: 'army.b', formationIndex: 0 });
    system.registerUnit(colC, { armyId: 'army.c', formationIndex: 0 });
    system.setArmyPreset('army.a', 'assault');
    system.setArmyPreset('army.b', 'hold');
    // army.c 未声明 defaultStance：缺省 hold 原地驻守（2026-12-04 用户裁定——
    // 剧情军不再缺省跟随玩家，显式声明 escort 才跟随）

    system.applySquadPresets();
    expect(system.presetsActive).toBe(true);
    const commandA = colA.getComponent('commandState');
    expect(commandA.stance).toBe('assault');
    expect(commandA.goal).toBeNull(); // assault 无固定目标，全图索敌
    const commandB = colB.getComponent('commandState');
    expect(commandB.stance).toBe('hold');
    expect(commandB.post).toEqual({ x: 20, y: 0 }); // 开战位置即驻守点
    const commandC = colC.getComponent('commandState');
    expect(commandC.stance).toBe('hold');
    expect(commandC.post).toEqual({ x: 40, y: 0 }); // 就地驻守
  });

  it('预设应用跳过搬运单位；战斗结束 resetSquadsToEscort 按各军预设档位归队', () => {
    const unitA = makeUnit('u1', { x: 0, y: 0, armyId: 'army.a' });
    const unitB = makeUnit('u2', { x: 40, y: 0, armyId: 'army.b' });
    system.registerUnit(unitA, { armyId: 'army.a', formationIndex: 0 });
    system.registerUnit(unitB, { armyId: 'army.b', formationIndex: 0 });
    system.setArmyPreset('army.a', 'assault');
    system.setArmyPreset('army.b', 'assault');
    // u1 正在搬运（rescue 姿态，任务优先 §11.2）
    unitA.getComponent('commandState').stance = 'rescue';

    system.applySquadPresets();
    expect(unitA.getComponent('commandState').stance).toBe('rescue'); // 不扰动
    expect(unitB.getComponent('commandState').stance).toBe('assault');

    system.resetSquadsToEscort();
    expect(system.presetsActive).toBe(false);
    expect(unitA.getComponent('commandState').stance).toBe('rescue'); // 搬运仍不扰动
    // 战后按预设档位归队（_combatStanceFor：随行小队按小队档位、其余按 armyPreset）
    expect(unitB.getComponent('commandState').stance).toBe('assault');
    // 预设本身不被清除（下次开战再应用）
    expect(system.getArmyPreset('army.b')).toBe('assault');
  });
});

describe('ArmyCommandSystem 剧情行军（scenario army.march）', () => {
  let system;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
  });

  it('无路径点/无单位拒绝；正常行军全军指向首路点并切 hold 姿态', () => {
    const u1 = makeUnit('u1', { x: 100, y: 100, armyId: 'army.s02.column' });
    const u2 = makeUnit('u2', { x: 120, y: 100, armyId: 'army.s02.column', squadId: 'hou' });
    system.registerUnit(u1, { armyId: 'army.s02.column' });
    system.registerUnit(u2, { armyId: 'army.s02.column', squadId: 'hou' });

    expect(system.startMarch({})).toEqual({ ok: false, code: 'noWaypoints' });
    expect(system.startMarch({ armyId: 'army.nobody', waypoints: [{ x: 1, y: 1 }] }).code).toBe('noUnits');

    const result = system.startMarch({
      armyId: 'army.s02.column',
      waypoints: [{ x: 220, y: 340 }, { x: 430, y: 360 }, { x: 620, y: 398 }]
    });
    expect(result.ok).toBe(true);
    expect(result.count).toBe(2);
    expect(result.segments).toBe(3);
    for (const unit of [u1, u2]) {
      const command = unit.getComponent('commandState');
      expect(command.stance).toBe('hold');
      expect(Number.isFinite(command.goal?.x)).toBe(true);
      expect(Number.isFinite(command.goal?.y)).toBe(true);
    }
  });

  it('全员抵达推进下一段；末段抵达回调 onMarchComplete（幂等不重复）', () => {
    const u1 = makeUnit('u1', { x: 100, y: 100, armyId: 'army.s02.column' });
    const u2 = makeUnit('u2', { x: 120, y: 100, armyId: 'army.s02.column', squadId: 'hou' });
    system.registerUnit(u1, { armyId: 'army.s02.column' });
    system.registerUnit(u2, { armyId: 'army.s02.column', squadId: 'hou' });
    system.startMarch({ armyId: 'army.s02.column', waypoints: [{ x: 220, y: 340 }, { x: 620, y: 398 }] });

    const onMarchComplete = vi.fn();
    system.onMarchComplete = onMarchComplete;

    // 模拟第一段全员抵达（MovementSystem 会清 goal）：推进第二段
    u1.getComponent('commandState').goal = null;
    u2.getComponent('commandState').goal = null;
    system.update(0.016);
    expect(u1.getComponent('commandState').goal).not.toBeNull(); // 已指向下一段

    // 模拟末段全员抵达：触发完成回调
    u1.getComponent('commandState').goal = null;
    u2.getComponent('commandState').goal = null;
    system.update(0.016);
    expect(onMarchComplete).toHaveBeenCalledTimes(1);
    expect(onMarchComplete).toHaveBeenCalledWith({ armyId: 'army.s02.column' });

    // 幂等：重复 update 不再回调
    system.update(0.016);
    expect(onMarchComplete).toHaveBeenCalledTimes(1);
  });

  it('行军单位全灭提前完成回调；非本军单位不受影响', () => {
    const mine = makeUnit('u1', { x: 0, y: 0, armyId: 'army.s02.column' });
    const other = makeUnit('u2', { x: 0, y: 0, armyId: 'army.s99.other' });
    system.registerUnit(mine, { armyId: 'army.s02.column' });
    system.registerUnit(other, { armyId: 'army.s99.other' });
    const onMarchComplete = vi.fn();
    system.onMarchComplete = onMarchComplete;

    system.startMarch({ armyId: 'army.s02.column', waypoints: [{ x: 500, y: 300 }] });
    mine.isDead = true; // 全灭（other 不属于本军不算）
    system.update(0.016);
    expect(onMarchComplete).toHaveBeenCalledTimes(1);
    expect(other.getComponent('commandState').goal).toBeNull(); // 未被卷入行军
  });

  it('行军看门狗：段内卡住无进展超时强制推进；末段超时就地驻守完成', () => {
    const stuck = makeUnit('u1', { x: 100, y: 100, armyId: 'army.s02.column' });
    const arrived = makeUnit('u2', { x: 120, y: 100, armyId: 'army.s02.column', squadId: 'hou' });
    system.registerUnit(stuck, { armyId: 'army.s02.column' });
    system.registerUnit(arrived, { armyId: 'army.s02.column', squadId: 'hou' });
    const onMarchComplete = vi.fn();
    system.onMarchComplete = onMarchComplete;

    let clock = 0;
    system.now = () => clock;
    system.startMarch({ armyId: 'army.s02.column', waypoints: [{ x: 220, y: 340 }, { x: 620, y: 398 }] });

    // 第一段：arrived 抵达（有进展重置看门狗），stuck 永远到不了（人群互挤模拟）
    clock += 1000;
    arrived.getComponent('commandState').goal = null;
    system.update(0.016);
    expect(stuck.getComponent('commandState').goal).not.toBeNull(); // 仍有进展窗口，不推进
    clock += 5000; // 超过容忍窗口无新进展
    system.update(0.016);
    expect(onMarchComplete).not.toHaveBeenCalled();
    expect(stuck.getComponent('commandState').goal).not.toBeNull();
    // 强制推进到末段：goal 重新围绕末段路点生成
    const forcedGoal = stuck.getComponent('commandState').goal;
    expect(forcedGoal.x).toBeGreaterThan(220); // 已指向第二段区域

    // 末段：stuck 继续卡住 → 看门狗超时就地驻守完成（剧情链不断）
    clock += 5000;
    system.update(0.016);
    expect(onMarchComplete).toHaveBeenCalledTimes(1);
    expect(stuck.getComponent('commandState').goal).toBeNull(); // 残留目标清空
    expect(stuck.getComponent('commandState').post).not.toBeNull(); // 原地驻守

    // 幂等：完成后 update 不再回调
    clock += 5000;
    system.update(0.016);
    expect(onMarchComplete).toHaveBeenCalledTimes(1);
  });

  it('搬运中/阵亡单位不入行军队列；cancelMarch 中断后不再回调', () => {
    const carrier = makeUnit('u1', { x: 0, y: 0, armyId: 'army.s02.column' });
    const dead = makeUnit('u2', { x: 0, y: 0, armyId: 'army.s02.column', squadId: 'hou' });
    system.registerUnit(carrier, { armyId: 'army.s02.column' });
    system.registerUnit(dead, { armyId: 'army.s02.column', squadId: 'hou' });
    carrier.getComponent('commandState').carryState = 'carrying';
    dead.isDead = true;

    const result = system.startMarch({ armyId: 'army.s02.column', waypoints: [{ x: 500, y: 300 }] });
    expect(result.ok).toBe(false); // 无可入列单位
    expect(result.code).toBe('noUnits');

    // 正常开始后取消：update 不回调
    dead.isDead = false;
    dead.getComponent('commandState').carryState = null;
    system.startMarch({ armyId: 'army.s02.column', waypoints: [{ x: 500, y: 300 }] });
    const onMarchComplete = vi.fn();
    system.onMarchComplete = onMarchComplete;
    system.cancelMarch();
    system.update(0.016);
    expect(onMarchComplete).not.toHaveBeenCalled();
    // 取消只清任务：单位保持当前目标走完（不僵在原地），但不再推进后续段
    expect(dead.getComponent('commandState').goal).toEqual({ x: 500, y: 300 });
  });
});

describe('ArmyCommandSystem 箭塔（守城工事）', () => {
  let system;
  let combatSystem;

  beforeEach(() => {
    system = new ArmyCommandSystem({});
    combatSystem = { performAttack: vi.fn(), applyDamage: vi.fn() };
    system.setCombatSystem(combatSystem);
  });

  it('registerTower + updateTowers：射程内最近敌军开火（伤害结算 + 特效回调 + 冷却重置）', () => {
    const shoot = vi.fn();
    system.onTowerShoot = shoot;
    const tower = system.registerTower({ x: 0, y: 0 });
    expect(tower).not.toBeNull();
    expect(tower.range).toBe(260);
    expect(tower.damage).toBe(6);
    expect(tower.interval).toBe(1.6);

    const near = makeEnemy('e-near', { x: 120, y: 0 });
    const far = makeEnemy('e-far', { x: 600, y: 0 });
    system.setEnemies([far, near]);

    system.updateTowers(1.7);
    expect(combatSystem.applyDamage).toHaveBeenCalledTimes(1);
    expect(combatSystem.applyDamage.mock.calls[0][0]).toBe(near);
    expect(combatSystem.applyDamage.mock.calls[0][1]).toBe(6);
    expect(shoot).toHaveBeenCalledTimes(1);
    expect(shoot.mock.calls[0][0]).toEqual({ from: { x: 0, y: 0 }, to: { x: 120, y: 0 } });

    // 冷却期内不连射
    combatSystem.applyDamage.mockClear();
    shoot.mockClear();
    system.updateTowers(0.5);
    expect(combatSystem.applyDamage).not.toHaveBeenCalled();

    // 冷却到点再射
    system.updateTowers(1.2);
    expect(combatSystem.applyDamage).toHaveBeenCalledTimes(1);
  });

  it('updateTowers：射程外/友方/休眠/剧情倒地敌军不开火', () => {
    system.registerTower({ x: 0, y: 0 });
    const outOfRange = makeEnemy('e-out', { x: 500, y: 0 });
    const ally = makeEnemy('e-ally', { x: 100, y: 0 });
    ally.faction = 'ally';
    const dormant = makeEnemy('e-dormant', { x: 100, y: 0 });
    dormant.aiActive = false;
    const downed = makeEnemy('e-downed', { x: 100, y: 0 });
    downed.plotDowned = true;
    const dead = makeEnemy('e-dead', { x: 100, y: 0 });
    dead.isDead = true;
    system.setEnemies([outOfRange, ally, dormant, downed, dead]);

    system.updateTowers(2);
    expect(combatSystem.applyDamage).not.toHaveBeenCalled();
  });

  it('startConstruction(\'tower\')：施工推进 → 完成回调（分流层在回调内 registerTower）', () => {
    const unit = makeUnit('builder', { x: 100, y: 100 });
    system.registerUnit(unit, {});
    system.setSelection('all');
    // 模拟 S02ArmyRescueFlow 覆盖的 onConstructionComplete 分流（塔注册在分流层）
    system.onConstructionComplete = (commandKey, builtPos, def) => {
      if (commandKey === 'tower') system.registerTower(builtPos, def);
    };

    const result = system.startConstruction('tower', { x: 300, y: 200 });
    expect(result.ok).toBe(true);
    // 施工 moving→building→完成（buildTime 8s）：直接推进到位
    unit.getComponent('transform').position.x = 300;
    unit.getComponent('transform').position.y = 200;
    system.updateConstruction(0.016);
    system.updateConstruction(8);
    expect(system.constructions).toHaveLength(1);
    expect(system.constructions[0].commandKey).toBe('tower');
    expect(system.towers).toHaveLength(1);
    expect(system.towers[0].pos).toEqual({ x: 300, y: 200 });
  });

  it('startConstruction：未知命令拒绝', () => {
    system.setSelection('all');
    expect(system.startConstruction('no.such', { x: 0, y: 0 }).ok).toBe(false);
  });
});

describe('ArmyCommandSystem 主将大旗单位（也是小兵：跟随/原地防守同姿态机，不占人数）', () => {
  let system;
  let combatSystem;

  /** 主将大旗实体：与小兵同组件（transform/movement/sprite），无 combat（无攻击力）。 */
  function makeBannerEntity(id, { x = 0, y = 0 } = {}) {
    const components = new Map([
      ['transform', { position: { x, y } }],
      ['movement', { speed: 90, velocity: { x: 0, y: 0 }, setPath() {}, clearPath() {} }],
      ['sprite', { playAnimation: vi.fn() }]
    ]);
    return {
      id,
      isDead: false,
      isMainBanner: true,
      bannerFallen: false,
      getComponent: type => components.get(type) || null,
      addComponent: component => components.set(component.type, component)
    };
  }

  beforeEach(() => {
    system = new ArmyCommandSystem({});
    combatSystem = { performAttack: vi.fn() };
    system.setCombatSystem(combatSystem);
    system.setPlayerArmyId('army.s02.guard');
    system.setCompanionStanceProvider(() => 'escort');
  });

  it('registerMainBannerUnit：入列姿态机但军队人数不计；初始姿态跟军团名册', () => {
    const soldier = makeUnit('u1', { x: 0, y: 0, armyId: 'army.s02.guard' });
    const banner = makeBannerEntity('banner', { x: 100, y: 0 });
    system.registerUnit(soldier, { armyId: 'army.s02.guard', formationIndex: 0 });
    expect(system.registerMainBannerUnit(banner, { armyId: 'army.s02.guard', formationIndex: 9999 })).toBe(true);
    expect(system.units.get('banner')?.isMainBanner).toBe(true);
    // 不占军队人数：单位数/存活数只算小兵
    expect(system.getUnitCount()).toBe(1);
    expect(system.getAliveUnitCount()).toBe(1);
    expect(system.hasAliveUnits()).toBe(true);
    // 初始姿态跟军团名册（escort），阵型序号在队尾
    const command = banner.getComponent('commandState');
    expect(command.stance).toBe('escort');
    expect(command.post).toBeNull();
    // 玩家军团受命单位包含大旗（整军移动/姿态与其它小兵一致）
    expect(system.getPlayerArmyUnits().map(entity => entity.id)).toContain('banner');

    // 只有大旗在场时不算「军队仍有存活单位」
    const solo = new ArmyCommandSystem({});
    solo.registerMainBannerUnit(makeBannerEntity('only'), { armyId: 'army.solo' });
    expect(solo.getUnitCount()).toBe(0);
    expect(solo.getAliveUnitCount()).toBe(0);
    expect(solo.hasAliveUnits()).toBe(false);
  });

  it('跟随将领（escort）：大旗按正常小兵移速走向跟随阵位（escort 倍率 1.05，不快跑）', () => {
    const banner = makeBannerEntity('banner', { x: 0, y: 0 });
    system.registerMainBannerUnit(banner, { armyId: 'army.s02.guard', formationIndex: 9999 });
    const commander = makeBody('commander', { x: 300, y: 0 });
    system.setCommanderProvider(() => commander);
    system.updateStances();
    const velocity = banner.getComponent('movement').velocity;
    const speed = Math.hypot(velocity.x, velocity.y);
    expect(velocity.x).toBeGreaterThan(0);
    expect(speed).toBeCloseTo(90 * 1.05, 1); // movement.speed 90 × escort 1.05 = 94.5
  });

  it('原地防守（hold）：停在驻点不动、不随武将移动；不索敌不攻击', () => {
    const banner = makeBannerEntity('banner', { x: 0, y: 0 });
    system.registerMainBannerUnit(banner, { armyId: 'army.s02.guard', formationIndex: 9999 });
    system.applyStanceToArmy('army.s02.guard', 'hold');
    const command = banner.getComponent('commandState');
    expect(command.stance).toBe('hold');
    expect(command.post).toEqual({ x: 0, y: 0 });
    const commander = makeBody('commander', { x: 500, y: 0 });
    system.setCommanderProvider(() => commander);
    system.setEnemies([makeEnemy('wolf', { x: 30, y: 0 })]);
    system.updateStances();
    expect(banner.getComponent('movement').velocity).toEqual({ x: 0, y: 0 });
    expect(combatSystem.performAttack).not.toHaveBeenCalled();
  });

  it('全军进攻（assault）：普通小兵照常追敌，大旗无战斗力不追敌不攻击', () => {
    const soldier = makeUnit('u1', { x: 0, y: 0, armyId: 'army.s02.guard' });
    const banner = makeBannerEntity('banner', { x: 0, y: 0 });
    system.registerUnit(soldier, { armyId: 'army.s02.guard' });
    system.registerMainBannerUnit(banner, { armyId: 'army.s02.guard', formationIndex: 9999 });
    system.applyStanceToArmy('army.s02.guard', 'assault');
    system.setEnemies([makeEnemy('wolf', { x: 200, y: 0 })]);
    system.updateStances();
    expect(soldier.getComponent('movement').velocity.x).toBeGreaterThan(0);
    expect(banner.getComponent('movement').velocity).toEqual({ x: 0, y: 0 });
    expect(combatSystem.performAttack).not.toHaveBeenCalled();
  });

  it('不参与施工与担架搬运：不占施工名额，不触发担架招募', () => {
    const soldier = makeUnit('u1', { x: 0, y: 0, armyId: 'army.s02.guard' });
    const banner = makeBannerEntity('banner', { x: 0, y: 0 });
    system.registerUnit(soldier, { armyId: 'army.s02.guard' });
    system.registerMainBannerUnit(banner, { armyId: 'army.s02.guard', formationIndex: 9999 });
    const build = system.startConstruction('caltrops', { x: 200, y: 0 }, [soldier, banner]);
    expect(build.ok).toBe(true);
    expect(build.count).toBe(1); // 只有小兵施工
    expect(banner.getComponent('commandState').goal).toBeNull();

    const solo = new ArmyCommandSystem({});
    solo.registerMainBannerUnit(makeBannerEntity('banner2'), { armyId: 'army.solo' });
    solo.setRescueTarget(makeBody('body', { x: 0, y: 0 }), { goal: { x: 500, y: 0 } });
    solo._updateRescueMission(0.016);
    expect(solo.getRescueTarget().carrying).toBe(false);
  });

  it('指挥笼罩按斜 45° 椭圆判定（与营地同形同半径，非正圆）；无 ellipse 提供器回退正圆', () => {
    const armyId = 'army.s02.guard';
    const aura = { armyId, x: 0, y: 0, radius: 1000, ellipse: ISO45_CAMP_ELLIPSE };
    system.setCommandBannerProvider(() => aura);
    const at = (id, x, y) => makeUnit(id, { x, y, armyId });
    // 长半轴 ≈ 0.738R：700 在内、800 在外（旧正圆 1000 会都判在内）
    expect(system.isInCommandRange(at('in-major', 700, 0))).toBe(true);
    expect(system.isInCommandRange(at('out-major', 800, 0))).toBe(false);
    // 短半轴 ≈ 0.438R：420 在内、500 在外
    expect(system.isInCommandRange(at('in-minor', 0, 420))).toBe(true);
    expect(system.isInCommandRange(at('out-minor', 0, 500))).toBe(false);
    // 旧提供器（无 ellipse）仍按正圆距离判定
    expect(system.isInCommandRange(at('legacy', 700, 0), { x: 0, y: 0, radius: 600 })).toBe(false);
    expect(system.isInCommandRange(at('legacy-in', 500, 0), { x: 0, y: 0, radius: 600 })).toBe(true);
  });
});
