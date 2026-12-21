#!/usr/bin/env node
/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-09
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

// 领域模型清单层提取器：静态扫描代码与内容数据，生成
// domain-model/inventory.json，刷新各上下文文档里的自动清单段
// （<!-- AUTO-INVENTORY:START --> 与 <!-- AUTO-INVENTORY:END --> 之间），
// 并生成领域模型网页（domain-model/index.html）读取的 domain-model/domain-model.json。
//   node scripts/extract-domain-model.mjs           只检查：与现有清单比较并报告差异，不写文件
//   node scripts/extract-domain-model.mjs --write   写入清单并刷新文档的自动清单段
// 划分规则取自 domain-model/contexts.json。定义、关联、不变式等语义内容不在此生成，
// 由各上下文文档中自动标记之外的部分手写维护。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPEC_DIR = 'domain-model';
const VIEWER_DATA = 'domain-model/domain-model.json';
const GAME_DIR = 'example/sanguo_zhangjiao';
const START = '<!-- AUTO-INVENTORY:START -->';
const END = '<!-- AUTO-INVENTORY:END -->';
const SKIP_DIRS = new Set(['node_modules', 'assets', 'saves', 'export', 'art-source', 'dist', 'mobile', 'desktop']);
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'constructor', 'static', 'else', 'do', 'try', 'with']);
// DOM / 平台事件名：不属于领域事件，提取时剔除
const NOISE_EVENTS = new Set(['click', 'keydown', 'keyup', 'pointerdown', 'pointerup', 'pointermove', 'resize', 'message', 'error', 'load',
  'visibilitychange', 'touchstart', 'touchend', 'touchmove', 'input', 'blur', 'focus', 'change', 'contextmenu', 'wheel', 'mousedown',
  'mouseup', 'mousemove', 'gamepadconnected', 'gamepaddisconnected', 'devicemotion', 'orientationchange', 'hashchange', 'popstate',
  'online', 'offline', 'storage']);

const isTest = rel => /\.(?:test|spec)\.[cm]?js$/.test(rel);
// Windows 盘符大小写会随启动路径变化（D:/ 与 d:/），统一小写，避免自动清单段跨会话反复抖动
const fileUrl = rel => pathToFileURL(path.join(ROOT, rel)).href.replace(/^file:\/\/\/([A-Z]):/, (m, drive) => `file:///${drive.toLowerCase()}:`);
const fileLink = rel => `[${path.basename(rel)}](${fileUrl(rel)})`;
const shape = value => Array.isArray(value) ? `array[${value.length}]`
  : value && typeof value === 'object' ? `object{${Object.keys(value).length}}` : typeof value;
const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const ticks = values => values.map(value => `\`${value}\``).join('、');
const byCount = (a, b) => b[1] - a[1];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cap = (values, limit = 6) => ticks(values.slice(0, limit)) + (values.length > limit ? ` 等 ${values.length} 项` : '');

/** 缩进 2 格输出，基本类型数组保持单行，避免清单文件过长 */
function stringify(value) {
  return JSON.stringify(value, null, 2).replace(
    /\[\n\s+("(?:[^"\\]|\\.)*"|[-\d.]+|true|false|null)(?:,\n\s+("(?:[^"\\]|\\.)*"|[-\d.]+|true|false|null))*\n\s+\]/g,
    match => `[${match.slice(2, -2).split(',\n').map(item => item.trim()).join(', ')}]`);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.posix.join(path.relative(ROOT, dir).split(path.sep).join('/'), entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else out.push(rel);
  }
  return out;
}

/** 展开 {a,b} 路径写法 */
function expand(pattern) {
  const match = pattern.match(/\{([^{}]*)\}/);
  if (!match) return [pattern];
  return match[1].split(',').flatMap(part => expand(pattern.replace(match[0], part.trim())));
}

function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    if (glob[i] !== '*') { source += glob[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (glob[i + 1] === '*') { source += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else source += '[^/]*';
  }
  return new RegExp(`^${source}$`);
}

function pickSummary(text, rel) {
  const basename = path.basename(rel);
  const body = text.replace(/^\/\*[\s\S]*?\*\//, '');
  // 首个块注释的各行优先，其次为行注释；跳过只写了文件名的行
  const block = body.match(/\/\*\*[\s\S]*?\*\//)?.[0].split('\n')
    .map(line => line.replace(/^\s*\/?\*+\/?/, '').replace(/\*\/\s*$/, '').trim()) ?? [];
  const lines = [
    ...block.filter(line => line && !line.startsWith('@')),
    ...[...body.matchAll(/^[ \t]*\/\/[ \t]*(\S.*)$/gm)].map(match => match[1].trim())
  ];
  for (const raw of lines) {
    const sentence = raw.split(/[。：:]/)[0].trim();
    if (!sentence || sentence === basename || /^=+$/.test(sentence)) continue;
    return sentence.length > 80 ? `${sentence.slice(0, 80)}…` : sentence;
  }
  return '';
}

function pickMethods(text) {
  const names = new Set();
  for (const match of text.matchAll(/^ {2}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_]\w*)\s*\([^)]*\)\s*\{/gm)) {
    if (!KEYWORDS.has(match[1]) && !match[1].startsWith('_')) names.add(match[1]);
  }
  return [...names].slice(0, 16);
}

function pickEvents(text) {
  const collect = pattern => {
    const found = new Set();
    for (const match of text.matchAll(pattern)) if (!NOISE_EVENTS.has(match[1])) found.add(match[1]);
    return [...found].sort();
  };
  return {
    emitted: collect(/\b(?:emit|publish|dispatch|fire|notify|raise|trigger|request)\(\s*['"`]([\w.:-]+)['"`]/g),
    listened: collect(/\b(?:on|once|subscribe|addListener|off|removeListener|unsubscribe)\(\s*['"`]([\w.:-]+)['"`]/g)
  };
}

function pickCommands(text) {
  const commands = {};
  for (const match of text.matchAll(/\b([A-Z][A-Z0-9_]*_COMMANDS)\s*=\s*(?:Object\.freeze\()?\[([^\]]*)\]/g)) {
    const values = [...match[2].matchAll(/['"`]([\w.:-]+)['"`]/g)].map(item => item[1]);
    if (values.length) commands[match[1]] = values;
  }
  return commands;
}

function pickImports(text, file) {
  const specifiers = new Set();
  for (const match of text.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)) specifiers.add(match[1]);
  for (const match of text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) specifiers.add(match[1]);
  return [...specifiers].flatMap(specifier => {
    if (!specifier.startsWith('.')) return [];
    let target = path.resolve(path.dirname(file), specifier);
    if (!path.extname(target)) {
      target = ['.js', '.mjs', '/index.js'].map(ext => target + ext).find(candidate => fs.existsSync(candidate)) ?? target;
    }
    return fs.existsSync(target) ? [path.relative(ROOT, target).split(path.sep).join('/')] : [];
  });
}

function parseModule(rel) {
  const file = path.join(ROOT, rel);
  const text = fs.readFileSync(file, 'utf8');
  const classes = [...text.matchAll(/\bclass\s+([A-Z]\w*)(?:\s+extends\s+([\w$.]+))?/g)]
    .map(match => (match[2] ? `${match[1]}<${match[2]}>` : match[1]));
  return {
    path: rel,
    lines: text.split('\n').length,
    summary: pickSummary(text, rel),
    classes,
    methods: pickMethods(text),
    events: pickEvents(text),
    commands: pickCommands(text),
    imports: pickImports(text, file)
  };
}

async function importModule(rel, warnings) {
  try {
    return await import(pathToFileURL(path.join(ROOT, rel)).href);
  } catch (error) {
    warnings.push(`${rel} 导入失败：${error.message}`);
    return null;
  }
}

async function loadRegistries(project, warnings) {
  const actions = await importModule('src/systems/ActionDescriptorRegistry.js', warnings);
  const catalog = await importModule('src/systems/TriggerCatalog.js', warnings);
  const schemaIndex = await importModule('src/data/schema/index.js', warnings);
  const schemas = [];
  for (const [name, value] of Object.entries(schemaIndex ?? {})) {
    if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !value.fields) continue;
    schemas.push({
      name,
      id: value.id,
      fields: Object.entries(value.fields).map(([field, def]) => [
        field,
        def.enum ? `enum(${def.enum.join('|')})` : def.type ?? '?',
        !!def.required
      ])
    });
  }
  return {
    actionDescriptors: (actions?.STANDARD_ACTION_DESCRIPTORS ?? []).map(descriptor => ({
      id: descriptor.id,
      commandType: descriptor.commandType,
      kind: descriptor.referenceFields?.[0]?.kind ?? null,
      sideEffect: descriptor.sideEffect,
      checkpointPolicy: descriptor.checkpointPolicy
    })),
    triggerEvents: (catalog?.getTriggerEvents(project) ?? []).map(event => ({
      type: event.value,
      label: event.label,
      spatial: !!event.spatial,
      source: event.source ?? null,
      identityFields: event.identityFields ?? [],
      params: Object.keys(event.paramsSchema?.properties ?? {})
    })),
    triggerActions: (catalog?.getTriggerActions(project) ?? []).map(action => ({
      id: action.value ?? action.id,
      label: action.label,
      params: Object.keys(action.paramsSchema?.properties ?? {}),
      operations: (action.operations ?? []).map(operation => operation.value ?? operation.id)
    })),
    schemas
  };
}

async function loadContent(warnings) {
  const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, GAME_DIR, rel), 'utf8'));
  const main = readJson('game.project.json');
  let project = main;
  try {
    const shards = await import(pathToFileURL(path.join(ROOT, 'src/core/projectShards.js')).href);
    project = await shards.mergeShardedProject(main, async rel => readJson(rel));
  } catch (error) {
    warnings.push(`工程分片合并失败，按主文件统计：${error.message}`);
  }
  return {
    projectKeys: Object.fromEntries(Object.entries(project).map(([key, value]) => [key, shape(value)])),
    library: Object.entries(project.library ?? {}).map(([section, value]) => ({
      section,
      count: Array.isArray(value) ? value.length : 0,
      entries: (Array.isArray(value) ? value : []).slice(0, 150).map(entry => (
        entry && typeof entry === 'object' ? [entry.id, entry.name ?? entry.type ?? ''] : [String(entry), '']
      ))
    }))
  };
}

function renderContextBlock(context, data, inventory, nameOf) {
  const out = [];
  const modules = data.modules;
  out.push(`### 模块清单（${modules.length} 个，${data.lines.toLocaleString('en-US')} 行）`, '',
    '| 模块 | 行数 | 类型 | 公开方法 | 说明 |', '|---|---:|---|---|---|');
  for (const module of modules) {
    out.push(`| ${fileLink(module.path)} | ${module.lines || '—'} | ${module.classes.slice(0, 4).join(', ')} | `
      + `${module.methods.slice(0, 8).join(', ')}${module.methods.length > 8 ? ' …' : ''} | ${cell(module.summary)} |`);
  }

  const deps = Object.entries(data.deps).sort(byCount);
  const usedBy = Object.entries(data.usedBy).sort(byCount);
  out.push('', '### 代码依赖（按 import 计数）', '',
    `- 上游：${deps.length ? deps.map(([id, count]) => `${nameOf(id)}(${count})`).join('、') : '无'}`,
    `- 下游：${usedBy.length ? usedBy.map(([id, count]) => `${nameOf(id)}(${count})`).join('、') : '无'}`);

  if (data.events.emitted.length || data.events.listened.length) {
    out.push('', '### 事件字面量（启发式提取）', '',
      `- 发布：${data.events.emitted.length ? ticks(data.events.emitted) : '无'}`,
      `- 监听：${data.events.listened.length ? ticks(data.events.listened) : '无'}`);
  }

  const commands = Object.entries(data.commands);
  if (commands.length) {
    out.push('', '### 命令常量', '', ...commands.map(([name, values]) => `- \`${name}\`：${ticks(values)}`));
  }

  const schemas = (context.schemas ?? []).map(name => inventory.registries.schemas.find(schema => schema.name === name)).filter(Boolean);
  if (schemas.length) {
    out.push('', '### 规范模型（`src/data/schema`，`*` 为必填）', '', '| 模型 | 字段 |', '|---|---|');
    for (const schema of schemas) {
      const fields = schema.fields.map(([field, type, required]) => `\`${field}${required ? '*' : ''}\`(${type})`);
      // 单元格内的竖线须转义，否则枚举值（如 enum(a|b)）会被表格语法切开
      const text = fields.slice(0, 40).join('、') + (fields.length > 40 ? ` …（共 ${fields.length} 个）` : '');
      out.push(`| \`${schema.id}\`（${schema.name}） | ${text.replace(/\|/g, '\\|')} |`);
    }
  }

  const registries = context.registries ?? [];
  if (registries.includes('actionDescriptors')) {
    out.push('', '### 标准动作描述符（ActionDescriptorRegistry）', '', '| 动作 | 命令类型 | 引用定义 | 副作用 | 检查点 |', '|---|---|---|---|---|');
    for (const descriptor of inventory.registries.actionDescriptors) {
      const label = inventory.registries.triggerActions.find(action => action.id === descriptor.id)?.label ?? descriptor.id;
      out.push(`| ${label}（\`${descriptor.id}\`） | \`${descriptor.commandType}\` | ${descriptor.kind ?? '—'} | ${descriptor.sideEffect} | ${descriptor.checkpointPolicy} |`);
    }
  }
  if (registries.includes('triggerEvents')) {
    out.push('', '### 触发目录：事件', '', '| 事件 | 名称 | 空间 | 来源 | 标识字段 | 参数 |', '|---|---|---|---|---|---|');
    for (const event of inventory.registries.triggerEvents) {
      out.push(`| \`${event.type}\` | ${event.label} | ${event.spatial ? '是' : ''} | ${event.source ?? ''} | ${ticks(event.identityFields) || '—'} | ${ticks(event.params) || '—'} |`);
    }
  }
  if (registries.includes('triggerActions')) {
    out.push('', '### 触发目录：动作', '', '| 动作 | 名称 | 参数 | 操作 |', '|---|---|---|---|');
    for (const action of inventory.registries.triggerActions) {
      out.push(`| \`${action.id}\` | ${action.label} | ${ticks(action.params) || '—'} | ${ticks(action.operations) || '—'} |`);
    }
  }

  const content = context.content ?? {};
  const projectKeys = (content.projectKeys ?? []).map(key => `${key}（${inventory.content.projectKeys[key] ?? '未找到'}）`);
  const library = (content.library ?? []).map(section => inventory.content.library.find(item => item.section === section)).filter(Boolean);
  const files = context.paths.flatMap(expand).filter(pattern => pattern.startsWith(`${GAME_DIR}/`) && pattern.endsWith('.json'))
    .map(pattern => inventory.content.dataFiles.find(file => file.path === pattern.slice(GAME_DIR.length + 1))).filter(Boolean);
  if (projectKeys.length || library.length || files.length) {
    out.push('', '### 内容数据');
    if (projectKeys.length) out.push(`- 工程字段：${projectKeys.join('、')}`);
    if (files.length) out.push(`- 数据文件：${files.map(file => `${file.path}（${file.shape}）`).join('、')}`);
    for (const section of library) {
      const names = section.entries.map(([id, name]) => (name ? `${name}(${id})` : id));
      out.push(`- 内容库 \`${section.section}\`（${section.count} 条）：${names.join('、') || '空'}`);
    }
  }
  return `${out.join('\n')}\n`;
}

function renderOverviewBlock(inventory, config, docLinks) {
  const out = ['| 上下文 | 层 | 模块数 | 行数 | 上游（代码依赖） |', '|---|---|---:|---:|---|'];
  for (const context of inventory.contexts) {
    const deps = Object.entries(context.deps).sort(byCount).slice(0, 6).map(([id, count]) => `${id}(${count})`);
    const link = docLinks[context.id] ? `[${context.name}](${fileUrl(docLinks[context.id])})` : context.name;
    out.push(`| ${link}（\`${context.id}\`） | ${config.layers[context.layer] ?? context.layer} | ${context.modules.length} | `
      + `${context.lines.toLocaleString('en-US')} | ${deps.join('、')} |`);
  }
  out.push('',
    `- 共 ${inventory.contexts.length} 个上下文、${inventory.stats.modules} 个模块、${inventory.stats.lines.toLocaleString('en-US')} 行（不含测试）。`,
    `- 未归属模块：${inventory.unassigned.length ? ticks(inventory.unassigned) : '无'}。`,
    `- 未归属规范模型：${inventory.unassignedSchemas.length ? ticks(inventory.unassignedSchemas) : '无'}。`);
  if (inventory.warnings.length) out.push('', ...inventory.warnings.map(warning => `- 警告：${warning}`));
  return `${out.join('\n')}\n`;
}

/** 替换自动清单段；文档中没有标记时追加到文末 */
/** 各层上下文文档的编号起始号；层内按 contexts.json 中的顺序递增 */
const DOC_BASE = { engine: 10, game: 30, editor: 50, tooling: 60 };

/** 新上下文的文档骨架：语义层各节留空，自动清单段随后由 inject 填充 */
function renderSkeleton(context, config) {
  const section = (title, body) => `\n## ${title}\n\n${body}\n`;
  return `# ${context.name}（${context.id}）\n\n`
    + `> 层：${config.layers[context.layer] ?? context.layer}｜${context.summary}\n\n`
    + '> 状态：语义层待编写，推进顺序见 00-overview.md 第 7 节；文末的清单段已由脚本生成。\n'
    + section('1. 领域定义', '（待编写）')
    + section('2. 统一语言', '| 术语 | 含义 | 代码落点 | 数据落点 |\n|---|---|---|---|')
    + section('3. 实体、值对象与聚合', '| 聚合 | 聚合根 | 关键不变式 | 落点 |\n|---|---|---|---|')
    + section('4. 领域事件与命令', '（待编写）')
    + section('5. 领域关联', '| 对方上下文 | 关系类型 | 说明 |\n|---|---|---|')
    + section('6. 数据契约', '（待编写）')
    + section('7. 扩展点', '（待编写）')
    + section('8. 不变式与红线', '（待编写）')
    + section('9. 相关规格与规则文档', '（待编写）')
    + `\n${START}\n${END}\n`;
}

/** 独占一行的起止标记；行内提及的标记文字（如说明文档里的示例）不参与匹配 */
const BLOCK_RE = /^<!-- AUTO-INVENTORY:START -->\r?\n[\s\S]*?^<!-- AUTO-INVENTORY:END -->\r?$/m;

/** 替换自动清单段；文档中没有标记时追加到文末 */
function inject(markdown, block) {
  if (BLOCK_RE.test(markdown)) return markdown.replace(BLOCK_RE, () => `${START}\n${block}${END}`);
  return `${markdown.trimEnd()}\n\n${START}\n${block}${END}\n`;
}

async function run() {
  const write = process.argv.includes('--write');
  const warnings = [];
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, SPEC_DIR, 'contexts.json'), 'utf8'));
  const contexts = config.contexts.map(context => ({ ...context, patterns: context.paths.flatMap(expand).map(globToRegExp) }));
  const contextOf = rel => contexts.find(context => context.patterns.some(pattern => pattern.test(rel))) ?? null;
  const nameOf = id => `「${contexts.find(context => context.id === id)?.name ?? id}」`;

  const files = ['src', 'editor', 'domain-model', GAME_DIR, 'scripts'].flatMap(dir => walk(path.join(ROOT, dir)));

  const dataFiles = [];
  for (const rel of files.filter(item => item.startsWith(`${GAME_DIR}/`) && item.endsWith('.json'))) {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      dataFiles.push({
        path: rel.slice(GAME_DIR.length + 1),
        shape: Array.isArray(value) ? shape(value)
          : Object.entries(value).slice(0, 14).map(([key, child]) => `${key}: ${shape(child)}`).join(', ')
      });
    } catch (error) {
      warnings.push(`${rel} 解析失败：${error.message}`);
    }
  }

  const modules = files
    .filter(rel => !isTest(rel) && (/\.(?:js|mjs)$/.test(rel) || (/^(?:editor|domain-model)\//.test(rel) && rel.endsWith('.html'))))
    .map(rel => (rel.endsWith('.html')
      ? { path: rel, lines: 0, summary: '网页入口页面', classes: [], methods: [], events: { emitted: [], listened: [] }, commands: {}, imports: [] }
      : parseModule(rel)));

  const byContext = new Map(contexts.map(context => [context.id, []]));
  const owner = new Map();
  const unassigned = [];
  for (const module of modules) {
    const context = contextOf(module.path);
    if (!context) { unassigned.push(module.path); continue; }
    owner.set(module.path, context.id);
    byContext.get(context.id).push(module);
  }

  // 上下文之间的代码依赖（import 计数）
  const edges = new Map();
  for (const module of modules) {
    const from = owner.get(module.path);
    if (!from) continue;
    for (const target of module.imports) {
      const to = owner.get(target);
      if (!to || to === from) continue;
      const key = `${from}>${to}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }

  const content = await loadContent(warnings);
  const registries = await loadRegistries(content.project, warnings);
  delete content.project;
  content.dataFiles = dataFiles;

  const schemaOwner = new Map();
  for (const context of contexts) for (const name of context.schemas ?? []) schemaOwner.set(name, context.id);
  const unassignedSchemas = registries.schemas.map(schema => schema.name).filter(name => !schemaOwner.has(name));

  const inventoryContexts = contexts.map(context => {
    const owned = byContext.get(context.id).sort((a, b) => a.path.localeCompare(b.path));
    const deps = {};
    const usedBy = {};
    for (const [key, count] of edges) {
      const [from, to] = key.split('>');
      if (from === context.id) deps[to] = count;
      if (to === context.id) usedBy[from] = count;
    }
    const commands = {};
    const emitted = new Set();
    const listened = new Set();
    for (const module of owned) {
      Object.assign(commands, module.commands);
      module.events.emitted.forEach(event => emitted.add(event));
      module.events.listened.forEach(event => listened.add(event));
    }
    return {
      id: context.id,
      name: context.name,
      layer: context.layer,
      summary: context.summary,
      lines: owned.reduce((sum, module) => sum + module.lines, 0),
      modules: owned.map(({ imports, ...rest }) => rest),
      deps,
      usedBy,
      events: { emitted: [...emitted].sort(), listened: [...listened].sort() },
      commands
    };
  });

  const inventory = {
    version: config.version,
    generatedAt: new Date().toISOString(),
    stats: { modules: modules.length, lines: modules.reduce((sum, module) => sum + module.lines, 0) },
    contexts: inventoryContexts,
    registries,
    content,
    unassigned: unassigned.sort(),
    unassignedSchemas,
    warnings
  };

  const specPath = path.join(ROOT, SPEC_DIR);
  const docLinks = {};
  for (const file of fs.readdirSync(specPath)) {
    const match = file.match(/^\d\d-(.+)\.md$/);
    if (match) docLinks[match[1]] = `${SPEC_DIR}/${file}`;
  }
  // --write 时为尚无文档的上下文生成骨架（编号按层起始号 + contexts.json 中的层内顺序）
  const layerSeen = {};
  let missingDocs = [];
  if (write) {
    for (const context of contexts) {
      if (docLinks[context.id]) continue;
      const number = (DOC_BASE[context.layer] ?? 90) + (layerSeen[context.layer] ?? 0);
      layerSeen[context.layer] = (layerSeen[context.layer] ?? 0) + 1;
      const rel = `${SPEC_DIR}/${number}-${context.id}.md`;
      fs.writeFileSync(path.join(ROOT, rel), renderSkeleton(context, config));
      docLinks[context.id] = rel;
    }
  } else {
    missingDocs = contexts.filter(context => !docLinks[context.id]).map(context => context.id);
  }
  const docs = Object.entries(docLinks).map(([id, rel]) => {
    const current = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const data = inventoryContexts.find(context => context.id === id);
    const block = id === 'overview' ? renderOverviewBlock(inventory, config, docLinks)
      : data ? renderContextBlock(contexts.find(context => context.id === id), data, inventory, nameOf) : null;
    return { id, rel, current, next: block ? inject(current, block) : current };
  });

  // 网页查看器数据：各文档全文（含自动清单段），由 editor/domain-model.html 渲染
  const viewerDocs = docs.map(({ id, rel, next: markdown }) => {
    const context = contexts.find(item => item.id === id);
    return {
      file: rel.slice(SPEC_DIR.length + 1),
      id,
      number: rel.match(/\/(\d\d)-/)?.[1] ?? '00',
      title: markdown.match(/^# (.+)$/m)?.[1] ?? '',
      layer: context?.layer ?? null,
      layerName: context ? config.layers[context.layer] ?? context.layer : '',
      name: context?.name ?? '总览',
      summary: context?.summary ?? '',
      markdown
    };
  });
  const viewerPath = path.join(ROOT, VIEWER_DATA);
  const previousViewer = fs.existsSync(viewerPath) ? JSON.parse(fs.readFileSync(viewerPath, 'utf8')) : null;


  const inventoryPath = path.join(specPath, 'inventory.json');
  const previous = fs.existsSync(inventoryPath) ? JSON.parse(fs.readFileSync(inventoryPath, 'utf8')) : null;
  const drift = [];
  if (!write && missingDocs.length) drift.push(`缺少上下文文档：${ticks(missingDocs)}（运行 --write 生成骨架）`);
  if (!previous) drift.push(`${SPEC_DIR}/inventory.json 尚未生成`);
  else {
    if (!same(previous.unassigned, inventory.unassigned)) drift.push('未归属模块有变化');
    if (!same(previous.unassignedSchemas, inventory.unassignedSchemas)) drift.push('未归属规范模型有变化');
    for (const key of ['actionDescriptors', 'triggerEvents', 'triggerActions', 'schemas']) {
      if (!same(previous.registries?.[key], registries[key])) drift.push(`注册表 ${key} 有变化`);
    }
    for (const key of ['projectKeys', 'library', 'dataFiles']) {
      if (!same(previous.content?.[key], content[key])) drift.push(`内容数据 ${key} 有变化`);
    }
    for (const context of inventoryContexts) {
      const before = previous.contexts?.find(item => item.id === context.id);
      if (before && same(before, context)) continue;
      const beforeModules = new Map((before?.modules ?? []).map(item => [item.path, item]));
      const afterModules = new Map(context.modules.map(item => [item.path, item]));
      const added = [...afterModules.keys()].filter(file => !beforeModules.has(file));
      const removed = [...beforeModules.keys()].filter(file => !afterModules.has(file));
      const changed = [...afterModules].filter(([file, item]) => beforeModules.has(file) && !same(beforeModules.get(file), item))
        .map(([file]) => file);
      const parts = [added.length ? `新增 ${cap(added, 4)}` : '', removed.length ? `移除 ${cap(removed, 4)}` : '',
        changed.length ? `已有模块内容变化 ${cap(changed, 4)}` : ''].filter(Boolean);
      drift.push(`${context.id}：${parts.join('；') || '依赖或统计有变化'}`);
    }
  }
  const staleDocs = docs.filter(doc => doc.next !== doc.current).map(doc => doc.rel);
  if (!write && !same(previousViewer?.docs, viewerDocs)) drift.push(`网页数据过期：${VIEWER_DATA}`);

  if (!write) {
    if (!drift.length && !staleDocs.length) return console.log('清单与代码一致。');
    console.log('清单与代码存在差异：');
    for (const line of [...drift, ...staleDocs.map(rel => `文档自动清单段过期：${rel}`)]) console.log(`- ${line}`);
    console.log(`运行 node scripts/extract-domain-model.mjs --write 更新。`);
    process.exitCode = 1;
    return;
  }

  fs.writeFileSync(inventoryPath, `${stringify(inventory)}\n`);
  for (const doc of docs) if (doc.next !== doc.current) fs.writeFileSync(path.join(ROOT, doc.rel), doc.next);
  fs.writeFileSync(viewerPath, `${stringify({ generatedAt: inventory.generatedAt, docs: viewerDocs })}\n`);
  console.log(`已写入 ${SPEC_DIR}/inventory.json（${inventory.stats.modules} 个模块），刷新文档 ${docs.filter(doc => doc.next !== doc.current).length} 份，并生成 ${VIEWER_DATA}。`);
  if (unassigned.length) console.log(`未归属模块 ${unassigned.length} 个：${unassigned.join('、')}`);
  if (unassignedSchemas.length) console.log(`未归属规范模型 ${unassignedSchemas.length} 个：${unassignedSchemas.join('、')}`);
  for (const warning of warnings) console.log(`警告：${warning}`);
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
