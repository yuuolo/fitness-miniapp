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
  for (const k of Object.keys(SFX)) {
    fs.writeFileSync(path.join(out, k + '.wav'), wav(master(SFX[k](), 0.9)))
  }
  fs.writeFileSync(path.join(out, 'bgm_battle.wav'), wav(bgm(false)))
  fs.writeFileSync(path.join(out, 'bgm_boss.wav'), wav(bgm(true)))
  console.log('生成', Object.keys(SFX).length, '个音效 + 2 首背景音乐 →', out)
}

main()
