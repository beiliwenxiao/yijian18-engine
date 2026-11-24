/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @date      2026-11-24
 ************************************************************/

// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AtomicDiskAdapter } from '../src/dev/AtomicDiskAdapter.js';
import { assertCleanUtf8Text, findReplacementChars } from '../src/dev/ContentEncodingGuard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ROOT = path.join(ROOT, 'example/sanguo_zhangjiao');

const roots = [];
const json = value => JSON.stringify(value);

function workspace(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'content-encoding-'));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, json(content), 'utf8');
  }
  return root;
}

function read(root, name) {
  const target = path.join(root, name);
  return fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : null;
}

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true });
});

/** 递归收集目录下全部 json 文件（跳过 node_modules / 存档快照 / 桌面构建产物）。 */
function collectJsonFiles(dir, sink = []) {
  if (!fs.existsSync(dir)) return sink;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // node_modules：第三方依赖；saves：玩家存档快照（历史运行态残留，非编辑内容，
      // 下一次存档会从修复后的内容重新生成）；desktop：桌面构建产物（随构建重建）。
      if (['node_modules', 'saves', 'desktop'].includes(entry.name)) continue;
      collectJsonFiles(full, sink);
    } else if (entry.name.endsWith('.json')) {
      sink.push(full);
    }
  }
  return sink;
}

describe('ContentEncodingGuard 乱码防线', () => {
  it('findReplacementChars：定位 U+FFFD 的行/列与片段', () => {
    const text = '第一行干净\n主公！浑身是\uFFFD\uFFFD，像是翻山逃难来的。\n第三行干净';
    const hits = findReplacementChars(text);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(2);
    expect(hits[0].snippet).toContain('浑身是');
  });

  it('findReplacementChars：干净文本返回空数组', () => {
    expect(findReplacementChars('主公！村口躺着个昏倒的人，浑身是伤。')).toEqual([]);
    expect(findReplacementChars('')).toEqual([]);
    expect(findReplacementChars(null)).toEqual([]);
  });

  it('assertCleanUtf8Text：损坏文本抛错（含 code 与定位），干净文本通过', () => {
    expect(() => assertCleanUtf8Text('干净内容')).not.toThrow();
    let caught = null;
    try {
      assertCleanUtf8Text('{"text": "他背\uFFFD了旗"}', 'project/library.json');
    } catch (error) {
      caught = error;
    }
    expect(caught?.code).toBe('mojibakeContentRejected');
    expect(caught?.message).toContain('project/library.json');
    expect(caught?.message).toContain('U+FFFD');
    expect(caught?.hits).toHaveLength(1);
  });

  it('AtomicDiskAdapter：utf8 事务写入损坏文本被拒绝且不落盘', async () => {
    const root = workspace({ 'project/library.json': { revision: 1 } });
    const adapter = new AtomicDiskAdapter({ repositoryRoot: root });

    const result = await adapter.commit([
      { operation: 'replace', path: 'project/library.json', content: '{"description": "他背\uFFFD了旗"}' }
    ]);

    expect(result.ok).toBe(false);
    // 原文件未被损坏内容覆盖
    expect(read(root, 'project/library.json')).toEqual({ revision: 1 });
  });

  it('AtomicDiskAdapter：干净 utf8 事务正常提交（防线不误伤）', async () => {
    const root = workspace({ 'project/library.json': { revision: 1 } });
    const adapter = new AtomicDiskAdapter({ repositoryRoot: root });

    const result = await adapter.commit([
      { operation: 'replace', path: 'project/library.json', content: json({ revision: 2 }) }
    ]);

    expect(result).toMatchObject({ ok: true, committed: true });
    expect(read(root, 'project/library.json')).toEqual({ revision: 2 });
  });

  it('内容库全量 json 零 U+FFFD（dialogues/library/triggerCatalog 曾多次损坏的回归网）', () => {
    const files = collectJsonFiles(PROJECT_ROOT);
    expect(files.length).toBeGreaterThan(40);
    const corrupted = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const hits = findReplacementChars(text);
      if (hits.length > 0) {
        corrupted.push({
          file: path.relative(ROOT, file),
          lines: hits.map(hit => hit.line).join(',')
        });
      }
    }
    expect(corrupted, `以下文件含 U+FFFD 替换符（文本已损坏，禁止直接保存）：${JSON.stringify(corrupted, null, 2)}`).toEqual([]);
  });
});
