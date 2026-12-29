/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * FogOfWarTriggerContract.test.js
 * M4 触发器契约集成测试：
 * - TriggerCatalog 动作参数 schema（fogMode 与 mode 枚举隔离）、目录标签、事件四表（params/identities/source/events）；
 * - TriggerActions DEFAULT_TRIGGER_ACTION_IDS 与 registerDefaultActions 动作分发（返回 boolean/Promise 透传、系统缺失 false）；
 * - CandidateRuleValidator 动作引用白名单识别 fogOfWar.command、system.fogOfWar 配置校验错误码；
 * - DebugTools F9 三档循环（仅 this.enabled 生效、不写 explored/completedAreaIds、切换提示文案、快捷键帮助文本同步）。
 * 按项目纪律：编写落盘，不自动执行（Node 无 DOM 环境通过 stub window 测试键盘监听）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mergeShardedProject } from '../../core/projectShards.js';
import { CanonicalSceneValidator } from '../../core/scene/CanonicalSceneValidation.js';
import { createContentValidator } from '../../core/validation/ContentSchemas.js';
import {
  getTriggerActionDescriptor,
  getTriggerEventDescriptor,
  getTriggerActions,
  getTriggerEvents,
  validateTriggerActionParams,
  validateTriggerDefinition
} from '../TriggerCatalog.js';
import { DEFAULT_TRIGGER_ACTION_IDS, registerDefaultActions } from '../TriggerActions.js';
import { CandidateRuleValidator } from '../../core/validation/CandidateRuleValidator.js';
import { ValidationCode } from '../../core/validation/ValidationError.js';
import { DebugTools } from '../../core/DebugTools.js';
import { FogOfWarSystem } from './FogOfWarSystem.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TriggerCatalog：fogOfWar.command 与两个迷雾事件', () => {
  it('动作在目录中可见，label 与 schema 完整且 mode 与 fogMode 枚举互不污染', () => {
    const descriptor = getTriggerActionDescriptor('fogOfWar.command');
    expect(descriptor).toBeTruthy();
    expect(descriptor.label).toBe('战争迷雾命令');
    expect(descriptor.paramsSchema).toBeTruthy();
    expect(descriptor.paramsSchema.required).toEqual(['operation']);

    const props = descriptor.paramsSchema.properties;
    expect(props.operation.enum).toEqual([
      'revealArea', 'addTempViewer', 'removeTempViewer', 'setGlobalReveal', 'setMode', 'resetExplored'
    ]);
    expect(props.mode.enum).toEqual(['explored', 'reveal']);
    expect(props.fogMode.enum).toEqual(['off', 'visual', 'tactical']);
    expect(props.mode.enum).not.toContain('tactical');
    expect(props.fogMode.enum).not.toContain('explored');
    expect(props).toHaveProperty('waitForCompletion');
    expect(props).not.toHaveProperty('await');
    for (const field of Object.values(props)) {
      expect(typeof field.title).toBe('string');
      expect(field.title.length).toBeGreaterThan(0);
    }

    expect(getTriggerActions().some(item => item.value === 'fogOfWar.command')).toBe(true);
  });

  it('validateTriggerActionParams / validateTriggerDefinition 对合法与非法参数给出对应结果', () => {
    expect(validateTriggerActionParams({
      action: 'fogOfWar.command',
      params: { operation: 'setMode', fogMode: 'tactical' }
    })).toEqual([]);

    // fogMode 传 explored 报枚举错，而 revealArea 传 mode: 'explored' 合法
    expect(validateTriggerActionParams({
      action: 'fogOfWar.command',
      params: { operation: 'setMode', fogMode: 'explored' }
    }).length).toBeGreaterThan(0);
    expect(validateTriggerActionParams({
      action: 'fogOfWar.command',
      params: { operation: 'revealArea', mode: 'explored', x: 10, y: 20, radius: 100 }
    })).toEqual([]);

    // 缺 required operation
    expect(validateTriggerActionParams({ action: 'fogOfWar.command', params: {} }).length).toBeGreaterThan(0);

    // 完整 trigger 定义（事件过滤 areaId + reveal 限时照亮 + waitForCompletion 串行等待）零错误
    const errors = validateTriggerDefinition({
      id: 'trg_fog_contract_ok',
      once: true,
      when: { type: 'fogOfWar.areaFirstExplored', params: { regionId: 'mainland', areaId: 'fog_s58_stump_glade' } },
      do: [
        { action: 'showTip', params: { text: '发现敌营外围' } },
        {
          action: 'fogOfWar.command',
          params: {
            operation: 'revealArea',
            areaId: 'fog_s58_east_thicket',
            mode: 'reveal',
            durationSeconds: 6,
            waitForCompletion: true
          }
        }
      ]
    });
    expect(errors).toEqual([]);
  });

  it('两个事件在 CORE_EVENT_PARAMS / IDENTITIES / SOURCES / CORE_EVENTS 四表同步登记', () => {
    const areaEvent = getTriggerEventDescriptor('fogOfWar.areaFirstExplored');
    expect(areaEvent).toBeTruthy();
    expect(areaEvent.label).toBe('首次探索命名区域');
    expect(areaEvent.source).toBe('FogOfWarSystem');
    expect(areaEvent.identityFields).toEqual(['regionId', 'areaId']);
    expect(areaEvent.paramsSchema.required).toEqual(['regionId', 'areaId']);
    expect(areaEvent.paramsSchema.properties).toHaveProperty('x');
    expect(areaEvent.paramsSchema.properties).toHaveProperty('y');

    const spotEvent = getTriggerEventDescriptor('fogOfWar.enemySpotted');
    expect(spotEvent).toBeTruthy();
    expect(spotEvent.label).toBe('战略军团进入情报视野');
    expect(spotEvent.source).toBe('FogOfWarSystem');
    expect(spotEvent.identityFields).toEqual(['unitId']);
    expect(spotEvent.paramsSchema.required).toEqual(['unitId']);
    expect(spotEvent.paramsSchema.properties).toHaveProperty('factionId');

    expect(getTriggerEvents().filter(item => item.source === 'FogOfWarSystem')).toHaveLength(2);
  });
});

describe('TriggerActions：fogOfWar.command 注册与解析', () => {
  it('DEFAULT_TRIGGER_ACTION_IDS 含 fogOfWar.command 且排在 panorama.command 之后', () => {
    const ids = [...DEFAULT_TRIGGER_ACTION_IDS];
    expect(ids).toContain('fogOfWar.command');
    expect(ids.indexOf('fogOfWar.command')).toBe(ids.indexOf('panorama.command') + 1);
  });

  function captureHandlers() {
    let handlers = null;
    registerDefaultActions({
      registerActions(map) {
        handlers = { ...(handlers || {}), ...map };
      }
    });
    return handlers;
  }

  it('优先解析 ctx.scene.fogOfWarSystem，回退 context.systems.fogOfWar 或 sceneManager.getCurrentScene；原样返回 Promise', async () => {
    const handlers = captureHandlers();
    const fn = handlers['fogOfWar.command'];
    expect(typeof fn).toBe('function');

    const expectedPromise = Promise.resolve(true);
    const execMock = vi.fn(() => expectedPromise);
    const fog = { executeCommand: execMock };

    // 1) ctx.scene.fogOfWarSystem
    const ret = fn({ operation: 'setMode', fogMode: 'off' }, { scene: { fogOfWarSystem: fog } });
    expect(ret).toBe(expectedPromise);
    await expect(ret).resolves.toBe(true);
    expect(execMock).toHaveBeenCalledWith({ operation: 'setMode', fogMode: 'off' }, expect.any(Object));

    // 2) scene.context.systems.fogOfWar
    const execMock2 = vi.fn(() => false);
    const ctx2 = { scene: { context: { systems: { fogOfWar: { executeCommand: execMock2 } } } } };
    expect(fn({ operation: 'bad' }, ctx2)).toBe(false);
    expect(execMock2).toHaveBeenCalledTimes(1);

    // 3) sceneManager.getCurrentScene() 兜底
    const execMock3 = vi.fn(() => true);
    const ctx3 = {
      sceneManager: { getCurrentScene: () => ({ fogOfWarSystem: { executeCommand: execMock3 } }) }
    };
    expect(fn({ operation: 'setGlobalReveal', enabled: true }, ctx3)).toBe(true);
    expect(execMock3).toHaveBeenCalledTimes(1);

    // 4) 系统未挂载时返回 false
    expect(fn({ operation: 'setGlobalReveal' }, { scene: {} })).toBe(false);
    expect(fn({ operation: 'setGlobalReveal' }, {})).toBe(false);
  });
});

describe('CandidateRuleValidator：迷雾动作引用与配置校验', () => {
  it('fogOfWar.command 通过 validateReferences 引用白名单（未登记动作对照仍报错）', () => {
    const validator = new CandidateRuleValidator({ contentValidator: {} });
    const makeCandidate = action => ({
      triggers: [
        {
          id: 't_ref_check',
          when: { type: 'fogOfWar.areaFirstExplored', params: { areaId: 'a1' } },
          do: [{ action, params: { operation: 'revealArea', x: 10, y: 20, radius: 50 } }]
        }
      ]
    });
    const refErrors = listRefActionErrors(validator.validateReferences(makeCandidate('fogOfWar.command')));
    expect(refErrors).toEqual([]);

    const badErrors = listRefActionErrors(validator.validateReferences(makeCandidate('fogOfWar.notRegistered')));
    expect(badErrors.length).toBeGreaterThan(0);
  });

  function listRefActionErrors(errors) {
    return (errors || []).filter(e => String(e.path || '') === 'triggers[0].do[0].action');
  }

  it('system.fogOfWar 业务校验：未配置零错、off 最小配置通过、非法 mode / 重复 exploreAreas.id 报对应错误码', () => {
    const validator = new CandidateRuleValidator({ contentValidator: {} });
    const fogErrors = candidate => validator.validateBusinessRules(candidate)
      .filter(e => String(e.path || '').startsWith('system.fogOfWar'));

    expect(fogErrors({})).toEqual([]);
    expect(fogErrors({ system: { fogOfWar: { mode: 'off' } } })).toEqual([]);
    expect(fogErrors({ system: { fogOfWar: { local: { playerRadius: 500 } } } })).toEqual([]);

    const modeErrors = fogErrors({ system: { fogOfWar: { mode: 'foggy' } } });
    expect(modeErrors.some(e => e.code === ValidationCode.OUT_OF_RANGE)).toBe(true);

    const dupErrors = fogErrors({
      system: {
        fogOfWar: {
          exploreAreas: [
            { id: 'same_id', x: 100, y: 100, radius: 50 },
            { id: 'same_id', x: 300, y: 300, radius: 50 }
          ]
        }
      }
    });
    expect(dupErrors.some(e => e.code === ValidationCode.DUPLICATE_ID)).toBe(true);

    // visionEllipseYRatio 合法范围 (0,1]（斜45椭圆 0.7071 / 正圆 1 通过；0 / 负数 / >1 报错）
    expect(fogErrors({ system: { fogOfWar: { local: { visionEllipseYRatio: 0.7071 } } } })).toEqual([]);
    expect(fogErrors({ system: { fogOfWar: { local: { visionEllipseYRatio: 1 } } } })).toEqual([]);
    for (const badRatio of [0, -0.2, 1.5]) {
      const ratioErrors = fogErrors({ system: { fogOfWar: { local: { visionEllipseYRatio: badRatio } } } });
      expect(ratioErrors.some(e => e.code === ValidationCode.OUT_OF_RANGE && e.path.endsWith('visionEllipseYRatio'))).toBe(true);
    }
  });
});

describe('DebugTools：F9 战争迷雾调试档位循环', () => {
  function setupDebugToolsWithFog() {
    const listeners = {};
    vi.stubGlobal('window', {
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      }
    });
    const fog = new FogOfWarSystem({
      projectConfig: {
        enabled: true,
        mode: 'tactical',
        exploreAreas: [{ id: 'fog_debug_area', x: 600, y: 300, radius: 80 }]
      },
      onEvent: () => {}
    });
    fog.activateRegion('debugR', { left: 0, top: 0, right: 1280, bottom: 720 });
    fog.activeGrid.captureBaseline();

    const tips = [];
    const scene = {
      fogOfWarSystem: fog,
      _showScreenTip: text => tips.push(text)
    };
    const engine = {
      sceneManager: { getCurrentScene: () => scene }
    };
    const tools = new DebugTools(engine);
    const pressF9 = () => {
      const preventDefault = vi.fn();
      listeners.keydown({ key: 'F9', preventDefault });
      return preventDefault;
    };
    return { tools, fog, scene, tips, pressF9 };
  }

  it('仅 debug 开启时响应 F9；normal → allExplored → off → normal 循环且不写 explored/completedAreaIds', () => {
    const { tools, fog, tips, pressF9 } = setupDebugToolsWithFog();
    expect(tools.enabled).toBe(false);
    const offPrevent = pressF9();
    expect(offPrevent).not.toHaveBeenCalled();
    expect(fog.debugOverride).toBe('normal');
    expect(tools.cycleFogOfWarDebug()).toBe(null);

    // 直接置 enabled（不创建 DOM 调试面板，保持 Node 纯逻辑测试）
    tools.enabled = true;
    expect(tools.debugPanel).toBe(null);

    // 第 1 按：normal → allExplored
    const p1 = pressF9();
    expect(p1).toHaveBeenCalledTimes(1);
    expect(fog.debugOverride).toBe('allExplored');
    expect(fog.isExplored(600, 300)).toBe(true); // 查询等效全亮
    expect(fog.activeGrid.isExploredAt(600, 300)).toBe(false); // 持久数组未写入
    expect(fog.completedAreaIds.has('fog_debug_area')).toBe(false); // 不推进命名探索完成集
    expect(tips[tips.length - 1]).toBe('[Debug] 迷雾：全亮预览（不写入探索存档）');

    // 第 2 按：allExplored → off
    pressF9();
    expect(fog.debugOverride).toBe('off');
    expect(fog.getLocalFogSnapshot()).toBe(null);
    expect(tips[tips.length - 1]).toContain('关闭');

    // 第 3 按：off → normal
    pressF9();
    expect(fog.debugOverride).toBe('normal');
    expect(fog.isExplored(600, 300)).toBe(false); // 切回 normal 立即恢复原迷雾查询
    expect(fog.activeGrid.isExploredAt(600, 300)).toBe(false);
    expect(tips[tips.length - 1]).toContain('正常');

    // 存档中绝不包含 debugOverride
    expect(Object.prototype.hasOwnProperty.call(fog.serializeState(), 'debugOverride')).toBe(false);
  });

  it('当前场景没有迷雾系统时安全跳过不抛错；快捷键帮助文本包含 F9 说明', () => {
    const { tools, fog, scene, pressF9 } = setupDebugToolsWithFog();
    tools.enabled = true;
    scene.fogOfWarSystem = null;
    expect(tools.cycleFogOfWarDebug()).toBe(null);
    expect(() => pressF9()).not.toThrow();
    expect(fog.debugOverride).toBe('normal');

    tools.debugPanel = { innerHTML: '' };
    tools.updateDebugPanel();
    expect(tools.debugPanel.innerHTML).toContain('F9');
    expect(tools.debugPanel.innerHTML).toContain('F8');
    tools.debugPanel = null;
  });
});

describe('示例灰度配置与真实分片工程契约校验（防项目静默降级）', () => {
  const projectRoot = path.resolve(process.cwd(), 'example/sanguo_zhangjiao');
  const readJson = rel => JSON.parse(fs.readFileSync(path.join(projectRoot, rel), 'utf8'));

  it('game.project.json 分片合并后通过 schema/引用/业务规则校验，示例触发器与场景 fogOfWar 合法', async () => {
    const main = readJson('game.project.json');
    const merged = await mergeShardedProject(main, async rel => readJson(rel));

    const contentValidator = createContentValidator();
    const validator = new CandidateRuleValidator({ contentValidator });

    const schemaErrors = validator.validateSchema(merged, 'gameProject');
    const refErrors = validator.validateReferences(merged);
    const bizErrors = validator.validateBusinessRules(merged);
    expect({ schemaErrors, refErrors, bizErrors }).toEqual({ schemaErrors: [], refErrors: [], bizErrors: [] });

    // 编辑器目录（含项目 triggerCatalog.json 分片合并后）仍能生成合法表单校验与目录项
    expect(getTriggerActionDescriptor('fogOfWar.command', merged)?.label).toBe('战争迷雾命令');
    expect(getTriggerEventDescriptor('fogOfWar.areaFirstExplored', merged)?.source).toBe('FogOfWarSystem');
    expect(getTriggerEventDescriptor('fogOfWar.enemySpotted', merged)?.source).toBe('FogOfWarSystem');

    const demo = merged.triggers.find(item => item.id === 'trg_fog_s58_first_explore_demo');
    expect(demo).toBeTruthy();
    expect(validateTriggerDefinition(demo, merged)).toEqual([]);
  });

  it('s_5_8.json 场景 canonical 校验通过且顶层 fogOfWar 业务校验零错误', () => {
    const scene = readJson('assets/scenes/s_5_8.json');
    const sceneCheck = new CanonicalSceneValidator().validateScene(scene, { source: 's_5_8.json', sceneId: 's_5_8' });
    expect(sceneCheck.ok).toBe(true);
    expect(scene.fogOfWar?.enabled).toBe(true);
    expect(scene.fogOfWar?.mode).toBe('tactical');

    const contentValidator = createContentValidator();
    const validator = new CandidateRuleValidator({ contentValidator });
    const fogErrors = validator.validateBusinessRules({ system: { fogOfWar: scene.fogOfWar } })
      .filter(error => String(error.path || '').startsWith('system.fogOfWar'));
    expect(fogErrors).toEqual([]);
  });
});
