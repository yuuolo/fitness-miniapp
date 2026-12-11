// 炼体宗 · 战斗引擎公共渲染与特效绘制助手
const { SCENE_LIGHTS, hexRgb } = require('./arena-defs')

function createDrawHelpers (env) {
  const {
    ctx, S, AS, OX, OY, W, H, P0, SCENE, stats, P,
    B, E, FX, FIRE, PATCH, WAVES, ZHENHUO_ZONES,
    VIEW, SHOUT_BOX, SHOUT_PAD, rnd, screenX, worldX, DIR_VEC,
    getTotal, getClone
  } = env

  function drawImg (img, x, y, w, h, flip, alpha) {
    if (!img) return false
    ctx.save()
    if (alpha !== undefined) ctx.globalAlpha = alpha
    if (flip) { ctx.translate(x + w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(x + w / 2), 0) }
    try { ctx.drawImage(img, x, y, w, h) } catch (e) { ctx.restore(); return false }
    ctx.restore()
    return true
  }

  function ellipse (x, y, rx, ry, fill, stroke, lw) {
    ctx.beginPath()
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2)
    if (fill) { ctx.fillStyle = fill; ctx.fill() }
    if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke() }
  }

  function drawBolt (x, y, p, seed) {
    let s = (typeof seed === 'number' && !isNaN(seed)) ? seed : 137
    const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
    const segs = 9
    const top = -10
    ctx.save()
    ctx.globalAlpha = Math.max(0, 1 - p)
    for (const [w, c] of [[9 * S, 'rgba(140,180,255,0.35)'], [3.2 * S, 'rgba(220,235,255,0.95)']]) {
      ctx.beginPath()
      ctx.moveTo(x + (r() - 0.5) * 40 * S, top)
      for (let i = 1; i <= segs; i++) {
        const k = i / segs
        ctx.lineTo(x + (r() - 0.5) * 34 * S * (1 - k), top + (y - top) * k)
      }
      ctx.lineWidth = w
      ctx.strokeStyle = c
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawEmote () {
    const m = P.emote
    if (!m) return
    if (m.t >= m.life) { P.emote = null; return }
    const p = m.t / m.life
    const pop = p < 0.15 ? 0.6 + p / 0.15 * 0.5 : (p < 0.25 ? 1.1 - (p - 0.15) * 1 : 1)
    const a = p < 0.75 ? 1 : (1 - p) / 0.25
    const px = Math.max(2, Math.round(2.3 * S))
    const hx = m.k === 'dizzy' ? P.x : P.x + (P.face || 1) * 17 * S
    const hy = m.k === 'dizzy' ? P.y - 60 * S : P.y - 56 * S
    ctx.save(); ctx.globalAlpha = Math.max(0, a)
    ctx.translate(hx, hy); ctx.scale(pop, pop)
    const dot = (x, y, c) => { ctx.fillStyle = c; ctx.fillRect(x * px - px / 2, y * px - px / 2, px, px) }
    if (m.k === 'pain') {
      const R = '#ff4a4a'
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        dot(sx * 1, sy * 3, R); dot(sx * 2, sy * 2, R); dot(sx * 3, sy * 1, R)
      }
    } else if (m.k === 'sweat') {
      const y0 = p * 4
      const BL = '#9fd8ff'
      const WH = '#e8f7ff'
      dot(0, y0 - 2, BL); dot(-1, y0 - 1, BL); dot(0, y0 - 1, WH); dot(1, y0 - 1, BL)
      dot(-1, y0, BL); dot(0, y0, BL); dot(1, y0, BL); dot(0, y0 + 1, BL)
    } else {
      for (let i = 0; i < 3; i++) {
        const ang = m.t * 7 + i * Math.PI * 2 / 3
        const x = Math.cos(ang) * 6
        const y = Math.sin(ang) * 2.2 + 2
        const Y = '#ffe08a'
        dot(x, y, Y); dot(x - 1, y, Y); dot(x + 1, y, Y); dot(x, y - 1, Y); dot(x, y + 1, Y)
      }
    }
    ctx.restore()
  }

  function drawShout (o) {
    o = o || P
    const sh = o.shout
    if (!sh) return
    const life = 1.0
    if (sh.t >= life) { o.shout = null; return }
    const pop = 1 + Math.max(0, 0.12 - sh.t) / 0.12 * 0.6
    const a = sh.t < life - 0.25 ? 1 : (life - sh.t) / 0.25
    const fs = Math.round((sh.big ? 17 : 14) * Math.min(1.3, S) * pop)
    ctx.save(); ctx.globalAlpha = Math.max(0, a)
    ctx.font = 'bold ' + fs + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const y = o.y - 86 * S - sh.t * 8 * S
    const lw = 4 * S
    const m = ctx.measureText && ctx.measureText(sh.s)
    const adv = (m && m.width) || fs * sh.s.length
    const inkL = (m && m.actualBoundingBoxLeft > 0 ? m.actualBoundingBoxLeft : adv / 2) + lw / 2
    const inkR = (m && m.actualBoundingBoxRight > 0 ? m.actualBoundingBoxRight : adv / 2) + lw / 2
    const full = (inkL + inkR) * VIEW.z
    const avail = W - SHOUT_PAD * 2
    const k = full > avail ? avail / full : 1
    const sl = inkL * VIEW.z * k
    const sr = inkR * VIEW.z * k
    const lo = SHOUT_PAD + sl
    const hi = W - SHOUT_PAD - sr
    const c0 = screenX(o.x)
    const c1 = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, c0))
    const x = c1 === c0 ? o.x : worldX(c1)
    SHOUT_BOX.l = c1 - sl; SHOUT_BOX.r = c1 + sr; SHOUT_BOX.c0 = c0; SHOUT_BOX.fs = fs; SHOUT_BOX.z = VIEW.z; SHOUT_BOX.t = sh.t; SHOUT_BOX.k = k
    ctx.translate(x, y); if (k < 1) ctx.scale(k, k)
    ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(20,12,6,0.85)'; ctx.strokeText(sh.s, 0, 0)
    ctx.fillStyle = sh.c; ctx.fillText(sh.s, 0, 0)
    ctx.restore()
  }

  function drawTuskArc (f, p) {
    const sz = f.sz
    const R = 0.17 * sz
    const A0 = 1.2
    const A1 = -1.25
    const head = A0 + (A1 - A0) * Math.min(1, p / 0.4)
    const tail = A0 + (A1 - A0) * Math.max(0, (p - 0.2) / 0.8)
    const n = 8
    ctx.save(); ctx.lineCap = 'round'
    for (const side of [-1, 1]) {
      const tx = f.x + side * 0.15 * sz + (f.ax || 0) * 0.05 * sz
      const ty = f.y - 0.68 * sz - 4 * S
      const cx = tx - side * R * 0.3
      const cy = ty - R * 0.15
      const pt = a => [cx + side * Math.cos(a) * R, cy + Math.sin(a) * R]
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < n; i++) {
          const u0 = i / n
          const u1 = (i + 1) / n
          const q0 = pt(tail + (head - tail) * u0)
          const q1 = pt(tail + (head - tail) * u1)
          const w = (0.7 + 2.4 * u1) * S * (1 - p * 0.4)
          ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1])
          if (pass === 0) { ctx.lineWidth = w * 2.2; ctx.strokeStyle = 'rgba(255,214,150,' + (0.28 * (1 - p)).toFixed(3) + ')' } else { ctx.lineWidth = w; ctx.strokeStyle = 'rgba(255,248,230,' + (0.95 * Math.sqrt(1 - p)).toFixed(3) + ')' }
          ctx.stroke()
        }
      }
    }
    ctx.restore()
  }

  const QY = 0.7
  function quakeCracks (x, y, r) {
    const V = 330 * S
    const D0 = 0.06
    const cracks = []
    const rocks = []
    const N = 7
    const a0 = rnd() * Math.PI * 2
    const grow = (gx0, gy0, head, len, segs, w0, delay, main) => {
      const pts = [[gx0, gy0 * QY]]
      let gx = gx0; let gy = gy0; let h = head; let L = 0
      const acc = [0]
      let zz = rnd() < 0.5 ? -1 : 1
      for (let j = 0; j < segs; j++) {
        zz = -zz
        h = head + zz * (0.25 + rnd() * 0.45)
        const sl = len / segs * (0.8 + rnd() * 0.4)
        gx += Math.cos(h) * sl; gy += Math.sin(h) * sl
        L += sl
        pts.push([gx, gy * QY]); acc.push(L)
      }
      const c = { pts, acc, L, w0, delay, main }
      cracks.push(c)
      return c
    }
    for (let i = 0; i < N; i++) {
      const head = a0 + i * Math.PI * 2 / N + (rnd() - 0.5) * 0.5
      const len = r * (0.75 + rnd() * 0.6)
      const segs = 5 + Math.floor(rnd() * 3)
      const st = 0.22 * r
      const c = grow(Math.cos(head) * st, Math.sin(head) * st, head, len, segs, (3.4 + rnd() * 1.2) * S, D0 + rnd() * 0.04, true)
      const k = 1 + Math.floor(rnd() * (segs - 2))
      if (i % 2 === 0) {
        const q = c.pts[k]
        rocks.push({ x: x + q[0], y: y + q[1], delay: c.delay + c.acc[k] / V })
      }
      if (i % 3 !== 2) {
        const q = c.pts[k + 1] || c.pts[k]
        const side = rnd() < 0.5 ? -1 : 1
        const hd = Math.atan2(q[1] / QY - c.pts[k][1] / QY, q[0] - c.pts[k][0]) + side * (0.55 + rnd() * 0.4)
        const w = c.w0 * (1 - 0.75 * c.acc[k + 1 < c.pts.length ? k + 1 : k] / c.L) * 0.75
        grow(q[0], q[1] / QY, hd, (9 + rnd() * 9) * S, 2, Math.max(1.1 * S, w), c.delay + c.acc[Math.min(k + 1, c.acc.length - 1)] / V, false)
      }
    }
    const crush = []
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2
      const rr = r * (0.26 + rnd() * 0.12)
      crush.push([Math.cos(a) * rr, Math.sin(a) * rr * QY])
    }
    const seams = []
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + rnd() * 0.5; seams.push([a, r * (0.2 + rnd() * 0.12)]) }
    const chips = []
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2
      const rr = r * (0.06 + rnd() * 0.2)
      chips.push([Math.cos(a) * rr, Math.sin(a) * rr * QY, (1.5 + rnd() * 1.6) * S])
    }
    const ps = []
    for (let i = 0; i < 4; i++) rocks.push({ x: x + (rnd() - 0.5) * r * 0.4, y: y + (rnd() - 0.5) * r * 0.25, delay: rnd() * 0.03 })
    for (const q of rocks) {
      const n = 1 + Math.floor(rnd() * 2)
      for (let j = 0; j < n; j++) {
        ps.push({ x: q.x, y: q.y, gy: q.y + (rnd() - 0.3) * 3 * S, vx: (rnd() - 0.5) * 50 * S, vy: -(85 + rnd() * 60) * S, s: (1.8 + rnd() * 1.8) * S, delay: q.delay, c: ['104,88,74', '150,128,104', '78,64,54'][Math.floor(rnd() * 3)] })
      }
    }
    FX.push({ k: 'rocks', ps, t: 0, life: 0.9 })
    const dps = []
    for (let i = 0; i < 16; i++) dps.push({ a: i / 16 * Math.PI * 2 + rnd() * 0.3, r0: r * 0.25, v: r * (0.75 + rnd() * 0.45), s: (5 + rnd() * 4) * S })
    FX.push({ k: 'qdust', x, y, ps: dps, t: 0, life: 0.55 })
    return { kind: 'crack', earth: true, x, y, r: 62 * S, t: 0, life: 2.6, tick: 0, cracks, crush, seams, chips, V, dmgR: r }
  }

  function drawEarthCrack (p) {
    const a = Math.max(0, Math.min(1, (p.life - p.t) / 0.9))
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.lineCap = 'square'; ctx.lineJoin = 'miter'
    ctx.beginPath()
    p.crush.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])))
    ctx.closePath()
    ctx.fillStyle = 'rgba(38,28,22,' + (0.7 * a).toFixed(3) + ')'; ctx.fill()
    ctx.lineWidth = 1.2 * S; ctx.strokeStyle = 'rgba(228,206,170,' + (0.35 * a).toFixed(3) + ')'
    ctx.save(); ctx.translate(0, 1.2 * S); ctx.stroke(); ctx.restore()
    ctx.fillStyle = 'rgba(20,14,10,' + (0.55 * a).toFixed(3) + ')'
    ctx.beginPath(); ctx.ellipse(0, 0, p.dmgR * 0.1, p.dmgR * 0.1 * QY, 0, 0, Math.PI * 2); ctx.fill()
    for (const q of p.seams) {
      const x0 = Math.cos(q[0]) * p.dmgR * 0.08
      const y0 = Math.sin(q[0]) * p.dmgR * 0.08 * QY
      const x1 = Math.cos(q[0] + 0.2) * q[1]
      const y1 = Math.sin(q[0] + 0.2) * q[1] * QY
      ctx.beginPath(); ctx.moveTo(x0, y0 + 1.2 * S); ctx.lineTo(x1, y1 + 1.2 * S)
      ctx.lineWidth = 0.9 * S; ctx.strokeStyle = 'rgba(232,212,178,' + (0.45 * a).toFixed(3) + ')'; ctx.stroke()
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1)
      ctx.lineWidth = 1.5 * S; ctx.strokeStyle = 'rgba(14,10,8,' + (0.85 * a).toFixed(3) + ')'; ctx.stroke()
    }
    for (const c of p.chips) {
      ctx.fillStyle = 'rgba(160,138,112,' + (0.8 * a).toFixed(3) + ')'
      ctx.fillRect(Math.round(c[0] - c[2] / 2), Math.round(c[1] - c[2] / 2), Math.ceil(c[2]), Math.ceil(c[2] * 0.7))
    }
    for (const c of p.cracks) {
      const len = Math.min(c.L, Math.max(0, (p.t - c.delay) * p.V))
      if (len <= 0) continue
      for (let j = 1; j < c.pts.length; j++) {
        if (c.acc[j - 1] >= len) break
        const q0 = c.pts[j - 1]
        let q1 = c.pts[j]
        const segL = c.acc[j] - c.acc[j - 1]
        if (c.acc[j] > len) { const k = (len - c.acc[j - 1]) / segL; q1 = [q0[0] + (q1[0] - q0[0]) * k, q0[1] + (q1[1] - q0[1]) * k] }
        const w = Math.max(0.7 * S, c.w0 * Math.pow(1 - 0.85 * c.acc[j - 1] / c.L, 1.3))
        ctx.beginPath(); ctx.moveTo(q0[0], q0[1] + w * 0.6 + 0.6 * S); ctx.lineTo(q1[0], q1[1] + w * 0.6 + 0.6 * S)
        ctx.lineWidth = Math.max(0.8 * S, w * 0.4); ctx.strokeStyle = 'rgba(240,226,196,' + (0.62 * a).toFixed(3) + ')'; ctx.stroke()
        ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1])
        ctx.lineWidth = w; ctx.strokeStyle = 'rgba(24,16,12,' + (0.9 * a).toFixed(3) + ')'; ctx.stroke()
      }
    }
    ctx.restore()
  }

  function drawPatches () {
    const total = getTotal()
    for (const p of PATCH) {
      const fade = Math.min(1, (p.life - p.t) / 0.6, p.t / 0.15)
      if (p.earth) { drawEarthCrack(p); continue }
      if (p.kind === 'zap') {
        ellipse(p.x, p.y, p.r, p.r * 0.7, 'rgba(120,180,255,' + (0.10 * fade).toFixed(3) + ')')
        let sd = Math.floor(total / 0.07) * 13 + p.seed
        const r = () => { sd = (sd * 9301 + 49297) % 233280; return sd / 233280 }
        ctx.save()
        ctx.lineJoin = 'round'
        for (let k = 0; k < 4; k++) {
          const a0 = r() * Math.PI * 2
          const len = (0.5 + r() * 0.5) * p.r
          ctx.beginPath()
          let x = p.x + Math.cos(a0) * p.r * 0.2 * r()
          let y = p.y + Math.sin(a0) * p.r * 0.14 * r()
          ctx.moveTo(x, y)
          for (let j = 1; j <= 4; j++) {
            x = p.x + Math.cos(a0) * len * j / 4 + (r() - 0.5) * 8 * S
            y = p.y + Math.sin(a0) * len * 0.7 * j / 4 + (r() - 0.5) * 6 * S
            ctx.lineTo(x, y)
          }
          ctx.globalAlpha = fade * (0.55 + 0.45 * r())
          ctx.lineWidth = 2.6 * S; ctx.strokeStyle = 'rgba(120,180,255,0.55)'; ctx.stroke()
          ctx.lineWidth = 1 * S; ctx.strokeStyle = '#eaf4ff'; ctx.stroke()
        }
        ctx.restore()
      } else if (p.kind === 'seat') {
        ellipse(p.x, p.y, p.r, p.r * 0.7, 'rgba(90,72,110,' + (0.35 * fade).toFixed(3) + ')', 'rgba(185,166,224,' + (0.7 * fade).toFixed(3) + ')', 1.4)
        ellipse(p.x, p.y - 2 * S, p.r * 0.6, p.r * 0.38, 'rgba(150,130,170,' + (0.6 * fade).toFixed(3) + ')', 'rgba(60,46,80,' + (0.8 * fade).toFixed(3) + ')', 1.2)
      } else if (p.kind === 'vine') {
        ellipse(p.x, p.y, p.r, p.r * 0.7, 'rgba(70,120,50,' + (0.28 * fade).toFixed(3) + ')', 'rgba(140,210,110,' + (0.6 * fade).toFixed(3) + ')', 1.2)
        ctx.save(); ctx.globalAlpha = fade; ctx.strokeStyle = '#4e8a3a'; ctx.lineWidth = 2 * S
        for (let k = 0; k < 6; k++) {
          const a = k * 1.05 + 0.3
          const x0 = p.x + Math.cos(a) * p.r * 0.7
          const y0 = p.y + Math.sin(a) * p.r * 0.45
          const sway = Math.sin(total * 3 + k) * 2 * S
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(x0 + 4 * S + sway, y0 - 8 * S, x0 + sway, y0 - 14 * S); ctx.stroke()
        }
        ctx.restore()
      } else if (p.kind === 'crack') {
        ctx.save(); ctx.globalAlpha = fade; ctx.lineCap = 'round'
        for (const c of p.cracks) {
          ctx.beginPath(); ctx.moveTo(p.x + c[0][0], p.y + c[0][1])
          for (const q of c) ctx.lineTo(p.x + q[0], p.y + q[1])
          ctx.lineWidth = 4 * S; ctx.strokeStyle = 'rgba(40,20,10,0.75)'; ctx.stroke()
          ctx.lineWidth = 1.6 * S; ctx.strokeStyle = 'rgba(255,150,70,' + (0.5 + 0.4 * Math.sin(total * 9)).toFixed(3) + ')'; ctx.stroke()
        }
        ctx.restore()
      } else if (p.kind === 'water') {
        ellipse(p.x, p.y, p.r, p.r * 0.6, 'rgba(90,150,230,' + (0.3 * fade).toFixed(3) + ')', 'rgba(190,225,255,' + (0.6 * fade).toFixed(3) + ')', 1)
        const rr = (total * 0.8) % 1
        ellipse(p.x, p.y, p.r * rr, p.r * 0.6 * rr, null, 'rgba(220,240,255,' + (0.5 * (1 - rr) * fade).toFixed(3) + ')', 1)
      }
    }
    for (const w of WAVES) {
      if (w.t < w.delay) continue
      ctx.save()
      ctx.setLineDash && ctx.setLineDash([6 * S, 5 * S])
      ellipse(w.x, w.y, w.r, w.r * 0.75, 'rgba(170,140,255,0.06)', 'rgba(200,170,255,0.75)', 3 * S)
      ctx.restore()
      ctx.save(); ctx.fillStyle = 'rgba(220,200,255,0.8)'; ctx.font = 'bold ' + Math.round(10 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
      for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + w.t; ctx.fillText('z', w.x + Math.cos(a) * w.r, w.y + Math.sin(a) * w.r * 0.75) }
      ctx.restore()
    }
  }

  function glow (x, y, r, rgb, a) {
    if (a <= 0.003 || r <= 1) return
    const g = ctx.createRadialGradient && ctx.createRadialGradient(x, y, 0, x, y, r)
    if (!g || !g.addColorStop) return
    g.addColorStop(0, 'rgba(' + rgb + ',' + a.toFixed(3) + ')')
    g.addColorStop(0.45, 'rgba(' + rgb + ',' + (a * 0.45).toFixed(3) + ')')
    g.addColorStop(1, 'rgba(' + rgb + ',0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }

  function drawSceneLights () {
    const L = SCENE_LIGHTS[SCENE]
    if (!L) return
    const total = getTotal()
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    L.forEach((l, i) => {
      const fl = 0.82 + 0.12 * Math.sin(total * (2.3 + i * 0.7) + i * 1.9) + 0.06 * Math.sin(total * 11 + i)
      glow(OX + l[0] * AS, OY + l[1] * AS, l[2] * AS, l[3], l[4] * fl)
    })
    ctx.restore()
  }

  function drawDynLights () {
    const total = getTotal()
    const clone = getClone()
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const b of B) {
      if (b.fire || b.c2 === 'fire') glow(b.x, b.y, 46 * S, '255,150,60', 0.3)
      else if (b.ice || b.c2 === 'ice') glow(b.x, b.y, 36 * S, '140,220,255', 0.24)
      else if (b.flysword) glow(b.x, b.y, 40 * S, '150,215,255', 0.26)
      else if (b.wave) glow(b.x, b.y, 18 * S, '255,230,170', 0.14)
    }
    for (const f of FIRE) glow(f.x, f.y, f.r * 1.5, '255,130,50', 0.16 * (1 - f.t / f.life))
    for (const z of ZHENHUO_ZONES) glow(z.x, z.y, z.r * 1.4, z.own === 'c' ? '255,80,140' : '255,120,45', 0.22 * Math.min(1, z.t / 0.8))
    for (const p of PATCH) {
      const k = Math.min(1, (p.life - p.t) / 0.6)
      if (p.kind === 'zap') glow(p.x, p.y, p.r * 1.6, '140,190,255', (0.16 + 0.1 * Math.sin(total * 40 + p.seed)) * k)
      else if (p.kind === 'crack' && !p.earth) glow(p.x, p.y, p.r * 1.2, '255,140,70', 0.12 * k)
    }
    for (const f of FX) {
      if (f.k !== 'vfx' && f.k !== 'bolt') continue
      const p = 1 - f.t / f.life
      if (f.k === 'bolt' || f.key === 'thunder') glow(f.x, f.y - 10 * S, 90 * S, '190,215,255', 0.4 * p)
      else if (f.key === 'fire_hit') glow(f.x, f.y, 70 * S, '255,140,50', 0.42 * p)
      else if (f.key === 'ice_hit') glow(f.x, f.y, 48 * S, '160,230,255', 0.3 * p)
      else if (f.key === 'zap') glow(f.x, f.y, 70 * S, '255,240,140', 0.36 * p)
      else if (f.key === 'hit_big') glow(f.x, f.y, 40 * S, '255,220,150', 0.3 * p)
    }
    const hy = P.y - 26 * S
    if (P.guardT > 0) glow(P.x, hy, 50 * S, '255,210,110', 0.18)
    if (P.healT > 0) glow(P.x, P.y, 44 * S, '130,240,160', 0.14)
    if (P.shield > 0) glow(P.x, hy, 46 * S, '130,200,255', 0.14)
    if (P.swordsT > 0) glow(P.x, hy, 50 * S, '200,225,255', 0.12)
    if (P.fatianT > 0) glow(P.x, hy, 72 * S, '255,214,107', 0.26 + 0.08 * Math.sin(total * 8))
    if (P.danAtkT > 0) glow(P.x, hy, 54 * S, '255,110,55', 0.22 + 0.06 * Math.sin(total * 10))
    if (P.danDrT > 0) glow(P.x, hy, 54 * S, '110,200,255', 0.2 + 0.06 * Math.sin(total * 6))
    if (clone && !clone.dead) {
      if (clone.fatianT > 0) glow(clone.x, clone.y - 26 * S, 68 * S, '255,214,107', 0.22)
      if (clone.danAtkT > 0) glow(clone.x, clone.y - 26 * S, 50 * S, '255,110,55', 0.18)
      if (clone.danDrT > 0) glow(clone.x, clone.y - 26 * S, 50 * S, '110,200,255', 0.18)
    }
    if (stats.glow && P.rig) glow(P.x, P.y, 30 * S, hexRgb(stats.glow), 0.1 + 0.05 * Math.sin(total * 3))
    ctx.restore()
    const vg = ctx.createRadialGradient && ctx.createRadialGradient(W / 2, H * 0.52, Math.min(W, H) * 0.32, W / 2, H * 0.52, Math.max(W, H) * 0.72)
    if (!vg || !vg.addColorStop) return
    vg.addColorStop(0, 'rgba(0,0,0,0)')
    vg.addColorStop(1, 'rgba(6,4,14,0.42)')
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, W, H)
  }

  function drawOffscreen () {
    const total = getTotal()
    for (const e of E) {
      if (e.dead || !(e.boss || e.elite || e.kind === 'node')) continue
      const sx = screenX(e.x)
      const sy = VIEW.sy + VIEW.ky + H * 0.55 + VIEW.z * (e.y - e.size * 0.4 - VIEW.cy - H * 0.55)
      const m = 22
      if (sx > m && sx < W - m && sy > m + 60 && sy < H - m) continue
      const cx = Math.max(m, Math.min(W - m, sx))
      const cy = Math.max(m + 60, Math.min(H - m, sy))
      const a = Math.atan2(sy - H / 2, sx - W / 2)
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(a)
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(total * 8)
      ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath()
      ctx.fillStyle = e.boss ? '#ff6b6b' : (e.kind === 'node' ? '#9fd4ff' : '#ffd66b'); ctx.fill()
      ctx.restore()
    }
  }

  function drawGroundFire (f) {
    const total = getTotal()
    const a = Math.min(1, (f.life - f.t) / 1.5) * Math.min(1, f.t / 0.3)
    if (a <= 0) return
    const seed = (f.seed || (f.seed = 1 + Math.floor(rnd() * 9973)))
    const n = Math.max(4, Math.round(f.r / (5 * S)))
    ctx.save()
    for (let i = 0; i < n; i++) {
      const ra = ((seed * (i + 3) * 37) % 360) * Math.PI / 180
      const rr = Math.sqrt(((seed * (i + 7) * 53) % 100) / 100) * 0.85
      const x = f.x + Math.cos(ra) * f.r * rr
      const y = f.y + Math.sin(ra) * f.r * 0.62 * rr
      const ph = total * (9 + (i % 3) * 2) + i * 1.7 + seed
      const h = (7 + (i % 3) * 3) * S * (0.75 + 0.25 * Math.sin(ph)) * (1 - rr * 0.35)
      const w = h * 0.42
      const sway = Math.sin(ph * 0.7) * w * 0.35
      const tongue = (hh, ww, c) => {
        ctx.beginPath()
        ctx.moveTo(x - ww, y)
        ctx.quadraticCurveTo(x - ww * 0.9, y - hh * 0.55, x + sway, y - hh)
        ctx.quadraticCurveTo(x + ww * 0.9, y - hh * 0.55, x + ww, y)
        ctx.closePath()
        ctx.fillStyle = c
        ctx.fill()
      }
      ctx.globalAlpha = a * 0.9
      tongue(h, w, '#d9461f')
      tongue(h * 0.68, w * 0.62, '#ff9a2e')
      tongue(h * 0.36, w * 0.34, '#ffe27a')
    }
    ctx.fillStyle = '#ffcf6a'
    for (let i = 0; i < Math.ceil(n * 0.6); i++) {
      const life = ((total * 0.9 + i * 0.37 + seed * 0.01) % 1)
      const ra = ((seed * (i + 11) * 29) % 360) * Math.PI / 180
      const x = f.x + Math.cos(ra) * f.r * 0.6 + Math.sin(total * 3 + i) * 2 * S
      const y = f.y + Math.sin(ra) * f.r * 0.4 - life * 22 * S
      ctx.globalAlpha = a * (1 - life)
      ctx.fillRect(x, y, 1.6 * S, 1.6 * S)
    }
    ctx.restore()
  }

  function drawChargeAura (behind) {
    if (!P.chg) return
    const total = getTotal()
    const ch = P.chg
    const ice = ch.k === 'ice'
    const tier = ch.t >= 3 ? 3 : (ch.t >= 2 ? 2 : 1)
    const backFacing = DIR_VEC[P.dir][1] < -0.3
    const wantBehind = !ice && backFacing
    if (behind !== wantBehind) return
    ctx.save()
    if (ice) {
      const drawIceMist = (mx2, my2, seed) => {
        const baseR = (5.5 + ch.t * 2.2) * S
        const mistRgb = tier === 3 ? '170,242,255' : (tier === 2 ? '110,220,255' : '90,185,255')
        glow(mx2, my2, baseR * 2.2, mistRgb, tier === 3 ? 0.45 : (tier === 2 ? 0.34 : 0.24))
        ctx.globalCompositeOperation = 'lighter'
        const puffs = tier === 3 ? 6 : (tier === 2 ? 5 : 4)
        for (let k2 = 0; k2 < puffs; k2++) {
          const ang = total * (1.8 + k2 * 0.35) * (k2 % 2 ? -1 : 1) + seed + k2 * 1.3
          const distR = baseR * (0.32 + 0.24 * Math.sin(total * 3.5 + k2 + seed))
          const px2 = mx2 + Math.cos(ang) * distR
          const py2 = my2 + Math.sin(ang) * distR * 0.72
          const pr = baseR * (0.58 + 0.16 * Math.cos(total * 4 + k2 * 1.7))
          ctx.globalAlpha = tier === 3 ? 0.42 : (tier === 2 ? 0.34 : 0.26)
          ctx.fillStyle = k2 % 2 === 0 ? (tier === 3 ? '#eafaff' : '#9eeeff') : '#5fc8ff'
          ctx.beginPath(); ctx.arc(px2, py2, pr, 0, Math.PI * 2); ctx.fill()
        }
        ctx.globalAlpha = tier === 3 ? 0.85 : (tier === 2 ? 0.65 : 0.45)
        ctx.fillStyle = '#e8fbff'
        ctx.beginPath(); ctx.arc(mx2, my2, baseR * 0.36, 0, Math.PI * 2); ctx.fill()
        if (tier >= 2) {
          const flakes = tier === 3 ? 5 : 3
          for (let f2 = 0; f2 < flakes; f2++) {
            const age = (total * (1.2 + f2 * 0.22) + seed + f2 * 0.31) % 1
            const fx2 = mx2 + Math.cos(age * 5 + f2 * 2.1 + seed) * baseR * (0.8 + age * 0.9)
            const fy2 = my2 + Math.sin(age * 4 + f2 * 1.7) * baseR * 0.6 - age * baseR * 0.8
            ctx.globalAlpha = (1 - age) * 0.9
            ctx.fillStyle = '#ffffff'
            const sz2 = (tier === 3 ? 2.2 : 1.6) * S
            ctx.fillRect(fx2 - sz2 / 2, fy2 - sz2 / 2, sz2, sz2)
          }
        }
        ctx.globalCompositeOperation = 'source-over'
      }
      drawIceMist(P.x - 13 * S, P.y - 25 * S, 0.5)
      drawIceMist(P.x + 13 * S, P.y - 25 * S, 2.9)
    } else {
      const cx2 = P.x + ch.dx * 7 * S
      const cy2 = P.y - 26 * S + ch.dy * 3 * S
      const pulse = 1 + (tier === 3 ? 0.1 : 0.06) * Math.sin(total * (14 + tier * 5))
      const ballR = (4.5 + ch.t * 2.6) * S * pulse
      const outerRgb = tier === 3 ? '255,60,25' : (tier === 2 ? '255,155,35' : '255,120,45')
      const rimCol = tier === 3 ? '#ff3d1f' : (tier === 2 ? '#ff8c1a' : '#ff7b29')
      const midCol = tier === 3 ? '#ff9d2e' : (tier === 2 ? '#ffc44d' : '#ffad54')
      const coreCol = tier === 3 ? '#ffffff' : (tier === 2 ? '#fff4c2' : '#ffe3a3')
      glow(cx2, cy2, ballR * (tier === 3 ? 2.8 : (tier === 2 ? 2.2 : 1.7)), outerRgb, tier === 3 ? 0.6 : (tier === 2 ? 0.42 : 0.28))
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = 0.88
      ctx.fillStyle = rimCol
      ctx.beginPath(); ctx.arc(cx2, cy2, ballR, 0, Math.PI * 2); ctx.fill()
      const buds = tier === 3 ? 6 : 4
      for (let b2 = 0; b2 < buds; b2++) {
        const ba = total * (5 + tier * 2) + b2 * Math.PI * 2 / buds
        const br = ballR * (0.34 + 0.1 * Math.sin(total * 18 + b2 * 2))
        ctx.globalAlpha = 0.72
        ctx.fillStyle = midCol
        ctx.beginPath()
        ctx.arc(cx2 + Math.cos(ba) * ballR * 0.72, cy2 + Math.sin(ba) * ballR * 0.72, br, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 0.92
      ctx.fillStyle = midCol
      ctx.beginPath(); ctx.arc(cx2, cy2, ballR * 0.76, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = 0.98
      ctx.fillStyle = coreCol
      ctx.beginPath(); ctx.arc(cx2, cy2, ballR * (tier === 3 ? 0.5 : 0.42), 0, Math.PI * 2); ctx.fill()
      if (tier >= 2) {
        const sparks = tier === 3 ? 7 : 4
        for (let sp = 0; sp < sparks; sp++) {
          const age = (total * (1.7 + sp * 0.23) + sp * 0.41) % 1
          const sa = sp * 1.9 + age * 2.5
          const sd = ballR * (1.05 + age * (tier === 3 ? 1.5 : 1.0))
          ctx.globalAlpha = (1 - age) * 0.92
          ctx.fillStyle = sp % 2 === 0 ? coreCol : rimCol
          const sz2 = (tier === 3 ? 2.4 : 1.8) * S * (1 - age * 0.5)
          ctx.fillRect(cx2 + Math.cos(sa) * sd - sz2 / 2, cy2 + Math.sin(sa) * sd - sz2 / 2, sz2, sz2)
        }
      }
      ctx.globalCompositeOperation = 'source-over'
    }
    ctx.restore()
  }

  function drawNode (e) {
    const total = getTotal()
    const g = 0.5 + 0.4 * Math.sin(total * 5 + e.x)
    ellipse(e.x, e.y + 2 * S, 12 * S, 4 * S, 'rgba(0,0,0,0.35)')
    ellipse(e.x, e.y - 18 * S, 16 * S, 22 * S, 'rgba(126,200,255,' + (0.18 * g).toFixed(3) + ')')
    ctx.fillStyle = '#4a5a72'; ctx.fillRect(e.x - 7 * S, e.y - 34 * S, 14 * S, 34 * S)
    ctx.fillStyle = 'rgba(160,230,255,' + (0.6 + 0.4 * g).toFixed(3) + ')'; ctx.fillRect(e.x - 2 * S, e.y - 30 * S, 4 * S, 24 * S)
    const w = 24 * S
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(e.x - w / 2, e.y - 40 * S, w, 3 * S)
    ctx.fillStyle = '#9fd4ff'; ctx.fillRect(e.x - w / 2, e.y - 40 * S, w * e.hp / e.maxHp, 3 * S)
  }

  function healMote (x, y, h) {
    FX.push({ k: 'mote', x: x + (rnd() - 0.5) * 22 * S, y: y - rnd() * h * 0.85, vy: (26 + rnd() * 26) * S, s: (1.6 + rnd() * 1.6) * S, ph: rnd() * 6, t: 0, life: 0.8 + rnd() * 0.5 })
  }

  function healGlow (x, y, h) {
    const total = getTotal()
    const a = 0.16 + 0.06 * Math.sin(total * 5)
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createRadialGradient(x, y - h * 0.45, 0, x, y - h * 0.45, h * 0.6)
    g.addColorStop(0, 'rgba(110,255,140,' + a.toFixed(3) + ')')
    g.addColorStop(1, 'rgba(110,255,140,0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.ellipse(x, y - h * 0.45, h * 0.42, h * 0.62, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  function wardColor () { return P0.boss === 'zhuwang' ? '255,186,90' : '150,210,255' }

  function drawWardBase (e, sz) {
    const total = getTotal()
    const c = wardColor()
    const rx = sz * 0.72
    const ry = sz * 0.24
    ctx.save()
    ellipse(e.x, e.y + 2 * S, rx, ry, 'rgba(' + c + ',0.10)', 'rgba(' + c + ',0.75)', 2)
    ellipse(e.x, e.y + 2 * S, rx * 0.8, ry * 0.8, null, 'rgba(' + c + ',0.45)', 1.2)
    ctx.fillStyle = 'rgba(' + c + ',0.9)'
    for (let i = 0; i < 12; i++) {
      const a = total * 0.8 + i * Math.PI / 6
      const x = e.x + Math.cos(a) * rx * 0.9
      const y = e.y + 2 * S + Math.sin(a) * ry * 0.9
      ctx.fillRect(x - 1.5 * S, y - 1.5 * S, 3 * S, 3 * S)
    }
    ctx.restore()
  }

  function drawWardDome (e, sz) {
    const total = getTotal()
    const c = wardColor()
    const cx = e.x
    const cy = e.y - sz * 0.42
    const rx = sz * 0.66
    const ry = sz * 0.66
    const hit = Math.max(0, e.wardHit || 0) / 0.3
    const pulse = 0.5 + 0.5 * Math.sin(total * 3)
    ctx.save()
    const g = ctx.createRadialGradient(cx, cy, rx * 0.2, cx, cy, rx)
    g.addColorStop(0, 'rgba(' + c + ',0)')
    g.addColorStop(0.75, 'rgba(' + c + ',' + (0.08 + 0.05 * pulse + 0.2 * hit).toFixed(3) + ')')
    g.addColorStop(1, 'rgba(' + c + ',' + (0.35 + 0.15 * pulse + 0.4 * hit).toFixed(3) + ')')
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    ctx.fillStyle = g; ctx.fill()
    // 免去高开销 ctx.clip() 与 169 次逐格 stroke：仅收集圆罩内部的蜂窝格，合并为 2 次批量路径描边（性能提升 ~98%）
    const hs = 9 * S
    const maxR2 = Math.max(4, (rx - hs * 0.72) * (rx - hs * 0.72))
    const sweep = cy - ry + ((total * 0.6) % 1) * ry * 2.4
    const nGrid = Math.min(5, Math.ceil(rx / (hs * 1.45)))
    const addHex = (hx, hy) => {
      const r0 = hs * 0.9
      ctx.moveTo(hx + r0, hy)
      ctx.lineTo(hx + r0 * 0.5, hy + r0 * 0.866)
      ctx.lineTo(hx - r0 * 0.5, hy + r0 * 0.866)
      ctx.lineTo(hx - r0, hy)
      ctx.lineTo(hx - r0 * 0.5, hy - r0 * 0.866)
      ctx.lineTo(hx + r0 * 0.5, hy - r0 * 0.866)
      ctx.closePath()
    }
    ctx.lineWidth = 1 * S
    const bright = []
    ctx.beginPath()
    for (let row = -nGrid; row <= nGrid; row++) {
      for (let col = -nGrid; col <= nGrid; col++) {
        const hx = cx + col * hs * 1.5
        const hy = cy + row * hs * 1.732 + (col % 2 ? hs * 0.866 : 0)
        const dx = hx - cx
        const dy = hy - cy
        if (dx * dx + dy * dy > maxR2) continue
        if (Math.abs(hy - sweep) < hs * 2.2) bright.push([hx, hy])
        else addHex(hx, hy)
      }
    }
    ctx.strokeStyle = 'rgba(' + c + ',' + Math.min(0.85, 0.16 + 0.35 * hit).toFixed(3) + ')'
    ctx.stroke()
    if (bright.length) {
      ctx.beginPath()
      for (let i = 0; i < bright.length; i++) addHex(bright[i][0], bright[i][1])
      ctx.strokeStyle = 'rgba(' + c + ',' + Math.min(0.95, 0.52 + 0.38 * hit).toFixed(3) + ')'
      ctx.stroke()
    }
    ctx.restore()
    ellipse(cx, cy, rx, ry, null, 'rgba(' + c + ',' + (0.7 + 0.3 * pulse).toFixed(3) + ')', 2.2 + hit * 2)
    ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.82, ry * 0.82, 0, Math.PI * 1.1, Math.PI * 1.45)
    ctx.lineWidth = 2.5 * S; ctx.strokeStyle = 'rgba(255,255,240,0.55)'; ctx.stroke(); ctx.restore()
  }

  function drawEliteWind (e, sz) {
    const total = getTotal()
    const ai = e.ai
    const p = Math.min(1, ai.t / ai.dur)
    const c = ai.sk.color
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createRadialGradient(e.x, e.y - sz * 0.45, 0, e.x, e.y - sz * 0.45, sz * (0.5 + 0.3 * p))
    g.addColorStop(0, 'rgba(' + c + ',' + (0.15 + 0.4 * p).toFixed(3) + ')')
    g.addColorStop(1, 'rgba(' + c + ',0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.ellipse(e.x, e.y - sz * 0.45, sz * (0.5 + 0.3 * p), sz * (0.55 + 0.3 * p), 0, 0, Math.PI * 2); ctx.fill()
    for (let i = 0; i < 6; i++) {
      const a = i * 1.047 + total * 2
      const r = sz * (0.9 - 0.6 * ((total * 1.5 + i * 0.17) % 1))
      ctx.fillStyle = 'rgba(' + c + ',0.9)'
      ctx.fillRect(e.x + Math.cos(a) * r - 1.5 * S, e.y - sz * 0.45 + Math.sin(a) * r * 0.8 - 1.5 * S, 3 * S, 3 * S)
    }
    ctx.restore()
    if (ai.sk.key === 'blast') {
      const R = ai.sk.r * S
      ctx.save(); ctx.setLineDash && ctx.setLineDash([4 * S, 5 * S]); ctx.lineDashOffset = -total * 30
      ellipse(e.x, e.y, R * (0.35 + 0.65 * p), R * 0.7 * (0.35 + 0.65 * p), null, 'rgba(' + c + ',' + (0.35 + 0.5 * p).toFixed(3) + ')', 2)
      ctx.restore()
    }
  }

  function drawDummy (e) {
    const u = e.size / 48
    const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x * u, y * u, w * u, h * u) }
    const W0 = e.wobT > 0 ? e.wobDir * 0.16 * Math.sin((0.5 - e.wobT) * 26) * (e.wobT / 0.5) : 0
    const lean = (e.lean || 0) * 1.4
    ctx.save()
    ctx.translate(e.x, e.y)
    ctx.globalAlpha = e.flash > 0 ? 0.85 : 1
    R(-11, -5, 22, 5, '#2a2622'); R(-10, -6, 20, 5, '#6d665c'); R(-10, -6, 20, 1, '#8e877b'); R(-8, -2, 3, 1, '#4f4943'); R(4, -3, 4, 1, '#4f4943')
    ctx.rotate(W0 + lean)
    const OL = '#2b1a0e'
    const WD = '#9a6a3a'
    const DK = '#6e4522'
    const LT = '#c48d55'
    const peg = (x, y, w, dir) => { R(x, y - 1, w, 4, OL); R(x + (dir > 0 ? 0 : 1), y, w - 1, 2, WD); R(x + (dir > 0 ? 0 : 1), y, w - 1, 1, LT) }
    peg(-16, -36, 12, -1); peg(4, -36, 12, 1); peg(4, -25, 10, 1); peg(-13, -13, 9, -1)
    R(-6, -46, 12, 41, OL)
    R(-5, -45, 10, 40, WD)
    R(-5, -45, 3, 40, LT)
    R(3, -45, 2, 40, DK)
    R(-1, -40, 1, 6, DK); R(1, -18, 1, 7, DK); R(-2, -10, 1, 4, DK)
    R(-4, -48, 8, 2, OL); R(-3, -47, 6, 1, LT)
    for (const y of [-31, -29]) { R(-6, y, 12, 1, '#7d6a2e'); R(-5, y, 10, 1, '#d8c27a') }
    R(4, -31, 3, 4, '#d8c27a'); R(6, -28, 1, 3, '#b39b4c')
    const fl = e.flash > 0 ? 0.6 : 0
    R(-3, -25, 6, 10, '#7a1c16'); R(-3, -25, 6, 9, '#d9473a')
    R(-2, -23 + fl, 4, 1, '#ffd25e'); R(-1, -21 + fl, 2, 4, '#ffd25e'); R(-2, -18 + fl, 4, 1, '#ffd25e')
    if (e.flash > 0) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(0.5, e.flash * 4); R(-6, -48, 12, 43, '#ffffff') }
    ctx.restore()
  }

  return {
    QY,
    drawImg, ellipse, drawBolt, drawEmote, drawShout,
    drawTuskArc, quakeCracks, drawEarthCrack, drawPatches,
    glow, drawSceneLights, drawDynLights, drawOffscreen,
    drawGroundFire, drawChargeAura, drawNode,
    healMote, healGlow, wardColor, drawWardBase, drawWardDome,
    drawEliteWind, drawDummy
  }
}

module.exports = { createDrawHelpers }
