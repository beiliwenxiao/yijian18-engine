/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 ************************************************************/

import { PrisonerSystem } from '../../../systems/PrisonerSystem.js';

/**
 * configurePrisonerModule - configureSharedSystems 外置切片（SceneGameplaySystemAssembler 解耦第一批）。
 * 职责：俘虏系统服务与回调端口装配（对应原函数顶层语句 S55–S56，执行顺序与原文严格一致）。
 *
 * 约定：跨切片共享变量一律通过 ctx.<name> 读写，闭包内亦保持 ctx.<name> 实时读取（等价原顶层 let/const 绑定）；
 * 装配器实例成员通过 ctx.assembler 访问；scene / config / effectResolver 为入口固定引用。
 */
export function configurePrisonerModule(ctx) {
  const { scene, config, effectResolver } = ctx;
  ctx.prisonerSystem = null;
  if (ctx.battleSettlementConfig) {
      const commitCities = () => {
        if (typeof config.cityAdmin?.commitCities !== 'function') return false;
        return config.cityAdmin.commitCities(ctx.cityAdministrationService.listCities());
      };
      const prisonerConfig = config.prisoners || ctx.battleSettlementConfig.prisoners || {};
      const playerFactionId = String(prisonerConfig.playerFactionId || 'yellow_turban');
      ctx.prisonerSystem = new PrisonerSystem({
        config: prisonerConfig,
        now: ctx.battleSettlementConfig.now || ctx.clockNow,
        getDay: ctx.battleSettlementConfig.getDay || ctx.defaultGetDay,
        rng: config.prisoners?.rng,
        getCommandCap: ({ armyId }) => {
          if (String(armyId) === String(scene.playerArmyId)) return ctx.companionSystem?.getCommandCap?.() ?? 0;
          const heroId = ctx.armyOrderSystem?.getUnit?.(armyId)?.commanderHeroId || null;
          const hero = heroId ? scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) : null;
          const command = Number(hero?.stats?.command ?? hero?.stats?.leadership ?? 0) || 0;
          return Math.min(10000, command * 50);
        },
        getTroops: ({ armyId }) => {
          if (String(armyId) === String(scene.playerArmyId)) return ctx.companionSystem?.getTroops?.() ?? 0;
          const army = ctx.foodLedgerSystem?.getArmy?.(armyId);
          return Number(army?.manpower ?? ctx.armyOrderSystem?.getUnit?.(armyId)?.manpower ?? 0) || 0;
        },
        getAttributes: ({ armyId }) => {
          if (String(armyId) === String(scene.playerArmyId)) {
            const stats = scene.playerEntity?.getComponent?.('stats');
            return {
              command: Number(stats?.leadership ?? stats?.command) || 0,
              politics: Number(stats?.politics) || 0
            };
          }
          const heroId = ctx.armyOrderSystem?.getUnit?.(armyId)?.commanderHeroId || null;
          const hero = heroId ? scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId) : null;
          return {
            command: Number(hero?.stats?.leadership ?? hero?.stats?.command) || 0,
            politics: Number(hero?.stats?.politics) || 0
          };
        },
        checkRecruitCost: ({ armyId, food, coin }) => {
          // AI 军团的招降消耗走其军团随军粮与所属势力城市铜钱，不扣玩家个人背包。
          if (String(armyId) !== String(scene.playerArmyId)) {
            const army = ctx.foodLedgerSystem?.getArmy?.(armyId);
            if (!army) return { ok: false, code: 'aiArmyLedgerMissing' };
            const availableFood = Math.max(0, Number(army.supply?.food) || 0);
            if (availableFood < food) return { ok: false, code: 'aiInsufficientFood', food, available: availableFood };
            if (coin > 0) {
              const factionId = ctx.armyOrderSystem?.getUnit?.(armyId)?.factionId || army.factionId || null;
              const treasury = factionId
                ? ctx.cityAdministrationService?.listCities?.({ factionId })
                  ?.find(entry => Math.max(0, Number(entry.resources?.coin) || 0) >= coin) || null
                : null;
              if (!treasury) return { ok: false, code: 'aiInsufficientCoin', coin };
            }
            return { ok: true };
          }
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          if (!inventory || typeof inventory.getLedgerCount !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          if (inventory.getLedgerCount('resource.food') < food
            || inventory.getLedgerCount('currency.copper') < coin) {
            return { ok: false, code: 'insufficientResources', food, coin };
          }
          return { ok: true };
        },
        consumeRecruitCost: ({ armyId, food, coin }) => {
          if (String(armyId) !== String(scene.playerArmyId)) {
            // AI 招降：扣军团随身粮 + 所属势力城市铜钱（军饷），任一项不足都不扣粮。
            const army = ctx.foodLedgerSystem?.getArmy?.(armyId);
            if (!army) return { ok: false, code: 'aiArmyLedgerMissing' };
            const available = Math.max(0, Number(army.supply?.food) || 0);
            if (available < food) return { ok: false, code: 'aiInsufficientFood', food, available };
            let treasury = null;
            if (coin > 0) {
              const factionId = ctx.armyOrderSystem?.getUnit?.(armyId)?.factionId || army.factionId || null;
              treasury = factionId
                ? ctx.cityAdministrationService?.listCities?.({ factionId })
                  ?.find(entry => Math.max(0, Number(entry.resources?.coin) || 0) >= coin) || null
                : null;
              if (!treasury) return { ok: false, code: 'aiInsufficientCoin', coin };
            }
            ctx.foodLedgerSystem.registerArmy({
              id: armyId,
              supply: { ...army.supply, food: available - food }
            });
            if (treasury) {
              ctx.cityAdministrationService.setCity?.({
                ...treasury,
                resources: {
                  ...(treasury.resources || {}),
                  coin: Math.max(0, Number(treasury.resources?.coin) || 0) - coin
                }
              });
              commitCities();
            }
            return { ok: true, food, coin, ai: true, cityId: treasury?.id || null };
          }
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          if (!inventory || typeof inventory.removeLedger !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          // 与 AI 路径同口径：先一次性校验两项余额再扣，避免「粮已扣、钱不足」的部分提交。
          const foodBalance = typeof inventory.getLedgerCount === 'function'
            ? Math.max(0, Number(inventory.getLedgerCount('resource.food')) || 0)
            : null;
          const coinBalance = typeof inventory.getLedgerCount === 'function'
            ? Math.max(0, Number(inventory.getLedgerCount('currency.copper')) || 0)
            : null;
          if (foodBalance != null && foodBalance < food) {
            return { ok: false, code: 'insufficientResources', food, available: foodBalance };
          }
          if (coinBalance != null && coinBalance < coin) {
            return { ok: false, code: 'insufficientResources', coin, available: coinBalance };
          }
          if (food > 0 && inventory.removeLedger('resource.food', food) !== true) {
            return { ok: false, code: 'foodDeductionFailed' };
          }
          if (coin > 0 && inventory.removeLedger('currency.copper', coin) !== true) {
            return { ok: false, code: 'coinDeductionFailed' };
          }
          return { ok: true, food, coin };
        },
        reinforceArmy: ({ armyId, count, reason }) => {
          if (!ctx.armyOrderFlow?.reinforceArmy) return { ok: false, code: 'armyReinforcementUnavailable' };
          return ctx.armyOrderFlow.reinforceArmy(armyId, count, { reason });
        },
        rollbackReinforce: ({ armyId, count, reason }) => {
          if (!ctx.armyOrderFlow?.withdrawSoldiers) return { ok: false, code: 'armyOrderUnavailable' };
          return ctx.armyOrderFlow.withdrawSoldiers(armyId, count, { reason });
        },
        // ─── P3 押送与营救端口 ───
        getArmyContext: ({ armyId }) => {
          const unit = ctx.armyOrderSystem?.getUnit?.(armyId);
          if (!unit) return { factionId: null, position: null };
          return { factionId: unit.factionId || null, position: unit.position || null };
        },
        deductGuards: ({ armyId, count }) => {
          if (!ctx.armyOrderFlow?.withdrawSoldiers) return { ok: false, code: 'armyOrderUnavailable' };
          const result = ctx.armyOrderFlow.withdrawSoldiers(armyId, count, { reason: 'escortGuards' });
          if (result?.ok !== true) return result || { ok: false, code: 'escortGuardsUnavailable' };
          return { ok: true, applied: result.applied, unapplied: result.unapplied };
        },
        registerEscortUnit: ({ escortId, ownerFactionId, position, guards, ownerArmyId }) => {
          if (!ctx.armyOrderSystem?.registerUnit) return { ok: false, code: 'armyOrderUnavailable' };
          const registered = ctx.armyOrderSystem.registerUnit({
            id: escortId,
            kind: 'army',
            factionId: ownerFactionId,
            position: position || { x: 0, y: 0 },
            roster: { count: Math.max(1, Math.floor(Number(guards) || 1)) },
            manpower: Math.max(1, Math.floor(Number(guards) || 1)),
            morale: 60,
            prisonerEscort: true,
            escortOwnerArmyId: ownerArmyId
          });
          if (registered?.ok === false) return registered;
          if (registered?.state) {
            registered.state.prisonerEscort = true;
            registered.state.escortOwnerArmyId = ownerArmyId || null;
          }
          return { ok: true };
        },
        unregisterEscortUnit: ({ escortId }) => {
          if (ctx.armyOrderSystem?.disbandUnit) ctx.armyOrderSystem.disbandUnit(escortId);
          return { ok: true };
        },
        rescuePrisoners: ({ armyId, count, heroIds = [], escortId = null }) => {
          const amount = Math.max(0, Math.floor(Number(count) || 0));
          const rescuedHeroIds = Array.isArray(heroIds) ? heroIds.map(String) : [];
          if (!armyId || (amount === 0 && rescuedHeroIds.length === 0)) {
            return { ok: false, code: 'rescueInvalid' };
          }
          let added = 0;
          if (amount > 0) {
            if (!ctx.armyOrderFlow?.reinforceArmy) return { ok: false, code: 'armyReinforcementUnavailable' };
            const reinforced = ctx.armyOrderFlow.reinforceArmy(armyId, amount, { reason: 'rescuedPrisoners' });
            if (reinforced?.ok !== true) return { ok: false, code: reinforced?.code || 'rescueRejected' };
            added = Math.max(0, Number(reinforced.added) || 0);
          }
          if (String(armyId) === String(scene.playerArmyId)) scene.companionSquadFlow?.requestPersist?.();
          scene.publishApplicationEvent?.('prisoner.rescued', {
            armyId, rescued: added, heroIds: rescuedHeroIds, escortId
          });
          return { ok: true, rescued: added, added, heroIds: rescuedHeroIds };
        },
        spawnBandits: ({ position, count, escortId = null }) => {
          const spawned = ctx.assembler._banditLairFlow.spawnSquad({ anchor: position, count, prefix: `escort.${escortId || 'field'}` });
          return { ok: true, spawned: spawned.spawned, code: spawned.code || null };
        },
        // ─── P4 武将战俘端口 ───
        getHeroInfo: ({ heroId }) => {
          const hero = scene.gameLoader?.getRegistry?.('heroes')?.get?.(heroId);
          if (!hero) return null;
          const stats = hero.stats || {};
          const rank = hero.rankId ? scene.gameLoader?.getRegistry?.('ranks')?.get?.(hero.rankId) : null;
          return {
            heroId,
            name: hero.name || heroId,
            factionId: hero.factionId || null,
            level: Math.max(1, Number(hero.level) || 1),
            command: Number(stats.leadership ?? stats.command) || 0,
            politics: Number(stats.politics) || 0,
            protected: hero.capturePolicy?.protected === true,
            capturePolicy: hero.capturePolicy || null,
            rankValue: Math.max(0, Number(rank?.value) || 0)
          };
        },
        payRansom: ({ payerFactionId, amount }) => {
          const cost = Math.max(0, Math.floor(Number(amount) || 0));
          if (String(payerFactionId) === playerFactionId) {
            const inventory = scene.playerEntity?.getComponent?.('inventory');
            if (!inventory || typeof inventory.getLedgerCount !== 'function') {
              return { ok: false, code: 'inventoryUnavailable' };
            }
            if (inventory.getLedgerCount('currency.copper') < cost) {
              return { ok: false, code: 'insufficientCopper', amount: cost };
            }
            if (cost > 0 && inventory.removeLedger('currency.copper', cost) !== true) {
              return { ok: false, code: 'ransomPaymentFailed' };
            }
            return { ok: true, payerFactionId, amount: cost };
          }
          const cities = ctx.cityAdministrationService?.listCities?.({ factionId: payerFactionId }) || [];
          const city = cities.find(entry => Math.max(0, Number(entry.resources?.coin) || 0) >= cost) || null;
          if (!city) return { ok: false, code: 'ransomFundsUnavailable', amount: cost };
          const coin = Math.max(0, Number(city.resources?.coin) || 0) - cost;
          ctx.cityAdministrationService.setCity?.({
            ...city,
            resources: { ...(city.resources || {}), coin }
          });
          commitCities();
          return { ok: true, payerFactionId, amount: cost, cityId: city.id };
        },
        clearArmyCommander: ({ heroId, armyId, reason, day }) => {
          const cleared = ctx.armyOrderSystem?.clearCommander?.({ heroId, armyId, reason, day })
            || { ok: true, cleared: [] };
          if (ctx.foodLedgerSystem?.armies instanceof Map) {
            const ids = cleared.cleared?.length
              ? cleared.cleared.map(entry => entry.armyId)
              : (armyId != null ? [String(armyId)] : []);
            for (const id of ids) {
              const army = ctx.foodLedgerSystem.armies.get(id);
              if (!army || String(army.commanderHeroId || '') !== String(heroId)) continue;
              ctx.foodLedgerSystem.registerArmy({ ...army, commanderHeroId: null });
            }
          }
          ctx.armyOrderFlow?.requestPersist?.();
          scene.syncFoodLedgerArmies?.();
          scene.publishApplicationEvent?.('army.commanderCleared', {
            heroId, armyId: armyId || null, reason, cleared: cleared.cleared || []
          });
          return cleared;
        },
        returnEscapedHero: ({ heroId, factionId, originArmyId = null, day = null }) => {
          const units = ctx.armyOrderSystem?.listUnits?.() || [];
          const candidates = units.filter(unit => unit
            && unit.kind === 'army'
            && unit.prisonerEscort !== true
            && (factionId == null || String(unit.factionId) === String(factionId)));
          if (candidates.length === 0) return { ok: false, code: 'factionArmyUnavailable' };
          const origin = candidates.find(unit => String(unit.id) === String(originArmyId)) || null;
          const originPosition = origin?.position || null;
          const distanceToOrigin = unit => {
            if (!originPosition) return 0;
            const dx = (Number(unit.position?.x) || 0) - (Number(originPosition.x) || 0);
            const dy = (Number(unit.position?.y) || 0) - (Number(originPosition.y) || 0);
            return dx * dx + dy * dy;
          };
          const nearest = candidates
            .filter(unit => unit.commanderHeroId == null)
            .sort((a, b) => distanceToOrigin(a) - distanceToOrigin(b))[0]
            || candidates.slice().sort((a, b) => distanceToOrigin(a) - distanceToOrigin(b))[0]
            || null;
          // 原军团已有新主将时，escaped 状态仍记录其去向，但不夺取现任指挥权。
          if (nearest.commanderHeroId == null && nearest.commanderCleared === true) {
            ctx.armyOrderSystem.registerUnit({ id: nearest.id, commanderHeroId: heroId });
            const army = ctx.foodLedgerSystem?.armies?.get?.(nearest.id);
            if (army) ctx.foodLedgerSystem.registerArmy({ ...army, commanderHeroId: heroId });
          }
          const nodeIds = nearest.route?.nodeIds || [];
          return {
            ok: true,
            armyId: nearest.id,
            nodeId: nodeIds.length > 0 ? nodeIds[nodeIds.length - 1] : null,
            day
          };
        },
        receiveRansom: ({ payeeFactionId, amount }) => {
          if (String(payeeFactionId) !== playerFactionId) {
            const city = ctx.cityAdministrationService?.listCities?.({ factionId: payeeFactionId })?.[0] || null;
            if (!city) return { ok: false, code: 'ransomPayeeCityMissing' };
            ctx.cityAdministrationService.setCity?.({
              ...city,
              resources: {
                ...(city.resources || {}),
                coin: Math.max(0, Number(city.resources?.coin) || 0) + amount
              }
            });
            commitCities();
            return { ok: true, amount, cityId: city.id };
          }
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          if (!inventory || typeof inventory.addLedger !== 'function') {
            return { ok: false, code: 'inventoryUnavailable' };
          }
          const added = inventory.addLedger('currency.copper', amount);
          if (added === false) return { ok: false, code: 'ransomReceiveFailed' };
          return { ok: true, amount };
        },
        refundRansom: ({ direction, payerFactionId = null, payeeFactionId = null, amount = 0, cityId = null }) => {
          const value = Math.max(0, Math.floor(Number(amount) || 0));
          const isPlayerFaction = factionId => String(factionId) === playerFactionId;
          const inventory = scene.playerEntity?.getComponent?.('inventory');
          const adjustCityCoin = (factionId, delta) => {
            const cities = ctx.cityAdministrationService?.listCities?.({ factionId }) || [];
            const preferred = cityId
              ? cities.find(city => String(city.id) === String(cityId)) || null
              : null;
            const city = preferred || cities[0] || null;
            if (!city) return { ok: false, code: 'ransomRefundCityMissing' };
            const balance = Math.max(0, Number(city.resources?.coin) || 0);
            const next = balance + delta;
            if (next < 0) return { ok: false, code: 'ransomClawbackInsufficientCoin' };
            ctx.cityAdministrationService.setCity?.({
              ...city, resources: { ...(city.resources || {}), coin: next }
            });
            commitCities();
            return { ok: true, cityId: city.id, amount: value };
          };
          if (direction === 'clawbackPayee') {
            if (isPlayerFaction(payeeFactionId)) {
              if (!inventory || typeof inventory.removeLedger !== 'function') {
                return { ok: false, code: 'inventoryUnavailable' };
              }
              if (inventory.removeLedger('currency.copper', value) !== true) {
                return { ok: false, code: 'ransomClawbackFailed' };
              }
              return { ok: true, amount: value };
            }
            return adjustCityCoin(payeeFactionId, -value);
          }
          // refundPayer：把敌方付出的赎金原路退回。
          if (isPlayerFaction(payerFactionId)) {
            if (!inventory || typeof inventory.addLedger !== 'function') {
              return { ok: false, code: 'inventoryUnavailable' };
            }
            const added = inventory.addLedger('currency.copper', value);
            return added === false ? { ok: false, code: 'ransomRefundFailed' } : { ok: true, amount: value };
          }
          return adjustCityCoin(payerFactionId, value);
        },
        enlistHero: ({ heroId, factionId, armyId }) => {
          const state = armyId ? scene.armyOrderSystem?.getUnit?.(armyId) : null;
          if (state && scene.armyOrderSystem?.registerUnit) {
            const registered = scene.armyOrderSystem.registerUnit({ id: armyId, commanderHeroId: heroId });
            // 军事登记是招降的必要条件；失败时 PrisonerSystem 尚未移除俘虏，可安全重试。
            if (registered?.ok === false) return registered;
          }
          // 场景内登场：英雄定义直接生成可操控降将；无场景实体工厂时返回明确 code。
          let spawned = null;
          try {
            spawned = typeof scene.spawnRecruitedHero === 'function'
              ? scene.spawnRecruitedHero({ heroId })
              : null;
          } catch (error) {
            return {
              ok: false, code: 'heroEnlistSpawnThrew', heroId,
              message: String(error?.message || error)
            };
          }
          const spawnCode = spawned?.ok === false ? spawned.code : null;
          // 战略场景无实体工厂、或缺场景敌人蓝图：军事登记已成功，不阻断招降，
          // 但把 spawnCode 作为 warning 返回并由 PrisonerSystem 记账，不能静默。
          const visualOptionalCodes = new Set(['heroSpawnUnavailable', 'heroDefinitionMissing']);
          if (spawnCode && !visualOptionalCodes.has(spawnCode)) {
            return { ok: false, code: 'heroEnlistSpawnFailed', heroId, spawnCode };
          }
          scene.publishApplicationEvent?.('prisoner.heroEnlisted', {
            heroId, factionId, armyId: armyId || null, spawned: spawned?.spawned === true,
            spawnCode
          });
          scene.syncWarLogisticsState?.();
          return {
            ok: true, spawned: spawned?.spawned === true, spawnCode,
            warning: spawnCode ? 'sceneSpawnSkipped' : null
          };
        },
        executeHeroEffects: ({ heroId, factionId, armyId = null }) => {
          if (factionId && ctx.reputationSystem) {
            ctx.reputationSystem.adjust({ factionId, delta: -8, reason: 'heroExecuted' });
          }
          ctx.assembler._applyTerrorToNearbyArmies({
            armyId, targetFactionId: factionId, penalty: 10,
            radius: Number(prisonerConfig.terrorRadius) || 300
          });
          scene.publishApplicationEvent?.('prisoner.heroExecuted', { heroId, factionId });
          return { ok: true };
        },
        releaseHero: ({ heroId, factionId }) => {
          scene.publishApplicationEvent?.('prisoner.heroReleased', { heroId, factionId });
          return { ok: true };
        },
        onHeroStateChanged: state => {
          const status = state?.status || null;
          // 玩家武将失陷：提示既有两条出路（赎金赎回 / 攻回关押城市营救），不新增独立剧情线。
          if (status === 'captured' && state?.heroId
            && String(state.originFactionId || '') === playerFactionId) {
            const info = scene.prisonerSystem?.getHeroInfo?.({ heroId: state.heroId })
              || scene.gameLoader?.getRegistry?.('heroes')?.get?.(state.heroId)
              || {};
            scene._showScreenTip?.(
              `武将 ${info.name || state.heroId} 被俘。可支付赎金赎回，或攻回关押城市营救。`,
              { title: '武将失陷' }
            );
          }
          const shouldLeaveField = ['captured', 'killed', 'executed', 'recovering', 'released', 'ransomed', 'rescued']
            .includes(status);
          if (shouldLeaveField && state?.heroId) {
            const entities = scene.entityStore?.all || [];
            for (const entity of entities) {
              const heroId = entity.heroId || entity.leaderHeroId || entity.recruitedHeroId || null;
              if (heroId !== state.heroId || entity === scene.playerEntity) continue;
              entity.heroBattleOutcome = status;
              if (status === 'captured' || status === 'recovering'
                || status === 'released' || status === 'ransomed') {
                entity.heroRetiredFromField = true;
                scene.aiSystem?.deactivateAI?.(entity, entity.aiType || null);
                scene.armyCommandFlow?.system?.unregisterUnit?.(entity);
                // 走既有移除/尸体与放置状态链，避免只隐藏却仍被名册、索敌和胜负统计当作存活。
                if (typeof scene.entityStore?.remove === 'function') scene.entityStore.remove(entity);
                else scene.entityStore?.removeMany?.([entity]);
              }
            }
          }
          scene.publishApplicationEvent?.('prisoner.heroStateChanged', state);
          scene.syncWarLogisticsState?.();
        },
        releaseToCity: ({ cityId, count, moraleGain, reputationGain }) => {
          if (!ctx.cityAdministrationService?.getCity?.(cityId)) return { ok: false, code: 'unknownCity' };
          const city = ctx.cityAdministrationService.getCity(cityId);
          const population = city.population && typeof city.population === 'object' ? city.population : {};
          // 只增加总人口，不直接增加可招募名额；normalizePopulation 会在下次写入时重算 cap。
          ctx.cityAdministrationService.setCity?.({
            ...city,
            population: { ...population, total: Math.max(0, Number(population.total) || 0) + count }
          });
          ctx.cityAdministrationService.applyMoraleChange?.({ cityId, delta: moraleGain, reason: 'prisonersReleased' });
          const factionId = city.factionId || null;
          ctx.reputationSystem?.adjust?.({ factionId, cityId, delta: reputationGain, reason: 'prisonersReleased' });
          commitCities();
          return { ok: true };
        },
        releaseInField: ({ armyId, count }) => {
          // 野外释放：把部分俘虏变成一小队敌视所有阵营的盗匪。
          // 仅在当前场景有实体工厂时生成；大地图纯数据军团战只记事件，不刷实体。
          const anchor = scene.playerEntity?.getComponent?.('transform')?.position
            || ctx.armyOrderSystem?.getUnit?.(armyId)?.position
            || { x: 0, y: 0 };
          const spawned = ctx.assembler._banditLairFlow.spawnSquad({ anchor, count, prefix: `field.${armyId}` });
          return { ok: true, spawned: spawned.spawned, code: spawned.code || null };
        },
        getCityFaction: ({ cityId }) => ctx.cityAdministrationService?.getCity?.(cityId)?.factionId || null,
        // AI 城市监狱招降接收军团：必须是当前城主势力的非押送军团。
        // 换旗后旧 recruitArmyId 已清空；preferred 也要重新校验势力，不能信旧值。
        resolvePrisonRecruitArmy: ({ factionId, preferredArmyId = null }) => {
          if (!factionId) return null;
          const units = ctx.armyOrderSystem?.listUnits?.() || [];
          const isEligible = unit => unit
            && unit.kind === 'army'
            && unit.prisonerEscort !== true
            && String(unit.factionId ?? '') === String(factionId);
          if (preferredArmyId) {
            const preferred = units.find(unit => String(unit.id) === String(preferredArmyId));
            if (isEligible(preferred)) return { armyId: String(preferred.id) };
          }
          const fallback = units.find(isEligible) || null;
          return fallback ? { armyId: String(fallback.id) } : null;
        },
        resolveReleaseCity: ({ armyId = null, position = null, battleId = null, resultId = null, maxHops = 5 } = {}) => {
          const layer = scene.worldRouteLayer || null;
          const anchor = position || ctx.armyOrderSystem?.getUnit?.(armyId)?.position || null;
          if (!layer?.nodes || !anchor) return { ok: false, code: 'releaseFieldFallback' };
          const from = layer.findNearestNode?.(anchor, { maxDistance: 320 })?.nodeId || null;
          // Q7：5 格按路网最短路边数；找不到起点节点时无法证明距离，直接野外释放，
          // 不能把全部城市当候选（否则等于直线/全图传送）。
          if (!from) return { ok: false, code: 'releaseFieldFallback' };
          const candidates = [];
          for (const node of layer.nodes.values()) {
            // 释放目标必须是城市服务中真实存在的城市：pass/fortress 等节点没有
            // cityAdministration 记录，选中后 releaseToCity 会 unknownCity 导致整次释放失败。
            if (String(node.kind) !== 'city') continue;
            const cityId = node.ref?.id || node.id;
            if (!ctx.cityAdministrationService?.getCity?.(cityId)) continue;
            const path = layer.shortestPath?.(from, node.id) || null;
            if (path?.ok !== true) continue;
            const hops = Array.isArray(path.edgeIds) ? path.edgeIds.length : maxHops + 1;
            if (hops > Math.max(0, Number(maxHops) || 5)) continue;
            candidates.push({ cityId, nodeId: node.id, distance: hops });
          }
          if (candidates.length === 0) return { ok: false, code: 'noReleaseCity' };
          // 以 battleId/resultId/armyId 与城市排序做确定性选择（Q7）；同来源重复调用结果一致。
          const seedText = `${battleId || 'release'}|${resultId || ''}|${armyId || ''}`;
          let hash = 2166136261;
          for (let i = 0; i < seedText.length; i += 1) {
            hash ^= seedText.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
          }
          const index = Math.min(
            candidates.length - 1,
            Math.floor(((hash >>> 0) / 4294967296) * candidates.length)
          );
          return { ok: true, ...candidates[index], candidates: candidates.length };
        },
        resolvePrisonCity: ({ armyId }) => {
          const army = ctx.armyOrderSystem?.getUnit?.(armyId) || null;
          if (!army) return null;
          const cities = ctx.cityAdministrationService?.listCities?.({ factionId: army.factionId }) || [];
          if (cities.length === 0) return null;
          const layer = scene.worldRouteLayer || null;
          const origin = army.position || { x: 0, y: 0 };
          const originX = Number(origin.x);
          const originY = Number(origin.y);
          const nearestFrom = layer?.findNearestNode?.(origin, { maxDistance: 320 })?.nodeId || null;
          let bestRouted = null;
          let bestStraight = null;
          let firstCity = null;
          for (const city of cities) {
            const cityId = city.id;
            const base = { cityId, factionId: city.factionId };
            if (!firstCity) firstCity = { ...base, distance: null };
            const nodeId = layer?.resolveTarget?.({ cityId })
              || (layer?.getNode?.(cityId) ? cityId : null)
              || (layer?.getNode?.(`city.${cityId}`) ? `city.${cityId}` : null);
            const node = nodeId ? layer.getNode(nodeId) : null;
            // 路网可达城市按最短路径代价比较（cost 是权重，不能和直线像素距离混比）；
            // 全部不可达时才退回有坐标城市的直线距离；均无坐标按 listCities 顺序取首城。
            const route = nearestFrom && nodeId
              ? layer.shortestPath?.(nearestFrom, nodeId) || null
              : null;
            if (route?.ok === true && Number.isFinite(Number(route.cost))) {
              const cost = Number(route.cost);
              if (!bestRouted || cost < bestRouted.distance) bestRouted = { ...base, distance: cost };
              continue;
            }
            const position = node?.position || city.position || null;
            const x = Number(position?.x);
            const y = Number(position?.y);
            if (Number.isFinite(x) && Number.isFinite(y)
              && Number.isFinite(originX) && Number.isFinite(originY)) {
              const distance = Math.hypot(x - originX, y - originY);
              if (!bestStraight || distance < bestStraight.distance) {
                bestStraight = { ...base, distance };
              }
            }
          }
          return bestRouted || bestStraight || firstCity;
        },
        sellPrisoners: ({ armyId, cityId, count, totalCoin, day }) => {
          // P2：AI 出售给大地主的收入进入城市所属势力账本（当前记城市铜钱产出/事件），
          // 不进玩家个人背包；玩家势力不会走该自动出售分支。
          const city = ctx.cityAdministrationService?.getCity?.(cityId);
          if (!city) return { ok: false, code: 'prisonCityMissing' };
          ctx.cityAdministrationService?.setCity?.({
            ...city,
            resources: {
              ...(city.resources || {}),
              coin: Math.max(0, Number(city.resources?.coin) || 0) + Math.max(0, Number(totalCoin) || 0)
            }
          });
          config.cityAdmin?.commitCities?.(ctx.cityAdministrationService.listCities());
          return { ok: true, armyId, cityId, count, totalCoin, day };
        },
        executeEffects: ({ armyId, reputationPenalty, moralePenalty, victimFactionId = null, cityId = null }) => {
          if (victimFactionId && ctx.reputationSystem) {
            ctx.reputationSystem.adjust({ factionId: victimFactionId, delta: -reputationPenalty, reason: 'prisonersExecuted' });
          }
          const targetCityId = cityId || ctx.armyOrderSystem?.getUnit?.(armyId)?.siege?.nodeId || null;
          if (moralePenalty > 0 && targetCityId) {
            const result = ctx.cityAdministrationService?.applyMoraleChange?.({
              cityId: targetCityId, delta: -moralePenalty, reason: 'prisonersExecuted'
            });
            if (result?.ok === false && result.code !== 'unknownCity') return result;
            commitCities();
          }
          // 恐惧：附近敌方军团士气同降（与城市民心惩罚同源）
          ctx.assembler._applyTerrorToNearbyArmies({
            armyId, targetFactionId: victimFactionId, penalty: moralePenalty,
            radius: Number(prisonerConfig.terrorRadius) || 300
          });
          return { ok: true };
        },
        onEvent: (event, data) => {
          ctx.battleSettlementConfig.onEvent?.(event, data);
          // D15：AI 监狱月度对玩家被俘武将的赎金询问 → 弹窗（类似随机商人）；
          // 无弹窗视图的场景降级为屏幕提示。
          if (event === 'prisoner.heroRansomOfferPending') ctx.assembler._openHeroRansomOfferPopup(data);
        }
      });
    }
}
