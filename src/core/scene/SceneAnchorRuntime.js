/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 ************************************************************/

/**
 * SceneAnchorRuntime.js
 * 场景锚点实体运行时（map-scene-mapping-design.md §5-①）。
 *
 * 把场景 JSON 中的 type:'anchor' 对象同步为 SceneEntityStore 里的隐形实体
 * （EntityFactory.createSceneAnchor）：流式 chunk 反复 prepare/commit 时幂等——
 * 按 sceneId 分组 diff，新增创建、已有更新位置、消失移除，重复调用不累积。
 *
 * 锚点实体 id = anchorId（store.getById 可查），供 worldLogic ref 解析与
 * 保存对账按 Transform 位置回写大地图坐标。
 */

export class SceneAnchorRuntime {
  /**
   * @param {Object} deps
   * @param {import('../../ecs/EntityFactory.js').EntityFactory} deps.entityFactory
   * @param {import('./SceneEntityStore.js').SceneEntityStore} deps.entityStore
   */
  constructor({ entityFactory, entityStore }) {
    this.entityFactory = entityFactory;
    this.entityStore = entityStore;
    /** sceneId → Map<anchorId, entity> */
    this._byScene = new Map();
  }

  /**
   * 幂等同步一批锚点（通常来自 chunks.flatMap(chunk => chunk.anchors)）。
   * 投影对象自带 sceneId 元数据（projector 注入），按场景分组各自 diff。
   * @param {Array<Object>} anchors - type:'anchor' 的世界坐标投影对象
   * @returns {{added: number, updated: number, removed: number}}
   */
  syncAnchors(anchors) {
    const incoming = new Map(); // sceneId → Map<anchorId, projected>
    for (const anchor of anchors || []) {
      const anchorId = resolveAnchorId(anchor);
      if (!anchorId) continue;
      const sceneId = anchor?.sceneId || '';
      let bucket = incoming.get(sceneId);
      if (!bucket) incoming.set(sceneId, (bucket = new Map()));
      if (!bucket.has(anchorId)) bucket.set(anchorId, anchor);
    }

    let added = 0;
    let updated = 0;
    let removed = 0;

    // 已管场景中不在本次集合里的锚点 → 移除
    for (const sceneId of [...this._byScene.keys()]) {
      if (incoming.has(sceneId)) continue;
      removed += this.clearScene(sceneId);
    }

    for (const [sceneId, bucket] of incoming) {
      const current = this._byScene.get(sceneId) || new Map();
      for (const [anchorId, entity] of current) {
        if (!bucket.has(anchorId)) {
          this.entityStore.remove(entity);
          current.delete(anchorId);
          removed++;
        }
      }
      for (const [anchorId, anchor] of bucket) {
        const position = {
          x: Number(anchor?.x) || 0,
          y: Number(anchor?.y) || 0
        };
        const existing = current.get(anchorId);
        if (existing) {
          const transform = existing.getComponent?.('transform');
          const nextKind = anchor?.kind || existing.anchorKind || 'custom';
          const moved = !transform?.position
            || transform.position.x !== position.x
            || transform.position.y !== position.y;
          if (transform?.position) {
            transform.position.x = position.x;
            transform.position.y = position.y;
          }
          if (moved || existing.anchorKind !== nextKind) updated++;
          existing.anchorKind = nextKind;
        } else {
          const entity = this.entityFactory.createSceneAnchor({
            anchorId,
            kind: anchor?.kind,
            name: anchor?.name,
            sceneId: sceneId || null,
            position
          });
          this.entityStore.add(entity);
          current.set(anchorId, entity);
          added++;
        }
      }
      if (current.size > 0) this._byScene.set(sceneId, current);
      else this._byScene.delete(sceneId);
    }
    return { added, updated, removed };
  }

  /**
   * 清掉一个场景的全部锚点（chunk 卸载/场景切换时调用）。
   * @param {string} sceneId
   * @returns {number} 移除数量
   */
  clearScene(sceneId) {
    const current = this._byScene.get(sceneId);
    if (!current) return 0;
    let removed = 0;
    for (const entity of current.values()) {
      if (this.entityStore.remove(entity)) removed++;
    }
    this._byScene.delete(sceneId);
    return removed;
  }

  /** 按 anchorId 查锚点实体（跨场景）。 */
  getAnchor(anchorId) {
    if (anchorId == null) return null;
    const key = String(anchorId);
    for (const bucket of this._byScene.values()) {
      const entity = bucket.get(key);
      if (entity) return entity;
    }
    return null;
  }

  /** 全部锚点实体（平铺）。 */
  getAnchors() {
    const values = [];
    for (const bucket of this._byScene.values()) values.push(...bucket.values());
    return values;
  }

  /** 某场景的锚点实体。 */
  getAnchorsByScene(sceneId) {
    return [...(this._byScene.get(sceneId)?.values() || [])];
  }

  dispose() {
    for (const sceneId of [...this._byScene.keys()]) this.clearScene(sceneId);
  }
}

function resolveAnchorId(anchor) {
  const value = anchor?.anchorId ?? anchor?.id;
  const text = value == null ? '' : String(value).trim();
  return text || '';
}

export default SceneAnchorRuntime;
