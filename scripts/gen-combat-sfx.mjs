/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-01
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 ************************************************************/

/**
 * 程序化生成战斗/技能/移动音效（9 个，Ogg Vorbis mono）：
 *   example/sanguo_zhangjiao/assets/audio/sfx_*.ogg
 *
 * 清单（manifest assetId = audio.sfx.*，audio.kind='sfx'）：
 *   swing  挥砍（噪声扫频呼啸）        hit    命中（低频冲击+脆响）
 *   hurt   玩家受击（闷响下滑）        death  死亡（下行滑音）
 *   jump   起跳（上扫 whoosh）         land   落地（闷 thud）
 *   skill.ice   寒冰指（高频冰晶）     skill.fire  火焰掌（低频轰）
 *   skill.flame 烈焰掌（加强轰鸣）
 *
 * 依赖：wasm-media-encoders（devDependencies）。用法：node scripts/gen-combat-sfx.mjs
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createOggEncoder } from 'wasm-media-encoders';

const SAMPLE_RATE = 32000;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 单个音效合成器：mix 为 Float64Array，add(index, value) 写样本。 */
class Synth {
  constructor(durationSec, seed) {
    this.length = Math.ceil(durationSec * SAMPLE_RATE);
    this.mix = new Float64Array(this.length);
    this.random = mulberry32(seed);
    this.lp1 = 0;
    this.lp2 = 0;
  }

  add(index, value) {
    if (index >= 0 && index < this.length) this.mix[index] += value;
  }

  /** 白噪声 → 两级低通（cutoff(t) 可扫频）。 */
  noise(cutoffAt) {
    for (let i = 0; i < this.length; i++) {
      const t = i / SAMPLE_RATE;
      const cutoff = cutoffAt(t);
      this.lp1 += cutoff * (this.random() * 2 - 1 - this.lp1);
      this.lp2 += cutoff * 0.85 * (this.lp1 - this.lp2);
      this.mix[i] += this.lp2;
    }
    return this;
  }

  /** 正弦（可滑频 sweepFrom→sweepTo、 tremolo LFO）。 */
  tone(freqAt, gainAt, phase = 0) {
    let accum = 0;
    for (let i = 0; i < this.length; i++) {
      const t = i / SAMPLE_RATE;
      const freq = freqAt(t);
      accum += 2 * Math.PI * freq / SAMPLE_RATE;
      this.mix[i] += Math.sin(accum + phase) * gainAt(t);
    }
    return this;
  }

  /** 谐波叠置（base + harmonics 权重）模拟锯齿质感。 */
  rich(freqAt, gainAt, weights = [1, 0.5, 0.3]) {
    let accum = 0;
    for (let i = 0; i < this.length; i++) {
      const t = i / SAMPLE_RATE;
      accum += 2 * Math.PI * freqAt(t) / SAMPLE_RATE;
      let value = 0;
      for (let h = 0; h < weights.length; h++) {
        value += Math.sin(accum * (h + 1)) * weights[h];
      }
      this.mix[i] += value * gainAt(t);
    }
    return this;
  }

  /** 母带：归一化 + 软限幅 + 收尾 5ms 防爆音。 */
  render() {
    let peak = 0;
    for (let i = 0; i < this.length; i++) peak = Math.max(peak, Math.abs(this.mix[i]));
    const normalize = peak > 0 ? 0.85 / peak : 1;
    const out = new Float32Array(this.length);
    for (let i = 0; i < this.length; i++) {
      const shaped = Math.tanh(this.mix[i] * normalize * 1.2) / Math.tanh(1.2);
      const fadeOut = Math.min(1, (this.length - i) / (SAMPLE_RATE * 0.005));
      out[i] = Math.max(-1, Math.min(1, shaped * fadeOut));
    }
    return out;
  }
}

/** 音效清单：name → 合成函数。时长均 <0.5s，解码与内存开销极小。 */
const SFX = {
  // 挥砍：噪声截止 0.35→0.05 快速下扫（呼啸收束），幅度快起速衰
  'sfx_swing.ogg': () => new Synth(0.16, 11).noise(t => 0.35 - 0.3 * (t / 0.16))
    .render().map((v, i, arr) => v * Math.min(1, i / (SAMPLE_RATE * 0.004)) * Math.exp(-(i / SAMPLE_RATE) / 0.06)),
  // 命中：90Hz 冲击 thud（τ=40ms）+ 高频噪声脆层（τ=25ms）
  'sfx_hit.ogg': () => new Synth(0.14, 22)
    .tone(() => 90, t => Math.exp(-t / 0.04) * 0.9)
    .noise(() => 0.5).render().map((v, i, arr) => v * Math.exp(-(i / SAMPLE_RATE) / 0.05)),
  // 受击：60Hz 闷 thud + 下滑 220→140Hz 中频层
  'sfx_hurt.ogg': () => new Synth(0.18, 33)
    .tone(() => 60, t => Math.exp(-t / 0.06) * 0.9)
    .tone(t => 220 - 80 * (t / 0.18), t => Math.exp(-t / 0.05) * 0.4)
    .render().map((v, i, arr) => v * Math.exp(-(i / SAMPLE_RATE) / 0.07)),
  // 死亡：330→80Hz 长下滑 + 噪声余烬
  'sfx_death.ogg': () => new Synth(0.42, 44)
    .tone(t => 330 - 250 * Math.min(1, t / 0.42), t => Math.exp(-t / 0.16) * 0.7)
    .noise(() => 0.12).render().map((v, i, arr) => v * Math.exp(-(i / SAMPLE_RATE) / 0.2)),
  // 起跳：噪声截止 0.06→0.3 上扫（轻 whoosh）
  'sfx_jump.ogg': () => new Synth(0.14, 55).noise(t => 0.06 + 0.24 * (t / 0.14))
    .render().map((v, i, arr) => v * Math.min(1, i / (SAMPLE_RATE * 0.01)) * Math.exp(-(i / SAMPLE_RATE) / 0.08) * 0.8),
  // 落地：70Hz thud（τ=50ms）+ 低频噪声
  'sfx_land.ogg': () => new Synth(0.12, 66)
    .tone(() => 70, t => Math.exp(-t / 0.05) * 0.9)
    .noise(() => 0.2).render().map((v, i, arr) => v * Math.exp(-(i / SAMPLE_RATE) / 0.05) * 0.8),
  // 寒冰指：1800/2400/3200Hz 冰晶簇快衰减 + 高频噪声上扫 shimmer
  'sfx_skill_ice.ogg': () => new Synth(0.35, 77)
    .tone(() => 1800, t => Math.exp(-t / 0.09) * 0.3)
    .tone(() => 2400, t => Math.exp(-t / 0.12) * 0.22)
    .tone(() => 3200, t => Math.exp(-t / 0.15) * 0.16)
    .noise(t => 0.2 + 0.25 * (t / 0.35)).render()
    .map((v, i, arr) => v * Math.min(1, i / (SAMPLE_RATE * 0.008)) * Math.exp(-(i / SAMPLE_RATE) / 0.14)),
  // 火焰掌：80Hz rich 轰（τ=0.15）+ 中低频噪声燃烧
  'sfx_skill_fire.ogg': () => new Synth(0.4, 88)
    .rich(() => 80, t => Math.exp(-t / 0.15) * 0.8, [1, 0.6, 0.35])
    .noise(() => 0.3).render().map((v, i, arr) => v * Math.exp(-(i / SAMPLE_RATE) / 0.18)),
  // 烈焰掌：60Hz 更低更长（τ=0.22）+ 更强噪声
  'sfx_skill_flame.ogg': () => new Synth(0.5, 99)
    .rich(() => 60, t => Math.exp(-t / 0.22) * 0.9, [1, 0.65, 0.4])
    .noise(() => 0.4).render().map((v, i, arr) => v * Math.exp(-(i / SAMPLE_RATE) / 0.25))
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repoRoot, 'example/sanguo_zhangjiao/assets/audio');
fs.mkdirSync(outDir, { recursive: true });

for (const [name, synthFn] of Object.entries(SFX)) {
  const pcm = synthFn();
  // 每文件新建编码器：finalize 后编码器即关闭，不可复用
  const encoder = await createOggEncoder();
  encoder.configure({ channels: 1, sampleRate: SAMPLE_RATE, vbrQuality: 4 });
  // encode/finalize 返回 WASM 堆内存视图——每步立即拷贝，防尾页覆盖前页（流损坏）
  const encodedPart = Buffer.from(encoder.encode([pcm]));
  const finalPart = Buffer.from(encoder.finalize());
  const encoded = Buffer.concat([encodedPart, finalPart]);
  fs.writeFileSync(path.join(outDir, name), encoded);
  console.log(`${name}: ${(encoded.length / 1024).toFixed(1)} KB`);
}
console.log('战斗/技能/移动音效生成完成（9 个，Ogg Vorbis q4）');
