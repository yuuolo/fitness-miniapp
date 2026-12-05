// 炼体者 · 游戏音频资产生成器
// 生成 miniprogram/audio/*.wav（16-bit PCM 单声道），供 wx.createInnerAudioContext 播放
// 运行：node scripts/gen-game-audio.js
'use strict'
const fs = require('fs')
const path = require('path')

const SR = 22050            // 音效采样率
const SR_BGM = 12000        // BGM 采样率（省体积；1.8.2 起两轨共 ~380KB）
const OUT = path.join(__dirname, '..', 'miniprogram', 'audio')

function wav (samples, sr) {
  const n = samples.length
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28)
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    let v = Math.max(-1, Math.min(1, samples[i]))
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  return buf
}

// 基元：振荡器（频率线性/指数滑音）+ 包络
function osc (dur, gen, vol, env) {
  const n = Math.round(dur * SR)
  const out = new Float32Array(n)
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / n
    const e = env ? env(t) : (1 - t) * (1 - t)
    out[i] = gen(t, i) * vol * e
  }
  return out
}
function sweep (f0, f1, wave) {
  return (t) => {
    const f = f0 * Math.pow(f1 / f0, t)   // 指数滑音
    return { f, ph: 0 }
  }
}
// 简易波形
function waveFn (type, phase) {
  const p = phase % 1
  switch (type) {
    case 'sine': return Math.sin(p * Math.PI * 2)
    case 'square': return p < 0.5 ? 0.7 : -0.7
    case 'saw': return p * 2 - 1
    case 'tri': return 1 - 4 * Math.abs(p - 0.5)
    default: return Math.sin(p * Math.PI * 2)
  }
}
// 带 freq 滑音的音段
function tone (dur, f0, f1, type, vol, atk) {
  const n = Math.round(dur * SR)
  const out = new Float32Array(n)
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / n
    const f = f0 * Math.pow(f1 / f0, t)
    ph = (ph + f / SR) % 1
    // 攻击 8ms + 指数衰减
    const a = Math.min(1, (i / SR) / 0.008)
    const e = a * Math.pow(1 - t, 1.6)
    out[i] = waveFn(type, ph) * vol * e
  }
  return out
}
// 噪声（可选简单低通）
function noise (dur, vol, lp) {
  const n = Math.round(dur * SR)
  const out = new Float32Array(n)
  let last = 0
  const k = lp ? Math.exp(-2 * Math.PI * lp / SR) : 0
  for (let i = 0; i < n; i++) {
    const t = i / n
    const w = Math.random() * 2 - 1
    const v = lp ? (w * (1 - k) + last * k) : w
    last = v
    const a = Math.min(1, (i / SR) / 0.004)
    out[i] = v * vol * a * Math.pow(1 - t, 1.8)
  }
  return out
}
function mix (parts, dur) {
  const n = Math.round(dur * SR)
  const out = new Float32Array(n)
  for (const [start, seg] of parts) {
    const off = Math.round(start * SR)
    for (let i = 0; i < seg.length && off + i < n; i++) out[off + i] += seg[i]
  }
  // 软限幅
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * 1.2)
  return out
}
// 简易低通整体处理
function lowpassAll (samples, cutoff) {
  const k = Math.exp(-2 * Math.PI * cutoff / SR)
  let last = 0
  for (let i = 0; i < samples.length; i++) {
    last = samples[i] * (1 - k) + last * k
    samples[i] = last
  }
  return samples
}

const SFX = {
  swing ()  { return mix([[0, noise(0.10, 0.5, 3000)]], 0.10) },
  hit ()    { return mix([[0, tone(0.10, 320, 110, 'tri', 0.75)], [0, noise(0.06, 0.35, 2500)]], 0.10) },
  crit ()   { return mix([[0, tone(0.18, 700, 150, 'square', 0.5)], [0, noise(0.12, 0.55, 1800)], [0.02, tone(0.14, 420, 90, 'saw', 0.4)]], 0.18) },
  shoot ()  { return mix([[0, noise(0.07, 0.4, 3400)], [0, tone(0.08, 950, 480, 'sine', 0.45)]], 0.08) },
  cast ()   { return mix([[0, tone(0.24, 220, 900, 'saw', 0.4)], [0, noise(0.20, 0.22, 1500)]], 0.24) },
  quake ()  { return lowpassAll(mix([[0, tone(0.32, 130, 40, 'sine', 0.95)], [0, noise(0.28, 0.6, 300)]], 0.32), 500) },
  pickup () { return mix([[0, tone(0.07, 660, 660, 'sine', 0.5)], [0.07, tone(0.09, 990, 990, 'sine', 0.5)]], 0.16) },
  hurt ()   { return mix([[0, tone(0.20, 200, 65, 'saw', 0.6)], [0, noise(0.10, 0.2, 800)]], 0.20) },
  upgrade () {
    const n1 = tone(0.12, 523, 523, 'tri', 0.5), n2 = tone(0.12, 659, 659, 'tri', 0.5), n3 = tone(0.16, 784, 784, 'tri', 0.55)
    return mix([[0, n1], [0.09, n2], [0.18, n3]], 0.34)
  },
  boom ()   { return lowpassAll(mix([[0, tone(0.40, 95, 28, 'sine', 1.0)], [0, noise(0.34, 0.7, 500)]], 0.40), 400) },
  jump ()   { return mix([[0, noise(0.14, 0.3, 1900)], [0, tone(0.16, 260, 640, 'sine', 0.4)]], 0.16) },
  dash ()   { return mix([[0, noise(0.12, 0.45, 1600)], [0, tone(0.11, 500, 160, 'saw', 0.35)]], 0.12) },
  chant ()  { return mix([[0, tone(0.55, 160, 95, 'saw', 0.4)], [0, noise(0.5, 0.18, 700)]], 0.55) },
  freeze () { return mix([[0, tone(0.20, 1900, 2700, 'sine', 0.35)], [0, noise(0.24, 0.3, 3800)]], 0.24) },
  click ()  { return mix([[0, tone(0.05, 1200, 800, 'tri', 0.4)]], 0.05) },
  clear ()  { return mix([[0, tone(0.16, 900, 180, 'saw', 0.45)], [0, noise(0.14, 0.25, 1200)]], 0.16) }
}

// ---- 1.8.2 BGM：8s 循环双轨 ----
// field：暗黑氛围 Am-F-C-G pad + 琶音旋律 + 轻鼓 + 心跳（比旧版单 pad 更「有音乐」）
// boss ：小调快速 ostinato（A/Bb 半音摩擦）+ 双低音 tremolo + 每 0.5s 重鼓 + 警报高音，明显紧张
// 用固定种子的伪随机，保证每次生成 md5 一致、可复现。
let RNG = 20261128
function rndBgm () {
  RNG = (Math.imul(RNG, 1664525) + 1013904223) >>> 0
  return RNG / 4294967296 * 2 - 1
}
const FIELD_CHORDS = [
  [110.00, 130.81, 164.81],  // A2 C3 E3 (Am)
  [87.31, 130.81, 174.61],   // F2 C3 F3 (F)
  [98.00, 130.81, 196.00],   // G2 C3 G3 (C/G)
  [98.00, 123.47, 146.83]    // G2 B2 D3 (G)
]
const FIELD_MEL = [
  220.00, 261.63, 329.63, 261.63, 174.61, 220.00, 261.63, 220.00,
  196.00, 246.94, 293.66, 246.94, 196.00, 246.94, 293.66, 246.94
]
// A / Bb / A / G# / A / Bb / C / B —— 半音摩擦制造不安感
const BOSS_OST = [110.00, 116.54, 110.00, 103.83, 110.00, 116.54, 130.81, 123.47]

function genBgm (boss) {
  const DUR = 8, n = DUR * SR_BGM
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / SR_BGM
    let v = 0
    if (!boss) {
      // 和弦 pad：每 2s 一换，交叉淡化
      const ci = Math.min(3, Math.floor(t / 2))
      const lt = (t % 2) / 2
      const env = Math.min(1, lt * 8) * Math.min(1, (1 - lt) * 8)
      let pad = 0
      for (const f of FIELD_CHORDS[ci]) {
        pad += Math.sin(2 * Math.PI * f * t) * 0.13
        pad += Math.sin(2 * Math.PI * f * 3 * t) * 0.035
      }
      v += pad * env
      // 琶音旋律：每 0.5s 一个 pluck 音
      const mi = Math.floor(t / 0.5) % FIELD_MEL.length
      const mt = t % 0.5
      v += Math.sin(2 * Math.PI * FIELD_MEL[mi] * t) * 0.055 * Math.exp(-mt * 7)
      v += Math.sin(2 * Math.PI * FIELD_MEL[mi] * 2 * t) * 0.018 * Math.exp(-mt * 9)
      // 心跳低音 + 轻鼓点
      const bt = t % 1
      v += Math.sin(2 * Math.PI * 55 * t) * 0.18 * Math.exp(-bt * 9)
      if (bt < 0.06) v += rndBgm() * 0.05 * Math.exp(-bt * 40)
      // 高频星尘
      v += Math.sin(2 * Math.PI * 880 * t) * 0.012 * (0.5 + 0.5 * Math.sin(t * 0.9))
    } else {
      // 16 分音符 ostinato（0.125s 一音）
      const si = Math.floor(t / 0.125) % BOSS_OST.length
      const st = t % 0.125
      const ost = BOSS_OST[si]
      v += Math.sin(2 * Math.PI * ost * t) * 0.11 * Math.exp(-st * 12)
      v += Math.sin(2 * Math.PI * ost * 2 * t) * 0.035 * Math.exp(-st * 12)
      // 双低音 tremolo：A 与 Bb 同时响 → 拍频不谐和
      const trem = 0.6 + 0.4 * Math.sin(2 * Math.PI * 6 * t)
      v += Math.sin(2 * Math.PI * 55 * t) * 0.16 * trem
      v += Math.sin(2 * Math.PI * 58.27 * t) * 0.09 * trem
      // 每 0.5s 一记重鼓（下滑底鼓 + 噪声）
      const dt = t % 0.5
      if (dt < 0.14) {
        v += Math.sin(2 * Math.PI * (90 - 60 * dt / 0.14) * t) * 0.26 * Math.exp(-dt * 16)
        v += rndBgm() * 0.06 * Math.exp(-dt * 30)
      }
      // 每 2s 后半段拉起不谐和警报高音
      const at = t % 2
      if (at > 1.0) v += Math.sin(2 * Math.PI * (740 + 60 * Math.sin(2 * Math.PI * 7 * t)) * t) * 0.03 * Math.min(1, (at - 1) * 8)
      // 加速心跳
      v += Math.sin(2 * Math.PI * 55 * t) * 0.10 * Math.exp(-(t % 0.5) * 20)
    }
    out[i] = v
  }
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * (boss ? 1.0 : 0.9))
  return lowpassAll(out, boss ? 4200 : 3200)
}

fs.mkdirSync(OUT, { recursive: true })
let total = 0
for (const [name, fn] of Object.entries(SFX)) {
  const buf = wav(fn(), SR)
  fs.writeFileSync(path.join(OUT, name + '.wav'), buf)
  total += buf.length
  console.log(name.padEnd(8), (buf.length / 1024).toFixed(1) + 'KB')
}
const tracks = [
  ['bgm', genBgm(false)],       // 普通层：暗黑氛围
  ['bgm_boss', genBgm(true)]    // boss 层：紧张
]
for (const [name, samples] of tracks) {
  const buf = wav(samples, SR_BGM)
  fs.writeFileSync(path.join(OUT, name + '.wav'), buf)
  total += buf.length
  console.log(name.padEnd(8), (buf.length / 1024).toFixed(1) + 'KB')
}
console.log('TOTAL', (total / 1024).toFixed(1) + 'KB')
