/**
 * fogOfWarCodec.test.js
 * 探索掩码 RLE（rle-u16le-b64）往返编码、超长游程拆分与损坏输入安全拒绝。
 */

import { describe, it, expect } from 'vitest';
import { encodeExploredRLE, decodeExploredRLE, FOG_RLE_ENCODING } from './fogOfWarCodec.js';

const toBase64Raw = bytes => {
  if (typeof btoa === 'function') return btoa(String.fromCharCode(...bytes));
  return Buffer.from(bytes).toString('base64');
};

describe('fogOfWarCodec', () => {
  it('暴露稳定的编码格式标识', () => {
    expect(FOG_RLE_ENCODING).toBe('rle-u16le-b64');
  });

  it('空数组、全 0、全 1、交替条纹与单像素洞往返逐字节相等', () => {
    const cases = [
      new Uint8Array(0),
      new Uint8Array(1000).fill(0),
      new Uint8Array(1000).fill(1),
      new Uint8Array(4097),
      new Uint8Array(5000).fill(1)
    ];
    for (let i = 0; i < cases[3].length; i += 1) cases[3][i] = i % 2;
    cases[4][0] = 0;
    cases[4][2500] = 0;
    cases[4][4999] = 0;

    for (const input of cases) {
      const encoded = encodeExploredRLE(input);
      expect(typeof encoded).toBe('string');
      if (encoded.length > 0) {
        expect(encoded.length % 4).toBe(0);
        expect(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)).toBe(true);
      }
      const decoded = decodeExploredRLE(encoded, input.length);
      expect(decoded).not.toBeNull();
      expect(decoded.length).toBe(input.length);
      expect(Array.from(decoded)).toEqual(Array.from(input));
    }
  });

  it('非 0/1 值按真值规范化为 1', () => {
    const input = new Uint8Array([0, 2, 255, 0, 7]);
    const decoded = decodeExploredRLE(encodeExploredRLE(input), 5);
    expect(Array.from(decoded)).toEqual([0, 1, 1, 0, 1]);
  });

  it('连续长度超过 65535 的超长跑程自动拆段且解码一致', () => {
    const length = 70000 + 3000 + 80000;
    const input = new Uint8Array(length);
    input.fill(1, 0, 70000);
    input.fill(0, 70000, 73000);
    input.fill(1, 73000, length);

    const encoded = encodeExploredRLE(input);
    const decoded = decodeExploredRLE(encoded, length);
    expect(decoded).not.toBeNull();
    expect(decoded).toEqual(input);
  });

  it('损坏 base64、非整段字节、零游程与长度不符一律返回 null', () => {
    expect(decodeExploredRLE('!!!', 10)).toBeNull();
    expect(decodeExploredRLE('ABC', 10)).toBeNull(); // 长度非 4 倍数
    expect(decodeExploredRLE(toBase64Raw([10, 0, 1, 20]), 30)).toBeNull(); // 字节数非 3 倍数
    expect(decodeExploredRLE(toBase64Raw([0, 0, 1]), 10)).toBeNull(); // run = 0
    expect(decodeExploredRLE(toBase64Raw([20, 0, 1]), 10)).toBeNull(); // 累计长度超出
    expect(decodeExploredRLE(toBase64Raw([5, 0, 1]), 10)).toBeNull();  // 累计长度不足
    expect(decodeExploredRLE('', 10)).toBeNull();                      // 空数据对应非 0 长度
    expect(decodeExploredRLE('not a string', 10)).toBeNull();
    expect(decodeExploredRLE('', -1)).toBeNull();

    const empty = decodeExploredRLE('', 0);
    expect(empty).not.toBeNull();
    expect(empty.length).toBe(0);
  });
});
