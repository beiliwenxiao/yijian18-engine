/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * @project YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 ************************************************************/

/**
 * ContentEncodingGuard - 内容文本写入前的乱码防线（2026-11-24）
 *
 * 背景：dialogues/library/triggerCatalog 曾多次出现 U+FFFD 替换符损坏
 * （UTF-8 字节被按错误编码解码后重存，每次「读-存」循环损坏字符递增）。
 * 服务端读写链路本身均为显式 utf8，损坏源自外部编辑器错误编码保存。
 * 本防线在写入通道（/api/save-file、AtomicDiskAdapter utf8 事务）拦截
 * 已含替换符的文本落盘，把损坏挡在「写回」一步，避免覆盖干净历史。
 */

const REPLACEMENT_CHAR = '\uFFFD';

/**
 * 定位文本中的全部替换符（行号 1 起，含上下文片段，供错误提示定位）。
 * @param {string} text
 * @returns {Array<{line:number, column:number, snippet:string}>}
 */
export function findReplacementChars(text) {
  if (typeof text !== 'string' || !text.includes(REPLACEMENT_CHAR)) return [];
  const hits = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const column = line.indexOf(REPLACEMENT_CHAR);
    if (column >= 0) {
      // 紧凑 JSON 可能整文件只有一行；只截行首会得到 {"version":1,...}，无法定位。
      // 以损坏列为中心取前后文，保留 column 作为精确偏移。
      const start = Math.max(0, column - 60);
      const end = Math.min(line.length, column + 80);
      hits.push({
        line: index + 1,
        column: column + 1,
        snippet: `${start > 0 ? '…' : ''}${line.slice(start, end).trim()}${end < line.length ? '…' : ''}`
      });
      if (hits.length >= 5) break;
    }
  }
  return hits;
}

/**
 * 校验 utf8 文本不含替换符；含损坏即抛错（错误信息含定位与处置建议）。
 * @param {string} text - 待写入文本
 * @param {string} label - 报错定位用路径/标识
 */
export function assertCleanUtf8Text(text, label = '') {
  const hits = findReplacementChars(text);
  if (hits.length === 0) return true;
  const detail = hits
    .map(hit => `第 ${hit.line} 行第 ${hit.column} 列: ${hit.snippet}`)
    .join('；');
  const error = new Error(
    `写入被拒绝：${label || '目标文件'} 含 ${hits.length} 处 U+FFFD 替换符（文本已损坏）。` +
    `损坏位置：${detail}。请勿保存损坏文本——从 git 历史或备份恢复原文后重试。`
  );
  error.code = 'mojibakeContentRejected';
  error.hits = hits;
  throw error;
}
