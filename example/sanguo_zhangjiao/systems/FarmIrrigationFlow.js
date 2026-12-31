/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @date      2027-01-01
 ************************************************************/

/**
 * FarmIrrigationFlow - 主将大旗野外开垦屯田与水渠灌溉（军粮 / 灌溉闭环）
 *
 * 职责：
 * - 开垦屯田（farmReclaim）：主将大旗轮盘发起 → ArmyCommandSystem.startConstruction 派兵施工 →
 *   完工经 SceneArmyCommandFlow 分流到本 flow：登记 FoodLedgerSystem 季收田（registerField）+ 地面自绘田垄禾苗。
 *   产粮入距离最近且有粮仓容量的己方营地粮仓；粮仓满仓时溢出部分经 ledger.onHarvestOverflow 转存随行运粮车货舱。
 * - 开挖水渠（canalDig）：完工登记灌溉渠段（灌溉半径 CANAL_IRRIGATION_RADIUS），
 *   范围内本流农田通过 ledger.resolveFieldIrrigation 获得长势恢复与季收产量加成（各 +50%）。
 * - 地块为轻量纯逻辑对象（无碰撞实体、不占寻路阻挡，与箭塔 towers 自绘模式一致）；
 *   位置与元数据由本 flow 快照持久化，长势 growth / 收获窗口 lastHarvestKey 由 FoodLedgerSystem 自身快照持久化。
 */

export const FARM_FIELD_SIZE = 120;
export const FARM_MIN_SPACING = 150;
export const FARM_HARVEST_YIELD = 600;
export const CANAL_LENGTH = 120;
export const CANAL_IRRIGATION_RADIUS = 320;
export const IRRIGATION_GROWTH_BONUS = 0.5;
export const IRRIGATION_YIELD_BONUS = 0.5;

const FOOD_ITEM_ID = 'resource.food';

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class FarmIrrigationFlow {
  constructor(scene) {
    this.scene = scene;
    /** @type {Map<string, {fieldId:string, x:number, y:number, sceneId:string|null, harvestYield:number}>} */
    this.farms = new Map();
    /** @type {Map<string, {canalId:string, x:number, y:number, sceneId:string|null, radius:number}>} */
    this.canals = new Map();
    this._sequence = 0;
    this._boundLedger = null;
    this._campRebindAccum = 0;
  }

  _currentSceneId() {
    return this.scene.currentSceneId || this.scene.sceneId || null;
  }

  /** 绑定账本灌溉与满仓入车回调（账本重建或换实例时幂等重挂）。 */
  _hookLedger() {
    const ledger = this.scene.foodLedgerSystem || null;
    if (!ledger || this._boundLedger === ledger) return;
    this._boundLedger = ledger;
    ledger.resolveFieldIrrigation = field => this._resolveIrrigation(field);
    ledger.onHarvestOverflow = (field, overflow) => this._storeOverflowToGrainCarts(field, overflow);
  }

  /** 轮盘选点前置校验：不压已有田心/渠心，间距合理才允许派兵施工。 */
  validateSite(commandKey, worldPos) {
    const x = Number(worldPos?.x);
    const y = Number(worldPos?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { ok: false, code: 'invalidSite', message: '请选择有效的地面位置。' };
    }
    const sceneId = this._currentSceneId();
    if (commandKey === 'farmReclaim') {
      for (const farm of this.farms.values()) {
        if (farm.sceneId && sceneId && farm.sceneId !== sceneId) continue;
        if (Math.hypot(farm.x - x, farm.y - y) < FARM_MIN_SPACING) {
          return { ok: false, code: 'tooCloseToFarm', message: '离已有农田太近，请换一块空地开垦。' };
        }
      }
      for (const canal of this.canals.values()) {
        if (canal.sceneId && sceneId && canal.sceneId !== sceneId) continue;
        if (Math.hypot(canal.x - x, canal.y - y) < FARM_FIELD_SIZE * 0.6) {
          return { ok: false, code: 'onCanal', message: '这里压着水渠，请选在旁边空地开垦。' };
        }
      }
      return { ok: true };
    }
    if (commandKey === 'canalDig') {
      for (const canal of this.canals.values()) {
        if (canal.sceneId && sceneId && canal.sceneId !== sceneId) continue;
        if (Math.hypot(canal.x - x, canal.y - y) < CANAL_LENGTH * 0.85) {
          return { ok: false, code: 'tooCloseToCanal', message: '离已有水渠太近，请换一处开挖（可在相邻位置接续渠段）。' };
        }
      }
      return { ok: true };
    }
    return { ok: true };
  }

  /** 施工完工回调（SceneArmyCommandFlow 分流调用）：生成逻辑农田/水渠并落地账本与画面。 */
  handleConstructionComplete(commandKey, pos) {
    const check = this.validateSite(commandKey, pos);
    if (!check.ok) {
      this.scene._showScreenTip?.(check.message, { title: '农事水利' });
      return { ok: false, code: check.code };
    }
    const x = Number(pos.x);
    const y = Number(pos.y);
    const sceneId = this._currentSceneId();
    this._hookLedger();
    const ledger = this.scene.foodLedgerSystem || null;

    if (commandKey === 'farmReclaim') {
      let fieldId = '';
      do {
        this._sequence += 1;
        fieldId = `field.tuntian.${this._sequence}`;
      } while (ledger?.getField?.(fieldId));
      const ownerFactionId = String(
        this.scene.playerEntity?.factionId || this.scene.playerEntity?.faction || 'yellow_turban'
      );
      const harvestYield = FARM_HARVEST_YIELD;
      const targetCampId = this._resolveTargetCampId(pos);
      ledger?.registerField?.({
        fieldId, name: '屯田', ownerFactionId, harvestYield, targetCampId
      });
      this.farms.set(fieldId, { fieldId, x, y, sceneId, harvestYield });
      this.scene.floatingTextManager?.addText?.(x, y - 36, '屯田开垦完成', '#8fd6a1');
      this.scene._showScreenTip?.(
        `已开垦屯田：春秋收获季产粮，满长势每季约 ${harvestYield} 斗（${targetCampId ? '收入就近营地粮仓' : '入仓前暂由随行运粮车承接'}）；在附近开挖水渠可增产 50%。`,
        { title: '开垦屯田' }
      );
      return { ok: true, fieldId };
    }

    if (commandKey === 'canalDig') {
      this._sequence += 1;
      const canalId = `canal.dig.${this._sequence}`;
      this.canals.set(canalId, { canalId, x, y, sceneId, radius: CANAL_IRRIGATION_RADIUS });
      this.scene.floatingTextManager?.addText?.(x, y - 36, '灌溉水渠贯通', '#7fd4ff');
      this.scene._showScreenTip?.(
        `已开挖水渠：半径 ${CANAL_IRRIGATION_RADIUS} 范围内的农田长势恢复与季收产量均提升 50%。`,
        { title: '开挖水渠' }
      );
      return { ok: true, canalId };
    }
    return { ok: false, code: 'unknownCommand' };
  }

  _isOwnCamp(camp) {
    if (!camp?.campId) return false;
    const playerFaction = this.scene.playerEntity?.factionId || this.scene.playerEntity?.faction || null;
    const ownerFaction = camp.ownerFactionId ?? null;
    if (ownerFaction != null && (ownerFaction === 'player' || (playerFaction && String(ownerFaction) === String(playerFaction)))) {
      return true;
    }
    if (camp.ownerArmyId != null) return true;
    const defaultCampId = this.scene.campFoundation?.campId ? String(this.scene.campFoundation.campId) : null;
    if (defaultCampId && String(camp.campId) === defaultCampId) return true;
    return ownerFaction == null;
  }

  /** 目标粮仓：离农田最近、且已有粮仓建筑容量的己方营地 campId（无可用营地返回 null）。 */
  _resolveTargetCampId(pos) {
    const ledger = this.scene.foodLedgerSystem || null;
    if (!ledger?.camps?.values) return null;
    let bestId = null;
    let bestDist = Infinity;
    for (const camp of ledger.camps.values()) {
      if (!this._isOwnCamp(camp)) continue;
      const stats = ledger.getHostGranaryStats?.(camp.campId);
      const granaryCount = Array.isArray(stats?.granaries) ? stats.granaries.length : 0;
      if (granaryCount <= 0 || !(Number(stats?.foodCapacity) > 0)) continue;
      const cp = camp.position;
      const dist = cp && Number.isFinite(cp.x) && pos
        ? Math.hypot(cp.x - pos.x, cp.y - pos.y)
        : 0;
      if (dist < bestDist) {
        bestDist = dist;
        bestId = String(camp.campId);
      }
    }
    return bestId;
  }

  _isFarmIrrigated(farm) {
    if (!farm) return false;
    const sceneId = farm.sceneId || this._currentSceneId();
    for (const canal of this.canals.values()) {
      const canalScene = canal.sceneId || sceneId;
      if (sceneId && canalScene && sceneId !== canalScene) continue;
      const dist = Math.hypot(canal.x - farm.x, canal.y - farm.y);
      if (dist <= (Number(canal.radius) || CANAL_IRRIGATION_RADIUS)) return true;
    }
    return false;
  }

  _resolveIrrigation(field) {
    const farm = this.farms.get(String(field?.fieldId || ''));
    if (!farm) return null;
    return this._isFarmIrrigated(farm)
      ? { growthBonus: IRRIGATION_GROWTH_BONUS, yieldBonus: IRRIGATION_YIELD_BONUS }
      : null;
  }

  /** 营地粮仓满仓时，把季收溢出粮转存到随行运粮车货舱（军粮上车，车满才算真正溢出）。 */
  _storeOverflowToGrainCarts(field, overflowAmount) {
    let left = Math.max(0, Math.floor(num(overflowAmount, 0)));
    if (left <= 0) return 0;
    const scene = this.scene;
    const pc = scene.s02ArmyRescueCoordinator?.playerConvoy || scene.playerConvoyFlow || scene.playerConvoy || null;
    if (!pc?.carts?.values) return 0;
    const foodDef = scene.itemRuntimeFactory?.resolveDefinition?.(FOOD_ITEM_ID)
      || scene.gameLoader?.registries?.items?.get?.(FOOD_ITEM_ID)
      || { id: FOOD_ITEM_ID, name: '粮食', maxStack: 20 };
    const entries = [...pc.carts.values()]
      .filter(entry => !entry.destroyed && entry.cargo)
      .sort((a, b) => (a.cartKind === 'grain' ? 0 : 1) - (b.cartKind === 'grain' ? 0 : 1));
    let storedTotal = 0;
    for (const entry of entries) {
      if (left <= 0) break;
      const accepted = Math.max(0, Number(entry.cargo.addItem(foodDef, left)) || 0);
      if (accepted > 0) {
        storedTotal += accepted;
        left -= accepted;
        const pos = entry.entity?.getComponent?.('transform')?.position;
        if (pos) scene.floatingTextManager?.addText?.(pos.x, pos.y - 38, `屯田粮装车 +${accepted}斗`, '#f0d27a');
      }
    }
    return storedTotal;
  }

  update(deltaTime = 0) {
    this._hookLedger();
    // 补建/校正农田季收目标粮仓（低频 1s 一次；registerField 保留既有 growth 与收获窗口键）
    this._campRebindAccum += Math.max(0, num(deltaTime, 0));
    if (this._campRebindAccum < 1) return;
    this._campRebindAccum = 0;
    const ledger = this.scene.foodLedgerSystem || null;
    if (!ledger?.registerField) return;
    for (const farm of this.farms.values()) {
      const existing = ledger.getField?.(farm.fieldId) || null;
      const hasUsableTarget = existing?.targetCampId
        && (ledger.getHostGranaryStats?.(existing.targetCampId)?.granaries?.length || 0) > 0;
      if (existing && hasUsableTarget) continue;
      const targetCampId = this._resolveTargetCampId(farm);
      if (!existing) {
        ledger.registerField({
          fieldId: farm.fieldId,
          name: '屯田',
          ownerFactionId: String(this.scene.playerEntity?.factionId || this.scene.playerEntity?.faction || 'yellow_turban'),
          harvestYield: farm.harvestYield || FARM_HARVEST_YIELD,
          targetCampId
        });
      } else if (String(existing.targetCampId || '') !== String(targetCampId || '')) {
        ledger.registerField({ fieldId: farm.fieldId, targetCampId });
      }
    }
  }

  serialize() {
    return {
      farms: [...this.farms.values()].map(item => ({ ...item })),
      canals: [...this.canals.values()].map(item => ({ ...item })),
      sequence: this._sequence
    };
  }

  restore(data) {
    this.farms.clear();
    this.canals.clear();
    const listF = Array.isArray(data?.farms) ? data.farms : [];
    const listC = Array.isArray(data?.canals) ? data.canals : [];
    for (const row of listF) {
      if (!row?.fieldId) continue;
      const fieldId = String(row.fieldId);
      this.farms.set(fieldId, {
        fieldId,
        x: num(row.x, 0),
        y: num(row.y, 0),
        sceneId: row.sceneId != null ? String(row.sceneId) : null,
        harvestYield: Math.max(1, Math.floor(num(row.harvestYield, FARM_HARVEST_YIELD)))
      });
    }
    for (const row of listC) {
      if (!row?.canalId) continue;
      this.canals.set(String(row.canalId), {
        canalId: String(row.canalId),
        x: num(row.x, 0),
        y: num(row.y, 0),
        sceneId: row.sceneId != null ? String(row.sceneId) : null,
        radius: Math.max(1, num(row.radius, CANAL_IRRIGATION_RADIUS))
      });
    }
    this._sequence = Math.max(this._sequence, Math.floor(num(data?.sequence, 0)));
    this._campRebindAccum = 1; // 下一帧立即补挂 targetCampId 并同步账本字段
    return { ok: true, restoredFarms: this.farms.size, restoredCanals: this.canals.size };
  }

  /** 地面自绘（屏幕坐标系，SceneArmyCommandFlow overlay 内调用）：水渠带 + 田垄禾苗 + 灌溉范围提示。 */
  render(ctx) {
    const camera = this.scene.camera;
    if (!ctx || typeof camera?.worldToScreen !== 'function') return;
    if (this.farms.size === 0 && this.canals.size === 0) return;
    const zoom = Math.max(0.2, Number(camera.zoom) || 1);
    const viewW = ctx.canvas?.width || this.scene.logicalWidth || 1280;
    const viewH = ctx.canvas?.height || this.scene.logicalHeight || 720;
    const sceneId = this._currentSceneId();

    ctx.save();
    // 水渠（底层）
    for (const canal of this.canals.values()) {
      if (canal.sceneId && sceneId && canal.sceneId !== sceneId) continue;
      const p = camera.worldToScreen(canal.x, canal.y);
      if (!p || p.x < -260 || p.x > viewW + 260 || p.y < -260 || p.y > viewH + 260) continue;
      const len = CANAL_LENGTH * zoom;
      const w = 26 * zoom;
      // 灌溉范围圈（极淡青蓝细线）
      ctx.beginPath();
      ctx.arc(p.x, p.y, (Number(canal.radius) || CANAL_IRRIGATION_RADIUS) * zoom, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(110, 205, 240, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // 两岸土埂 + 水面
      ctx.fillStyle = '#5a4328';
      ctx.fillRect(p.x - len / 2 - 3 * zoom, p.y - w / 2 - 4 * zoom, len + 6 * zoom, w + 8 * zoom);
      ctx.fillStyle = '#2f6f96';
      ctx.fillRect(p.x - len / 2, p.y - w / 2, len, w);
      ctx.fillStyle = '#4c95bf';
      ctx.fillRect(p.x - len / 2 + 2, p.y - w / 2 + 3 * zoom, len - 4, 4 * zoom);
      ctx.strokeStyle = 'rgba(205, 240, 255, 0.55)';
      ctx.lineWidth = Math.max(1, 1.2 * zoom);
      ctx.beginPath();
      for (let i = -2; i <= 2; i += 1) {
        const wx = p.x + i * (len / 6);
        ctx.moveTo(wx - 7 * zoom, p.y + 3 * zoom);
        ctx.lineTo(wx + 7 * zoom, p.y + 3 * zoom);
      }
      ctx.stroke();
    }

    // 农田（上层：田埂 + 土壤 + 禾苗，长势越高苗越高，成熟时转金黄；灌溉田土色更深润）
    for (const farm of this.farms.values()) {
      if (farm.sceneId && sceneId && farm.sceneId !== sceneId) continue;
      const p = camera.worldToScreen(farm.x, farm.y);
      const half = (FARM_FIELD_SIZE / 2) * zoom;
      if (!p || p.x < -half - 40 || p.x > viewW + half + 40 || p.y < -half - 40 || p.y > viewH + half + 40) continue;
      const irrigated = this._isFarmIrrigated(farm);
      const ledgerField = this.scene.foodLedgerSystem?.getField?.(farm.fieldId);
      const growth = Math.max(0.08, Math.min(1, num(ledgerField?.growth, 0.5)));
      const size = half * 2;
      ctx.fillStyle = '#634b2b';
      ctx.fillRect(p.x - half - 3 * zoom, p.y - half - 3 * zoom, size + 6 * zoom, size + 6 * zoom);
      ctx.fillStyle = irrigated ? '#4e3b24' : '#755837';
      ctx.fillRect(p.x - half, p.y - half, size, size);

      // 田垄与禾苗行（4 行 × 6 列）
      const cols = 6;
      const rows = 4;
      const stepX = size / (cols + 1);
      const stepY = size / (rows + 1);
      const sproutH = (3 + growth * 10) * zoom;
      ctx.strokeStyle = irrigated ? '#72d27f' : '#8cc95b';
      if (growth > 0.88) ctx.strokeStyle = '#e4c45c';
      ctx.lineWidth = Math.max(1.2, 2 * zoom);
      ctx.beginPath();
      for (let r = 1; r <= rows; r += 1) {
        const ry = p.y - half + r * stepY;
        for (let c = 1; c <= cols; c += 1) {
          const rx = p.x - half + c * stepX;
          ctx.moveTo(rx, ry + sproutH * 0.4);
          ctx.lineTo(rx, ry - sproutH * 0.6);
        }
      }
      ctx.stroke();

      // 地块小标签
      const label = irrigated ? '屯田·灌' : '屯田';
      const fontSize = Math.max(9, Math.round(11 * Math.min(1.4, zoom)));
      ctx.font = `${fontSize}px system-ui, "Microsoft YaHei", sans-serif`;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(20, 28, 18, 0.72)';
      ctx.fillRect(p.x - half, p.y - half - fontSize - 6, tw + 10, fontSize + 4);
      ctx.fillStyle = irrigated ? '#9fe8c2' : '#e5d6a6';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, p.x - half + 5, p.y - half - fontSize - 4);
    }
    ctx.restore();
  }
}

export default FarmIrrigationFlow;
