// 以弹心为原点，向右飞，长度单位为碰撞半径。粒子沿尾迹循环，随战斗时间一起慢放。
const TAU = Math.PI * 2
const FRAMES = 24
const COLS = 6
const TILE_W = 120
const TILE_H = 64
const R = 16
const AX = 86
const AY = 32

function disc (ctx, x, y, r, fill) {
  ctx.fillStyle = fill
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill()
}

function glint (ctx, x, y, w, h) {
  ctx.beginPath()
  ctx.moveTo(x - w, y); ctx.lineTo(x - w * 0.2, y - h * 0.2); ctx.lineTo(x, y - h)
  ctx.lineTo(x + w * 0.2, y - h * 0.2); ctx.lineTo(x + w, y); ctx.lineTo(x + w * 0.2, y + h * 0.2)
  ctx.lineTo(x, y + h); ctx.lineTo(x - w * 0.2, y + h * 0.2); ctx.closePath(); ctx.fill()
}

// 精英五连妖弹：明亮的球核、两股汇到弹头的光丝，以及从尾部脱落的星屑。
function paintVolley (ctx, turn) {
  const a = turn * TAU
  const wave = Math.sin(a)
  const tail = ctx.createLinearGradient(-4.6, 0, 0.1, 0)
  tail.addColorStop(0, 'rgba(103,65,245,0)')
  tail.addColorStop(0.52, 'rgba(138,70,255,0.55)')
  tail.addColorStop(1, '#efadff')
  ctx.fillStyle = tail
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(0.2, side * 0.69)
    ctx.bezierCurveTo(-1.5, side * 1.05 + wave * 0.25, -2.5, -side * 0.35, -4.6, side * 0.3 + wave * 0.35)
    ctx.bezierCurveTo(-2.5, side * 0.3, -1.2, wave * 0.16, 0.2, -side * 0.25)
    ctx.closePath(); ctx.fill()
  }
  ctx.beginPath(); ctx.moveTo(-3.45, wave * 0.18)
  ctx.bezierCurveTo(-2.35, 0.52 - wave * 0.3, -1.46, -0.73, -0.12, -0.37)
  ctx.lineWidth = 0.075; ctx.strokeStyle = '#c0aeff'; ctx.stroke()
  for (let i = 0; i < 6; i++) {
    const p = (turn + i / 6) % 1
    ctx.globalAlpha = Math.sin(Math.PI * p)
    ctx.fillStyle = i % 2 ? '#fbd5ff' : '#ada7ff'
    glint(ctx, -0.65 - 3.65 * p, Math.sin(i * 2.4 + p * 4) * (0.35 + 0.75 * p), 0.3, 0.11)
  }
  ctx.globalAlpha = 1
  const halo = ctx.createRadialGradient(0, 0, 0.5, 0, 0, 1.65)
  halo.addColorStop(0, 'rgba(202,97,255,0.82)'); halo.addColorStop(1, 'rgba(110,51,255,0)')
  disc(ctx, 0, 0, 1.65, halo)
  const core = ctx.createRadialGradient(0.25, -0.25, 0, 0, 0, 0.93)
  core.addColorStop(0, '#fff7ff'); core.addColorStop(0.36, '#f8b9ff')
  core.addColorStop(0.68, '#ae4efb'); core.addColorStop(1, '#49208e')
  disc(ctx, 0, 0, 0.93, core)
  ctx.fillStyle = '#fff4ff'; glint(ctx, 0.28, -0.29, 0.27, 0.38)
  ctx.save(); ctx.rotate(-0.52)
  ctx.beginPath(); ctx.ellipse(0, 0, 1.23, 0.47, 0, a, a + Math.PI * 1.42)
  ctx.lineWidth = 0.1; ctx.strokeStyle = '#f1c4ff'; ctx.stroke()
  ctx.fillStyle = '#fff3ff'; glint(ctx, 1.23 * Math.cos(a), 0.47 * Math.sin(a), 0.24, 0.28)
  ctx.restore()
}

function mistPuff (ctx, x, y, r) {
  const g = ctx.createRadialGradient(x + r * 0.13, y - r * 0.18, 0, x, y, r)
  g.addColorStop(0, '#e9bafa'); g.addColorStop(0.33, '#b777e5')
  g.addColorStop(0.65, 'rgba(109,68,165,0.84)'); g.addColorStop(1, 'rgba(66,44,124,0)')
  disc(ctx, x, y, r, g)
}

// 瞌睡雾球：烟团越往后越散；弹心绕着一缕回旋的月白色雾丝。
function paintMist (ctx, turn) {
  const a = turn * TAU
  const drift = Math.sin(a)
  const veil = ctx.createLinearGradient(-4.4, 0, 0.2, 0)
  veil.addColorStop(0, 'rgba(126,111,218,0)'); veil.addColorStop(0.45, 'rgba(142,114,225,0.42)')
  veil.addColorStop(1, 'rgba(113,62,164,0.86)')
  ctx.fillStyle = veil
  ctx.beginPath(); ctx.moveTo(-4.5, -0.3 + drift * 0.35)
  ctx.bezierCurveTo(-3, -1.42, -2.25, 0.5 + drift * 0.6, -1.7, -0.58)
  ctx.bezierCurveTo(-1.12, -1.43, -0.45, -0.88, 0.15, -0.69)
  ctx.bezierCurveTo(0.88, 0.12, -0.46, 1.31, -1.6, 0.52)
  ctx.bezierCurveTo(-2.8, 0.02 + drift * 0.65, -3.2, -0.88, -4.5, -0.3 + drift * 0.35)
  ctx.fill()
  for (let i = 0; i < 5; i++) {
    const p = (turn + i / 5) % 1
    ctx.globalAlpha = 0.74 * Math.sin(Math.PI * p)
    mistPuff(ctx, -0.35 - 3.35 * p, Math.sin(p * TAU + i * 2.4) * p * 0.85, 0.6 + p * 0.48)
  }
  ctx.globalAlpha = 0.92
  for (let i = 0; i < 3; i++) {
    const angle = a + i * TAU / 3
    mistPuff(ctx, Math.cos(angle) * 0.45, Math.sin(angle) * 0.46, 1.06)
  }
  ctx.globalAlpha = 1
  ctx.save(); ctx.lineCap = 'round'
  ctx.beginPath(); ctx.moveTo(-3.72, 0.52 + 0.46 * drift)
  ctx.bezierCurveTo(-2.9, 0.98 + drift * 0.25, -2.48, -0.86, -1.62, -0.39)
  ctx.bezierCurveTo(-1.34, -0.21, -1.48, 0.07, -1.74, 0.02)
  ctx.strokeStyle = 'rgba(215,194,250,0.62)'; ctx.lineWidth = 0.065; ctx.stroke()
  ctx.rotate(a)
  ctx.beginPath(); ctx.moveTo(-1.03, -0.12)
  ctx.bezierCurveTo(-0.74, -0.98, 0.63, -0.89, 0.69, -0.11)
  ctx.bezierCurveTo(0.75, 0.48, -0.18, 0.62, -0.24, 0.2)
  ctx.lineWidth = 0.115; ctx.strokeStyle = '#f4d9ff'; ctx.stroke()
  ctx.beginPath(); ctx.moveTo(-0.94, 0.23); ctx.quadraticCurveTo(-0.48, 1.08, 0.51, 0.59)
  ctx.lineWidth = 0.06; ctx.strokeStyle = '#c9b7ff'; ctx.stroke()
  ctx.restore()
  ctx.fillStyle = '#e9dcff'
  for (let i = 0; i < 5; i++) {
    const p = (turn + i / 5) % 1
    ctx.globalAlpha = 0.85 * Math.sin(Math.PI * p)
    const y = Math.cos(i * 2.4 + p * 3) * (0.85 + p * 0.55)
    glint(ctx, 0.6 - 3.8 * p, y, i % 2 ? 0.12 : 0.19, i % 2 ? 0.15 : 0.24)
  }
  ctx.globalAlpha = 1
}

// 同屏十几枚弹共用序列帧；每种只建一张离屏图，遇到新的一帧才绘制它。
function createOrbRenderer (ctx, offscreen) {
  const sheets = {}
  return function drawOrb (b, time) {
    const mist = b.c === 'lazy'
    const paint = mist ? paintMist : paintVolley
    const dir = Math.atan2(b.vy, b.vx)
    const cycles = time * (mist ? 0.72 : 1.45) + dir / TAU
    const frame = Math.floor((cycles - Math.floor(cycles)) * FRAMES)
    const turn = frame / FRAMES
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(dir)
    if (sheets[b.c] === undefined) {
      const canvas = offscreen && offscreen(COLS * TILE_W, FRAMES / COLS * TILE_H)
      const layer = canvas && canvas.getContext('2d')
      sheets[b.c] = layer ? { canvas, layer, ready: new Uint8Array(FRAMES) } : null
    }
    const sheet = sheets[b.c]
    if (sheet) {
      const sx = frame % COLS * TILE_W
      const sy = Math.floor(frame / COLS) * TILE_H
      if (!sheet.ready[frame]) {
        sheet.layer.setTransform(R, 0, 0, R, sx + AX, sy + AY)
        paint(sheet.layer, turn)
        sheet.ready[frame] = 1
      }
      const k = b.r / R
      ctx.drawImage(sheet.canvas, sx, sy, TILE_W, TILE_H, -AX * k, -AY * k, TILE_W * k, TILE_H * k)
    } else {
      ctx.scale(b.r, b.r)
      paint(ctx, turn)
    }
    ctx.restore()
  }
}

module.exports = { createOrbRenderer }
