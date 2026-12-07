import { describe, it, expect } from 'vitest';
import { EquipmentComponent } from './EquipmentComponent.js';
import { EquipmentSystem } from '../../systems/EquipmentSystem.js';

/** 工具类道具（type=tool, subType=tool）：破旧斧头场景（toolType=axe → logging 生活槽）。 */
function buildWornAxe() {
  return {
    id: 'tool.worn_axe',
    type: 'tool',
    subType: 'tool',
    toolType: 'axe',
    stats: { attack: 10 },
    attackSpeedReduce: { thresholdSec: 1, reduceSec: 0.5, minSec: 2.5 }
  };
}

describe('工具类道具装备（tool → 生活装备槽，2026-12-07 D1/D2）', () => {
  it('mainhand 拒绝 tool（D1：工具不占主手）；logging 接受 toolType=axe；toolType 不匹配拒绝', () => {
    const eq = new EquipmentComponent();
    expect(eq.isValidEquipmentForSlot(buildWornAxe(), 'mainhand')).toBe(false);
    expect(eq.isValidEquipmentForSlot(buildWornAxe(), 'logging')).toBe(true);
    expect(eq.isValidEquipmentForSlot(buildWornAxe(), 'skinning')).toBe(false);
    expect(eq.isValidEquipmentForSlot(buildWornAxe(), 'armor')).toBe(false);
  });

  it('equip 到 logging 成功并可被替换/卸下', () => {
    const eq = new EquipmentComponent();
    const replaced = eq.equip('logging', buildWornAxe());
    expect(replaced).toBeNull();
    expect(eq.getEquipment('logging').id).toBe('tool.worn_axe');
    const removed = eq.unequip('logging');
    expect(removed.id).toBe('tool.worn_axe');
    expect(eq.getEquipment('logging')).toBeNull();
  });

  it('生活槽 stats 不计入战斗加成（D2：生活槽 = 功能 + 外观）', () => {
    const eq = new EquipmentComponent();
    eq.equip('logging', buildWornAxe());
    expect(eq.getBonusStats().attack).toBe(0);
    eq.unequip('logging');
    expect(eq.getBonusStats().attack).toBe(0);
  });

  it('旧档兼容：mainhand 上已装的工具照常加载（loadEquipment 不做槽位校验）', () => {
    const eq = new EquipmentComponent({ equipment: { mainhand: buildWornAxe() } });
    expect(eq.getEquipment('mainhand').toolType).toBe('axe');
    // 旧档 mainhand 工具的 stats 仍计入战斗加成（既有装备零变化）
    expect(eq.getBonusStats().attack).toBe(10);
  });

  it('EquipmentSystem.equipItem 走通 tool 装备到 logging（战斗 stats 不加成）', () => {
    const entity = {
      components: new Map(),
      getComponent(name) { return this.components.get(name) || null; },
      addComponent(c) { this.components.set(c.type, c); }
    };
    entity.addComponent(new EquipmentComponent());
    entity.addComponent({
      type: 'stats',
      attack: 5, defense: 0, maxHp: 100, hp: 100, maxMp: 50, mp: 50, speed: 100,
      elementAttack: {}, elementDefense: {}
    });
    const system = new EquipmentSystem();
    const old = system.equipItem(entity, 'logging', buildWornAxe());
    expect(old).toBeNull();
    expect(entity.getComponent('equipment').getEquipment('logging').toolType).toBe('axe');
    expect(entity.getComponent('stats').attack).toBe(5); // 生活槽 stats 豁免：不加成
  });
});
