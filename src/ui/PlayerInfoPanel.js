/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-02-10
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

import { Logger } from '../core/Logger.js';
import { UIElement } from './UIElement.js';
import { ItemIconRenderer } from './ItemIconRenderer.js';
import { LIFE_SKILL_SLOTS } from '../ecs/components/EquipmentComponent.js';
import { MIGHT_RATIO_OPTIONS } from '../systems/resolvers/AttributeMath.js';

/** 属性行中文标签 → stats 字段（属性行「+」加点用；M4.5 武力合并：力量/敏捷并入武力）。 */
const ATTRIBUTE_ROW_KEYS = Object.freeze({
  '武力': 'might',
  '体质': 'constitution',
  '统御': 'leadership',
  '谋略': 'intelligence',
  '政治': 'politics'
});

/**
 * 玩家信息面板
 * 显示玩家的姓名、职业、等级、装备和属性
 */
export class PlayerInfoPanel extends UIElement {
  /**
   * @param {Object} options - 配置选项
   * @param {Entity} options.player - 玩家实体
   * @param {string} [options.backgroundColor='rgba(0, 0, 0, 0.7)'] - 背景颜色
   * @param {string} [options.borderColor='#4a9eff'] - 边框颜色
   * @param {string} [options.textColor='#ffffff'] - 文字颜色
   * @param {Function} [options.onAttributeAllocate] - 属性加点按钮点击回调
   * @param {Function} [options.onEquipmentClick] - 装备点击回调
   */
  constructor(options = {}) {
    super({
      x: options.x || 10,
      y: options.y || 10,
      width: options.width || 320,
      height: options.height || 580,
      visible: options.visible !== undefined ? options.visible : true,
      zIndex: options.zIndex || 100
    });
    
    this._playerSource = options.player || null;
    this.player = options.player || null;
    /** 「曾经拥有」将领记录（已离开 / 已故，无实体）：非空时信息区改显示其故事 */
    this.memorial = null;
    this.getProjection = typeof options.getProjection === 'function' ? options.getProjection : () => null;
    // 角色立绘渲染器（场景注入）：(ctx, rect, player) => boolean，返回 true 表示已绘制
    this.renderPortrait = typeof options.renderPortrait === 'function' ? options.renderPortrait : null;
    this.backgroundColor = options.backgroundColor || 'rgba(0, 0, 0, 0.85)';
    this.borderColor = options.borderColor || '#4a9eff';
    this.textColor = options.textColor || '#ffffff';
    this.labelColor = options.labelColor || '#aaaaaa';
    
    this.borderWidth = 2;
    this.padding = 15;
    this.lineHeight = 20;
    
    // 横排布局（移动端：属性左侧,装备右侧,面板更矮更宽）
    this.horizontalLayout = options.horizontalLayout || false;

    // 分离显示开关（PC 端属性/装备分成两个面板）
    // showEquipmentSection: 是否显示装备槽区
    // showAttributeSection: 是否显示职业/等级/属性列表/加点
    this.showEquipmentSection = options.showEquipmentSection !== false;
    this.showAttributeSection = options.showAttributeSection !== false;
    
    // 装备槽尺寸
    this.equipSlotSize = 50;
    this.equipSlotPadding = 8;
    
    // 属性加点回调链（2026-12-12 M1 修复构造器消费：组合面板经 options 传入的
    // 加点回调/可用点数/已分配点数三提供器此前被丢弃，「+」链路断线）
    this.onAttributeAllocate = options.onAttributeAllocate || null;
    this.onAllocateAttributePoint = options.onAllocateAttributePoint || null;
    this.onResetAttributePoints = typeof options.onResetAttributePoints === 'function' ? options.onResetAttributePoints : null;
    this._attrResetRect = null;
    this._attrResetConfirmUntil = 0;
    this.getAttributePoints = typeof options.getAttributePoints === 'function' ? options.getAttributePoints : null;
    this.getAttributeAllocated = typeof options.getAttributeAllocated === 'function' ? options.getAttributeAllocated : null;
    // M4.5 武力比例：派生区「力量/敏捷」行点击 → 弹窗选比例 → 场景写回 stats.mightRatio
    this.onMightRatioSelect = typeof options.onMightRatioSelect === 'function' ? options.onMightRatioSelect : null;
    this._ratioPopupOpen = false;
    this._mightRatioRect = null;
    
    // 装备点击回调
    this.onEquipmentClick = options.onEquipmentClick || null;
    
    // 属性加点按钮状态
    this.attributeButtonHovered = false;
    this.attributeButtonRect = null;
    
    // 装备槽悬停状态
    this.hoveredEquipSlot = null;
    // 手柄焦点独立于鼠标悬停，渲染与导航都依赖稳定槽位定义而不是上一帧命中矩形。
    this.focusedEquipSlot = null;
    this.equipSlots = {};
    
    // 职业颜色映射
    this.classColors = {
      'warrior': '#ff6b6b',
      'strategist': '#4a9eff',
      'archer': '#51cf66',
      'refugee': '#888888'
    };
    
    // 职业中文名映射
    this.classNames = {
      'warrior': '战士',
      'strategist': '军师',
      'archer': '弓箭手',
      'refugee': '平民'
    };
    
    // 装备槽位置定义（3列5行布局 + 生活装备 2×2，2026-12-07 生活装备栏位）
    this.equipSlotPositions = {
      'accessory': { row: 0, col: 0, label: '饰品' },
      'helmet': { row: 0, col: 1, label: '头盔' },
      'necklace': { row: 0, col: 2, label: '项链' },
      'mainhand': { row: 1, col: 0, label: '主手武器' },
      'armor': { row: 1, col: 1, label: '胸甲' },
      'offhand': { row: 1, col: 2, label: '副手武器' },
      'ring1': { row: 2, col: 0, label: '戒指' },
      'belt': { row: 2, col: 1, label: '腰带' },
      'ring2': { row: 2, col: 2, label: '戒指' },
      'instrument': { row: 3, col: 0, label: '器械' },
      'boots': { row: 3, col: 1, label: '鞋子' },
      'mount': { row: 3, col: 2, label: '坐骑' },
      'trinket1': { row: 4, col: 0, label: '饰品' },
      'pants': { row: 4, col: 1, label: '裤子' },
      'trinket2': { row: 4, col: 2, label: '饰品' },
      // 生活装备组（工具按 toolType 对应入槽；stats 不计入战斗加成）
      'skinning': { row: 5, col: 0, label: '剥皮' },
      'logging': { row: 5, col: 1, label: '伐木' },
      'mining': { row: 6, col: 0, label: '采矿' },
      'fishing': { row: 6, col: 1, label: '钓鱼' }
    };
  }

  /**
   * 应用面板编辑器的布局数据（数据驱动渲染）
   * @param {Object} panelDef - 面板定义 { width, height, backgroundColor, borderColor, borderWidth, parts[] }
   */
  applyPanelLayout(panelDef) {
    if (!panelDef) return;
    this._panelLayout = panelDef;
    // 组合背包中宽高由 BackpackPanel 与 UIEditor 同步，零值边框必须保留以实现透明子面板。
    this.width = panelDef.width ?? this.width;
    this.height = panelDef.height ?? this.height;
    this.backgroundColor = panelDef.backgroundColor ?? this.backgroundColor;
    this.borderColor = panelDef.borderColor ?? this.borderColor;
    this.borderWidth = panelDef.borderWidth ?? this.borderWidth;
  }

  /**
   * 数据驱动渲染（按面板编辑器的 parts 数据绘制）
   * @param {CanvasRenderingContext2D} ctx
   */
  _renderFromLayout(ctx) {
    const layout = this._panelLayout;
    const stats = this.player.getComponent('stats');
    const equipment = this.player.getComponent('equipment');
    const nameComponent = this.player.getComponent('name');
    const playerName = nameComponent?.name || nameComponent?.displayName || this.player.name || '玩家';
    this.equipSlots = {};
    this.attributeButtonRect = null;
    this._attrResetRect = null;
    // 可加点五行的「+」共用同一右缘列：先扫描所有可加点行求最大右缘，避免单行 width 配错导致错位
    this._attributePlusRects = new Map();
    let attrPlusColumnRight = null;
    for (const part of layout.parts || []) {
      if (part.type === 'attr-row' && ATTRIBUTE_ROW_KEYS[part.attrLabel || '']) {
        const right = this.x + (Number(part.x) || 0) + (Number(part.width) || 0);
        if (attrPlusColumnRight === null || right > attrPlusColumnRight) attrPlusColumnRight = right;
      }
    }

    // 子面板在组合背包中使用透明底框，外层 BackpackPanel 统一绘制背景和边框。
    ctx.fillStyle = layout.backgroundColor ?? this.backgroundColor;
    ctx.fillRect(this.x, this.y, this.width, this.height);
    const borderWidth = layout.borderWidth ?? this.borderWidth;
    if (borderWidth > 0) {
      ctx.strokeStyle = layout.borderColor ?? this.borderColor;
      ctx.lineWidth = borderWidth;
      ctx.strokeRect(this.x, this.y, this.width, this.height);
    }

    // 遍历 parts 绘制
    for (const part of layout.parts) {
      const px = this.x + part.x;
      const py = this.y + part.y;
      const pw = part.width;
      const ph = part.height;

      switch (part.type) {
        case 'text': {
          // 替换模板变量
          let text = part.text || '';
          text = text.replace(/\{playerName\}/g, playerName);
          if (stats) {
            text = text.replace('{className}', this.classNames[this.player.class] || this.player.class || '');
            text = text.replace('{class}', this.classNames[this.player.class] || this.player.class || '');
            text = text.replace('{level}', stats.level || 1);
          }
          text = text.replace(/\{availablePoints\}/g, String(Number(this.getAttributePoints?.()) || 0));
          ctx.fillStyle = part.color || '#ffffff';
          ctx.font = `${part.fontWeight || 'normal'} ${part.fontSize || 14}px Arial`;
          ctx.textAlign = part.align || 'left';
          ctx.textBaseline = 'top';
          const tx = part.align === 'center' ? px + pw / 2 : part.align === 'right' ? px + pw : px;
          ctx.fillText(text, tx, py);
          ctx.textAlign = 'left';
          break;
        }
        case 'line':
          ctx.strokeStyle = part.color || this.borderColor;
          ctx.lineWidth = ph || 1;
          ctx.beginPath();
          ctx.moveTo(px, py + ph / 2);
          ctx.lineTo(px + pw, py + ph / 2);
          ctx.stroke();
          break;

        case 'button': {
          if (part.id === 'attrResetBtn') {
            const confirming = this._attrResetConfirmUntil > performance.now();
            if (this.onResetAttributePoints && !this.memorial) {
              this._attrResetRect = { x: px, y: py, width: pw, height: ph };
            }
            ctx.fillStyle = confirming ? '#7a3328' : (part.bgColor || '#2e3b26');
            ctx.fillRect(px, py, pw, ph);
            ctx.strokeStyle = confirming ? '#ffb39b' : (part.borderColor || '#7aa35a');
            ctx.lineWidth = 1;
            ctx.strokeRect(px, py, pw, ph);
            ctx.fillStyle = confirming ? '#ffe2d6' : (part.color || '#d8ffb0');
            ctx.font = `bold ${part.fontSize || 11}px Microsoft YaHei, Arial`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(confirming ? '确认重置' : (part.text || '重置属性'), px + pw / 2, py + ph / 2);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            break;
          }
          ctx.fillStyle = part.bgColor || '#2a5a8f';
          ctx.fillRect(px, py, pw, ph);
          ctx.strokeStyle = part.borderColor || this.borderColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(px, py, pw, ph);
          ctx.fillStyle = part.color || '#ffffff';
          ctx.font = `bold ${part.fontSize || 12}px Arial`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(part.text || '', px + pw / 2, py + ph / 2);
          ctx.textAlign = 'left';
          // 保存加点按钮位置
          if (part.id === 'attrAllocBtn') {
            this.attributeButtonRect = { x: px, y: py, width: pw, height: ph };
          }
          break;
        }
        case 'equip-slot': {
          const slotType = part.slotType;
          ctx.fillStyle = part.slotBgColor || 'rgba(30,30,30,0.9)';
          ctx.fillRect(px, py, pw, ph);
          ctx.strokeStyle = part.slotBorderColor || '#555';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px, py, pw, ph);
          // 保存槽位位置（点击用）
          this.equipSlots[slotType] = { x: px, y: py, width: pw, height: ph, slotType, label: part.slotLabel };
          // 渲染装备图标
          if (equipment) {
            const equip = equipment.getEquipment(slotType);
            if (equip) {
              this.drawEquipIcon(ctx, equip, px, py, pw, ph);
            } else {
              this._drawEmptySlotLabel(ctx, part.slotLabel, px, py, pw, ph);
            }
          } else {
            this._drawEmptySlotLabel(ctx, part.slotLabel, px, py, pw, ph);
          }
          // 鼠标悬停和手柄焦点分别用白/金色描边，手柄焦点不依赖鼠标坐标。
          if (this.focusedEquipSlot === slotType) {
            ctx.strokeStyle = '#ffe785';
            ctx.lineWidth = 2;
            ctx.strokeRect(px, py, pw, ph);
          } else if (this.hoveredEquipSlot === slotType) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.strokeRect(px, py, pw, ph);
          }
          break;
        }
        case 'attr-row': {
          if (!stats) break;
          const label = part.attrLabel || '';
          const attributeKey = ATTRIBUTE_ROW_KEYS[label] || null;
          let value = '';
          switch (label) {
            // 派生属性（2026-12-12 面板改版：HP→生命、MP→怒气、防御→护甲）
            case '生命': value = `${Math.round(stats.hp)}/${stats.maxHp}`; break;
            case '怒气': value = `${Math.round(stats.mp)}/${stats.maxMp}`; break;
            case '攻击': value = `${stats.attack}`; break;
            case '护甲': value = `${stats.defense}`; break;
            case '体力': value = `${Math.round(stats.stamina)}/${stats.maxStamina}`; break;
            case '速度': value = `${stats.speed}`; break;
            // M4.5 武力比例行：显示当前 力:敏（点击弹窗调节，见 handleMouseClick/_mightRatioRect）
            case '力量/敏捷': {
              const share = Math.min(5, Math.max(2, Math.floor(Number(stats.mightRatio) || 5)));
              value = `${share}:${10 - share}`;
              this._mightRatioRect = { x: px, y: py, width: pw, height: ph };
              break;
            }
            // 可加点五键（M4.5 武力合并）：显示「资质+加点」
            case '武力': value = this._formatAttribute(stats.might, attributeKey); break;
            case '体质': value = this._formatAttribute(stats.constitution, attributeKey); break;
            case '统御': value = this._formatAttribute(stats.leadership, attributeKey); break;
            case '谋略': value = this._formatAttribute(stats.intelligence, attributeKey); break;
            case '政治': value = this._formatAttribute(stats.politics, attributeKey); break;
            default: value = '0';
          }
          ctx.fillStyle = part.labelColor || '#aaaaaa';
          ctx.font = `${part.fontSize || 13}px Arial`;
          ctx.textBaseline = 'top';
          ctx.fillText(`${label}:`, px, py);
          ctx.fillStyle = part.attrColor || '#ffffff';
          // 标签与数值的间距随面板缩放（组合背包会按比例注入 valueOffsetX）
          ctx.fillText(value, px + (part.valueOffsetX ?? 60), py);
          // 五项核心属性「+」常显并对齐同一右列：有可用点高亮，无点暗色（点击仍给出「没有可分配点数」反馈）
          const available = Number(this.getAttributePoints?.()) || 0;
          if (attributeKey && this.onAllocateAttributePoint && !this.memorial) {
            const plusSize = Math.max(14, Math.round(16 * (part.scale || 1)));
            const rightEdge = attrPlusColumnRight ?? (px + pw);
            const plusX = Math.round(rightEdge - plusSize - 2);
            const plusY = Math.round(py + Math.max(0, ((Number(ph) || 20) - plusSize) / 2));
            this._attributePlusRects.set(attributeKey, {
              x: plusX, y: plusY, width: plusSize, height: plusSize
            });
            ctx.fillStyle = available > 0 ? '#3a5a2a' : '#252b22';
            ctx.beginPath();
            ctx.roundRect(plusX, plusY, plusSize, plusSize, 3);
            ctx.fill();
            ctx.strokeStyle = available > 0 ? '#9be36b' : '#5f6d56';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = available > 0 ? '#d8ffb0' : '#87957d';
            ctx.font = `bold ${Math.max(10, plusSize - 5)}px Arial`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('+', plusX + plusSize / 2, plusY + plusSize / 2 + 0.5);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
          }
          break;
        }
        case 'portrait': {
          // 角色立绘：由场景注入渲染器绘制当前角色外观（含已装备外观层），
          // 无渲染器时退化为占位剪影，保证布局编辑器与旧场景不空白。
          ctx.beginPath();
          ctx.roundRect(px, py, pw, ph, 5);
          ctx.fillStyle = part.bgColor || 'rgba(18, 24, 32, 0.6)';
          ctx.fill();
          ctx.strokeStyle = part.borderColor || 'rgba(196, 154, 82, 0.5)';
          ctx.lineWidth = 1;
          ctx.stroke();
          const rendered = this.renderPortrait
            ? this.renderPortrait(ctx, { x: px, y: py, width: pw, height: ph }, this.player) === true
            : false;
          if (!rendered) this._drawPortraitPlaceholder(ctx, px, py, pw, ph);
          break;
        }
        case 'slot-grid': {
          // 背包格子渲染（此面板通常不含，留作扩展）
          const cols = part.cols || 6;
          const rows = part.rows || 4;
          const sz = part.slotSize || 50;
          const pad = part.slotPadding || 5;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const sx = px + c * (sz + pad);
              const sy = py + r * (sz + pad);
              ctx.fillStyle = part.slotBgColor || 'rgba(50,50,50,0.8)';
              ctx.fillRect(sx, sy, sz, sz);
              ctx.strokeStyle = part.slotBorderColor || '#666';
              ctx.lineWidth = 1;
              ctx.strokeRect(sx, sy, sz, sz);
            }
          }
          break;
        }
        // 其他类型不影响此面板，跳过
      }
    }

    // 渲染装备tooltip（复用现有逻辑）
    if (this.showEquipmentSection && equipment) {
      this.renderEquipmentTooltip(ctx, equipment);
    }
    // M4.5 武力比例弹窗（「力量/敏捷」行点击展开）
    this._renderMightRatioPopup(ctx);
  }

  /**
   * 武力比例显示（M4.5）：「力量/敏捷」= 力份额:敏份额（如 5:5）。
   * @param {Object} stats
   * @returns {string}
   */
  _formatMightRatio(stats) {
    const share = Math.min(5, Math.max(2, Math.floor(Number(stats?.mightRatio) || 5)));
    return `${share}:${10 - share}`;
  }

  /**
   * M4.5 武力比例弹窗：「力量/敏捷」行点击展开，四档选择（2:8/3:7/4:6/5:5）。
   * 点击选项 → onMightRatioSelect(力份额)；点击弹窗外关闭（handleMouseClick 驱动）。
   * @param {CanvasRenderingContext2D} ctx
   */
  _renderMightRatioPopup(ctx) {
    if (!this._ratioPopupOpen || !this._mightRatioRect || !ctx) return;
    const anchor = this._mightRatioRect;
    const boxX = anchor.x;
    const boxY = anchor.y + anchor.height + 4;
    const boxW = 150;
    const rowH = 26;
    const boxH = MIGHT_RATIO_OPTIONS.length * rowH + 10;
    const current = this._formatMightRatio(this.player?.getComponent?.('stats')).split(':')[0];
    ctx.save();
    ctx.fillStyle = 'rgba(22,24,28,0.96)';
    ctx.strokeStyle = '#d6b85f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = '12px Arial';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    MIGHT_RATIO_OPTIONS.forEach((share, index) => {
      const oy = boxY + 5 + index * rowH;
      const isCurrent = String(share) === current;
      ctx.fillStyle = isCurrent ? 'rgba(212,180,106,0.25)' : 'rgba(255,255,255,0.06)';
      ctx.fillRect(boxX + 5, oy, boxW - 10, 22);
      ctx.fillStyle = isCurrent ? '#ffe9a8' : '#e5e0d5';
      ctx.fillText(`力量 ${share} : 敏捷 ${10 - share}`, boxX + 12, oy + 11);
    });
    ctx.restore();
  }

  /**
   * 属性值格式化：缺失（null/undefined/NaN）显示「—」，避免误读为 0；
   * 有加点账本时显示「资质+加点」（如 14+3）。
   * @param {number|null|undefined} value - 属性总值（资质 X₀ + 加点 ΔX）
   * @param {string} [attributeKey] - 属性键（用于读加点账本）
   * @returns {string}
   */
  _formatAttribute(value, attributeKey = null) {
    if (value === null || value === undefined) return '—';
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return '—';
    const allocated = attributeKey
      ? Math.max(0, Math.floor(Number(this.getAttributeAllocated?.(attributeKey)) || 0))
      : 0;
    if (allocated > 0) return `${numeric - allocated}+${allocated}`;
    return String(numeric);
  }

  /**
   * 立绘占位剪影（无场景渲染器或玩家无精灵时兜底）。
   */
  _drawPortraitPlaceholder(ctx, px, py, pw, ph) {
    const cx = px + pw / 2;
    const headR = Math.max(6, Math.min(pw, ph) * 0.08);
    const bodyTop = py + ph * 0.28;
    const bodyBottom = py + ph * 0.82;
    ctx.save();
    ctx.strokeStyle = 'rgba(150, 180, 210, 0.45)';
    ctx.fillStyle = 'rgba(150, 180, 210, 0.18)';
    ctx.lineWidth = 1.5;
    // 头
    ctx.beginPath();
    ctx.arc(cx, bodyTop - headR, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // 身体
    ctx.beginPath();
    ctx.moveTo(cx - pw * 0.16, bodyBottom);
    ctx.lineTo(cx - pw * 0.13, bodyTop);
    ctx.lineTo(cx + pw * 0.13, bodyTop);
    ctx.lineTo(cx + pw * 0.16, bodyBottom);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 绘制空装备槽的占位文字，字号随槽位尺寸缩放，避免面板缩小后文字溢出。
   * @param {CanvasRenderingContext2D} ctx
   * @param {string} label - 槽位名称
   * @param {number} px - 槽位左上角 x
   * @param {number} py - 槽位左上角 y
   * @param {number} pw - 槽位宽
   * @param {number} ph - 槽位高
   */
  _drawEmptySlotLabel(ctx, label, px, py, pw, ph) {
    const fontSize = Math.max(8, Math.round(Math.min(pw, ph) * 0.2));
    ctx.fillStyle = '#555';
    ctx.font = `${fontSize}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || '', px + pw / 2, py + ph / 2);
    ctx.textAlign = 'left';
  }

  /**
   * 设置玩家实体
   * @param {Entity} player - 玩家实体
   */
  setPlayer(player) {
    this.memorial = null;
    this._playerSource = player || null;
    if (!player) {
      this.player = null;
      return;
    }
    this.player = new Proxy(player, {
      get: (target, property, receiver) => {
        if (property !== 'getComponent') return Reflect.get(target, property, receiver);
        return type => {
          const projectionSnapshot = this.getProjection();
          const projection = projectionSnapshot?.value || projectionSnapshot;
          if (!projection) return target.getComponent?.(type);
          if (type === 'stats') {
            return target.getComponent?.('stats') || projection.stats || null;
          }
          if (type === 'equipment') {
            const liveEquipment = target.getComponent?.('equipment');
            if (liveEquipment) return liveEquipment;
            const slots = projection.equipment || {};
            return { slots, getEquipment: slot => slots[slot] || null };
          }
          return target.getComponent?.(type);
        };
      }
    });
  }
  
  /**
   * 切换为亲卫等展示实体：装备/属性/立绘读取该实体自身组件，
   * 不走主角的 item-lifecycle 投影；实体无装备组件时显示空槽。
   * @param {Entity} entity - 亲卫实体
   */
  setCompanionEntity(entity) {
    if (!entity) return;
    this.memorial = null;
    // 与 setPlayer 一样保存未代理的展示实体，供背包命令解析 targetId。
    this._playerSource = entity;
    this.player = new Proxy(entity, {
      get: (target, property, receiver) => {
        if (property !== 'getComponent') return Reflect.get(target, property, receiver);
        return type => {
          if (type === 'equipment') {
            const liveEquipment = target.getComponent?.('equipment');
            if (liveEquipment) return liveEquipment;
            return { slots: {}, getEquipment: () => null };
          }
          return target.getComponent?.(type);
        };
      }
    });
  }

  /**
   * 切换为「曾经拥有」将领的纪念页：记录：{key, name, title, reason:'deceased'|'left', story}。
   * 这类将领已经离开或去世，没有实体可读——装备与属性不再展示，信息区改显示其故事。
   * 传 null = 退出纪念页（随后由 setPlayer / setCompanionEntity 恢复展示实体）。
   */
  setMemorial(record) {
    this.memorial = record && typeof record === 'object' ? record : null;
    this.player = null;
    this._playerSource = null;
    this.equipSlots = {};
    this.attributeButtonRect = null;
  }

  /**
   * 设置属性加点回调
   * @param {Function} callback - 回调函数
   */
  setOnAttributeAllocate(callback) {
    this.onAttributeAllocate = callback;
  }

  /** 属性行「+」回调：(attributeKey) => void；由场景注入（SanguoExperienceFlow.allocateAttributePoint）。 */
  setOnAllocateAttributePoint(callback) {
    this.onAllocateAttributePoint = typeof callback === 'function' ? callback : null;
  }

  /** 当前可用属性点（场景注入；缺省 0 = 不画「+」）。 */
  setAttributePointsProvider(provider) {
    this.getAttributePoints = typeof provider === 'function' ? provider : null;
  }

  /** 各属性已分配点数提供器（场景注入；缺省不显示「资质+加点」拆分）。 */
  setAttributeAllocatedProvider(provider) {
    this.getAttributeAllocated = typeof provider === 'function' ? provider : null;
  }
  
  /**
   * 设置装备点击回调
   * @param {Function} callback - 回调函数
   */
  setOnEquipmentClick(callback) {
    this.onEquipmentClick = callback;
  }

  /**
   * 横排布局渲染（移动端：左侧属性 + 右侧装备，面板更矮更宽）
   * @param {CanvasRenderingContext2D} ctx
   */
  renderHorizontal(ctx) {
    const stats = this.player.getComponent('stats');
    const equipment = this.player.getComponent('equipment');
    if (!stats) return;

    // 背景 + 边框
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(this.x, this.y, this.width, this.height);
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.strokeRect(this.x, this.y, this.width, this.height);

    const pad = 12;
    const leftW = Math.floor(this.width * 0.4); // 左侧属性占 40%
    const rightX = this.x + leftW;

    // ===== 左侧：角色名 + 属性 =====
    let ly = this.y + pad;
    const className = this.classNames[this.player.class] || this.player.class;
    const nameComponent = this.player.getComponent('name');
    const playerName = nameComponent?.name || nameComponent?.displayName || this.player.name || '玩家';
    ctx.fillStyle = this.textColor;
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(playerName, this.x + pad, ly);
    ly += 20;

    ctx.fillStyle = this.labelColor;
    ctx.font = '12px Arial';
    ctx.fillText(`Lv.${stats.level}`, this.x + pad, ly);

    // 经验进度条（等级右侧：槽 + 紫色填充 + 数值）
    const expNeed = stats.getExpToNextLevel();
    const expRatio = Math.max(0, Math.min(1, (stats.exp || 0) / expNeed));
    const expBarX = this.x + pad + 42;
    const expBarY = ly - 9;
    const expBarW = 64;
    const expBarH = 8;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(expBarX, expBarY, expBarW, expBarH);
    ctx.fillStyle = '#c9a3ff';
    ctx.fillRect(expBarX, expBarY, Math.round(expBarW * expRatio), expBarH);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(expBarX + 0.5, expBarY + 0.5, expBarW - 1, expBarH - 1);
    ctx.fillStyle = this.labelColor;
    ctx.fillText(`${Math.floor(stats.exp || 0)}/${expNeed}`, expBarX + expBarW + 6, ly);
    ly += 20;

    // 属性列表（派生属性 / 个人属性 两区，2026-12-12 面板改版；M4.5 武力合并 5 行）
    const derivedAttributes = [
      { label: '生命', value: `${Math.round(stats.hp)}/${stats.maxHp}`, color: '#ff4444' },
      { label: '怒气', value: `${Math.round(stats.mp)}/${stats.maxMp}`, color: '#e08c3a' },
      { label: '攻击', value: stats.attack, color: '#ffaa00' },
      { label: '护甲', value: stats.defense, color: '#00aaff' },
      { label: '体力', value: `${Math.round(stats.stamina)}/${stats.maxStamina}`, color: '#51cf66' },
      { label: '速度', value: stats.speed, color: '#c9a3ff' },
      { label: '力量/敏捷', value: this._formatMightRatio(stats), color: '#9be36b' }
    ];
    const coreAttributes = [
      { label: '武力', value: this._formatAttribute(stats.might, 'might'), color: '#ff6b6b' },
      { label: '体质', value: this._formatAttribute(stats.constitution, 'constitution'), color: '#e3c46b' },
      { label: '统御', value: this._formatAttribute(stats.leadership, 'leadership'), color: '#ffd166' },
      { label: '谋略', value: this._formatAttribute(stats.intelligence, 'intelligence'), color: '#c46be3' },
      { label: '政治', value: this._formatAttribute(stats.politics, 'politics'), color: '#8fa8ff' }
    ];
    ctx.fillStyle = this.borderColor;
    ctx.font = 'bold 13px Arial';
    ctx.fillText('派生属性', this.x + pad, ly);
    ly += 18;
    ctx.font = '12px Arial';
    for (const attr of derivedAttributes) {
      ctx.fillStyle = this.labelColor;
      ctx.fillText(`${attr.label}:`, this.x + pad, ly);
      ctx.fillStyle = attr.color;
      ctx.fillText(attr.value.toString(), this.x + pad + 45, ly);
      ly += 18;
    }
    ctx.fillStyle = this.borderColor;
    ctx.font = 'bold 13px Arial';
    ctx.fillText('个人属性', this.x + pad, ly);
    ly += 18;
    ctx.font = '12px Arial';
    for (const attr of coreAttributes) {
      ctx.fillStyle = this.labelColor;
      ctx.fillText(`${attr.label}:`, this.x + pad, ly);
      ctx.fillStyle = attr.color;
      ctx.fillText(attr.value.toString(), this.x + pad + 45, ly);
      ly += 18;
    }

    // ===== 右侧：装备槽 3×4 =====
    const slotSize = 50;
    const slotGap = 5;
    const cols = 3;
    const totalSlotsWidth = cols * slotSize + (cols - 1) * slotGap;
    const eqStartX = rightX + (this.width - leftW - totalSlotsWidth) / 2;
    let eqStartY = this.y + pad;

    ctx.fillStyle = this.borderColor;
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('装备', rightX + (this.width - leftW) / 2, eqStartY);
    eqStartY += 20;

    this.equipSlots = {};
    let lastSlotWasLife = false;
    for (const [slotType, pos] of Object.entries(this.equipSlotPositions)) {
      const sx = eqStartX + pos.col * (slotSize + slotGap);
      const sy = eqStartY + pos.row * (slotSize + slotGap);
      // 分组标题：进入生活装备组时在组首行上方画一次（2026-12-07 装备栏分组）
      const isLifeSlot = LIFE_SKILL_SLOTS.includes(slotType);
      if (isLifeSlot && !lastSlotWasLife) {
        ctx.fillStyle = '#8a94a3';
        ctx.font = 'bold 11px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('— 生活装备（不提供战斗加成） —', eqStartX + totalSlotsWidth / 2, sy - 14);
      }
      lastSlotWasLife = isLifeSlot;

      // 保存槽位位置(用于点击检测)
      this.equipSlots[slotType] = { x: sx, y: sy, width: slotSize, height: slotSize };

      // 背景
      const isHov = this.hoveredEquipSlot === slotType;
      ctx.fillStyle = isHov ? 'rgba(100,150,255,0.3)' : 'rgba(60,60,60,0.5)';
      ctx.fillRect(sx, sy, slotSize, slotSize);
      ctx.strokeStyle = isHov ? '#4a9eff' : '#555';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx, sy, slotSize, slotSize);

      // 装备图标
      const equippedItem = equipment && equipment.slots ? equipment.slots[slotType] : null;
      if (equippedItem) {
        this.drawEquipIcon(
          ctx,
          equippedItem,
          sx + slotSize * 0.1,
          sy + slotSize * 0.1,
          slotSize * 0.8,
          slotSize * 0.8
        );
        if (equippedItem.quantity > 1) {
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 10px Arial';
          ctx.textAlign = 'right';
          ctx.fillText(`${equippedItem.quantity}`, sx + slotSize - 2, sy + slotSize - 2);
        }
      } else {
        // 空槽标签
        ctx.fillStyle = '#555';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(pos.label.substring(0, 2), sx + slotSize / 2, sy + slotSize / 2 + 3);
      }
    }
    ctx.textAlign = 'left';

    // tooltip(复用现有)
    this.renderEquipmentTooltip(ctx, equipment);
  }

  /**
   * 更新面板
   * @param {number} deltaTime - 帧间隔时间（毫秒）
   */
  update(deltaTime) {
    // 面板内容实时从玩家实体读取，无需更新
  }

  /**
   * 渲染面板
   * @param {CanvasRenderingContext2D} ctx - Canvas渲染上下文
   */
  render(ctx) {
    if (!this.visible) return;
    // 「曾经拥有」将领：只有故事可读，不走实体数据（面板布局数据与横排布局同样不适用）
    if (this.memorial) {
      this._renderMemorial(ctx);
      return;
    }
    if (!this.player) return;

    // 数据驱动渲染（面板编辑器配置）
    if (this._panelLayout) {
      this._renderFromLayout(ctx);
      return;
    }

    // 横排布局（移动端）
    if (this.horizontalLayout) {
      this.renderHorizontal(ctx);
      return;
    }

    // 兜底：无面板编辑器数据时用旧逻辑
    // 绘制背景
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(this.x, this.y, this.width, this.height);

    // 绘制边框
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.strokeRect(this.x, this.y, this.width, this.height);

    // 获取玩家数据
    const stats = this.player.getComponent('stats');
    const equipment = this.player.getComponent('equipment');
    
    if (!stats) return;

    let currentY = this.y + this.padding;

    // 绘制标题
    ctx.fillStyle = this.borderColor;
    ctx.font = 'bold 18px Arial';
    ctx.textAlign = 'left';
    const _title = (this.showEquipmentSection && !this.showAttributeSection) ? '装备'
      : (!this.showEquipmentSection && this.showAttributeSection) ? '属性' : '角色信息';
    ctx.fillText(_title, this.x + this.padding, currentY);
    currentY += this.lineHeight + 5;

    // 绘制分隔线
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.x + this.padding, currentY);
    ctx.lineTo(this.x + this.width - this.padding, currentY);
    ctx.stroke();
    currentY += 10;

    // 绘制角色名称
    const className = this.classNames[this.player.class] || this.player.class;
    const nameComponent = this.player.getComponent('name');
    const playerName = nameComponent?.name || nameComponent?.displayName || this.player.name || '玩家';
    ctx.fillStyle = this.textColor;
    ctx.font = 'bold 16px Arial';
    ctx.fillText(`${playerName}`, this.x + this.padding, currentY + 5);
    
    currentY += this.lineHeight + 5;

    // 绘制职业和等级（属性区）
    if (this.showAttributeSection) {
      // 职业显示名：实体 classTitle（如张角「大贤良师」）优先于职业类型映射
      const className = this.player?.classTitle || this.classNames[this.player.class] || this.player.class;
      const classColor = this.classColors[this.player.class] || '#ffffff';

      ctx.fillStyle = this.labelColor;
      ctx.font = '14px Arial';
      ctx.fillText('职业:', this.x + this.padding, currentY);

      ctx.fillStyle = classColor;
      ctx.font = 'bold 14px Arial';
      ctx.fillText(className, this.x + this.padding + 50, currentY);

      ctx.fillStyle = this.labelColor;
      ctx.fillText('等级:', this.x + this.padding + 150, currentY);

      ctx.fillStyle = this.textColor;
      ctx.fillText(`${stats.level}`, this.x + this.padding + 190, currentY);

      // 经验进度条（等级行右侧同行：槽 + 紫色填充 + 数值，不增加面板高度）
      const expNeed = stats.getExpToNextLevel();
      const expRatio = Math.max(0, Math.min(1, (stats.exp || 0) / expNeed));
      const expBarX = this.x + this.padding + 220;
      const expBarW = Math.max(60, this.width - this.padding * 2 - 220 - 80);
      const expBarH = 8;
      const expBarY = currentY - 11;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(expBarX, expBarY, expBarW, expBarH);
      ctx.fillStyle = '#c9a3ff';
      ctx.fillRect(expBarX, expBarY, Math.round(expBarW * expRatio), expBarH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(expBarX + 0.5, expBarY + 0.5, expBarW - 1, expBarH - 1);

      ctx.fillStyle = this.textColor;
      ctx.font = '12px Arial';
      ctx.fillText(`${Math.floor(stats.exp || 0)}/${expNeed}`, expBarX + expBarW + 6, currentY);
      currentY += this.lineHeight + 10;
    }

    // 绘制装备区域（属性/装备分离时可关闭）
    if (this.showEquipmentSection) {
      ctx.fillStyle = this.borderColor;
      ctx.font = 'bold 14px Arial';
      ctx.fillText('装备', this.x + this.padding, currentY);
      currentY += this.lineHeight + 5;

      // 绘制装备槽
      this.renderEquipmentSlots(ctx, currentY, equipment);
      currentY += (this.equipSlotSize + this.equipSlotPadding) * 4 + 10;
    } else {
      this.equipSlots = {}; // 不显示装备时清空槽位，避免误点击
    }

    // 绘制属性列表（派生属性 / 个人属性 两区，2026-12-12 面板改版）
    if (this.showAttributeSection) {
      this.attributeButtonRect = null;

      // 派生属性区：生命/怒气/攻击/护甲/体力/速度
      ctx.fillStyle = this.borderColor;
      ctx.font = 'bold 14px Arial';
      ctx.fillText('派生属性', this.x + this.padding, currentY);
      currentY += this.lineHeight;

      const derivedAttributes = [
        { label: '生命', value: `${Math.round(stats.hp)}/${stats.maxHp}`, color: '#ff4444' },
        { label: '怒气', value: `${Math.round(stats.mp)}/${stats.maxMp}`, color: '#e08c3a' },
        { label: '攻击', value: stats.attack, color: '#ffaa00' },
        { label: '护甲', value: stats.defense, color: '#00aaff' },
        { label: '体力', value: `${Math.round(stats.stamina)}/${stats.maxStamina}`, color: '#51cf66' },
        { label: '速度', value: stats.speed, color: '#c9a3ff' },
        { label: '力量/敏捷', value: this._formatMightRatio(stats), color: '#9be36b' }
      ];
      ctx.font = '13px Arial';
      for (const attr of derivedAttributes) {
        ctx.fillStyle = this.labelColor;
        ctx.fillText(`${attr.label}:`, this.x + this.padding, currentY);
        ctx.fillStyle = attr.color;
        ctx.fillText(attr.value.toString(), this.x + this.padding + 60, currentY);
        currentY += this.lineHeight;
      }

      // 个人属性区：可加点五键（资质+加点）
      ctx.fillStyle = this.borderColor;
      ctx.font = 'bold 14px Arial';
      ctx.fillText('个人属性', this.x + this.padding, currentY);
      currentY += this.lineHeight;

      const coreAttributes = [
        { label: '武力', value: this._formatAttribute(stats.might, 'might'), color: '#ff6b6b' },
        { label: '体质', value: this._formatAttribute(stats.constitution, 'constitution'), color: '#e3c46b' },
        { label: '统御', value: this._formatAttribute(stats.leadership, 'leadership'), color: '#ffd166' },
        { label: '谋略', value: this._formatAttribute(stats.intelligence, 'intelligence'), color: '#c46be3' },
        { label: '政治', value: this._formatAttribute(stats.politics, 'politics'), color: '#8fa8ff' }
      ];
      ctx.font = '13px Arial';
      for (const attr of coreAttributes) {
        ctx.fillStyle = this.labelColor;
        ctx.fillText(`${attr.label}:`, this.x + this.padding, currentY);
        ctx.fillStyle = attr.color;
        ctx.fillText(attr.value.toString(), this.x + this.padding + 60, currentY);
        currentY += this.lineHeight;
      }
    } else {
      this.attributeButtonRect = null; // 不显示属性时清空加点按钮
    }

    // 绘制装备tooltip
    if (this.showEquipmentSection) {
      this.renderEquipmentTooltip(ctx, equipment);
    }
  }

  /**
   * 「曾经拥有」将领的纪念页：姓名与身份、去向（已故 / 已离开）、故事全文。
   * 文字按字符自动换行，超出信息区高度的部分不显示。
   */
  _renderMemorial(ctx) {
    const record = this.memorial;
    const left = this.x + this.padding;
    const maxWidth = this.width - this.padding * 2;
    const bottom = this.y + this.height - this.padding;
    ctx.save();
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(this.x, this.y, this.width, this.height);
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = this.borderWidth;
    ctx.strokeRect(this.x, this.y, this.width, this.height);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    let currentY = this.y + this.padding + 6;
    ctx.fillStyle = this.borderColor;
    ctx.font = 'bold 16px Microsoft YaHei, Arial';
    ctx.fillText('曾经拥有', left, currentY);
    currentY += this.lineHeight + 4;
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, currentY);
    ctx.lineTo(this.x + this.width - this.padding, currentY);
    ctx.stroke();
    currentY += this.lineHeight;

    const title = record.title ? `·${record.title}` : '';
    ctx.fillStyle = this.textColor;
    ctx.font = 'bold 18px Microsoft YaHei, Arial';
    ctx.fillText(`${record.name || '将领'}${title}`, left, currentY);
    currentY += this.lineHeight;
    ctx.fillStyle = '#9aa7c2';
    ctx.font = '13px Microsoft YaHei, Arial';
    ctx.fillText(record.reason === 'deceased' ? '已故' : '已离开', left, currentY);
    currentY += this.lineHeight;

    // 故事：段落内按字符换行
    ctx.fillStyle = this.textColor;
    for (const paragraph of String(record.story || '').split('\n')) {
      let line = '';
      for (const character of paragraph) {
        if (ctx.measureText(line + character).width > maxWidth) {
          if (currentY > bottom) break;
          ctx.fillText(line, left, currentY);
          currentY += this.lineHeight;
          line = character;
        } else {
          line += character;
        }
      }
      if (currentY > bottom) break;
      ctx.fillText(line, left, currentY);
      currentY += this.lineHeight;
    }
    ctx.restore();
  }

  /**
   * 渲染装备槽
   */
  renderEquipmentSlots(ctx, startY, equipment) {
    this.equipSlots = {};

    const slotsPerRow = 3; // 改为3列
    const slotWidth = this.equipSlotSize;
    const slotHeight = this.equipSlotSize;
    const totalWidth = slotsPerRow * slotWidth + (slotsPerRow - 1) * this.equipSlotPadding;
    const startX = this.x + (this.width - totalWidth) / 2;
    let lastSlotWasLife = false;

    for (const [slotType, position] of Object.entries(this.equipSlotPositions)) {
      const slotX = startX + position.col * (slotWidth + this.equipSlotPadding);
      const slotY = startY + position.row * (slotHeight + this.equipSlotPadding);
      // 分组标题：进入生活装备组时在组首行上方画一次（2026-12-07 装备栏分组）
      const isLifeSlot = LIFE_SKILL_SLOTS.includes(slotType);
      if (isLifeSlot && !lastSlotWasLife) {
        ctx.fillStyle = '#8a94a3';
        ctx.font = 'bold 11px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('— 生活装备（不提供战斗加成） —', startX + totalWidth / 2, slotY - 12);
      }
      lastSlotWasLife = isLifeSlot;

      
      // 保存槽位置用于点击检测
      this.equipSlots[slotType] = {
        x: slotX,
        y: slotY,
        width: slotWidth,
        height: slotHeight
      };
      
      const isHovered = this.hoveredEquipSlot === slotType;
      const isFocused = this.focusedEquipSlot === slotType;
      const equippedItem = equipment?.slots[slotType] || null;
      
      // 绘制槽背景
      ctx.fillStyle = isFocused
        ? 'rgba(255, 231, 133, 0.24)'
        : (isHovered ? 'rgba(74, 158, 255, 0.3)' : 'rgba(50, 50, 50, 0.8)');
      ctx.fillRect(slotX, slotY, slotWidth, slotHeight);
      
      // 绘制槽边框
      ctx.strokeStyle = isFocused ? '#ffe785' : (isHovered ? '#4a9eff' : '#666666');
      ctx.lineWidth = isFocused ? 3 : 2;
      ctx.strokeRect(slotX, slotY, slotWidth, slotHeight);
      
      if (equippedItem) {
        // 绘制装备图标（简化为颜色块）
        const rarityColors = {
          0: '#888888', // 普通
          1: '#00ff00', // 优秀
          2: '#0088ff', // 精良
          3: '#aa00ff', // 史诗
          4: '#ff8800'  // 传说
        };
        
        ctx.fillStyle = rarityColors[equippedItem.rarity] || '#888888';
        ctx.fillRect(slotX + 5, slotY + 5, slotWidth - 10, slotHeight - 10);
        
        this.drawEquipIcon(ctx, equippedItem, slotX, slotY, slotWidth, slotHeight);
        
        // 数量显示（箭矢等可堆叠装备）
        if (equippedItem.quantity != null && equippedItem.quantity > 0) {
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 11px Arial';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`${equippedItem.quantity}`, slotX + slotWidth - 3, slotY + slotHeight - 3);
        }
      } else {
        // 绘制空槽提示
        ctx.fillStyle = '#666666';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(position.label, slotX + slotWidth / 2, slotY + slotHeight / 2);
      }
    }
  }

  /**
   * 绘制装备图标
   */
  drawEquipIcon(ctx, equipment, slotX, slotY, slotWidth, slotHeight) {
    const cx = slotX + slotWidth / 2;
    const cy = slotY + slotHeight / 2;
    const iconSize = Math.min(slotWidth, slotHeight);
    if (ItemIconRenderer.drawIcon(ctx, equipment, cx, cy, iconSize)) return true;

    const label = String(
      equipment?.name || equipment?.displayName || equipment?.definitionId || equipment?.id || '?'
    ).trim() || '?';
    const rarityColors = {
      0: '#888888',
      1: '#00ff00',
      2: '#0088ff',
      3: '#aa00ff',
      4: '#ff8800'
    };
    const inset = Math.max(3, Math.round(iconSize * 0.1));
    ctx.save();
    ctx.fillStyle = rarityColors[equipment?.rarity] || '#888888';
    ctx.fillRect(
      slotX + inset,
      slotY + inset,
      Math.max(0, slotWidth - inset * 2),
      Math.max(0, slotHeight - inset * 2)
    );
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(10, Math.round(iconSize * 0.36))}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.charAt(0), cx, cy);
    ctx.restore();
    return true;
  }

  /** 返回稳定装备槽类型，供手柄导航使用。 */
  getEquipmentSlotTypes() {
    return Object.keys(this.equipSlotPositions);
  }

  /** 按 3×4 逻辑网格查询槽位，不依赖上一帧绘制命中矩形。 */
  getEquipmentSlotAt(row, col) {
    return Object.entries(this.equipSlotPositions)
      .find(([, position]) => position.row === row && position.col === col)?.[0] || null;
  }

  getEquipmentSlotPosition(slotType) {
    return this.equipSlotPositions[slotType] || null;
  }

  getEquipmentItem(slotType) {
    const equipment = this.player?.getComponent?.('equipment');
    return equipment?.getEquipment?.(slotType) || equipment?.slots?.[slotType] || null;
  }

  setFocusedEquipSlot(slotType) {
    this.focusedEquipSlot = slotType && this.equipSlotPositions[slotType] ? slotType : null;
    return this.focusedEquipSlot;
  }

  /**
   * 处理鼠标移动事件
   * @param {number} x - 鼠标X坐标
   * @param {number} y - 鼠标Y坐标
   */
  handleMouseMove(x, y) {
    if (!this.visible) return;
    
    // 保存鼠标位置用于tooltip
    this.mouseX = x;
    this.mouseY = y;
    
    // 检查是否悬停在属性加点按钮上
    if (this.attributeButtonRect) {
      const btn = this.attributeButtonRect;
      this.attributeButtonHovered = (
        x >= btn.x && x <= btn.x + btn.width &&
        y >= btn.y && y <= btn.y + btn.height
      );
    }
    
    // 检查是否悬停在装备槽上
    this.hoveredEquipSlot = null;
    for (const [slotType, slot] of Object.entries(this.equipSlots)) {
      if (x >= slot.x && x <= slot.x + slot.width &&
          y >= slot.y && y <= slot.y + slot.height) {
        this.hoveredEquipSlot = slotType;
        break;
      }
    }
  }

  /**
   * 渲染装备tooltip
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {Object} equipment - 装备组件
   */
  renderEquipmentTooltip(ctx, equipment) {
    if (!equipment) return;
    // 手柄聚焦的装备槽与鼠标悬停显示完全一致的完整信息；焦点即时显示，锚定槽位旁
    const activeSlot = this.hoveredEquipSlot || this.focusedEquipSlot;
    if (!activeSlot) return;

    const item = equipment.slots[activeSlot];
    if (!item) return;

    const tooltipWidth = 280;
    const isTool = typeof item.toolType === 'string' && item.toolType.length > 0;
    // 声明了耐久（maxDurability > 0）的工具才有耐久/损坏行；未声明耐久的工具只有功能与采集速度两行
    const toolLineCount = isTool
      ? (Number(item.maxDurability) > 0 ? (Number(item.durability) <= 0 ? 4 : 3) : 2)
      : 0;
    const tooltipHeight = 200 + toolLineCount * 14;

    // 获取canvas尺寸
    const canvasWidth = ctx.canvas.width;
    const canvasHeight = ctx.canvas.height;

    // 固定到屏幕中上部信息区，不再锚定装备槽或鼠标。
    const viewWidth = Number(ctx.canvas?.logicalWidth) || canvasWidth;
    const viewHeight = Number(ctx.canvas?.logicalHeight) || canvasHeight;
    let tooltipX = Math.round((viewWidth - tooltipWidth) / 2);
    let tooltipY = 92;
    if (tooltipY + tooltipHeight > viewHeight - 12) {
      tooltipY = Math.max(12, viewHeight - tooltipHeight - 12);
    }
    
    // 稀有度颜色
    const rarityColors = {
      0: '#888888', // 普通
      1: '#00ff00', // 优秀
      2: '#0088ff', // 精良
      3: '#aa00ff', // 史诗
      4: '#ff8800'  // 传说
    };
    
    // 提示框背景
    ctx.fillStyle = 'rgba(0, 0, 0, 0.95)';
    ctx.fillRect(tooltipX, tooltipY, tooltipWidth, tooltipHeight);
    
    // 提示框边框
    ctx.strokeStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(tooltipX, tooltipY, tooltipWidth, tooltipHeight);

    let yOffset = 20;
    
    // 物品名称
    ctx.fillStyle = rarityColors[item.rarity] || '#ffffff';
    ctx.font = 'bold 14px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(item.name, tooltipX + 10, tooltipY + yOffset);
    yOffset += 20;
    
    // 物品类型和稀有度
    const typeNames = {
      'weapon': '武器',
      'armor': '护甲',
      'accessory': '饰品',
      'consumable': '消耗品'
    };
    
    const rarityNames = {
      0: '普通',
      1: '优秀',
      2: '精良',
      3: '史诗',
      4: '传说'
    };
    
    ctx.fillStyle = '#aaaaaa';
    ctx.font = '12px Arial';
    const typeName = typeNames[item.type] || item.type;
    const rarityName = rarityNames[item.rarity] || '未知';
    ctx.fillText(`${typeName} | ${rarityName}`, tooltipX + 10, tooltipY + yOffset);
    yOffset += 15;

    // 生活装备槽标注（2026-12-07 D2 裁定）：stats 不计入战斗加成
    if (LIFE_SKILL_SLOTS.includes(activeSlot)) {
      ctx.fillStyle = '#8a94a3';
      ctx.font = '10px Arial';
      ctx.fillText('生活装备 · 不提供战斗加成', tooltipX + 10, tooltipY + yOffset);
      yOffset += 13;
    }
    
    // 物品描述
    if (item.description) {
      ctx.fillStyle = '#cccccc';
      ctx.font = '10px Arial';
      yOffset += 5;
      this.wrapText(ctx, item.description, tooltipX + 10, tooltipY + yOffset, tooltipWidth - 20, 12);
      yOffset += 30;
    }
    
    // 装备属性
    if (item.stats) {
      ctx.fillStyle = '#ffff00';
      ctx.font = '11px Arial';
      ctx.fillText('装备属性:', tooltipX + 10, tooltipY + yOffset);
      yOffset += 15;
      
      ctx.fillStyle = '#00ff00';
      
      if (item.stats.attack) {
        ctx.fillText(`攻击力: +${item.stats.attack}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.defense) {
        ctx.fillText(`防御力: +${item.stats.defense}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.maxHp) {
        ctx.fillText(`生命值: +${item.stats.maxHp}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.maxMp) {
        ctx.fillText(`魔法值: +${item.stats.maxMp}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
      if (item.stats.speed) {
        ctx.fillText(`速度: +${item.stats.speed}`, tooltipX + 15, tooltipY + yOffset);
        yOffset += 12;
      }
    }
    
    // 工具属性：声明了耐久（maxDurability > 0）的工具才展示耐久与损坏提示；未声明耐久的工具没有耐久属性。
    if (typeof item.toolType === 'string' && item.toolType) {
      const maxDurability = Number(item.maxDurability) || 0;
      const durability = Math.max(0, Number(item.durability) || 0);
      ctx.fillStyle = '#7fd6ff';
      ctx.font = '11px Arial';
      ctx.fillText(`功能: ${item.functionDescription || `用于${item.toolType}`}`, tooltipX + 10, tooltipY + yOffset);
      yOffset += 14;
      if (maxDurability > 0) {
        ctx.fillStyle = durability <= 0 ? '#ff7777' : '#ffffff';
        ctx.fillText(`耐久: ${durability}/${maxDurability}`, tooltipX + 10, tooltipY + yOffset);
        yOffset += 14;
      }
      ctx.fillStyle = '#a9e59b';
      ctx.fillText(`采集速度: ×${Number(item.gatherSpeed) > 0 ? item.gatherSpeed : 1}`, tooltipX + 10, tooltipY + yOffset);
      yOffset += 14;
      if (maxDurability > 0 && durability <= 0) {
        ctx.fillStyle = '#ff7777';
        ctx.fillText('工具已损坏，可锻造修复', tooltipX + 10, tooltipY + yOffset);
        yOffset += 14;
      }
    }

    // 特殊属性（穿刺、多重箭等）
    if (item.pierce) {
      ctx.fillStyle = '#ff8800';
      ctx.font = '11px Arial';
      ctx.fillText(`穿刺: ${item.pierce}`, tooltipX + 15, tooltipY + yOffset);
      yOffset += 12;
    }
    if (item.multishot) {
      ctx.fillStyle = '#ff8800';
      ctx.font = '11px Arial';
      ctx.fillText(`多重箭: ${item.multishot}`, tooltipX + 15, tooltipY + yOffset);
      yOffset += 12;
    }
    
    // 攻击间隔（武器特有属性）：显示词条生效后的实际值（如狼牙 3-1.5=1.5秒）
    const speedReduce = item.attackSpeedReduce;
    const baseInterval = item.attackSpeed != null ? item.attackSpeed : 3;
    const reduceApplies = item.attackSpeed == null
      && speedReduce && Number(speedReduce.reduceSec) > 0
      && baseInterval >= (Number(speedReduce.thresholdSec) > 0 ? Number(speedReduce.thresholdSec) : 1);
    if (item.attackSpeed != null || item.subType === 'mainhand' || item.subType === 'offhand' || item.subType === 'weapon' || item.subType === 'tool') {
      ctx.fillStyle = '#ffaa00';
      if (reduceApplies) {
        const resolvedInterval = Math.max(Number(speedReduce.minSec) || 0, baseInterval - Number(speedReduce.reduceSec));
        ctx.fillText(`攻击间隔: ${resolvedInterval}秒 (${baseInterval}-${speedReduce.reduceSec})`, tooltipX + 15, tooltipY + yOffset);
      } else {
        ctx.fillText(`攻击间隔: ${baseInterval}秒`, tooltipX + 15, tooltipY + yOffset);
      }
      yOffset += 12;
    }

    // 条件加速词条（如狼牙：攻击间隔慢于1秒时缩短1.5秒）
    if (item.attackSpeedReduce && item.attackSpeedReduce.reduceSec > 0) {
      const threshold = item.attackSpeedReduce.thresholdSec ?? 1;
      ctx.fillStyle = '#66ffcc';
      ctx.fillText(`攻速强化: 攻击间隔慢于${threshold}秒时，缩短${item.attackSpeedReduce.reduceSec}秒`, tooltipX + 15, tooltipY + yOffset);
      yOffset += 12;
    }
  }

  /**
   * 文本换行
   * @param {CanvasRenderingContext2D} ctx - 渲染上下文
   * @param {string} text - 文本
   * @param {number} x - X坐标
   * @param {number} y - Y坐标
   * @param {number} maxWidth - 最大宽度
   * @param {number} lineHeight - 行高
   */
  wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    const words = text.split('');
    let line = '';
    let currentY = y;

    for (let i = 0; i < words.length; i++) {
      const testLine = line + words[i];
      const metrics = ctx.measureText(testLine);
      const testWidth = metrics.width;

      if (testWidth > maxWidth && i > 0) {
        ctx.fillText(line, x, currentY);
        line = words[i];
        currentY += lineHeight;
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line, x, currentY);
  }

  /**
   * 处理鼠标点击事件
   * @param {number} x - 鼠标X坐标
   * @param {number} y - 鼠标Y坐标
   * @param {string} button - 鼠标按钮 ('left' | 'right')
   * @returns {boolean} 是否处理了点击事件
   */
  handleMouseClick(x, y, button = 'left') {
    // 如果不可见或点击不在面板内，返回 false
    if (!this.visible || !this.containsPoint(x, y)) {
      return false;
    }
    
    // M4.5 武力比例弹窗：选项点击 → 回调写回；点弹窗外（面板内）关闭
    if (this._ratioPopupOpen && this._mightRatioRect) {
      const anchor = this._mightRatioRect;
      const boxX = anchor.x;
      const boxY = anchor.y + anchor.height + 4;
      const boxW = 150;
      const rowH = 26;
      let consumed = false;
      MIGHT_RATIO_OPTIONS.forEach((share, index) => {
        const oy = boxY + 5 + index * rowH;
        if (x >= boxX && x <= boxX + boxW && y >= oy && y <= oy + 22) {
          this._ratioPopupOpen = false;
          this.onMightRatioSelect?.(share);
          consumed = true;
        }
      });
      if (consumed) return true;
      this._ratioPopupOpen = false;
    }

    // 重置属性按钮：两段确认（第一次点击变为「确认重置」，3.5 秒内再点确认执行；点其它处取消）
    if (this._attrResetConfirmUntil > 0 && this._attrResetRect) {
      const r = this._attrResetRect;
      const inside = x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
      if (!inside) this._attrResetConfirmUntil = 0;
    }
    if (button === 'left' && this._attrResetRect && this.onResetAttributePoints) {
      const r = this._attrResetRect;
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
        if (this._attrResetConfirmUntil > performance.now()) {
          this._attrResetConfirmUntil = 0;
          this.onResetAttributePoints();
        } else {
          this._attrResetConfirmUntil = performance.now() + 3500;
        }
        return true;
      }
    }

    // 「力量/敏捷」比例行点击 → 开合弹窗（M4.5）
    if (button === 'left' && this._mightRatioRect) {
      const r = this._mightRatioRect;
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
        this._ratioPopupOpen = !this._ratioPopupOpen;
        return true;
      }
    }

    // 检查是否点击了属性行右侧的「+」（五项可加点属性）
    if (button === 'left' && this._attributePlusRects?.size) {
      for (const [attribute, rect] of this._attributePlusRects) {
        if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) {
          this.onAllocateAttributePoint?.(attribute);
          return true;
        }
      }
    }

    // 检查是否点击了属性加点按钮
    if (this.attributeButtonRect && button === 'left') {
      const btn = this.attributeButtonRect;
      if (x >= btn.x && x <= btn.x + btn.width &&
          y >= btn.y && y <= btn.y + btn.height) {
        Logger.log('PlayerInfoPanel: 点击属性加点按钮');
        if (this.onAttributeAllocate) {
          this.onAttributeAllocate(this.player);
        }
        return true;
      }
    }
    
    // 检查是否点击了装备槽
    for (const [slotType, slot] of Object.entries(this.equipSlots)) {
      if (x >= slot.x && x <= slot.x + slot.width &&
          y >= slot.y && y <= slot.y + slot.height) {
        Logger.log('PlayerInfoPanel: 点击装备槽', slotType);
        if (this.onEquipmentClick) {
          this.onEquipmentClick(slotType, button);
        }
        return true;
      }
    }
    
    // 点击在面板内任何位置都算处理了（阻止事件传播）
    return true;
  }
}
