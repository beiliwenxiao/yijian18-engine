/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @date      2026-12-29
 ************************************************************/

/**
 * fogOfWarCodec.js
 * 战争迷雾探索掩码（Uint8Array 0/1）RLE 编码纯函数。
 * 格式：rle-u16le-b64 —— 每段 3 字节 [runLength(uint16 小端低字节在前), value(0|1)]，整体 Base64。
 * 零 DOM 依赖，兼容浏览器/小游戏 btoa-atob 与 Node Buffer；解码任何异常一律返回 null 由上层降级。
 */

export const FOG_RLE_ENCODING = 'rle-u16le-b64';

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const CHUNK_SIZE = 8192;

function bytesToBase64(bytes) {
  if (typeof globalThis.btoa === 'function') {
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
      const end = Math.min(bytes.length, offset + CHUNK_SIZE);
      let chunk = '';
      for (let index = offset; index < end; index += 1) chunk += String.fromCharCode(bytes[index]);
      parts.push(chunk);
    }
    return globalThis.btoa(parts.join(''));
  }
  if (typeof globalThis.Buffer !== 'undefined') {
    return globalThis.Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  throw new Error('当前环境不支持 Base64 编码（缺少 btoa / Buffer）');
}

function base64ToBytes(text) {
  const cleaned = String(text || '').replace(/\s+/g, '');
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 4 !== 0 || !BASE64_PATTERN.test(cleaned)) return null;
  try {
    if (typeof globalThis.atob === 'function') {
      const binary = globalThis.atob(cleaned);
      const out = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
      return out;
    }
    if (typeof globalThis.Buffer !== 'undefined') {
      const buf = globalThis.Buffer.from(cleaned, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 把探索掩码编码为 Base64 RLE 字符串。
 * @param {Uint8Array} explored
 * @returns {string}
 */
export function encodeExploredRLE(explored) {
  const source = explored instanceof Uint8Array ? explored : new Uint8Array(explored || 0);
  const length = source.length;
  if (length === 0) return '';
  const triplets = [];
  let currentValue = source[0] ? 1 : 0;
  let run = 1;
  for (let index = 1; index < length; index += 1) {
    const value = source[index] ? 1 : 0;
    if (value === currentValue && run < 65535) {
      run += 1;
    } else {
      triplets.push(run & 0xff, (run >> 8) & 0xff, currentValue);
      currentValue = value;
      run = 1;
    }
  }
  triplets.push(run & 0xff, (run >> 8) & 0xff, currentValue);
  return bytesToBase64(new Uint8Array(triplets));
}

/**
 * 解码探索掩码；格式非法、游程为 0、越界或总长度与 expectedLength 不符时返回 null。
 * @param {string} encoded
 * @param {number} expectedLength
 * @returns {Uint8Array|null}
 */
export function decodeExploredRLE(encoded, expectedLength) {
  if (typeof encoded !== 'string' || !Number.isInteger(expectedLength) || expectedLength < 0) return null;
  const bytes = base64ToBytes(encoded);
  if (!bytes) return null;
  if (bytes.length % 3 !== 0) return null;
  if (expectedLength === 0) return bytes.length === 0 ? new Uint8Array(0) : null;
  if (bytes.length === 0) return null;

  const out = new Uint8Array(expectedLength);
  let offset = 0;
  for (let index = 0; index < bytes.length; index += 3) {
    const run = bytes[index] | (bytes[index + 1] << 8);
    if (run === 0) return null;
    const end = offset + run;
    if (end > expectedLength) return null;
    out.fill(bytes[index + 2] ? 1 : 0, offset, end);
    offset = end;
  }
  return offset === expectedLength ? out : null;
}
