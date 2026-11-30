/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-11-30
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

/**
 * 程序化生成 S01（寒风荒野）20 秒 BGM：`example/sanguo_zhangjiao/assets/audio/s01_cold_wilderness.ogg`
 *
 * 主题「寒风荒野 · 古筝」：
 * - 旋律：**Karplus-Strong 拨弦物理建模**模拟古筝（噪声激励弦 + 低通反馈衰减），
 *   叠加 2f 瞬态模拟指甲击弦的「叮」亮头；
 * - 音阶：**A 羽五声音阶**（A B D E F#，宫商角徵羽同集，主音 A——苍凉武侠感）；
 * - 技法：上行/下行**刮奏**（glissando，65ms/音）、结尾长音**摇指**（~16Hz 快速托劈重复拨弦）；
 * - 底层：寒风噪声（两级低通）+ A2/E3 五度持续层 + 五声集合内的纯四/五度开位和弦垫。
 *
 * 循环友好：所有 LFO 周期整除 20s、和弦槽对齐、旋律全部落在 20s 内——audio.loop=true 接缝自然。
 *
 * 依赖：wasm-media-encoders（devDependencies，WASM Ogg Vorbis 编码，零原生编译）。
 * 用法：node scripts/gen-s01-bgm.mjs [--wav]  （--wav 回退输出 WAV）
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const SAMPLE_RATE = 32000;
const DURATION = 20;
const TOTAL = SAMPLE_RATE * DURATION;

/** mulberry32：确定性随机（同 seed 输出一致，重跑幂等）。 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(20261130);
const mix = new Float64Array(TOTAL);

function addSample(index, value) {
  if (index >= 0 && index < TOTAL) mix[index] += value;
}

/* ---------- 1. 寒风：白噪声 → 两级低通级联（陡滚降压嘶声）+ 阵风幅度调制 ---------- */
{
  let lp1 = 0;
  let lp2 = 0;
  for (let i = 0; i < TOTAL; i++) {
    const t = i / SAMPLE_RATE;
    const noise = random() * 2 - 1;
    const cutoff = 0.026 + 0.02 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t / 5))
      + 0.008 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t / 20 + 1.3));
    lp1 += cutoff * (noise - lp1);
    lp2 += cutoff * 0.85 * (lp1 - lp2);
    const gust = 0.5 + 0.5 * Math.sin(2 * Math.PI * t / 10 + 0.6);
    const envelope = 0.28 + 0.5 * gust * (0.6 + 0.4 * Math.sin(2 * Math.PI * t / 4 + 2.1));
    addSample(i, lp2 * 0.3 * envelope);
  }
}

/* ---------- 2. 低音持续层：A2 + E3（A 羽主音五度），慢颤 ---------- */
for (let i = 0; i < TOTAL; i++) {
  const t = i / SAMPLE_RATE;
  const tremolo = 0.75 + 0.25 * Math.sin(2 * Math.PI * t / 10);
  addSample(i, (Math.sin(2 * Math.PI * 110 * t) * 0.05 + Math.sin(2 * Math.PI * 164.81 * t) * 0.035) * tremolo);
}

/* ---------- 3. 和弦垫：A 羽五声集合内的开位四/五度叠置，每 5s 一换 ---------- */
const CHORDS = [
  [110.0, 164.81, 220.0, 246.94],   // A2 E3 A3 B3（Asus2 色彩）
  [146.83, 220.0, 293.66, 329.63],  // D3 A3 D4 E4（Dsus2）
  [164.81, 246.94, 329.63, 369.99], // E3 B3 E4 F#4（Esus）
  [110.0, 164.81, 220.0, 293.66]    // A2 E3 A3 D4（回主）
];
{
  const slot = DURATION / CHORDS.length;
  for (let c = 0; c < CHORDS.length; c++) {
    const start = c * slot;
    for (const freq of CHORDS[c]) {
      for (const detune of [-0.0015, 0.0015]) {
        const f = freq * (1 + detune);
        const phase = random() * Math.PI * 2;
        for (let i = 0; i < TOTAL; i++) {
          const t = i / SAMPLE_RATE;
          const local = t - start;
          if (local < -0.8 || local > slot + 0.8) continue;
          const attack = Math.min(1, Math.max(0, (local + 0.4) / 1.0));
          const release = Math.min(1, Math.max(0, (slot + 0.4 - local) / 1.4));
          const envelope = attack * release;
          if (envelope <= 0) continue;
          addSample(i, Math.sin(2 * Math.PI * f * t + phase) * 0.045 * envelope);
        }
      }
    }
  }
}

/* ---------- 4. 古筝旋律：Karplus-Strong 拨弦建模，A 羽五声 ---------- */

/**
 * 单次古筝拨弦渲染。
 * KS 弦：delay line（长度=sampleRate/freq）存噪声激励，逐样本 0.5*(y[n]+y[n+1])*damping
 * 低通反馈——高频按周期自然衰减，damping 由 sustain（余响秒数）推出。
 * 叠加前 8ms 的 2f 正弦瞬态，模拟指甲击弦的亮头「叮」。
 */
function renderGuzhengPluck(startTime, freq, { gain = 0.17, sustain = 2.2 } = {}) {
  const startIdx = Math.floor(startTime * SAMPLE_RATE);
  const N = Math.max(2, Math.round(SAMPLE_RATE / freq));
  const buf = new Float64Array(N);
  for (let i = 0; i < N; i++) buf[i] = random() * 2 - 1;
  const damping = Math.exp(-1 / (sustain * SAMPLE_RATE));
  const totalLen = Math.floor((sustain * 2.5) * SAMPLE_RATE);
  for (let j = 0; j < totalLen; j++) {
    const idx = j % N;
    const nxt = buf[(idx + 1) % N];
    const filtered = damping * 0.5 * (buf[idx] + nxt);
    buf[idx] = filtered;
    const t = j / SAMPLE_RATE;
    const attack = t < 0.008 ? (1 - t / 0.008) : 0; // 指甲击弦瞬态（8ms）
    const out = (filtered * 1.5
      + Math.sin(2 * Math.PI * freq * 2 * t) * attack * 0.5
      + Math.sin(2 * Math.PI * freq * 3 * t) * attack * 0.2) * gain;
    addSample(startIdx + j, out);
  }
}

/** 摇指：同一音高快速重复拨弦（~16Hz 托劈），模拟古筝摇指的密集颗粒感。 */
function renderGuzhengTremolo(startTime, freq, durationSec, { gain = 0.15 } = {}) {
  const interval = 0.062; // ~16 次/秒
  let t = startTime;
  let k = 0;
  while (t < startTime + durationSec && t < DURATION - 0.2) {
    const envelope = 0.55 + 0.45 * Math.sin(Math.PI * (t - startTime) / Math.max(0.001, durationSec)); // 起收渐变
    renderGuzhengPluck(t, freq, { gain: gain * envelope, sustain: 0.5 });
    t += interval;
    k++;
  }
}

{
  // A 羽五声音阶（主音 A：A B D E F# 跨三个八度）
  const N_A = { A3: 220.0, B3: 246.94, D4: 293.66, E4: 329.63, F4: 369.99, A4: 440.0, B4: 493.88, D5: 587.33, E5: 659.26 };

  // 刮奏上行（0s 起）：A3→E5 每音 65ms，力度渐强
  const upRun = ['A3', 'B3', 'D4', 'E4', 'F4', 'A4', 'B4', 'D5', 'E5'];
  upRun.forEach((note, i) => {
    renderGuzhengPluck(0.02 + i * 0.065, N_A[note], { gain: 0.09 + i * 0.009, sustain: 1.0 });
  });

  // 乐句 1（0.9-4.7）：起句平缓，落音 F#
  renderGuzhengPluck(0.9, N_A.E4, { gain: 0.16, sustain: 2.0 });
  renderGuzhengPluck(1.75, N_A.A4, { gain: 0.17, sustain: 2.0 });
  renderGuzhengPluck(2.5, N_A.B4, { gain: 0.16, sustain: 2.2 });
  renderGuzhengPluck(3.3, N_A.A4, { gain: 0.18, sustain: 2.4 });
  renderGuzhengPluck(4.35, N_A.F4, { gain: 0.14, sustain: 1.8 });

  // 乐句 2（5.2-9.6）：低回下行，落音 D
  renderGuzhengPluck(5.2, N_A.D4, { gain: 0.16, sustain: 2.2 });
  renderGuzhengPluck(6.0, N_A.E4, { gain: 0.15, sustain: 1.8 });
  renderGuzhengPluck(6.7, N_A.F4, { gain: 0.16, sustain: 2.0 });
  renderGuzhengPluck(7.6, N_A.E4, { gain: 0.14, sustain: 1.6 });
  renderGuzhengPluck(8.2, N_A.B3, { gain: 0.14, sustain: 1.8 });
  renderGuzhengPluck(8.9, N_A.D4, { gain: 0.15, sustain: 2.2 });

  // 刮奏下行（10.0 起）：E5→A3 每音 60ms
  const downRun = ['E5', 'D5', 'B4', 'A4', 'F4', 'E4', 'D4', 'B3', 'A3'];
  downRun.forEach((note, i) => {
    renderGuzhengPluck(10.0 + i * 0.06, N_A[note], { gain: 0.15 - i * 0.007, sustain: 1.0 });
  });

  // 乐句 3（10.9-15.5）：高音区舒展，落音 A
  renderGuzhengPluck(10.9, N_A.A4, { gain: 0.17, sustain: 2.2 });
  renderGuzhengPluck(11.8, N_A.B4, { gain: 0.15, sustain: 1.8 });
  renderGuzhengPluck(12.5, N_A.D5, { gain: 0.16, sustain: 2.2 });
  renderGuzhengPluck(13.5, N_A.E5, { gain: 0.15, sustain: 2.0 });
  renderGuzhengPluck(14.3, N_A.F4, { gain: 0.14, sustain: 1.6 });
  renderGuzhengPluck(14.9, N_A.A4, { gain: 0.17, sustain: 2.2 });

  // 乐句 4 收尾（15.8-18.6）：级进到主音 A4 摇指
  renderGuzhengPluck(15.8, N_A.E4, { gain: 0.15, sustain: 1.8 });
  renderGuzhengPluck(16.5, N_A.F4, { gain: 0.14, sustain: 1.6 });
  renderGuzhengTremolo(17.2, N_A.A4, 1.4, { gain: 0.16 });
}

/* ---------- 5. 母带：软限幅 + 归一化 ---------- */
let peak = 0;
for (let i = 0; i < TOTAL; i++) peak = Math.max(peak, Math.abs(mix[i]));
const normalize = peak > 0 ? 0.82 / peak : 1;
const samples = new Float32Array(TOTAL);
for (let i = 0; i < TOTAL; i++) {
  const shaped = Math.tanh(mix[i] * normalize * 1.15) / Math.tanh(1.15);
  samples[i] = Math.max(-1, Math.min(1, shaped));
}

/* ---------- 6. 编码输出：Ogg Vorbis（wasm-media-encoders）；--wav 回退 16bit PCM ---------- */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const wavArg = process.argv.includes('--wav');
const outPath = path.resolve(repoRoot, outArg >= 0 ? process.argv[outArg + 1]
  : `example/sanguo_zhangjiao/assets/audio/s01_cold_wilderness.${wavArg ? 'wav' : 'ogg'}`);
fs.mkdirSync(path.dirname(outPath), { recursive: true });

if (wavArg) {
  const pcm = new Int16Array(TOTAL);
  for (let i = 0; i < TOTAL; i++) pcm[i] = Math.round(samples[i] * 32767);
  const dataSize = pcm.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < pcm.length; i++) buffer.writeInt16LE(pcm[i], 44 + i * 2);
  fs.writeFileSync(outPath, buffer);
  console.log(`S01 BGM 生成完成(WAV 回退): ${outPath} (${(fs.statSync(outPath).size / 1024 / 1024).toFixed(2)} MB)`);
} else {
  const { createOggEncoder } = await import('wasm-media-encoders');
  const encoder = await createOggEncoder();
  encoder.configure({ channels: 1, sampleRate: SAMPLE_RATE, vbrQuality: 4 });
  // 注意：encode/finalize 返回的是 WASM 堆内存视图（getUint8Array），下一步调用会覆盖
  // 同一段内存——必须每步立即拷贝，再拼流（否则 Ogg 页被尾页数据破坏，浏览器无法解码）
  const encodedPart = Buffer.from(encoder.encode([samples]));
  const finalPart = Buffer.from(encoder.finalize());
  const ogg = Buffer.concat([encodedPart, finalPart]);
  fs.writeFileSync(outPath, ogg);
  console.log(`S01 BGM 生成完成: ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${DURATION}s @${SAMPLE_RATE}Hz mono, Ogg Vorbis q4)`);
}
