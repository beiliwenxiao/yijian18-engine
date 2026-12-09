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

/**
 * DomainModelViewer - 领域模型网页查看器
 *
 * 渲染 domain-model/ 下各文档（00-overview.md、NN-上下文id.md）的 Markdown。数据由
 * scripts/extract-domain-model.mjs --write 汇总到 domain-model/domain-model.json。
 * 功能：按上下文浏览、URL 定位（#上下文id）、关键词高亮与命中数统计。
 * 只支持领域模型文档用到的 Markdown 子集：标题、表格、列表、引用、围栏代码，
 * 以及行内的代码、加粗、链接。
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const INLINE_PATTERN = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
const LIST_ITEM_PATTERN = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_ROW_PATTERN = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR_PATTERN = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const FENCE_PATTERN = /^\s*(`{3,}|~{3,})\s*(\S*)\s*$/;

const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ESCAPES[ch]);

/** 文档中的 file:// 链接指向仓库源码，网页内无法打开，显示为带路径提示的代码样式 */
function renderLink(label, url) {
  if (/^file:\/\/\//i.test(url)) {
    let filePath = url.slice(8).split('#')[0];
    try { filePath = decodeURIComponent(filePath); } catch (error) { /* 保留原样 */ }
    return `<code class="dm-path" title="${escapeHtml(filePath)}">${escapeHtml(label)}</code>`;
  }
  if (/^https?:\/\//i.test(url)) {
    return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
  }
  return escapeHtml(label);
}

/** 行内语法：普通文本转义，行内代码、加粗、链接分别还原 */
function renderInline(text) {
  let html = '';
  let last = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    html += escapeHtml(text.slice(last, match.index));
    if (match[1] !== undefined) html += `<code>${escapeHtml(match[1])}</code>`;
    else if (match[2] !== undefined) html += `<strong>${renderInline(match[2])}</strong>`;
    else html += renderLink(match[3], match[4]);
    last = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(last));
}

/** 按未转义的竖线切分单元格，单元格内的 \| 还原为 | */
function splitCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '')
    .replace(/\\\|/g, '\u0000').split('|')
    .map(cell => cell.replace(/\u0000/g, '|').trim());
}

function renderTable(lines, start) {
  const align = splitCells(lines[start + 1]).map(cell => (
    cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left'));
  const cellStyle = index => ` style="text-align:${align[index] ?? 'left'}"`;
  const head = splitCells(lines[start]).map((cell, index) => `<th${cellStyle(index)}>${renderInline(cell)}</th>`).join('');
  let body = '';
  let end = start + 2;
  while (end < lines.length && TABLE_ROW_PATTERN.test(lines[end])) {
    body += `<tr>${splitCells(lines[end]).map((cell, index) => `<td${cellStyle(index)}>${renderInline(cell)}</td>`).join('')}</tr>`;
    end++;
  }
  return [`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`, end];
}

/** 列表：按缩进生成嵌套结构，同级的有序项与无序项分组渲染 */
function renderList(lines, start) {
  const items = [];
  let index = start;
  for (; index < lines.length; index++) {
    const match = lines[index].match(LIST_ITEM_PATTERN);
    if (match) {
      items.push({ indent: match[1].length, ordered: /\d/.test(match[2]), text: [match[3]] });
    } else if (items.length && lines[index].trim() && /^\s+/.test(lines[index])) {
      items[items.length - 1].text.push(lines[index].trim());
    } else {
      break;
    }
  }
  // 扫描循环停下的位置就是列表结束的行号；返回绝对行号给调用方推进行指针
  const endLine = index;
  const build = (from, indent) => {
    let html = '';
    let at = from;
    while (at < items.length && items[at].indent >= indent) {
      if (items[at].indent > indent) {
        const [nested, next] = build(at, items[at].indent);
        html += nested;
        at = next;
        continue;
      }
      const ordered = items[at].ordered;
      let content = '';
      while (at < items.length && items[at].indent === indent && items[at].ordered === ordered) {
        content += `<li>${renderInline(items[at].text.join(' '))}`;
        if (items[at + 1] && items[at + 1].indent > indent) {
          const [nested, next] = build(at + 1, items[at + 1].indent);
          content += nested;
          at = next;
        } else {
          at++;
        }
        content += '</li>';
      }
      html += `<${ordered ? 'ol' : 'ul'}>${content}</${ordered ? 'ol' : 'ul'}>`;
    }
    return [html, at];
  };
  // build 内部的 at 是条目序号（供递归用），不能作为行号返回
  const [html] = build(0, items[0].indent);
  return [html, endLine];
}

/** Markdown 子集 → HTML；所有文本先转义再拼装，不直接信任文档内容 */
export function renderMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let index = 0;
  const startsBlock = at => FENCE_PATTERN.test(lines[at]) || /^\s{0,3}#{1,6}\s+/.test(lines[at])
    || (TABLE_ROW_PATTERN.test(lines[at]) && TABLE_SEPARATOR_PATTERN.test(lines[at + 1] ?? ''))
    || /^\s*>/.test(lines[at]) || LIST_ITEM_PATTERN.test(lines[at]);

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    const fence = line.match(FENCE_PATTERN);
    if (fence) {
      const closing = new RegExp(`^\\s*\\${fence[1][0]}{${fence[1].length},}\\s*$`);
      const body = [];
      for (index++; index < lines.length && !closing.test(lines[index]); index++) body.push(lines[index]);
      index++;
      html.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      index++;
      continue;
    }
    if (TABLE_ROW_PATTERN.test(line) && TABLE_SEPARATOR_PATTERN.test(lines[index + 1] ?? '')) {
      const [table, next] = renderTable(lines, index);
      html.push(table);
      index = next;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted = [];
      for (; index < lines.length && /^\s*>/.test(lines[index]); index++) {
        quoted.push(lines[index].replace(/^\s*>\s?/, ''));
      }
      html.push(`<blockquote>${quoted.map(renderInline).join('<br>')}</blockquote>`);
      continue;
    }
    if (LIST_ITEM_PATTERN.test(line)) {
      const [list, next] = renderList(lines, index);
      html.push(list);
      index = next;
      continue;
    }
    const paragraph = [line];
    for (index++; index < lines.length && lines[index].trim() && !startsBlock(index); index++) {
      paragraph.push(lines[index]);
    }
    html.push(`<p>${paragraph.map(renderInline).join(' ')}</p>`);
  }
  return html.join('\n');
}

/** 把容器内所有命中关键词的文本节点包成 mark */
function highlight(root, needle) {
  if (!needle) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const targets = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.data.toLowerCase().includes(needle)) targets.push(node);
  }
  for (const node of targets) {
    const parts = [];
    let start = 0;
    for (let at = node.data.toLowerCase().indexOf(needle); at !== -1; at = node.data.toLowerCase().indexOf(needle, start)) {
      parts.push(document.createTextNode(node.data.slice(start, at)));
      const mark = document.createElement('mark');
      mark.textContent = node.data.slice(at, at + needle.length);
      parts.push(mark);
      start = at + needle.length;
    }
    parts.push(document.createTextNode(node.data.slice(start)));
    node.replaceWith(...parts);
  }
}

const countMatches = (text, needle) => {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count++;
  return count;
};

const idFromHash = () => window.location.hash.replace(/^#/, '').replace(/^\d+-/, '');

/**
 * 挂载查看器。读取数据文件，渲染侧栏（总览 + 各层上下文）并按 URL 定位到对应文档。
 * 数据文件不存在时在正文区给出提示并返回 null。
 */
export async function mountDomainModelViewer({ dataUrl, docPath, sidebar, search, article, pathLabel, updated }) {
  let data;
  try {
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    article.innerHTML = `<p>尚未生成领域模型数据（${escapeHtml(error.message)}）。请在仓库根目录运行 `
      + '<code>node scripts/extract-domain-model.mjs --write</code> 后刷新本页。</p>';
    return null;
  }

  const docs = data.docs ?? [];
  const byId = new Map(docs.map(doc => [doc.id, doc]));
  const buttons = new Map();
  const badges = new Map();

  const addEntry = (doc, parent) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dm-entry';
    button.title = [doc.name, doc.summary].filter(Boolean).join('｜');
    const number = document.createElement('span');
    number.className = 'dm-number';
    number.textContent = doc.number;
    const label = document.createElement('span');
    label.textContent = doc.name;
    const badge = document.createElement('span');
    badge.className = 'dm-count';
    button.append(number, label, badge);
    button.addEventListener('click', () => { window.location.hash = doc.id; });
    parent.appendChild(button);
    buttons.set(doc.id, button);
    badges.set(doc.id, badge);
  };

  const overview = docs.filter(doc => !doc.layer);
  const layerNames = new Map();
  for (const doc of docs) if (doc.layer && !layerNames.has(doc.layer)) layerNames.set(doc.layer, doc.layerName);
  for (const doc of overview) addEntry(doc, sidebar);
  for (const [layer, layerName] of layerNames) {
    const group = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'dm-group-title';
    title.textContent = layerName;
    group.appendChild(title);
    for (const doc of docs.filter(item => item.layer === layer)) addEntry(doc, group);
    sidebar.appendChild(group);
  }

  let timer = 0;
  const applySearch = () => {
    const query = search.value.trim().toLowerCase();
    for (const doc of docs) {
      doc.searchText ??= doc.markdown.toLowerCase();
      const count = query ? countMatches(doc.searchText, query) : 0;
      badges.get(doc.id).textContent = count ? String(count) : '';
      buttons.get(doc.id).classList.toggle('dim', query.length > 0 && count === 0);
    }
    highlight(article, query);
  };
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(applySearch, 120);
  });

  const show = id => {
    const doc = byId.get(id) ?? docs[0];
    if (!doc) {
      article.textContent = '领域模型数据为空。';
      return;
    }
    article.innerHTML = renderMarkdown(doc.markdown);
    pathLabel.textContent = `${docPath}${doc.file}`;
    for (const [docId, button] of buttons) button.classList.toggle('active', docId === doc.id);
    article.parentElement.scrollTop = 0;
    applySearch();
  };

  if (data.generatedAt) {
    updated.textContent = `数据更新于 ${new Date(data.generatedAt).toLocaleString('zh-CN', { hour12: false })}`;
  }
  window.addEventListener('hashchange', () => show(idFromHash()));
  show(idFromHash());
  return data;
}
