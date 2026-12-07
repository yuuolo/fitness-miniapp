// 炼体宗 · 战斗音效与背景音乐生成器（全部代码合成，无版权素材）
//
// 用法：node scripts/gen-xiu-audio.js <输出目录>
//   生成 <名字>.wav（22050Hz 单声道 16 位），再用 ffmpeg 转 mp3 放到 deploy/server/public/xiu/audio/
//   （转码命令见 tools/pixellab/README.md「音效」一节）
// 固定随机种子：每次生成的结果一样，改了参数才会变。
'use strict'
const fs = require('fs')
const path = require('path')

const SR = 22050

// ---------- 基础 ----------
let SEED = 20261206
function rnd () {
  SEED = (Math.imul(SEED, 1664525) + 1013904223) >>> 0
  return SEED / 4294967296 * 2 - 1
}
const sec = s => Math.round(s * SR)
function buf (dur) { return new Float32Array(sec(dur)) }
// 叠加：src 从 at 秒开始叠到 dst 上；dst 不够长时返回加长后的新数组（所以要用返回值）
function add (dst, src, at, gain) {
  const o = sec(at || 0)
  const g = gain === undefined ? 1 : gain
  if (o + src.length > dst.length) {
    const big = new Float32Array(o + src.length)
    big.set(dst)
    dst = big
  }
  for (let i = 0; i < src.length; i++) dst[o + i] += src[i] * g
  return dst
}
function wav (samples) {
  const n = samples.length
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8)
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  return b
}
// 归一化 + 软限幅
function master (x, peak) {
  let m = 0
  for (const v of x) m = Math.max(m, Math.abs(v))
  const g = m > 0 ? (peak || 0.9) / m : 1
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * g * 1.15) / Math.tanh(1.15)
  // 头尾 3ms 淡入淡出，防爆音
  const f = Math.min(sec(0.003), x.length >> 1)
  for (let i = 0; i < f; i++) { x[i] *= i / f; x[x.length - 1 - i] *= i / f }
  return x
}

// 包络：attack 秒内升到 1，之后按 decay 秒的时间常数指数衰减
function env (n, attack, decay) {
  const e = new Float32Array(n)
  const a = Math.max(1, sec(attack))
  for (let i = 0; i < n; i++) e[i] = i < a ? i / a : Math.exp(-(i - a) / SR / decay)
  return e
}
// 振荡器：频率可以是函数 f(t 0~1)
function osc (dur, freq, type, attack, decay) {
  let x = buf(dur)
  const e = env(x.length, attack || 0.002, decay || dur / 3)
  let ph = 0
  for (let i = 0; i < x.length; i++) {
    const f = typeof freq === 'function' ? freq(i / x.length) : freq
    ph = (ph + f / SR) % 1
    let v
    if (type === 'tri') v = 1 - 4 * Math.abs(ph - 0.5)
    else if (type === 'saw') v = ph * 2 - 1
    else if (type === 'square') v = ph < 0.5 ? 1 : -1
    else v = Math.sin(ph * Math.PI * 2)
    x[i] = v * e[i]
  }
  return x
}
function noise (dur, attack, decay) {
  let x = buf(dur)
  const e = env(x.length, attack || 0.001, decay || dur / 3)
  for (let i = 0; i < x.length; i++) x[i] = rnd() * e[i]
  return x
}
// 双二阶滤波（RBJ）：lp / hp / bp，截止频率可以是函数
function biquad (x, type, freq, q) {
  q = q || 0.8
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) {
    const f = Math.min(SR * 0.45, Math.max(20, typeof freq === 'function' ? freq(i / x.length) : freq))
    const w = 2 * Math.PI * f / SR
    const cs = Math.cos(w); const al = Math.sin(w) / (2 * q)
    let b0, b1, b2
    if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2 } else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2 } else { b0 = al; b1 = 0; b2 = -al }
    const a0 = 1 + al; const a1 = -2 * cs; const a2 = 1 - al
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y
    out[i] = y
  }
  return out
}
// 金属 / 钟声：几组不成谐波的正弦叠加，各自衰减
function ring (dur, partials, decay) {
  let x = buf(dur)
  for (const [f, g, d] of partials) x = add(x, osc(dur, f, 'sine', 0.001, (d || 1) * decay), 0, g)
  return x
}
// 拨弦（Karplus-Strong）：古筝 / 琵琶一样的音色
function pluck (dur, freq, bright) {
  let x = buf(dur)
  const p = Math.max(2, Math.round(SR / freq))
  const line = new Float32Array(p)
  for (let i = 0; i < p; i++) line[i] = rnd() * (bright || 0.8)
  let idx = 0
  for (let i = 0; i < x.length; i++) {
    const a = line[idx]
    const b = line[(idx + 1) % p]
    line[idx] = (a + b) * 0.5 * 0.996
    x[i] = a
    idx = (idx + 1) % p
  }
  return x
}
// 简单混响：几条反馈延迟
function reverb (x, amount, tail) {
  const out = new Float32Array(x.length + sec(tail || 0.4))
  out.set(x)
  for (const [d, g] of [[0.029, 0.5], [0.037, 0.45], [0.047, 0.4], [0.061, 0.35]]) {
    const D = sec(d)
    for (let i = D; i < out.length; i++) out[i] += out[i - D] * g * amount * 0.5
  }
  return out
}
// 太鼓：低频正弦下滑 + 一点皮面噪声
function taiko (dur, f0, gain) {
  let x = osc(dur, t => f0 * Math.pow(0.45, t), 'sine', 0.001, dur / 4)
  x = add(x, biquad(noise(0.05, 0.001, 0.015), 'lp', 900), 0, 0.5)
  for (let i = 0; i < x.length; i++) x[i] *= gain || 1
  return x
}

// ---------- 音效 ----------
const SFX = {
  // 空手挥拳：短促的风声
  whoosh () { return biquad(noise(0.16, 0.02, 0.05), 'bp', t => 700 + 2200 * Math.sin(Math.PI * t), 1.2) },
  // 挥剑：更锐的破风 + 一丝剑鸣
  swing () {
    let x = biquad(noise(0.2, 0.015, 0.06), 'bp', t => 1200 + 4200 * Math.sin(Math.PI * t), 1.6)
    return add(x, ring(0.2, [[3100, 0.08], [4700, 0.05]], 0.05), 0.04)
  },
  // 拳拳到肉
  punch () {
    let x = osc(0.14, t => 140 * Math.pow(0.4, t), 'sine', 0.001, 0.05)
    return add(x, biquad(noise(0.05, 0.001, 0.012), 'lp', 2400), 0, 0.8)
  },
  punch_big () {
    let x = osc(0.3, t => 110 * Math.pow(0.35, t), 'sine', 0.001, 0.1)
    x = add(x, biquad(noise(0.12, 0.001, 0.03), 'lp', 1600), 0, 0.9)
    return add(x, osc(0.25, 55, 'sine', 0.002, 0.08), 0, 0.6)
  },
  // 剑砍中：清脆的切割 + 金属余响
  slice () {
    let x = biquad(noise(0.08, 0.001, 0.02), 'hp', 2500)
    x = add(x, ring(0.35, [[1820, 0.35], [2630, 0.25], [3710, 0.18], [5030, 0.1]], 0.08), 0)
    return add(x, osc(0.1, t => 160 * Math.pow(0.5, t), 'sine', 0.001, 0.03), 0, 0.6)
  },
  slice_big () {
    let x = SFX.slice()
    return add(add(x, SFX.punch_big(), 0, 0.8), ring(0.5, [[1240, 0.3], [1990, 0.2]], 0.15), 0.02)
  },
  // 猪王护体时的猪叫：锯齿波音高先冲上去再落下（尖叫），鼻腔共鸣两个带通，45Hz 粗糙抖动 + 颤音；两声连着
  // （不用 rnd()：加在中间不会改变其它音效和背景音乐）
  pig () {
    const squeal = (dur, f0, f1, f2) => {
      const n = sec(dur)
      const x = new Float32Array(n)
      let ph = 0
      for (let i = 0; i < n; i++) {
        const t = i / n
        const base = t < 0.3 ? f0 + (f1 - f0) * Math.sin(t / 0.3 * Math.PI / 2) : f1 + (f2 - f1) * Math.pow((t - 0.3) / 0.7, 1.4)
        const f = base * (1 + 0.035 * Math.sin(2 * Math.PI * 7 * i / SR))
        ph = (ph + f / SR) % 1
        const rough = 0.65 + 0.35 * Math.sin(2 * Math.PI * 45 * i / SR)
        const e = Math.min(1, t / 0.06) * Math.min(1, (1 - t) / 0.18)
        x[i] = (ph * 2 - 1) * rough * e
      }
      const a = biquad(x, 'bp', 1900, 1.6)
      const b = biquad(x, 'bp', 3100, 2.2)
      const c = biquad(x, 'bp', 850, 1.4)
      for (let i = 0; i < n; i++) x[i] = a[i] * 1.0 + b[i] * 0.6 + c[i] * 0.45
      return x
    }
    let x = squeal(0.62, 480, 1180, 720)
    x = add(x, squeal(0.48, 560, 1300, 640), 0.55, 0.9)
    return x
  },
  // 飞剑出鞘：上扬的破空 + 长长的剑鸣
  sword_fly () {
    let x = biquad(noise(0.45, 0.05, 0.15), 'bp', t => 900 + 5000 * t, 2)
    return add(x, ring(0.6, [[2650, 0.3], [3990, 0.2], [5300, 0.1]], 0.2), 0.05)
  },
  dash () { return biquad(noise(0.18, 0.01, 0.05), 'bp', t => 2400 - 1600 * t, 1) },
  // 火弹术：低沉的呼啸 + 噼啪
  fire_cast () {
    let x = biquad(noise(0.45, 0.08, 0.2), 'lp', t => 500 + 1500 * t)
    for (let i = 0; i < 6; i++) x = add(x, biquad(noise(0.02, 0.001, 0.005), 'hp', 3000), 0.08 + i * 0.05, 0.5)
    return x
  },
  boom () {
    let x = biquad(noise(0.8, 0.002, 0.22), 'lp', t => 1800 * Math.pow(0.25, t))
    return add(x, osc(0.6, t => 80 * Math.pow(0.5, t), 'sine', 0.002, 0.2), 0, 0.9)
  },
  ice_cast () {
    let x = buf(0.4)
    for (let i = 0; i < 7; i++) x = add(x, osc(0.12, 2600 + ((i * 397) % 1900), 'sine', 0.001, 0.04), i * 0.04, 0.4)
    return add(x, biquad(noise(0.35, 0.02, 0.1), 'hp', 5000), 0, 0.3)
  },
  shatter () {
    let x = biquad(noise(0.3, 0.001, 0.06), 'hp', 3500)
    for (let i = 0; i < 6; i++) x = add(x, ring(0.25, [[2100 + i * 530, 0.3], [3300 + i * 410, 0.2]], 0.05), i * 0.025)
    return x
  },
  // 回春：五声音阶上行的钟声
  heal () {
    let x = buf(0.9)
    ;[523, 587, 659, 784, 880].forEach((f, i) => { x = add(x, ring(0.6, [[f, 0.5], [f * 2.01, 0.15]], 0.18), i * 0.07) })
    return reverb(x, 0.6, 0.3)
  },
  // 金刚护体：一声铜钟
  guard () { return reverb(ring(1.2, [[176, 0.6, 1.4], [392, 0.4], [611, 0.3, 0.7], [873, 0.15, 0.5]], 0.45), 0.5, 0.3) },
  // 玄水罩：咕噜的水泡
  shield () {
    let x = buf(0.5)
    for (let i = 0; i < 5; i++) x = add(x, osc(0.09, t => (500 + i * 90) * (1 + 1.5 * t), 'sine', 0.002, 0.03), i * 0.07, 0.5)
    return x
  },
  // 掌心雷：电流嗡鸣 + 爆裂
  zap () {
    let x = biquad(osc(0.4, t => 70 + 30 * Math.sin(t * 60), 'square', 0.002, 0.12), 'lp', 2600)
    for (let i = 0; i < 8; i++) x = add(x, biquad(noise(0.03, 0.001, 0.008), 'hp', 2000), i * 0.04, 0.7)
    return x
  },
  spike () {
    let x = buf(0.45)
    for (let i = 0; i < 3; i++) x = add(x, biquad(noise(0.12, 0.001, 0.04), 'lp', 900 + i * 200), i * 0.08, 0.9)
    return add(x, osc(0.3, t => 90 * Math.pow(0.5, t), 'sine', 0.002, 0.1), 0, 0.7)
  },
  vine () {
    let x = biquad(noise(0.5, 0.05, 0.2), 'bp', 1800, 0.7)
    for (let i = 0; i < x.length; i++) x[i] *= 0.6 + 0.4 * Math.sin(i / SR * 2 * Math.PI * 18)
    return x
  },
  cast () { return biquad(noise(0.3, 0.05, 0.1), 'bp', t => 600 + 1800 * t, 1.5) },
  // 天雷：一声炸裂 + 长长的滚雷
  thunder () {
    let x = biquad(noise(0.08, 0.0005, 0.02), 'hp', 1200)
    x = add(x, biquad(noise(1.6, 0.01, 0.5), 'lp', t => 700 * Math.pow(0.3, t)), 0.02, 1.2)
    return add(x, osc(1.0, t => 60 * Math.pow(0.6, t), 'sine', 0.005, 0.3), 0.02, 0.7)
  },
  // 自己挨打：闷响
  hurt () {
    let x = osc(0.2, t => 220 * Math.pow(0.55, t), 'tri', 0.002, 0.06)
    return add(biquad(x, 'lp', 1400), biquad(noise(0.06, 0.001, 0.02), 'lp', 1500), 0, 0.6)
  },
  poof () { return biquad(noise(0.35, 0.01, 0.1), 'lp', t => 2000 * (1 - 0.7 * t)) },
  coin () { return add(ring(0.25, [[1318, 0.5], [2637, 0.15]], 0.08), ring(0.3, [[1975, 0.5], [3951, 0.12]], 0.1), 0.07) },
  // 胜：古筝上行
  win () {
    let x = buf(1.8)
    ;[294, 330, 392, 440, 587, 659, 784].forEach((f, i) => { x = add(x, pluck(1.2, f, 0.9), i * 0.11, 0.55) })
    return reverb(x, 0.7, 0.4)
  },
  // 败：下行小调
  lose () {
    let x = buf(1.6)
    ;[440, 392, 349, 294, 220].forEach((f, i) => { x = add(x, pluck(1.2, f, 0.6), i * 0.18, 0.55) })
    return reverb(biquad(x, 'lp', 2200), 0.6, 0.4)
  }
}

// ---------- 第二批（2026-12）：每个都用自己的固定种子，不打乱上面已有音效 / 音乐的随机序列 ----------
function seeded (seed, fn) { const keep = SEED; SEED = seed; try { return fn() } finally { SEED = keep } }
// 循环：超出一圈长度的尾音折回开头，接缝 20ms 交叉淡化
function loopify (x, N) {
  if (x.length > N) {
    const y = new Float32Array(N)
    y.set(x.subarray(0, N))
    for (let i = N; i < x.length; i++) y[i - N] += x[i]
    x = y
  }
  const xf = sec(0.02)
  for (let i = 0; i < xf; i++) { const k = i / xf; x[x.length - xf + i] = x[x.length - xf + i] * (1 - k) + x[i] * k }
  return x
}
const SFX2 = {
  // 变体：最常听到的几声各多一两个版本（音高、滤波、长短不同），轮着放不腻
  punch_2: () => seeded(11, () => add(osc(0.13, t => 165 * Math.pow(0.42, t), 'sine', 0.001, 0.045), biquad(noise(0.05, 0.001, 0.011), 'lp', 2000), 0, 0.85)),
  punch_3: () => seeded(12, () => add(osc(0.15, t => 125 * Math.pow(0.38, t), 'sine', 0.001, 0.055), biquad(noise(0.06, 0.001, 0.014), 'lp', 2900), 0, 0.75)),
  slice_2: () => seeded(13, () => {
    let x = biquad(noise(0.08, 0.001, 0.02), 'hp', 2800)
    x = add(x, ring(0.32, [[1950, 0.35], [2810, 0.25], [3900, 0.16], [5300, 0.09]], 0.075), 0)
    return add(x, osc(0.1, t => 175 * Math.pow(0.5, t), 'sine', 0.001, 0.03), 0, 0.6)
  }),
  slice_3: () => seeded(14, () => {
    let x = biquad(noise(0.09, 0.001, 0.022), 'hp', 2200)
    x = add(x, ring(0.38, [[1700, 0.35], [2450, 0.25], [3500, 0.18], [4800, 0.1]], 0.085), 0)
    return add(x, osc(0.1, t => 150 * Math.pow(0.5, t), 'sine', 0.001, 0.03), 0, 0.6)
  }),
  hurt_2: () => seeded(15, () => add(biquad(osc(0.18, t => 200 * Math.pow(0.5, t), 'tri', 0.002, 0.055), 'lp', 1300), biquad(noise(0.06, 0.001, 0.02), 'lp', 1700), 0, 0.6)),
  hurt_3: () => seeded(16, () => add(biquad(osc(0.16, t => 250 * Math.pow(0.6, t), 'tri', 0.002, 0.05), 'lp', 1500), biquad(noise(0.05, 0.001, 0.018), 'lp', 1300), 0, 0.6)),
  whoosh_2: () => seeded(17, () => biquad(noise(0.15, 0.02, 0.045), 'bp', t => 900 + 1800 * Math.sin(Math.PI * t), 1.3)),
  swing_2: () => seeded(18, () => add(biquad(noise(0.19, 0.015, 0.055), 'bp', t => 1400 + 3800 * Math.sin(Math.PI * t), 1.7), ring(0.2, [[3400, 0.08], [5100, 0.05]], 0.05), 0.04)),
  // 暴击：叠在命中声上的一声清亮金属「叮」+ 高频脆响
  crit: () => seeded(21, () => add(ring(0.35, [[2900, 0.5], [4350, 0.3], [6100, 0.15]], 0.11), biquad(noise(0.03, 0.0005, 0.008), 'hp', 5000), 0, 0.6)),
  // 重击：第 6 连、被重击时叠一记很低的闷鼓
  thump: () => seeded(22, () => add(osc(0.4, t => 72 * Math.pow(0.48, t), 'sine', 0.001, 0.13), biquad(noise(0.08, 0.001, 0.025), 'lp', 320), 0, 0.8)),
  // 击杀慢动作：先吸一口气（低频噪声往上扫），再一声沉闷的「轰」带长尾
  kill: () => seeded(23, () => {
    let x = biquad(noise(0.28, 0.25, 0.05), 'lp', t => 200 + 1100 * t)
    x = add(x, osc(0.9, t => 62 * Math.pow(0.55, t), 'sine', 0.002, 0.3), 0.26, 1)
    x = add(x, biquad(noise(0.5, 0.002, 0.16), 'lp', 700), 0.26, 0.7)
    return reverb(x, 0.6, 0.5)
  }),
  // ---- 洞府界面音（2026-12）----
  // 点按钮 / 切页签：一声轻的木鱼「嗒」
  ui_tap: () => seeded(61, () => add(osc(0.07, t => 1250 * Math.pow(0.8, t), 'sine', 0.0008, 0.018), biquad(noise(0.02, 0.0005, 0.004), 'bp', 2400, 2), 0, 0.35)),
  // 领到灵石 / 收获：几颗玉石叮当落下 + 一声铜钱
  gain: () => seeded(62, () => {
    let x = buf(0.8)
    ;[2093, 2637, 2349, 3136].forEach((f, i) => { x = add(x, ring(0.3, [[f, 0.5], [f * 2.4, 0.12]], 0.07), i * 0.06 + (i % 2) * 0.012, 0.6) })
    return reverb(add(x, ring(0.4, [[1318, 0.4], [1975, 0.25]], 0.12), 0.26, 0.6), 0.4, 0.25)
  }),
  // 突破 / 升境界：五声音阶上行的钟声 + 一声低沉的铜锣慢慢涨起来 + 高处一层亮闪闪
  levelup: () => seeded(63, () => {
    let x = buf(2.4)
    ;[392, 440, 523, 587, 659, 784, 880, 1046].forEach((f, i) => { x = add(x, ring(1.0, [[f, 0.45], [f * 2.01, 0.12], [f * 3.02, 0.05]], 0.35), i * 0.09, 0.5) })
    x = add(x, ring(2.2, [[110, 0.6, 1.5], [165, 0.35], [247, 0.25, 0.8], [331, 0.12, 0.6]], 0.7), 0.7, 0.8)
    for (let i = 0; i < 10; i++) x = add(x, osc(0.25, 3000 + ((i * 611) % 2400), 'sine', 0.005, 0.07), 0.8 + i * 0.07, 0.12)
    return reverb(x, 0.6, 0.5)
  }),
  // 换形象：选一项时一声轻的「唰」闪光
  look_pick: () => seeded(64, () => add(biquad(noise(0.3, 0.03, 0.08), 'bp', t => 2500 + 3000 * t, 2), ring(0.3, [[2794, 0.2], [3520, 0.12]], 0.08), 0.05, 0.6)),
  // 换形象确认：一串闪亮的和弦
  look_save: () => seeded(65, () => {
    let x = buf(1.0)
    ;[1046, 1318, 1568, 2093].forEach((f, i) => { x = add(x, ring(0.7, [[f, 0.4], [f * 2, 0.1]], 0.22), i * 0.045, 0.55) })
    return reverb(add(x, biquad(noise(0.4, 0.02, 0.12), 'hp', 6000), 0, 0.15), 0.5, 0.3)
  }),
  // 打坐时睁眼：一声很轻的低磬 + 一口气
  eyes: () => seeded(66, () => reverb(add(ring(1.1, [[523, 0.35, 1.2], [1318, 0.12], [1975, 0.05, 0.6]], 0.4), biquad(noise(0.5, 0.15, 0.15), 'bp', 900, 1.2), 0, 0.12), 0.6, 0.4)),
  // 灵光点升起：极轻的一点闪
  mote: () => seeded(67, () => add(osc(0.3, t => 3800 * (1 + 0.25 * t), 'sine', 0.01, 0.08), osc(0.3, t => 5200 * (1 + 0.2 * t), 'sine', 0.02, 0.06), 0.03, 0.4)),
  // 冻住：冰裂的咔嚓 + 一串往上走的冰晶音
  freeze: () => seeded(24, () => {
    let x = biquad(noise(0.12, 0.0005, 0.03), 'hp', 3000)
    for (let i = 0; i < 4; i++) x = add(x, biquad(noise(0.02, 0.0005, 0.005), 'hp', 2500), 0.02 + i * 0.03, 0.8)
    for (let i = 0; i < 5; i++) x = add(x, ring(0.3, [[2200 + i * 380, 0.25], [3500 + i * 520, 0.12]], 0.07), 0.05 + i * 0.035)
    return reverb(x, 0.4, 0.2)
  })
}

// 洞府环境声（循环 24 秒）：白天 = 风 + 潺潺流水 + 鸟鸣；夜里 = 虫鸣 + 低低的水声 + 微风
function ambience (night) {
  return seeded(night ? 31 : 32, () => {
    const dur = 24
    const N = sec(dur)
    let x = buf(dur)
    // 风：先关掉（听着像底噪，不好听）。噪声照样生成一次，保持随机序列不变，水声 / 鸟鸣 / 虫鸣还是原来那样
    biquad(noise(dur, 0.5, 1e9), 'lp', night ? 300 : 420)
    // 流水也关掉（同样是持续的噪声，听着像沙沙底噪）。噪声照样生成，保持后面的随机序列
    let water = biquad(noise(dur, 0.5, 1e9), 'bp', t => 1400 + 600 * Math.sin(2 * Math.PI * t * 37), 1.4)
    for (let i = 0; i < N; i++) { if (i % 300 === 0) rnd() }
    water = null
    // 洞里滴水：纯音的「叮咚」，音高快速往上滑，稀疏地落；不用噪声
    const drops = []
    const nd = night ? 9 : 12
    for (let k = 0; k < nd; k++) drops.push([(k + 0.2 + 0.6 * Math.abs(rnd())) * (dur - 1) / nd, 700 + Math.abs(rnd()) * 700])
    let dx = buf(dur)
    for (const [at, f0] of drops) {
      dx = add(dx, osc(0.16, t => f0 * (1 + 1.4 * Math.min(1, t / 0.035)), 'sine', 0.002, 0.07), at, 0.5)
      // 偶尔紧跟一滴小的
      if (f0 > 1100) dx = add(dx, osc(0.12, t => f0 * 1.3 * (1 + 1.2 * Math.min(1, t / 0.03)), 'sine', 0.002, 0.05), at + 0.23, 0.25)
    }
    x = add(x, reverb(dx, 0.5, 0.45), 0, night ? 0.45 : 0.55)
    if (!night) {
      // 鸟鸣：几声短促的上下滑音，随机时间
      for (let k = 0; k < 14; k++) {
        const at = Math.abs(rnd()) * (dur - 1)
        const f0 = 2600 + Math.abs(rnd()) * 1600
        const n = 2 + Math.floor(Math.abs(rnd()) * 3)
        for (let j = 0; j < n; j++) x = add(x, osc(0.09, t => f0 * (1 + 0.35 * Math.sin(Math.PI * t)) * (1 + 0.06 * Math.sin(2 * Math.PI * 40 * t)), 'sine', 0.005, 0.03), at + j * 0.11, 0.22)
      }
    } else {
      // 虫鸣：4.6kHz 的短脉冲串，一串一串地叫
      for (let k = 0; k < 34; k++) {
        const at = Math.abs(rnd()) * (dur - 1)
        const f = 4300 + Math.abs(rnd()) * 700
        for (let j = 0; j < 6; j++) x = add(x, osc(0.035, f, 'sine', 0.003, 0.012), at + j * 0.05, 0.12)
      }
    }
    return master(loopify(x, N), 0.6)
  })
}

// 笛子：正弦 + 少量二次谐波 + 颤音 + 气声
function flute (dur, f, gain) {
  let x = osc(dur, t => f * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t * dur) * Math.min(1, t * 4)), 'sine', 0.04, dur * 0.8)
  x = add(x, osc(dur, f * 2, 'sine', 0.05, dur * 0.5), 0, 0.18)
  x = add(x, biquad(noise(dur, 0.03, dur * 0.4), 'bp', f * 2, 3), 0, 0.12)
  for (let i = 0; i < x.length; i++) x[i] *= gain || 1
  return x
}
// 秘境各章战斗曲：灵谷 = G 宫五声，竹笛领奏 + 手鼓 + 古筝；寒潭 = D 小调，冷的长音垫底 + 钟一样的拨弦 + 稀疏太鼓
const NOTE2 = { G2: 98.0, D3: 146.83, E3: 164.81, G3: 196.0, A3: 220.0, B3: 246.94, D4: 293.66, E4: 329.63, G4: 392.0, A4: 440.0, B4: 493.88, D5: 587.33, E5: 659.25, F4: 349.23, C4: 261.63, C5: 523.25, F5: 698.46, A2: 110.0, D2: 73.42, F2: 87.31, C3: 130.81 }
function chapterBgm (key) {
  return seeded(key === 'hantan' ? 41 : 42, () => {
    const hantan = key === 'hantan'
    const bpm = hantan ? 84 : 100
    const beat = 60 / bpm
    const bars = 8
    const dur = bars * 4 * beat
    const N = sec(dur)
    let x = buf(dur)
    if (!hantan) {
      // 手鼓：咚 - 哒哒 - 咚 - 哒
      const pat = [1, 0, 2, 2, 1, 0, 2, 0]
      for (let b = 0; b < bars; b++) pat.forEach((h, i) => { if (h) x = add(x, h === 1 ? taiko(0.3, 120, 0.8) : taiko(0.15, 220, 0.35), (b * 4 + i / 2) * beat, h === 1 ? 0.7 : 0.5) })
      // 古筝分解和弦
      const arps = [['G3', 'D4', 'G4', 'B4'], ['E3', 'B3', 'E4', 'G4'], ['A3', 'E4', 'A4', 'D5'], ['D3', 'A3', 'D4', 'E4']]
      for (let b = 0; b < bars; b++) { const a = arps[b % 4]; for (let i = 0; i < 8; i++) x = add(x, pluck(beat * 1.4, NOTE2[a[i % 4]], 0.8), (b * 4 + i / 2) * beat, 0.26) }
      // 低音
      const bass = ['G2', 'G2', 'A2', 'D3']
      for (let b = 0; b < bars; b++) for (let q = 0; q < 4; q += 2) x = add(x, biquad(pluck(beat * 2, NOTE2[bass[b % 4]], 0.6), 'lp', 800), (b * 4 + q) * beat, 0.45)
      // 竹笛旋律（每两小节一句，第 4 句回到主音好接回开头）
      const mel = [
        [['D5', 1], ['E5', 0.5], ['D5', 0.5], ['B4', 1], ['A4', 1], ['G4', 2], ['A4', 1], ['B4', 1]],
        [['D5', 1.5], ['B4', 0.5], ['A4', 1], ['G4', 1], ['E4', 2], ['D4', 2]],
        [['E4', 1], ['G4', 1], ['A4', 1], ['B4', 1], ['D5', 1], ['E5', 1], ['D5', 2]],
        [['B4', 1], ['A4', 1], ['G4', 1], ['E4', 1], ['G4', 4]]
      ]
      let at = 0
      mel.forEach(ph => { let tt = at; ph.forEach(([n, l]) => { x = add(x, flute(l * beat * 0.95, NOTE2[n], 1), tt * beat, 0.3); tt += l }); at += 8 })
    } else {
      // 冷的长音：D + A + E（挂二），慢慢起伏
      let pad = buf(dur)
      for (let i = 0; i < N; i++) {
        const t = i / SR
        const sw = 0.6 + 0.4 * Math.sin(2 * Math.PI * t / (beat * 8))
        pad[i] = (Math.sin(2 * Math.PI * NOTE2.D3 * t) * 0.4 + Math.sin(2 * Math.PI * NOTE2.A3 * t) * 0.3 + Math.sin(2 * Math.PI * NOTE2.E4 * t * 1.002) * 0.2) * sw
      }
      x = add(x, biquad(pad, 'lp', 1200), 0, 0.22)
      // 风一样的高频气声
      x = add(x, biquad(noise(dur, 1, 1e9), 'bp', t => 2400 + 800 * Math.sin(2 * Math.PI * t * 3), 2), 0, 0.05)
      // 钟一样的拨弦（长混响），小调五声
      const bell = ['D4', 'F4', 'A4', 'C5', 'D5', 'C5', 'A4', 'F4']
      for (let b = 0; b < bars; b++) for (let i = 0; i < 4; i++) {
        const n = bell[(b * 3 + i * 2) % bell.length]
        x = add(x, ring(beat * 3, [[NOTE2[n], 0.5], [NOTE2[n] * 2.76, 0.12], [NOTE2[n] * 5.4, 0.05]], beat * 0.9), (b * 4 + i) * beat + (i % 2 ? beat * 0.5 : 0), 0.22)
      }
      // 稀疏太鼓
      for (let b = 0; b < bars; b++) { x = add(x, taiko(0.6, 80, 1), b * 4 * beat, 0.8); if (b % 2) x = add(x, taiko(0.4, 110, 0.6), (b * 4 + 2.5) * beat, 0.5) }
      // 低音拨弦
      const bass = ['D2', 'D2', 'F2', 'C3']
      for (let b = 0; b < bars; b++) x = add(x, biquad(pluck(beat * 4, NOTE2[bass[b % 4]], 0.5), 'lp', 600), b * 4 * beat, 0.5)
    }
    return master(reverb(loopify(x, N), hantan ? 0.6 : 0.35, 0).subarray(0, N), 0.8)
  })
}
// 首领二阶段：在首领曲上再叠一层（高音震音弦 + 十六分小鼓），长度和速度一样，可以无缝交叉淡化过去
function boss2 () {
  const base = bgm(true)
  return seeded(51, () => {
    const beat = 60 / 132
    const N = base.length
    let x = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const t = i / SR
      const bar = Math.floor(t / (beat * 4)) % 2
      const f = bar ? 587.33 : 523.25
      x[i] = Math.sin(2 * Math.PI * f * t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 12 * t)) * 0.12
    }
    for (let k = 0; k < Math.floor(N / sec(beat / 4)); k++) if (k % 4) x = add(x, taiko(0.1, 260, 0.3), k * beat / 4, 0.35)
    const out = new Float32Array(N)
    for (let i = 0; i < N; i++) out[i] = base[i] + x[i]
    return master(loopify(out, N), 0.82)
  })
}

// ---------- 背景音乐 ----------
// D 小调五声（D F G A C）：太鼓 + 低音持续 + 古筝固定音型 + 颤音弦乐垫底，越到 boss 越密越快
const NOTE = { D2: 73.42, F2: 87.31, G2: 98.0, A2: 110.0, C3: 130.81, D3: 146.83, F3: 174.61, G3: 196.0, A3: 220.0, C4: 261.63, D4: 293.66, F4: 349.23, G4: 392.0, A4: 440.0, C5: 523.25, D5: 587.33 }
function bgm (boss) {
  const bpm = boss ? 132 : 108
  const beat = 60 / bpm
  const bars = 8
  const dur = bars * 4 * beat
  let x = buf(dur)
  // 弦乐垫底：低音 D + A 五度，慢速颤音（boss 加半音摩擦 Eb）
  let pad = buf(dur)
  for (let i = 0; i < pad.length; i++) {
    const t = i / SR
    const trem = 0.75 + 0.25 * Math.sin(2 * Math.PI * (boss ? 7 : 5) * t)
    let v = Math.sin(2 * Math.PI * NOTE.D2 * t) * 0.5 + Math.sin(2 * Math.PI * NOTE.A2 * t) * 0.3
    v += ((t * NOTE.D3) % 1 * 2 - 1) * 0.12
    if (boss) v += Math.sin(2 * Math.PI * 155.56 * t) * 0.12 * (Math.floor(t / (beat * 4)) % 2)
    pad[i] = v * trem
  }
  x = add(x, biquad(pad, 'lp', boss ? 900 : 650), 0, 0.22)
  // 太鼓：一小节的节奏型（16 分音符位置，1 = 重鼓，2 = 轻鼓）
  const pat = boss
    ? [1, 0, 2, 0, 1, 0, 2, 2, 1, 0, 2, 0, 1, 2, 1, 2]
    : [1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 1, 0, 2, 0, 0, 2]
  for (let b = 0; b < bars; b++) {
    pat.forEach((h, i) => {
      if (!h) return
      const at = (b * 4 + i / 4) * beat
      x = add(x, h === 1 ? taiko(0.45, 95, 1) : taiko(0.25, 150, 0.45), at, h === 1 ? 0.85 : 0.6)
    })
    // 每两小节最后一拍一记大鼓滚奏
    if (b % 2 === 1) for (let k = 0; k < 3; k++) x = add(x, taiko(0.3, 120, 0.6), (b * 4 + 3 + k / 3) * beat, 0.5)
  }
  // 古筝固定音型（八分音符），每两小节换一组
  const riffs = boss
    ? [['D4', 'F4', 'A4', 'D5', 'C5', 'A4', 'G4', 'F4'], ['D4', 'G4', 'A4', 'C5', 'D5', 'C5', 'A4', 'G4']]
    : [['D4', 'A3', 'C4', 'D4', 'F4', 'D4', 'C4', 'A3'], ['G3', 'A3', 'C4', 'D4', 'C4', 'A3', 'G3', 'F3']]
  for (let b = 0; b < bars; b++) {
    const r = riffs[Math.floor(b / 2) % 2]
    for (let i = 0; i < 8; i++) {
      // 每小节最后两个八分音符留白，给鼓点让路
      if (!boss && i >= 6 && b % 2 === 0) continue
      x = add(x, pluck(beat * 1.6, NOTE[r[i]], 0.85), (b * 4 + i / 2) * beat, 0.34)
    }
  }
  // 低音拨弦：每拍一下（boss 每半拍）
  const bass = ['D2', 'D2', 'A2', 'C3', 'D2', 'F2', 'G2', 'A2']
  for (let b = 0; b < bars; b++) {
    const step = boss ? 0.5 : 1
    for (let q = 0; q < 4; q += step) x = add(x, biquad(pluck(beat, NOTE[bass[b]], 0.6), 'lp', 900), (b * 4 + q) * beat, 0.5)
  }
  // 循环：超出一圈长度的尾音（拨弦余音、鼓的尾巴）折回到开头，接缝处就不会断
  const N = sec(dur)
  if (x.length > N) {
    const y = new Float32Array(N)
    y.set(x.subarray(0, N))
    for (let i = N; i < x.length; i++) y[i - N] += x[i]
    x = y
  }
  // 循环接缝：最后 20ms 和开头交叉淡化
  const xf = sec(0.02)
  for (let i = 0; i < xf; i++) {
    const k = i / xf
    x[x.length - xf + i] = x[x.length - xf + i] * (1 - k) + x[i] * k
  }
  return master(reverb(x, 0.35, 0).subarray(0, x.length), 0.8)
}

function main () {
  const out = process.argv[2] || path.join(__dirname, '..', '.tmp', 'xiu-audio')
  fs.mkdirSync(out, { recursive: true })
  // --new：只生成第二批（变体 / 叠层 / 环境声 / 章节曲 / 首领二阶段），不动已有的
  if (process.argv.includes('--new')) {
    for (const k of Object.keys(SFX2)) fs.writeFileSync(path.join(out, k + '.wav'), wav(master(SFX2[k](), 0.9)))
    fs.writeFileSync(path.join(out, 'amb_day.wav'), wav(ambience(false)))
    fs.writeFileSync(path.join(out, 'amb_night.wav'), wav(ambience(true)))
    fs.writeFileSync(path.join(out, 'bgm_lingu.wav'), wav(chapterBgm('lingu')))
    fs.writeFileSync(path.join(out, 'bgm_hantan.wav'), wav(chapterBgm('hantan')))
    fs.writeFileSync(path.join(out, 'bgm_boss2.wav'), wav(boss2()))
    console.log('第二批：', Object.keys(SFX2).length, '个音效 + 2 段环境声 + 3 首曲子 →', out)
    return
  }
  for (const k of Object.keys(SFX)) {
    fs.writeFileSync(path.join(out, k + '.wav'), wav(master(SFX[k](), 0.9)))
  }
  fs.writeFileSync(path.join(out, 'bgm_battle.wav'), wav(bgm(false)))
  fs.writeFileSync(path.join(out, 'bgm_boss.wav'), wav(bgm(true)))
  console.log('生成', Object.keys(SFX).length, '个音效 + 2 首背景音乐 →', out)
}

main()
