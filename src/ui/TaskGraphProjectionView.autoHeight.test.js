/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      `https://blog.csdn.net/beiliwenxiao`
 * @repo      `https://github.com/beiliwenxiao/yijian18-engine`
 *            `https://gitee.com/coderaaa/yijian18-engine`
 ************************************************************/

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { TaskGraphProjectionView } from './TaskGraphProjectionView.js';

function createCtx() {
  const calls = { roundRect: [], fillText: [] };
  const ctx = {
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    rect: () => {},
    roundRect: (...args) => calls.roundRect.push(args),
    clip: () => {},
    fill: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    stroke: () => {},
    measureText: text => ({ width: String(text).length * 15 }),
    fillText: (text, ...rest) => calls.fillText.push([text, ctx.font, ...rest]),
    fillStyle: null,
    strokeStyle: null,
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle'
  };
  ctx._calls = calls;
  return ctx;
}

function createView(nodeCount = 2) {
  const nodes = Array.from({ length: nodeCount }, (_, index) => ({
    nodeId: `node-${index}`,
    label: `目标 ${index + 1}`,
    status: index === 0 ? 'active' : 'available',
    isObjective: true,
    currentCount: 0,
    requiredCount: 1
  }));
  return new TaskGraphProjectionView({
    getTaskGraph: () => ({
      getProjection: () => [{
        instanceId: 'task:1',
        title: '荒原求生',
        currentCount: 0,
        requiredCount: nodeCount,
        nodes
      }]
    }),
    getActorId: () => 'player-1'
  });
}

describe('TaskGraphProjectionView 任务框字体、展开收缩与滚动', () => {
  it('框高贴合内容（含标题栏与展开/收缩按钮），字体放大，点击「收缩」后只剩标题栏', () => {
    const view = createView(2); // 内容行 = 任务标题 1 + 节点 2 = 3 行
    const ctx = createCtx();
    const rect = { x: 20, y: 20, width: 399, height: 210 };
    expect(view.render(ctx, rect)).toBe(true);
    const [, , , paintedHeight] = ctx._calls.roundRect[0];
    expect(paintedHeight).toBe(38 + 8 + 3 * 23);
    expect(paintedHeight).toBeLessThan(rect.height);
    expect(ctx._calls.fillText.some(([text, font]) => text === '• 目标 2' && String(font).includes('15px'))).toBe(true);
    expect(ctx._calls.fillText.some(([text]) => text === '收缩')).toBe(true);

    // 点击右上角「收缩」按钮
    const geom = view._geom;
    let handledClick = false;
    const inputManager = {
      mouse: { x: geom.toggleX + 10, y: geom.toggleY + 10 },
      wheelDelta: { x: 0, y: 0 },
      isMouseClicked: () => true,
      isMouseClickHandled: () => false,
      markMouseClickHandled: () => { handledClick = true; }
    };
    expect(view.updateInput(inputManager)).toBe(true);
    expect(view.collapsed).toBe(true);
    expect(handledClick).toBe(true);

    const collapsedCtx = createCtx();
    view.render(collapsedCtx, rect);
    expect(collapsedCtx._calls.roundRect[0][3]).toBe(38);
    expect(collapsedCtx._calls.fillText.some(([text]) => text === '展开')).toBe(true);
  });

  it('内容超出布局矩形高度时出现滚动条并支持滚轮滚动，滚轮事件被消费不落到镜头缩放', () => {
    const view = createView(30);
    const ctx = createCtx();
    const rect = { x: 20, y: 20, width: 399, height: 210 };
    expect(view.render(ctx, rect)).toBe(true);
    expect(view._geom.hasScrollbar).toBe(true);
    expect(view._geom.maxScroll).toBeGreaterThan(0);
    expect(ctx._calls.roundRect[0][3]).toBe(210);
    // 滑块圆角矩形也在绘制记录中（外框 + 按钮 + 滑块）
    expect(ctx._calls.roundRect.length).toBeGreaterThanOrEqual(3);

    let consumedWheel = false;
    const inputManager = {
      mouse: { x: rect.x + 100, y: rect.y + 80 },
      wheelDelta: { x: 0, y: 120 },
      isMouseClicked: () => false,
      isMouseClickHandled: () => false,
      isMouseButtonDown: () => false,
      markMouseClickHandled: () => {},
      consumeWheelDelta: () => { consumedWheel = true; inputManager.wheelDelta.y = 0; }
    };
    expect(view.updateInput(inputManager)).toBe(true);
    expect(consumedWheel).toBe(true);
    expect(view.scrollOffset).toBeGreaterThan(0);
    expect(view.scrollOffset).toBeLessThanOrEqual(view._geom.maxScroll);
  });
});
