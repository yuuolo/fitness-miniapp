// 炼体者 · 战斗引擎（小程序版）
//
// 由 tools/build-engine-module.js 从 docs/rogue-game-m1.html 迁移而来。
// 业务逻辑与 H5 完全一致；差异只在宿主层（canvas 注入、无 DOM、无 WebAudio、触摸代替键盘）。
// **迁移之后以本文件为准**，不要再跑脚本覆盖。
//
// 调用：const engine = createEngine(host);  engine.start()
const SP = require('./sprites')
const { createCoop } = require('./coop')
const { toonOn, toonOff, ell0 } = SP
const { ell, poly, shadow, aura, crown, seeded, noiseDots, hero, fatBlob, slothWisp, cortisolBeast, plateauGolem, ailmentSprite, lactateSpider, glycationSlime, dehydraWraith, compensateScorpion, inflammationFlame, plateauVine, uricCrystal, lipidDrifter, foamCluster, kyphosisVulture, aptSerpent, fasciaWeb, insomniaBat, radicalSpark, appetiteWorm, anxietySwarm, burnoutColossus, metalGrad, metalDisc, weapon, miniFlame, vignette, scene, fxSlash, fxHit, fxBolt, fxRing, fxCrit, fxPoison, avatar, nameTag, clamp01 } = SP

module.exports = function createEngine (HOST) {
  if (!HOST || !HOST.canvas) throw new Error('createEngine 需要 HOST（含 canvas/ctx）')

'use strict'
/* ================= 基础 ================= */
/* ============ 1.6.9 战斗密度 / 掉落节奏 ============
   怪物量提高约 2~2.5 倍；装备/武器掉率压到很低，并给幸运与合作加成设硬顶。
   首领必掉武器、幽灵会员必掉装备作为保底，避免完全拿不到装备。
   合作局怪物必须同种子同顺序一次性生成，不做延迟/持续刷怪（双方帧率差会破坏归属仲裁）。 */
const MON_BASE = 5            // 普通层起始怪数
const MON_PER_FLOOR = 1.3     // 每层递增
const MON_CAP_LAYER = 22      // 普通层单次刷怪上限
const MON_CAP_TOTAL = 28      // 场上怪物硬上限（含分裂/群怪），防真机掉帧
const BOSS_ADDS = 6           // 首领层随行小怪
const DROP = {
  equip: 0.02, equipLuck: 0.12, equipCap: 0.06,       // 普通怪装备 2%，堆满幸运封顶 6%
  weapon: 0.015, weaponLuck: 0.08, weaponCap: 0.04,   // 普通怪武器 1.5%，封顶 4%
  bag: 0.012, bagLuck: 0.12, bagCap: 0.04, bossBag: 0.25,           // 健身包（幸运封顶 4%）
  bigBag: 0.004, bigBagLuck: 0.06, bigBagCap: 0.015, bossBigBag: 0.08,  // 大背包（幸运封顶 1.5%）
  coopPerPeer: 0.15, coopCap: 1.8                      // 合作每多 1 人 +15%，封顶 ×1.8
}
// 1.8.0：后台可调怪物参数（gameSnapshot.mon 下发；缺省全部走内置公式）
//   count 0 = 内置公式；mode 'all' 一次全出 | 'wave' 确定性逐批；aggro 'normal' | 'frenzy'
const MONCFG = { count: 0, mode: 'all', aggro: 'normal', bossScale: 1.5, dmgBase: 1, roomMax: 0 }
let M_DORMANT = []   // wave 模式：尚未登场的怪（mid 在 spawnWave 里一次性分配，合作归属仲裁不受影响）
let WAVE_CUR = 0
const isLight = HOST.query.get('theme') === 'light'
const cv = HOST.canvas
// —— ctx 调用守卫：真机上哪个 canvas 方法/属性赋值抛错，错误信息直接带方法名+参数摘要 ——
let CTX_ERR = ''
const CTX_ERR_FN = (k, args, e) => {
  try {
    const a = (args || []).map(v => {
      if (v && typeof v === 'object' && v.width !== undefined) return `[cv ${v.width}x${v.height}]`
      if (typeof v === 'number') return Math.round(v * 10) / 10
      return String(v).slice(0, 24)
    }).join(',')
    CTX_ERR = `ctx.${k}(${a}) ${e && e.message || e}`
  } catch (_) { CTX_ERR = `ctx.${k}(...) ${e}` }
  try { console.error('CTX-STACK', e && e.stack || String(e)) } catch (_) {}
  console.error('CTX-ERR', CTX_ERR)
}
const ctx = (function () {
  const raw = HOST.ctx
  const fmtA = args => (args || []).map(v => {
    if (v && typeof v === 'object' && v.width !== undefined) return `[cv ${v.width}x${v.height}]`
    if (typeof v === 'number') return Math.round(v * 10) / 10
    return String(v).slice(0, 30)
  }).join(',')
  try {
    const cache = {}
    return new Proxy(raw, {
      get (t, k) {
        const v = t[k]
        if (typeof v !== 'function') return v
        if (cache[k]) return cache[k]
        // 渐变创建器：返回包装过的渐变，addColorStop 抛错时带出创建参数+色标参数
        if (k === 'createRadialGradient' || k === 'createLinearGradient') {
          cache[k] = function () {
            const args = Array.prototype.slice.call(arguments)
            let g
            try { g = v.apply(t, args) } catch (e) { CTX_ERR_FN(k, args, e); throw e }
            try {
              // 防重复包装：同一渐变对象被包装两次会导致 addColorStop 无限递归（栈溢出）
              if (!g.__w) {
                g.__w = 1
                const orig = g.addColorStop.bind(g)
                g.addColorStop = function (off, col) {
                  try { return orig(off, col) }
                  catch (e) {
                    CTX_ERR = k + '(' + fmtA(args) + ').addColorStop(' + off + ', "' + String(col).slice(0, 46) + '") ' + ((e && e.message) || e)
                    console.error('GRAD-ERR', CTX_ERR)
                    throw e
                  }
                }
              }
            } catch (_) {}
            return g
          }
          return cache[k]
        }
        cache[k] = function () {
          try { return v.apply(t, arguments) }
          catch (e) { CTX_ERR_FN(k, Array.prototype.slice.call(arguments), e); throw e }
        }
        return cache[k]
      },
      set (t, k, v) {
        try { t[k] = v } catch (e) { CTX_ERR_FN(k, [v], e); throw e }
        return true
      }
    })
  } catch (e) { return raw }   // Proxy 不可用时退回裸 ctx（兼容性优先）
})()
const DPR = HOST.dpr
let W = 0, H = 0
function resize () { W = HOST.width; H = HOST.height; cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); if (typeof clampWorld === 'function') clampWorld() }
// —— 大地图：世界比屏幕大，镜头跟随玩家 ——
// 世界尺寸每层重设；camX/camY = 视口左上角的世界坐标，渲染时整体 translate(-camX,-camY)，
// 所有实体仍用世界坐标运算，逻辑零改动。
// ARENA = 可行走场地：合作局按「当前并肩人数」动态缩放，并把可行走范围从矩形改成
// 圆形（1~2 人）/ 椭圆（3~6 人）；单人局保持原来的矩形大地图，体验不变。
let WW = 0, WH = 0, camX = 0, camY = 0
let ARENA = { cx: 0, cy: 0, rx: 0, ry: 0, shape: 'rect', pn: 1 }
function initWorld () {
  // 1.8.6：合作局优先用「房主下发的并肩人数」，保证两端 WW/WH/场地形状完全一致。
  // 原先纯本地 coopCount()：某端 6s 内漏收一帧 st 就退化成 1 人 → 地图缩小 32%、
  // 形状从椭圆变圆，两端根本不是同一张地图。房主自己 hostPn=0，用活跃人数兜底。
  const pn = COOP.run
    ? Math.min(6, Math.max(1, COOP.hostPn > 0 ? COOP.hostPn : coopCount()))
    : 1
  const coop = COOP.run
  // 人数系数：1 人 0.68 → 6 人 1.0（以原先「最大地图」= 6 人满员为基准），人少地图自动变小
  const pK = coop ? 0.68 + 0.32 * (pn - 1) / 5 : 1
  const floorK = 1 + Math.min(0.08, floor * 0.004)   // 深层略大，最多 +8%
  WW = Math.max(Math.round(1400 * pK * floorK), Math.round(W * 1.16))
  WH = Math.max(Math.round(1150 * pK * floorK), Math.round(H * 1.16))
  const pad = 46
  ARENA = {
    cx: WW / 2, cy: WH / 2,
    rx: WW / 2 - pad, ry: WH / 2 - pad,
    shape: coop ? (pn <= 2 ? 'circle' : 'ellipse') : 'rect',
    pn
  }
  if (ARENA.shape === 'circle') ARENA.rx = ARENA.ry = Math.min(ARENA.rx, ARENA.ry)
}
function camUpdate (dt) {   // 平滑跟随 + 世界边界钳制
  if (!WW) return
  const tx = Math.max(0, Math.min(WW - W, P.x - W / 2))
  const ty = Math.max(0, Math.min(WH - H, P.y - H / 2 - 30))
  const k = Math.min(1, dt * 7)
  camX += (tx - camX) * k; camY += (ty - camY) * k
}
// 把实体拉回可行走场地：椭圆/圆形用径向投影（越界点沿中心方向收回到边界上），
// 每帧末统一调用一次，因此击退/跳跃/冲刺等所有位移都自动受场地形状约束。
function clampArena (o, pad) {
  if (!o || !WW || !WH || !isFinite(o.x) || !isFinite(o.y)) return
  const p = pad == null ? 20 : pad
  const top = p + 46                                   // 顶部 HUD 留白
  if (ARENA.shape === 'rect') {
    o.x = Math.max(p, Math.min(WW - p, o.x))
    o.y = Math.max(top, Math.min(WH - p, o.y))
    return
  }
  const rx = Math.max(30, ARENA.rx - p), ry = Math.max(30, ARENA.ry - p)
  const dx = o.x - ARENA.cx, dy = o.y - ARENA.cy
  const q = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)
  if (q > 1) {
    const k = 1 / Math.sqrt(q)
    o.x = ARENA.cx + dx * k; o.y = ARENA.cy + dy * k
  }
  o.y = Math.max(top, Math.min(WH - p, o.y))
}
function inArena (x, y, pad) {   // 生成点判定（怪物/障碍/传送门都落在场地内）
  if (ARENA.shape === 'rect') return x > 60 && x < WW - 60 && y > 90 && y < WH - 60
  const p = pad || 0
  const rx = Math.max(30, ARENA.rx - p), ry = Math.max(30, ARENA.ry - p)
  const dx = x - ARENA.cx, dy = y - ARENA.cy
  return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) < 0.92
}
// 场地视觉：椭圆外压暗（逆时针对冲路径挖洞，兼容性最好）+ 边缘金环 + 内圈刻度
function drawArena (ctx, t) {
  if (ARENA.shape === 'rect' || !ARENA.rx) return
  const { cx, cy, rx, ry } = ARENA
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, WW, WH)
  ctx.moveTo(cx + rx, cy)
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2, true)   // 逆时针内圈 → nonzero 挖洞
  ctx.fillStyle = isLight ? 'rgba(20,22,28,0.28)' : 'rgba(4,6,12,0.76)'
  ctx.fill()
  const pulse = 0.55 + 0.20 * Math.sin(t * 1.6)
  const g = ctx.createRadialGradient(cx, cy, Math.min(rx, ry) * 0.1, cx, cy, Math.max(rx, ry))
  g.addColorStop(0, 'rgba(232,184,64,0.06)'); g.addColorStop(1, 'rgba(232,184,64,0)')
  ctx.fillStyle = g
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill()
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(232,184,64,' + pulse.toFixed(3) + ')'
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke()
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.10)'
  ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.90, ry * 0.90, 0, 0, Math.PI * 2); ctx.stroke()
  ctx.setLineDash([6, 12]); ctx.strokeStyle = 'rgba(232,184,64,0.14)'
  ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.55, ry * 0.55, 0, 0, Math.PI * 2); ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
}
// 横竖屏切换 / 窗口变化：把实体钳回新世界范围（避免刷出界外）
function clampWorld () {
  try {
    const cl = o => clampArena(o, 20)
    cl(P)
    for (const m of M) cl(m)
    for (const a of AL) cl(a)
    for (const d of DR) clampArena(d, 16)
    if (portal) clampArena(portal, 60)
  } catch (e) { /* P 尚未初始化（首次 resize）时跳过 */ }
}
let rnd = Math.random, dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
// 可复现随机数（mulberry32）：给调试/回放用，地图布局、怪物序列、掉落权重都由它驱动。
function mulberry32 (a) {
  a = a >>> 0
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function setSeed (n) { rnd = mulberry32(n) }

/* ================= 1.9.8 俯视地板 =================
   旧背景是「上 60% 墙 + 下 40% 地」的侧视构图，直接拉伸铺满 1400×1150 的俯视世界：
   画面大半是暗墙，暗褐配色还把暖色怪物吃掉。改成俯视健身房地胶：中明度冷/中性底色衬暖色角色，
   80px 方砖 + 接缝 + 稀疏贴花（杠铃片 / 镁粉 / 跑道线），只画视口内的砖（每帧约 80 块）。 */
const FLOOR_TH = {
  stone:     { a: '#5C6679', b: '#566073', seam: 'rgba(24,28,36,0.35)', lane: 'rgba(240,200,90,0.55)', deco: 'rgba(235,240,248,0.16)', wall: '#2E3442', wallHi: '#7A8498' },
  metabolic: { a: '#4C7470', b: '#476E6A', seam: 'rgba(18,34,34,0.35)', lane: 'rgba(250,170,90,0.6)', deco: 'rgba(230,250,245,0.15)', wall: '#21393A', wallHi: '#6E9C96' },
  recovery:  { a: '#8C7458', b: '#866E53', seam: 'rgba(52,36,22,0.35)', lane: 'rgba(255,240,210,0.35)', deco: 'rgba(255,240,215,0.16)', wall: '#4A3A2A', wallHi: '#B39A78' },
  stress:    { a: '#4A4566', b: '#454060', seam: 'rgba(20,16,34,0.4)', lane: 'rgba(190,140,250,0.55)', deco: 'rgba(220,210,255,0.14)', wall: '#221E34', wallHi: '#7A70A8' },
  ember:     { a: '#5A5756', b: '#545150', seam: 'rgba(24,20,18,0.4)', lane: 'rgba(250,140,70,0.65)', deco: 'rgba(255,220,200,0.14)', wall: '#2C2624', wallHi: '#A0705C' },   // 力量区：暖灰地胶 + 橙线（不再和暖色怪撞色）
  grove:     { a: '#557A4C', b: '#507447', seam: 'rgba(20,36,18,0.32)', lane: 'rgba(250,250,240,0.55)', deco: 'rgba(240,255,230,0.14)', wall: '#26391F', wallHi: '#86AA70' }
}
const TILE = 80
function tileHash (i, j) {   // 整数哈希（Math.imul 混合，避免同列贴花成串）
  let h = Math.imul(i + 0x9E37, 0x85EBCA6B) ^ Math.imul(j + 0x7F4A, 0xC2B2AE35) ^ Math.imul(floor + 0x1B87, 0x27D4EB2F)
  h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D); h = Math.imul(h ^ (h >>> 12), 0x297A2D39); h ^= h >>> 15
  return (h >>> 0) / 4294967296
}
function drawFloor (ctx, t, kind) {
  const th = FLOOR_TH[kind] || FLOOR_TH.stone
  const x0 = Math.max(0, Math.floor(camX / TILE)), x1 = Math.min(Math.ceil(WW / TILE), Math.ceil((camX + W) / TILE) + 1)
  const y0 = Math.max(0, Math.floor(camY / TILE)), y1 = Math.min(Math.ceil(WH / TILE), Math.ceil((camY + H) / TILE) + 1)
  // 底色铺满视口（再按砖交替明暗）
  ctx.fillStyle = th.a
  ctx.fillRect(Math.max(0, camX - 2), Math.max(0, camY - 2), Math.min(WW, W + 4), Math.min(WH, H + 4))
  ctx.fillStyle = th.b
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) if ((i + j) & 1) ctx.fillRect(i * TILE, j * TILE, TILE, TILE)
  // 接缝
  ctx.strokeStyle = th.seam; ctx.lineWidth = 2
  ctx.beginPath()
  for (let i = x0; i <= x1; i++) { ctx.moveTo(i * TILE, y0 * TILE); ctx.lineTo(i * TILE, y1 * TILE) }
  for (let j = y0; j <= y1; j++) { ctx.moveTo(x0 * TILE, j * TILE); ctx.lineTo(x1 * TILE, j * TILE) }
  ctx.stroke()
  // 贴花：每块砖按哈希决定（同一层固定，不闪）
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const h = tileHash(i, j)
    const cx = i * TILE + TILE / 2, cy = j * TILE + TILE / 2
    if (h < 0.06) {                       // 地面杠铃片印记
      ctx.strokeStyle = th.deco; ctx.lineWidth = 3
      ctx.beginPath(); ctx.arc(cx, cy, 20, 0, 7); ctx.stroke()
      ctx.beginPath(); ctx.arc(cx, cy, 6, 0, 7); ctx.stroke()
    } else if (h < 0.11) {                // 镁粉手印 / 粉尘
      ctx.fillStyle = th.deco
      for (let k = 0; k < 5; k++) { const a = h * 97 + k * 1.3; ell0(ctx, cx + Math.cos(a) * 14, cy + Math.sin(a) * 10, 6 - k * 0.6, 4 - k * 0.4, th.deco) }
    } else if (h < 0.14) {                // 小号数字地贴（训练位编号）
      ctx.fillStyle = th.deco; ctx.font = '700 22px sans-serif'; ctx.textAlign = 'center'
      ctx.fillText(String(1 + Math.floor(h * 1000) % 9), cx, cy + 8)
    }
  }
  // 跑道线：世界中线两条，给空间一个方向感
  ctx.strokeStyle = th.lane; ctx.lineWidth = 4
  ctx.setLineDash([26, 22])
  ctx.beginPath(); ctx.moveTo(0, WH * 0.5 - 140); ctx.lineTo(WW, WH * 0.5 - 140); ctx.moveTo(0, WH * 0.5 + 140); ctx.lineTo(WW, WH * 0.5 + 140); ctx.stroke()
  ctx.setLineDash([])
  // 场地四周墙沿（矩形场地；合作局的圆/椭圆场地由 drawArena 压暗外圈）
  if (ARENA.shape === 'rect') {
    const bw = 18
    ctx.fillStyle = th.wall
    ctx.fillRect(0, 0, WW, bw + 46); ctx.fillRect(0, WH - bw, WW, bw)
    ctx.fillRect(0, 0, bw, WH); ctx.fillRect(WW - bw, 0, bw, WH)
    ctx.strokeStyle = th.wallHi; ctx.lineWidth = 3
    ctx.strokeRect(bw, bw + 46, WW - bw * 2, WH - bw * 2 - 46)
  }
}

/* ================= 行走障碍 ================= */
// 每层随机撒 5~14 个障碍（层数越深越多）：圆形碰撞体，玩家/怪物推出、弹道越过。
// 生成避开出生点（世界中心 130 内）与已有障碍；换层重建。
// 1.9.8 统一美术：障碍配色跟新地板同一套中明度色板，统一深色描边（原来是近黑色块，和暗地板糊在一起）
const OB_STYLES = {
  stone:     { a: '#8A94A6', b: '#677184', hi: '#B4BDCC', line: 'rgba(30,22,18,0.85)' },
  metabolic: { a: '#C98A4E', b: '#A06A38', hi: '#E8B47C', line: 'rgba(30,22,18,0.85)' },
  recovery:  { a: '#B88E64', b: '#946E4A', hi: '#DDB68A', line: 'rgba(30,22,18,0.85)' },
  stress:    { a: '#6E6690', b: '#544D74', hi: '#958CB8', line: 'rgba(30,22,18,0.85)' },
  ember:     { a: '#A8584A', b: '#843F34', hi: '#D27E6C', line: 'rgba(30,22,18,0.85)' },
  grove:     { a: '#7E9A5C', b: '#5F7A44', hi: '#A6C27E', line: 'rgba(30,22,18,0.85)' }
}
function sceneKey () { return floor % 5 === 0 ? 'stress' : ['stone', 'metabolic', 'recovery', 'ember', 'grove', 'stress'][(floor - 1) % 6] }
function genObstacles () {
  OB = []
  const n = Math.min(14, 5 + Math.floor(floor * 0.7))
  const kinds = ['rock', 'crate', 'pillar']
  for (let i = 0; i < n; i++) {
    const r = 20 + rnd() * 22
    let x = 0, y = 0, ok = false, tries = 0
    while (!ok && tries++ < 30) {
      if (ARENA.shape === 'rect') {
        x = 80 + rnd() * (WW - 160); y = WH * 0.28 + rnd() * (WH * 0.62)
      } else {   // 圆形/椭圆场地：面积均匀采样，只在场地内摆障碍
        const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 0.74
        x = ARENA.cx + Math.cos(a) * ARENA.rx * rr
        y = ARENA.cy + Math.sin(a) * ARENA.ry * rr
      }
      ok = Math.hypot(x - WW / 2, y - WH / 2) > 140                       // 出生点留空
      if (ok && ARENA.shape !== 'rect') ok = inArena(x, y, r + 26)
      if (ok) for (const o of OB) if (Math.hypot(x - o.x, y - o.y) < o.r + r + 70) { ok = false; break }
    }
    if (!ok) continue
    OB.push({ x, y, r, kind: kinds[Math.floor(rnd() * kinds.length)], v: rnd() })
  }
}
function obPush (o, r) {   // 圆形阻挡：把实体推出所有障碍（移动后调用）
  for (const ob of OB) {
    const dx = o.x - ob.x, dy = o.y - ob.y, d = Math.hypot(dx, dy), min = ob.r + r
    if (d > 0 && d < min) { const p = (min - d) / d; o.x += dx * p; o.y += dy * p }
  }
}
function obFree (x, y, r) { // 生成点避障（怪物/传送门）
  for (const ob of OB) if (Math.hypot(x - ob.x, y - ob.y) < ob.r + r + 8) return false
  return true
}
// 障碍绘制：伪立体（影子 + 顶面亮 + 侧面暗），主题配色随层区切换；视口外裁剪
function drawObstacles (ctx, t) {
  const st = OB_STYLES[sceneKey()] || OB_STYLES.stone
  for (const o of OB) {
    if (o.x - camX < -90 || o.x - camX > W + 90 || o.y - camY < -140 || o.y - camY > H + 90) continue
    shadow(ctx, o.x, o.y + o.r * 0.42, o.r * 1.08, 0.30)
    if (o.kind === 'pillar') {            // 石柱：立起的方柱
      const h = o.r * 2.0, w2 = o.r * 0.78
      ctx.fillStyle = st.b; ctx.fillRect(o.x - w2, o.y - h, w2 * 2, h + o.r * 0.5)
      ctx.fillStyle = st.a; ctx.fillRect(o.x - w2, o.y - h, w2 * 0.8, h + o.r * 0.5)
      ctx.fillStyle = st.hi; ctx.fillRect(o.x - w2 - o.r * 0.16, o.y - h - o.r * 0.5, w2 * 2 + o.r * 0.32, o.r * 0.55)
      ctx.strokeStyle = st.line; ctx.lineWidth = 2.2
      ctx.strokeRect(o.x - w2, o.y - h, w2 * 2, h + o.r * 0.5)
      ctx.strokeRect(o.x - w2 - o.r * 0.16, o.y - h - o.r * 0.5, w2 * 2 + o.r * 0.32, o.r * 0.55)
    } else if (o.kind === 'crate') {      // 木箱/器械箱：交叉绑带
      const s = o.r * 1.5, y0 = o.y - s * 0.9
      ctx.fillStyle = st.b; ctx.fillRect(o.x - s / 2, y0, s, s)
      ctx.fillStyle = st.a; ctx.fillRect(o.x - s / 2, y0, s, s * 0.22)
      ctx.strokeStyle = st.hi; ctx.lineWidth = 2.5
      ctx.beginPath(); ctx.moveTo(o.x - s / 2, y0); ctx.lineTo(o.x + s / 2, y0 + s)
      ctx.moveTo(o.x + s / 2, y0); ctx.lineTo(o.x - s / 2, y0 + s); ctx.stroke()
      ctx.strokeStyle = st.line; ctx.lineWidth = 2.2
      ctx.strokeRect(o.x - s / 2, y0, s, s)
    } else {                              // 岩石：七边不规则多边形 + 高光棱线
      const pts = []
      for (let k = 0; k < 7; k++) {
        const a = k / 7 * Math.PI * 2
        const rr = o.r * (0.82 + ((k * 37 + o.v * 911) % 10) / 34)
        pts.push([o.x + Math.cos(a) * rr, o.y - o.r * 0.25 + Math.sin(a) * rr * 0.72])
      }
      poly(ctx, pts, st.a, st.line, 2.2)
      ctx.strokeStyle = st.hi; ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(o.x - o.r * 0.5, o.y - o.r * 0.55)
      ctx.lineTo(o.x - o.r * 0.05, o.y - o.r * 0.85)
      ctx.lineTo(o.x + o.r * 0.45, o.y - o.r * 0.5)
      ctx.stroke()
    }
  }
}

/* ================= 22 家族表 ================= */
// [名, 绘制函数, HP, ATK, 移速, r, 类, 特性]
const FAM = [
  ['脂肪团', fatBlob, 90, 8, 55, 26, '代谢', { split: 2 }],
  ['糖化黏体', glycationSlime, 100, 7, 45, 26, '代谢', {}],
  ['炎症火灵', inflammationFlame, 65, 12, 85, 22, '代谢', {}],
  ['尿酸结晶兽', uricCrystal, 110, 9, 40, 27, '代谢', { armor: 0.25 }],
  ['血脂浮游体', lipidDrifter, 70, 10, 70, 24, '代谢', {}],
  ['泡沫细胞团', foamCluster, 80, 8, 50, 25, '代谢', { split: 3 }],
  ['平台期石像', plateauGolem, 120, 6, 30, 30, '力学', { armor: 0.5 }],
  ['代偿蝎', compensateScorpion, 75, 11, 90, 24, '力学', { thorn: 0.4 }],
  ['瓶颈藤', plateauVine, 140, 5, 0, 28, '力学', { regen: 0.02, immobile: true }],
  ['圆肩鹰', kyphosisVulture, 70, 12, 100, 24, '力学', {}],
  ['骨盆前倾蛇', aptSerpent, 85, 10, 80, 24, '力学', {}],
  ['筋膜粘连网', fasciaWeb, 95, 7, 7, 28, '力学', { armor: 0.15 }],   // 由固定改慢速爬行：不再全程呆站
  ['惰性灵', slothWisp, 45, 12, 65, 22, '恢复', {}],
  ['乳酸蛛', lactateSpider, 55, 9, 95, 22, '恢复', {}],
  ['脱水幽灵', dehydraWraith, 50, 13, 75, 22, '恢复', { dodge: 0.3 }],
  ['失眠蝠', insomniaBat, 48, 12, 110, 21, '恢复', {}],
  ['自由基火花', radicalSpark, 40, 14, 80, 18, '恢复', { explode: 1.5 }],
  ['食欲蠕虫', appetiteWorm, 60, 9, 60, 22, '恢复', {}],
  ['皮质醇兽', cortisolBeast, 60, 10, 95, 24, '应激', { rage: 1 }],
  ['伤病妖', ailmentSprite, 40, 14, 55, 20, '应激', { ranged: true }],
  ['焦虑蜂群', anxietySwarm, 35, 8, 85, 20, '应激', { swarm: true }],
  ['倦怠巨像', burnoutColossus, 180, 9, 25, 32, '应激', {}]
]
const CAT_W = f => f <= 4 ? { 代谢: .5, 力学: .2, 恢复: .2, 应激: .1 }
  : f <= 9 ? { 代谢: .35, 力学: .3, 恢复: .2, 应激: .15 }
  : { 代谢: .25, 力学: .35, 恢复: .2, 应激: .2 }

/* ================= 词缀 / 增益 / 天赋 ================= */
const RAR = [['普通', '#B8C0CC', 0], ['精良', '#58C878', 1], ['稀有', '#58A8F0', 2], ['史诗', '#B078F0', 3], ['传说', '#F0B840', 4]]
const AFFIX = [
  ['攻击强化', 'atk%', 0.18, '攻击 +'], ['体魄强化', 'hp%', 0.20, '生命 +'], ['迅捷', 'aspd%', 0.10, '攻速 +'],
  ['轻步', 'spd%', 0.08, '移速 +'], ['神经反射', 'crit', 0.04, '暴击率 +'], ['弱点洞察', 'critd', 0.15, '暴伤 +'],
  ['嗜血', 'leech', 0.02, '击杀回复 +'], ['再生', 'regen', 0.008, '每秒回复 +'], ['硬化皮肤', 'dr', 0.04, '减伤 +'],
  ['长臂', 'range', 10, '攻击范围 +'], ['幸运', 'luck', 0.10, '掉落率 +']
]
const ITEM_NAMES = ['束腰', '护腕', '腰带', '拳套', '护踝', '背心', '绑带', '护齿', '杠铃片', '握把', '头带', '护膝']
/* ================= 1.9.8 装备精简：12 词缀归 5 个部位 =================
   每个部位只能穿一件（原来是每个词缀一件，最多 12 件，人物身上一团彩色、背包像表格）。
   装备数值统一 ×GEAR_MUL 计入属性与评分，5 件的总量与原先 12 件大致持平；旧存档的多余件进仓库。
   同前缀（风格流派）穿 3 件激活套装，5 件翻倍。 */
const GEAR_SLOTS = [
  { id: 'head',  label: '头', ks: ['luck', 'regen'] },
  { id: 'body',  label: '身', ks: ['critd', 'dr'] },
  { id: 'arms',  label: '手', ks: ['spd%', 'range', 'hp%'] },
  { id: 'waist', label: '腰', ks: ['aspd%', 'atk%'] },
  { id: 'legs',  label: '腿', ks: ['leech', 'crit', 'cry'] }
]
const SLOT_OF = {}
const SLOT_LABEL = {}
for (const sl of GEAR_SLOTS) { SLOT_LABEL[sl.id] = sl.label; for (const k of sl.ks) SLOT_OF[k] = sl.id }
const GEAR_MUL = 2.2
function slotOf (it) { return SLOT_OF[it && it.k] || 'body' }
function gearTxt (it) { return fmtV(it.k, it.v * GEAR_MUL) }
function eqCap () { return Math.min(EQUIP_CAP, GEAR_SLOTS.length) }
function eqInSlot (sl) { return P.eq.find(x => slotOf(x) === sl) || null }
// 前缀套装：pfx 1~6 对应 GEAR_PFX 的六个流派
const SET_BONUS = {
  1: { k: 'aspd%', v: 0.10, d: '攻速' },
  2: { k: 'crit',  v: 0.05, d: '暴击率' },
  3: { k: 'atk%',  v: 0.12, d: '攻击' },
  4: { k: 'spd%',  v: 0.10, d: '移速' },
  5: { k: 'dr',    v: 0.06, d: '减伤' },
  6: { k: 'hp%',   v: 0.15, d: '生命' }
}
function setCounts () {
  const c = {}
  for (const it of P.eq) if (it.pfx > 0) c[it.pfx] = (c[it.pfx] || 0) + 1
  return c
}
function setTier (n) { return n >= 5 ? 2 : n >= 3 ? 1 : 0 }
// 一组装备按部位挑最好的一件，其余作为溢出返回（旧档 12 件 → 5 件，溢出进仓库）
function fitEq (list) {
  const best = {}, extra = []
  for (const it of list || []) {
    if (!it || !it.k) continue
    const sl = slotOf(it)
    if (!best[sl]) best[sl] = it
    else if (itemScore(it) > itemScore(best[sl])) { extra.push(best[sl]); best[sl] = it }
    else extra.push(it)
  }
  const eq = GEAR_SLOTS.map(sl => best[sl.id]).filter(Boolean).map(it => Object.assign({}, it, { txt: gearTxt(it) }))
  while (eq.length > eqCap()) extra.push(eq.pop())
  return { eq, extra }
}

/* ================= 1.8.8 五官时装（纯外观，不改属性） =================
   和装备同一条掉落 → 行李包 → 穿戴 的流程：怪物掉落、进包、穿上立即重绘。
   engine 只存造型 id，具体画法在 sprites.drawFace / drawHair，两边 id 必须一致。 */
const LOOK_SLOTS = [
  { k: 'hair', label: '发型' },
  { k: 'face', label: '脸型' },
  { k: 'eyes', label: '眼睛' },
  { k: 'brows', label: '眉毛' },
  { k: 'nose', label: '鼻子' },
  { k: 'mouth', label: '嘴型' },
  { k: 'beard', label: '胡须' },
  { k: 'paint', label: '面纹' }
]
const LOOK_SETS = {
  hair: [{ id: 'normal', n: '原色短发', r: 0 }, { id: 'spiky', n: '刺猬头', r: 1 }, { id: 'bun', n: '丸子头', r: 2 }, { id: 'bald', n: '光头', r: 3 }],
  // 1.9.4：脸型 + 面纹，和五官一样从怪物身上掉
  face: [{ id: 'round', n: '圆脸', r: 0 }, { id: 'square', n: '方脸', r: 1 }, { id: 'long', n: '长脸', r: 2 }, { id: 'wide', n: '宽脸', r: 3 }],
  paint: [{ id: 'none', n: '素面', r: 0 }, { id: 'war', n: '战纹', r: 1 }, { id: 'oil', n: '油彩', r: 2 }, { id: 'camo', n: '迷彩', r: 3 }],
  eyes: [{ id: 'normal', n: '清澈', r: 0 }, { id: 'sharp', n: '锐利', r: 1 }, { id: 'star', n: '星芒', r: 2 }, { id: 'visor', n: '战术目镜', r: 3 }],
  brows: [{ id: 'normal', n: '平眉', r: 0 }, { id: 'thick', n: '浓眉', r: 1 }, { id: 'thin', n: '细眉', r: 2 }, { id: 'angry', n: '怒眉', r: 3 }],
  nose: [{ id: 'normal', n: '普通', r: 0 }, { id: 'big', n: '高鼻', r: 1 }],
  mouth: [{ id: 'normal', n: '平常', r: 0 }, { id: 'grin', n: '咧嘴', r: 1 }, { id: 'smirk', n: '坏笑', r: 2 }, { id: 'fangs', n: '獠牙', r: 3 }],
  beard: [{ id: 'stubble', n: '胡茬', r: 0 }, { id: 'goatee', n: '山羊胡', r: 1 }, { id: 'full', n: '大胡子', r: 2 }]
}
const LOOK_BY_ID = {}
for (const k of Object.keys(LOOK_SETS)) {
  LOOK_BY_ID[k] = {}
  for (const v of LOOK_SETS[k]) LOOK_BY_ID[k][v.id] = v
}
const LOOK_DROP = 0.035          // 普通怪掉五官的概率（纯外观，比装备略高）
const LOOK_SLOT_LABEL = {}
for (const s of LOOK_SLOTS) LOOK_SLOT_LABEL[s.k] = s.label
function lookName (slot, id) { const v = LOOK_BY_ID[slot] && LOOK_BY_ID[slot][id]; return v ? v.n : '' }
function lookDefault (slot) {
  if (slot === 'beard') return ''
  if (slot === 'face') return 'round'
  if (slot === 'paint') return 'none'
  return 'normal'
}
// 1.9.8 训练三选一：每 UPGRADE_EVERY 层弹一次三张卡（单人暂停选择；合作局/仿真自动挑一张，不暂停）
//   r 稀有度 0 普通 / 1 稀有 / 2 史诗；once = 只能拿一次；f 立即生效（恢复局按 P.ups 顺序重放）
//   1.9.8 修复：旧「蛋白质补给」改的 P.maxHp 从未被 pMaxHp() 读取（生命加成一直无效）；
//   旧「爆发节奏」atkSpd *= 0.88 反而拉长攻击间隔（攻速 -12%），现改为 *= 1.12。
const UPGRADE_EVERY = 2
const UP_RAR = [['普通', '#B8C0CC'], ['稀有', '#58A8F0'], ['史诗', '#B078F0']]
const UPGRADES = [
  { id: 'atk',   r: 0, n: '力量刺激',   d: '攻击 +15%',                    f: () => { P.atkMul *= 1.15 } },
  { id: 'hp',    r: 0, n: '蛋白质补给', d: '最大生命 +20%，并回复等量',    f: () => { P.upHp *= 1.2; P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.2) } },
  { id: 'crit',  r: 0, n: '神经募集',   d: '暴击率 +5%',                   f: () => { P.crit += 0.05 } },
  { id: 'aspd',  r: 0, n: '爆发节奏',   d: '攻击速度 +12%',                f: () => { P.atkSpd *= 1.12 } },
  { id: 'spd',   r: 0, n: '脚步轻盈',   d: '移速 +10%',                    f: () => { P.spd *= 1.1 } },
  { id: 'leech', r: 0, n: '嗜血本能',   d: '击杀回复 2% 最大生命',          f: () => { P.leech += 0.02 } },
  { id: 'regen', r: 0, n: '再生体质',   d: '每秒回复 1% 最大生命',          f: () => { P.regen += 0.01 } },
  { id: 'dr',    r: 0, n: '硬化皮肤',   d: '受到伤害 -6%',                 f: () => { P.dr = Math.min(0.6, P.dr + 0.06) } },
  { id: 'range', r: 0, n: '臂展强化',   d: '攻击范围 +25',                 f: () => { P.range += 25 } },
  { id: 'combo', r: 1, n: '连击训练',   d: '每第 4 次普攻造成 2.5 倍伤害（再选 +1 倍）', f: () => { P.comboLv++ } },
  { id: 'blast', r: 1, n: '燃脂爆裂',   d: '击杀时爆炸，波及周围敌人 40% 攻击（再选 +25%）', f: () => { P.blastLv++ } },
  { id: 'cleave', r: 1, n: '横扫千军',  d: '近战普攻额外命中 1 个附近敌人（50% 伤害，再选 +1 个）', f: () => { P.cleaveLv++ } },
  { id: 'cdr',   r: 1, n: '技能精通',   d: '技能冷却 -20%',                f: () => { P.cdMul *= 0.8 } },
  { id: 'shield', r: 1, n: '铁人体魄',  d: '每层开始获得 25% 最大生命的护盾（再选 +15%）', f: () => { P.shieldLv++; P.shield = Math.max(P.shield, shieldCap()) } },
  { id: 'magnet', r: 1, n: '能量吸附', once: true, d: '拾取范围 ×3，掉落物自动飞向你', f: () => { P.magnet = true } },
  { id: 'berserk', r: 2, n: '狂战之心', d: '攻击 +35%，最大生命 -10%',      f: () => { P.atkMul *= 1.35; P.upHp *= 0.9; P.hp = Math.min(P.hp, pMaxHp()) } },
  { id: 'undying', r: 2, n: '不屈意志', once: true, d: '每层一次：受到致命伤害时保留 30% 生命', f: () => { P.undyingLv = 1 } }
]
const UP_BY_ID = {}
for (const u of UPGRADES) UP_BY_ID[u.id] = u
function shieldCap () { return P.shieldLv > 0 ? pMaxHp() * (0.25 + 0.15 * (P.shieldLv - 1)) : 0 }
function upLv (id) { let n = 0; for (const x of P.ups) if (x === id) n++; return n }
function applyUp (id) {
  const u = UP_BY_ID[id]
  if (!u) return null
  u.f()
  P.ups.push(id)
  return u
}
// 抽三张不重复的卡：稀有度按 70/25/5 加权（幸运略微抬高稀有/史诗），只能拿一次的已拿过就不再出
function rollUpgrades (n) {
  const pool = UPGRADES.filter(u => !(u.once && upLv(u.id) > 0))
  const out = []
  const lk = Math.min(0.15, pLuck() * 0.3)
  for (let i = 0; i < n && pool.length; i++) {
    const r = rnd()
    const want = r < 0.05 + lk * 0.3 ? 2 : r < 0.30 + lk ? 1 : 0
    let cand = pool.filter(u => u.r === want)
    if (!cand.length) cand = pool
    const u = cand[Math.floor(rnd() * cand.length)]
    out.push(u)
    pool.splice(pool.indexOf(u), 1)
  }
  return out
}
let CHOICE = null
function choiceView () {
  return {
    floor,
    opts: CHOICE.map((u, i) => ({
      i, id: u.id, n: u.n, d: u.d, r: u.r, rn: UP_RAR[u.r][0], c: UP_RAR[u.r][1],
      lv: upLv(u.id) + 1
    })),
    owned: P.ups.length
  }
}
// 单人：暂停战斗弹出三选一；合作 / bot：不暂停，按「缺血优先续航，否则优先输出」自动挑一张
function offerUpgrade () {
  const opts = rollUpgrades(3)
  if (!opts.length) return ''
  if (COOP.run || BOT) {
    const low = P.hp / pMaxHp() < 0.6
    const pref = low ? ['hp', 'regen', 'leech', 'shield', 'dr'] : ['atk', 'aspd', 'crit', 'combo', 'berserk', 'blast']
    const u = pref.map(id => opts.find(x => x.id === id)).find(Boolean) || opts[0]
    applyUp(u.id)
    FL.push({ x: P.x, y: P.y - 76, txt: '▲ 训练收获 · ' + u.n, c: UP_RAR[u.r][1], s: 15, t: 0 })
    SFX.upgrade()
    paceLog('upgrade', u.n)
    return u.n
  }
  CHOICE = opts
  state = 'choice'
  SFX.chant()
  HOST.ui({ panel: 'choice', choice: choiceView() })
  return ''
}
function pickUpgrade (i) {
  if (state !== 'choice' || !CHOICE) return
  const u = CHOICE[i]
  if (!u) return
  applyUp(u.id)
  CHOICE = null
  state = 'play'
  HOST.ui({ panel: '', choice: null })
  SFX.upgrade()
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.6, S: 90, c: UP_RAR[u.r][1] })
  FL.push({ x: P.x, y: P.y - 80, txt: '▲ ' + u.n, c: UP_RAR[u.r][1], s: 16, t: 0 })
  paceLog('upgrade', u.n)
  hud(true)
}
const TALENTS = [
  { k: 'atk', n: '力量根基', d: '攻击 +2 / 级', base: 5 },
  { k: 'hp', n: '体格根基', d: '最大生命 +10 / 级', base: 5 },
  { k: 'crit', n: '神经反射', d: '暴击率 +1% / 级', base: 8 }
]

/* ================= 存档 ================= */
let SAVE = { bank: 0, tal: { atk: 0, hp: 0, crit: 0 } }
try { const s = HOST.storage.get('lianti_save'); if (s) SAVE = Object.assign(SAVE, JSON.parse(s)) } catch (e) {}
function persist () { try { HOST.storage.set('lianti_save', JSON.stringify(SAVE)) } catch (e) {} }

/* ================= 游戏状态 ================= */
let state = 'start' // start | play | choice | dead
let floor = 1, kills = 0, runGain = 0, runT0 = 0
let bossKills = 0          // 本局首领击杀数（成就上报用，随局重置）
let achReported = false    // 一局只上报一次成就（die 里置位，开局重置）
let M = [], E = [], FX = [], FL = [], PT = [], portal = null, cleared = false
let OB = []   // 行走障碍（石头/木箱/石柱）：玩家与怪物移动被阻挡，弹道越过
let MSEQ = 0  // 归属仲裁：每层初始怪生成序号（spawnWave 重置），动态怪 mid=-1 不参与
let shake = 0
const HEROES = [
  { tag: '标准 · 男', o: { fat: 0.4, muscle: 0.55, sex: 'm' }, w: 'dumbbell' },
  { tag: '壮硕 · 男', o: { fat: 0.45, muscle: 0.95, sex: 'm' }, w: 'kettlebell' },
  { tag: '标准 · 女', o: { fat: 0.35, muscle: 0.45, sex: 'f' }, w: 'band' },
  { tag: '圆润 · 女', o: { fat: 0.85, muscle: 0.3, sex: 'f' }, w: 'rope' }
]
let heroIdx = 0
/* ================= 十八般武器表 ================= */
// kind → {名, 兵器类别, 技能：原型/冷却/倍率/描述}；技能全部手动施放（J 键 / 屏上按钮）
const WEAPONS = {
  bro:        { n: '战绳刀',   cat: '刀', sk: { n: '绳浪斩',   type: 'arc',    cd: 5, mul: 2.4, d: '向前方扇形横斩' } },
  barbell:    { n: '杠铃重枪', cat: '枪', sk: { n: '穿云突刺', type: 'dash',   cd: 6, mul: 2.6, d: '向前冲刺，贯穿路径敌人' } },
  dumbbell:   { n: '哑铃长剑', cat: '剑', sk: { n: '剑气斩',   type: 'arc',    cd: 5, mul: 2.2, d: '向前方扇形挥斩' } },
  gun:        { n: '筋膜枪戟', cat: '戟', sk: { n: '震荡刺',   type: 'hook',   cd: 7, mul: 2.3, d: '勾拽最近敌人到面前重击' } },
  foam:       { n: '泡沫轴斧', cat: '斧', sk: { n: '劈山斧',   type: 'quake',  cd: 8, mul: 2.8, d: '砸地冲击，周身范围伤害' } },
  trx:        { n: 'TRX 悬钩', cat: '钩', sk: { n: '锁拽钩',   type: 'hook',   cd: 7, mul: 2.5, d: '勾拽最近敌人到面前重击' } },
  cable:      { n: '拉力器叉', cat: '叉', sk: { n: '三叉锁扣', type: 'bolt',   cd: 6, mul: 1.9, d: '向前方三束贯穿钢索' } },
  bar:        { n: '单杠长棍', cat: '棍', sk: { n: '横扫千军', type: 'whirl',  cd: 6, mul: 2.0, d: '周身 360° 旋棍横扫' } },
  smith:      { n: '史密斯槊', cat: '槊', sk: { n: '滑轨冲锋', type: 'dash',   cd: 6, mul: 2.8, d: '沿滑轨向前冲刺贯穿' } },
  slam:       { n: '实心球棒', cat: '棒', sk: { n: '实心球砸', type: 'quake',  cd: 8, mul: 3.0, d: '抡砸地面，周身范围伤害' } },
  rope:       { n: '跳绳鞭',   cat: '鞭', sk: { n: '回旋鞭扫', type: 'whirl',  cd: 7, mul: 1.8, d: '周身 360° 回旋鞭击' } },
  mace:       { n: '哑铃锏',   cat: '锏', sk: { n: '破甲锏',   type: 'arc',    cd: 5, mul: 2.0, d: '扇形挥锏，破甲直伤' } },
  kettlebell: { n: '壶铃战锤', cat: '锤', sk: { n: '撼地锤',   type: 'quake',  cd: 8, mul: 2.6, d: '抡锤砸地，周身范围伤害' } },
  gripper:    { n: '握力爪',   cat: '爪', sk: { n: '碎握爪',   type: 'hook',   cd: 6, mul: 2.2, d: '锁握最近敌人拽到面前' } },
  block:      { n: '瑜伽砖拐', cat: '拐', sk: { n: '双拐连击', type: 'bolt',   cd: 6, mul: 2.0, d: '前方三束短打连击' } },
  wheel:      { n: '健腹轮钺', cat: '钺', sk: { n: '轮转斩',   type: 'whirl',  cd: 7, mul: 2.2, d: '轮盘旋转周身切割' } },
  band:       { n: '弹力带弓', cat: '弓', sk: { n: '蓄力贯穿', type: 'beam',   cd: 7, mul: 3.0, d: '直线贯穿光束' } },
  shaker:     { n: '蛋白摇壶杖', cat: '杖', sk: { n: '蛋白溅射', type: 'splash', cd: 9, mul: 1.8, d: '泼洒蛋白液，范围腐蚀' } }
}
// 18 件 = 十八般武艺意象：刀枪剑戟斧钩叉棍槊棒鞭锏锤爪拐钺 + 弓杖（bosu 波速球镗为库内备件，未入表）

const P = {
  x: 0, y: 0, r: 15, hp: 100, maxHp: 100,
  atkMul: 1, atkSpd: 1, spd: 175, crit: 0.10, critD: 1.6,
  leech: 0, regen: 0, dr: 0, range: 115, luck: 0, cryMul: 1,
  atkT: 0, hurtT: 0, invT: 0, swingT: 0, eq: [],
  walkT: 0, moveAmp: 0, face: 1, dustT: 0,   // 行走步态：相位 / 步幅 / 朝向 / 扬尘计时
  // 1.8.8：四向朝向（down/up/left/right）+ 转身挤压计时；五官时装（纯外观，可掉落替换）
  dir: 'down', turnT: 0,
  look: { hair: '', face: 'round', eyes: 'normal', brows: 'normal', nose: 'normal', mouth: 'normal', beard: '', paint: 'none' },
  weapon: 'dumbbell', skillCd: 0,           // 主手武器（掉落可换）与其技能冷却
  wr: 0, wb: null,                          // 主手稀有度 / 属性加成（稀有度越高加成越多）
  off: null, skillCd2: 0, atkHand: 'main',  // 副手武器 {kind,rar,bon} / 副手技能冷却 / 最近挥击的手
  bag: [],                                  // 行李包（上限 8：武器 + 装备，开包换装）
  // 成就【负重行者】：单局集齐 4 个大背包 → 隐藏天赋【乾坤袋】（achHp 为天赋生命倍率）
  bigCnt: 0, ach: false, achHp: 1,
  // 1.9.8 训练三选一：已选卡 id 列表（恢复局重放）+ 各机制等级
  ups: [], upHp: 1, cdMul: 1, comboLv: 0, comboN: 0, blastLv: 0, cleaveLv: 0, magnet: false,
  shieldLv: 0, shield: 0, undyingLv: 0, undyingUsed: false,
  // 跳跃（距离 ← 身体数据）：空中相位 / 时长 / 位移速度 / 冷却
  air: 0, airDur: 0.45, jvx: 0, jvy: 0, jumpCd: 0,
  // 控制状态（首领魔法）：冻结 / 减速 / 中毒
  frz: 0, slowT: 0, poisT: 0, dieT: 0       // dieT = 倒下动作剩余时长
}
// 武器属性加成类型（十八般 × 词缀亲和）：稀有度越高倍率越大
const WBON = {
  dumbbell: 'atk%', bro: 'atk%', mace: 'atk%', wheel: 'atk%', smith: 'atk%', barbell: 'atk%',
  kettlebell: 'hp%', slam: 'hp%', foam: 'dr', bar: 'spd%', rope: 'aspd%', block: 'aspd%',
  band: 'crit', cable: 'crit', gun: 'range', trx: 'leech', gripper: 'range', shaker: 'regen'
}
function wbon (kind, rar) {   // 生成武器加成值（floor 越深基础越高，同 dropEquip 缩放）
  const k = WBON[kind] || 'atk%'
  const a = AFFIX.find(x => x[1] === k) || AFFIX[0]
  const pct = k.endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(k)
  const scale = (1 + rar * 0.55) * (0.6 + floor * 0.035)
  const v = pct ? +(a[2] * scale).toFixed(3) : Math.round(a[2] * scale)
  return { k, v, txt: a[3] + (pct ? Math.round(v * 100) + '%' : v) }
}
/* ================= 双持武器（1.7.0） =================
   主手沿用 P.weapon/wr/wb，副手 P.off = {kind,rar,bon}。
   副手词缀按 50% 计入属性与评分：双持的收益主要是「多一个可独立施放的技能」，不叠成双倍战力。 */
const OFF_SCALE = 0.5
function mainW () { return { kind: P.weapon, rar: P.wr || 0, bon: P.wb } }
function offW () { return P.off || null }
function wpInfo (w) { return w && WEAPONS[w.kind] ? WEAPONS[w.kind] : null }
function weaponScoreAll () {
  return weaponScoreOf(P.wb, P.wr) + (P.off ? Math.round(weaponScoreOf(P.off.bon, P.off.rar) * OFF_SCALE) : 0)
}
// 存档 / 衣柜恢复：只认已知 kind，数值夹紧，缺失加成按稀有度补一份（兼容旧档）
function normWeapon (w) {
  if (!w || !WEAPONS[w.kind]) return null
  const rar = Math.max(0, Math.min(3, Math.floor(Number(w.rar) || 0)))
  const b = w.bon && typeof w.bon === 'object' ? w.bon : null
  const bon = b ? {
    k: String(b.k || WBON[w.kind] || 'atk%').slice(0, 16),
    v: Math.max(-9999, Math.min(9999, Number(b.v) || 0)),
    txt: String(b.txt || '').slice(0, 40)
  } : wbon(w.kind, rar)
  return { kind: w.kind, rar, bon }
}
// 本地兜底：服务端未部署 / 离线 / 未登录时，武器与装备依然跨局保留
const WKEY = 'lianti_wardrobe_v1'
function localWardrobeGet () {
  try {
    if (typeof wx !== 'undefined' && wx.getStorageSync) return wx.getStorageSync(WKEY) || null
    if (typeof localStorage !== 'undefined') return JSON.parse(localStorage.getItem(WKEY) || 'null')
  } catch (e) {}
  return null
}
function localWardrobeSet (v) {
  try {
    if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(WKEY, v)
    else if (typeof localStorage !== 'undefined') localStorage.setItem(WKEY, JSON.stringify(v))
  } catch (e) {}
}
/* ================= 1.9.7 仓库（永久保存） =================
   行李包按局走（每局 8 格起、可扩容），仓库跨局永久保存，随角色档案（member_wardrobe.stash）同步。
   规则：拿到手的东西不会再被系统「分解」掉 —— 包满的掉落、换下来的旧件、清包、局末剩在包里的、
   放弃的旧局背包，全部进仓库；只有玩家在仓库里点「丢弃」才真正删除。仓库也满（60 件）时才会分解。 */
const STASH_MAX = 60
let STASH = []
let STASH_READY = false
let WARDROBE_LOADED = false  // wardrobeLoad 已经走完（成功或失败），真实模式下才可以装载仓库      // 已从角色档案装载过：没装载前不往服务端写 stash，免得空仓库覆盖云端
function lookEntry (slot, id) {
  const v = LOOK_BY_ID[slot] && LOOK_BY_ID[slot][id]
  if (!v) return null
  return { type: 'look', item: { slot, id: v.id, rar: v.r, name: RAR[v.r][0] + ' · ' + v.n + '（' + LOOK_SLOT_LABEL[slot] + '）', c: RAR[v.r][1], txt: '外观 · ' + LOOK_SLOT_LABEL[slot] } }
}
// 包 / 仓库条目统一规整（存档、云端、仓库共用）：只认三种类型，字段夹紧，坏条目丢弃
function normEntry (e) {
  if (!e || typeof e !== 'object') return null
  if (e.type === 'weapon') { const w = normWeapon(e); return w ? Object.assign({ type: 'weapon' }, w) : null }
  const it = e.item
  if (!it || typeof it !== 'object') return null
  if (e.type === 'look') return lookEntry(it.slot, it.id)
  if (!it.k) return null
  return { type: 'gear', item: {
    name: String(it.name || '').slice(0, 40), c: String(it.c || '#B8C0CC').slice(0, 16),
    k: String(it.k).slice(0, 16), v: Number(it.v) || 0, txt: '',
    pfx: Math.max(0, Math.min(6, Math.floor(Number(it.pfx) || 0)))
  } }
}
function normGear (e) { const n = normEntry(e); if (n && n.type === 'gear') n.item.txt = gearTxt(n.item); return n }
// 装载一次：真实模式要等 wardrobeLoad 拿到云端/本地档案；本地/模拟模式直接读本机档案。
// 与装载前已经进仓库的东西合并（档案在前），不会把局内先存进来的件覆盖掉。
function stashLoad () {
  if (STASH_READY) return
  if (DATA.mode === 'real' && !WARDROBE_LOADED) return
  const w = WARDROBE || localWardrobeGet()
  const saved = (w && Array.isArray(w.stash) ? w.stash : []).map(normEntry).filter(Boolean)
  STASH = saved.concat(STASH).slice(0, STASH_MAX).map(e => e.type === 'gear' ? normGear(e) : e)
  STASH_READY = true
}
function stashPut (e) {
  if (STASH.length >= STASH_MAX) return false
  const n = normGear(e)
  if (!n) return false
  STASH.push(n)
  return true
}
// 行李包放不下的东西：进仓库；仓库也满才分解
function overflowToStash (e, label) {
  if (stashPut(e)) {
    toast('📦 包满 · ' + label + '已存入仓库（' + STASH.length + '/' + STASH_MAX + '）')
    wardrobePersist()
    return true
  }
  toast('📦 包满且仓库已满（' + STASH_MAX + '）· ' + label + '已分解')
  return false
}
// 局末 / 清包：行李包整包转进仓库（放不下的留在包里，返回转入件数）
function bagToStash () {
  let n = 0
  while (P.bag.length && stashPut(P.bag[0])) { P.bag.shift(); n++ }
  // 坏条目（normEntry 不认）会让 stashPut 失败卡住循环：仓库未满时直接丢掉坏条目继续
  while (P.bag.length && STASH.length < STASH_MAX) {
    if (!normEntry(P.bag[0])) { P.bag.shift(); continue }
    if (stashPut(P.bag[0])) { P.bag.shift(); n++ } else break
  }
  return n
}
function entryView (e) {
  if (e.type === 'weapon') {
    const wp = WEAPONS[e.kind]
    return { type: 'weapon', color: RAR[e.rar][1], name: RAR[e.rar][0] + ' · ' + wp.n + '（' + wp.cat + '）', sub: (e.bon ? e.bon.txt + ' · ' : '') + '技能【' + wp.sk.n + '】', score: weaponScoreOf(e.bon, e.rar) }
  }
  if (e.type === 'look') return { type: 'look', color: e.item.c, name: e.item.name, sub: e.item.txt, score: 0 }
  return { type: 'gear', color: e.item.c, name: e.item.name, sub: SLOT_LABEL[slotOf(e.item)] + ' · ' + gearTxt(e.item) + (e.item.pfx > 0 ? ' · ' + GEAR_PFX[e.item.pfx].n + '套' : ''), score: itemScore(e.item) }
}
// 离开页面 / 切后台：把当前局进度（含本层新捡的东西）和角色档案立即写出去
function flushProgress () {
  if (state !== 'play' && state !== 'bag' && state !== 'choice') return
  try { cloudSave(true) } catch (e) {}
  try { wardrobePersist(true) } catch (e) {}
}
let CORPSES = []                             // 怪物尸体（倒下动作：旋转+下沉+淡出）
// 跳跃距离 ← 身体数据：肌肉越足跳得越远，体脂越重跳得越近（将来接真实体测：muscle_rate/fat_rate 归一化即可）
// 身形的唯一来源：只由身体数据（真实体测 DT.view / 英雄预设 / ?fat&muscle&sex 调试覆盖）决定。
// ⚠ 装备（P.eq / gearList）永远不参与这里：穿脱装备只叠加外观，不许改变胖瘦、肌肉与性别轮廓。
// 战斗内人物、背包预览、联机状态广播必须共用本函数，否则「穿上装备打开背包」会看到另一个身形。
function effBody () { return Object.assign({ fat: 0.4, muscle: 0.55, sex: 'm' }, HEROES[heroIdx].o, DT.view || {}, BODY) }
let LAST_HERO_BODY = null   // 调试钩子：战斗内最近一帧实际交给 hero() 的体态（验证与背包预览同源）
function pJumpDist () {
  if (Q.get('jump')) return Math.max(40, Math.min(320, +Q.get('jump')))   // ?jump= 调试覆盖
  const b = effBody()
  const d = 130 + (b.muscle - 0.35) * 180 - (b.fat - 0.35) * 110
  return Math.max(60, Math.min(260, Math.round(d)))
}
let DR = []   // 武器掉落实体
let PB = []   // 玩家/队友远程弹道（弓/叉/杖）
let HITSTOP = 0 // 命中顿帧计时（打击感）
const AL = [] // 队友（多人在线占位：本地模拟成员，验证名牌/头像渲染）
// 远程武器：自动攻击发射弹道（速度 + 弹体配色），其余近战即时结算
const RANGED = {
  band:   { spd: 560, len: 22, c: ['#F0D8A0', '#FFF2D0'] },   // 弓：蛋白注射箭
  cable:  { spd: 500, len: 16, c: ['#B8C0CC', '#E8EEF4'] },   // 叉：三股钢索镖
  shaker: { spd: 380, len: 14, c: ['#E8BE60', '#F8E0A0'] }    // 杖：蛋白液弹
}
// 真实数据链路的天赋乘区（DT 在下方调试参数区初始化；离线时全为中性值 1）
// 1.8.0：取消「结晶升级永久属性」，攻击/生命只由真实身体数据（DT 乘区）决定
function baseAtk () { return 20 * DT.atkMul }
function baseMaxHp () { return 140 * DT.hpMul }
function pMaxHp () { const s = stat('hp%'); return baseMaxHp() * P.achHp * (P.upHp || 1) * s.mult + s.flat }
function stat (k) { // 词缀累计（主手全量 + 副手 50% + 已穿装备）
  let flat = 0, mult = 1
  if (P.wb && P.wb.k === k) { if (k.endsWith('%')) mult += P.wb.v; else flat += P.wb.v }
  if (P.off && P.off.bon && P.off.bon.k === k) {
    const v = P.off.bon.v * OFF_SCALE
    if (k.endsWith('%')) mult += v; else flat += v
  }
  for (const it of P.eq) if (it.k === k) { const v = it.v * GEAR_MUL; if (k.endsWith('%')) mult += v; else flat += v }
  const sc = setCounts()
  for (const pf in sc) {
    const b = SET_BONUS[pf], tier = setTier(sc[pf])
    if (b && tier && b.k === k) { if (k.endsWith('%')) mult += b.v * tier; else flat += b.v * tier }
  }
  return { flat, mult }
}
function pAtk () {
  const s = stat('atk%')
  // 三系亲和（← 卧推/深蹲/硬拉 1RM）：武器技能原型归系，单系满亲和 +12% 伤害
  const aff = 1 + (DT.affinity[weaponSys(P.weapon)] || 0) * (DATA.affinityBonus || 0.12)
  return (baseAtk() * P.atkMul) * s.mult * aff + s.flat
}
function pCrit () { return P.crit + stat('crit').flat }
function pCritD () { return P.critD + stat('critd').flat }
function pSpd () { const s = stat('spd%'); return P.spd * s.mult + s.flat }
function pAtkCd () { const s = stat('aspd%'); return 0.42 / (P.atkSpd * s.mult + s.flat) }
function pRange () { return P.range + stat('range').flat }
function pLeech () { return P.leech + stat('leech').flat }
function pRegen () { return P.regen + stat('regen').flat + DT.regen }
function pDr () { return Math.min(0.7, P.dr + stat('dr').flat) }
function pLuck () { return P.luck + stat('luck').flat }
function pCry () { return P.cryMul + stat('cry').flat }

/* ================= HUD / 提示 ================= */
const $ = id => HOST.el(id)
function hud (force) {
  $('hFloor').textContent = floor; $('hKill').textContent = kills; $('hCry').textContent = Math.floor(runGain)
  $('hpBar').style.width = Math.max(0, P.hp / pMaxHp() * 100) + '%'
  $('hpTxt').textContent = Math.ceil(Math.max(0, P.hp)) + '/' + Math.round(pMaxHp())
  // 武器与双技能按钮（主手 / 副手各自独立冷却）
  const wp = wpInfo(mainW()) || WEAPONS[P.weapon] || null, wp2 = wpInfo(offW())
  $('hWeap').textContent = (wp ? wp.n : '—') + (wp2 ? ' ／ ' + wp2.n : '')
  // 1.8.3：无条件写入，绝不残留上一把武器的技能名（旧版 if(wp) 在无效 kind 时会一直显示旧名）
  $('skName').textContent = wp ? wp.sk.n : '技能'
  $('skType').textContent = wp ? wp.sk.type : ''   // 技能原型 → 页面据此重画技能图标（icons.js）
  const max = wp ? wp.sk.cd : 1
  $('skFill').style.height = P.skillCd > 0 ? Math.min(100, P.skillCd / max * 100) + '%' : '0%'
  const cdT = $('skCdTxt')
  if (P.skillCd > 0.05) { cdT.style.display = 'block'; cdT.textContent = Math.ceil(P.skillCd) } else cdT.style.display = 'none'
  $('btnSkill').classList.toggle('ready', P.skillCd <= 0)
  // 副手技能：未装备副手时按钮置灰、不显示倒计时
  $('sk2Name').textContent = wp2 ? wp2.sk.n : '副手'
  $('sk2Type').textContent = wp2 ? wp2.sk.type : ''
  const max2 = wp2 ? wp2.sk.cd : 1
  $('sk2Fill').style.height = P.skillCd2 > 0 ? Math.min(100, P.skillCd2 / max2 * 100) + '%' : '0%'
  const cd2 = $('sk2CdTxt')
  if (P.skillCd2 > 0.05) { cd2.style.display = 'block'; cd2.textContent = Math.ceil(P.skillCd2) } else cd2.style.display = 'none'
  $('btnSkill2').classList.toggle('ready', !!wp2 && P.skillCd2 <= 0)
  // 跳跃按钮（距离随身体数据显示：壮硕跳远/超重跳近）
  $('jpName').textContent = '跳跃 ' + pJumpDist()
  $('jpFill').style.height = P.jumpCd > 0 ? Math.min(100, P.jumpCd / 5 * 100) + '%' : '0%'
  const jc = $('jpCdTxt')
  if (P.jumpCd > 0.05) { jc.style.display = 'block'; jc.textContent = Math.ceil(P.jumpCd) } else jc.style.display = 'none'
  $('btnJump').classList.toggle('ready', P.jumpCd <= 0)
  $('bagCnt').textContent = P.bag.length
  $('bagMaxN').textContent = BAG_MAX
  if (BOT) {
    FR++
    $('dbg').style.display = 'block'
    $('dbg').textContent = 'DBG st=' + state + ' F=' + floor + ' M=' + M.length + ' frames=' + FR + ' t=' + ((Date.now() - runT0) / 1000).toFixed(1) + ' pace=' + PACE.join(';')
  }
  HOST.flush(null, !!force)   // 虚拟元素 → 页面 data（force=换装/开局立即推，不等节流）
}
// 提示条：H5 往 #toasts 塞 DOM，小程序改成数据数组 + rich-text 渲染
let TOAST_SEQ = 0
let TOASTS = []
function toast (html) {
  const item = { id: ++TOAST_SEQ, html }
  TOASTS.push(item)
  if (TOASTS.length > 2) TOASTS.shift()
  HOST.ui({ toasts: TOASTS.slice() })
  setTimeout(() => {
    TOASTS = TOASTS.filter(t => t.id !== item.id)
    HOST.ui({ toasts: TOASTS.slice() })
  }, 1600)
}
// 1.8.2 大字广播：首领 / 特殊首领登场时全屏公告（屏幕上部、不吃触摸、2.4s 自动消失）
let BANNER_TIMER = null
let BANNER_CUR = null
function announce (t1, t2, kind) {
  BANNER_CUR = { id: ++TOAST_SEQ, t1: String(t1 || ''), t2: String(t2 || ''), kind: kind === 'special' ? 'special' : 'boss' }
  try { HOST.ui({ banner: BANNER_CUR }) } catch (e) {}
  if (BANNER_TIMER) clearTimeout(BANNER_TIMER)
  BANNER_TIMER = setTimeout(() => {
    BANNER_TIMER = null; BANNER_CUR = null
    try { HOST.ui({ banner: null }) } catch (e) {}
  }, 2400)
}
function floater (x, y, txt, color, size) { FL.push({ x, y, txt, c: color || '#fff', s: size || 14, t: 0 }) }

/* ================= 输入 ================= */
const keys = {}
/* ================= 调试参数 ================= */
const Q = HOST.query
const BOT = Q.get('bot') === '1'      // bot 自动战斗（手感/节奏仿真）
const SIM = Math.min(8, +(Q.get('speed') || 1)) // 每帧物理步数（时间加速）
const FLOORS = +(Q.get('floors') || 0) // bot 目标层数（到达即结束）
// 体态直改：?fat=0.42&muscle=0.55&sex=f —— 细微数值差直接在游戏内对比试玩
const BODY = {}
if (Q.get('fat') != null) BODY.fat = Math.max(0, Math.min(1, +Q.get('fat')))
if (Q.get('muscle') != null) BODY.muscle = Math.max(0, Math.min(1, +Q.get('muscle')))
if (Q.get('sex') === 'f' || Q.get('sex') === 'm') BODY.sex = Q.get('sex')
// 会员身份（多人在线预备）：?name=&seed= 注入昵称与头像种子；头像/名牌全程序化生成
let PNAME = Q.get('name') || '炼体者'
let PSEED = Q.get('seed') || 'm0001'

/* ================= M2 真实数据链路 ================= */
// 设计文档 §4.3：小程序签 game_token → H5 换 2h 会话 → 每层装载点拉快照（since 版本戳）
// 服务端是天赋唯一权威（lib/game.js talentOf）；本层只做渲染与套用，离线时全部中性值。
const DT = {
  atkMul: 1, hpMul: 1, regen: 0,          // 相对力量 / BMI / 体脂 三曲线折算的乘区
  affinity: { blade: 0, heavy: 0, burst: 0 }, // 三系亲和（硬拉/深蹲/卧推）
  startFloor: 1, view: null                // 起始层（段位）/ 体态（fat·muscle·sex）
}
const DATA = {
  mode: 'local',        // local（本地体态）| mock（调试数据）| real（小程序签票进入）
  api: Q.get('api') || '/api',
  session: '', version: 0, name: '', score: 0, lv: 0, title: '',
  boss: null, save: null, ready: false, affinityBonus: 0.12,
  leaders: [], selfId: '', worldK: 1,     // G9：排行榜 top3 → 幽灵会员怪 / 世界 Boss 缩放
  refreshing: false, saves: 0
}
// 武器技能原型 → 三系（斩击=硬拉链条 / 重击=深蹲下肢 / 爆发=卧推上肢）
function weaponSys (kind) {
  const t = WEAPONS[kind] && WEAPONS[kind].sk.type
  if (t === 'arc' || t === 'dash' || t === 'beam') return 'blade'
  if (t === 'quake' || t === 'whirl' || t === 'hook') return 'heavy'
  return 'burst'
}
async function apiPost (action, data) {
  const r = await HOST.request({ action, data: data || {} })
  // 双契约：H5 fetch 返回 Response（要 .json() 解包）；
  // 小程序 api.call 直接 resolve 业务数据（code!==0 已在内部 reject 成 Error）
  if (r && typeof r.json === 'function') {
    let j = null
    try { j = await r.json() } catch (e) { throw new Error('接口返回不是 JSON') }
    if (!j || j.code !== 0) throw new Error((j && j.msg) || ('接口失败 HTTP ' + r.status))
    return j.data
  }
  return r
}
function updateDataChip () {
  const el = $('hData'); if (!el) return
  const tag = DATA.mode === 'real' ? '真实' : DATA.mode === 'mock' ? '模拟' : '本地体态'
  // 小程序里 HUD 走 textContent（rich-text 交给页面），不再塞 <b>
  el.textContent = tag === '本地体态' ? tag : tag + ' · ' + (DATA.name || '会员') + ' ' + DATA.score + ' 分'
  const chip = $('chipData')
  if (chip) chip.title = '数据链路：' + tag +
    (DATA.mode === 'real' ? '（game_session 会话 · 每层自动重拉）' : DATA.mode === 'mock' ? '（?mock=1 调试数据）' : '（未接入真实身体数据）')
}
// 存档里的「可继续的局」（换层时写入；死亡后置空）
function runOfSave () {
  const d = DATA.save && DATA.save.data
  return d && d.run && Number(d.run.floor) > 0 ? d.run : null
}
function renderStartInfo () {
  const male = !DT.view || DT.view.sex !== 'f'
  $('mockTag').textContent = DT.view
    ? (male ? '男' : '女') + ' · 综合分 ' + (DATA.score || '—') + ' · ' + (DATA.title || '未定段')
    : '本地体态 · 未接入真实数据'
  $('mAtk').textContent = Math.round(baseAtk())
  $('mHp').textContent = Math.round(pMaxHp())
  $('mCrit').textContent = Math.round(P.crit * 100) + '%'
  $('mData').textContent = DATA.mode === 'real' ? ('真实数据 · ' + (DATA.name || '会员'))
    : DATA.mode === 'mock' ? '模拟数据（?mock=1）' : '本地体态（未接入）'
  $('mRank').textContent = DATA.lv ? ('LV' + DATA.lv + ' · 第 ' + DT.startFloor + ' 层起步') : '—'
  const best = DATA.save && DATA.save.data && DATA.save.data.bestFloor
  const run = runOfSave()
  $('mBest').textContent = best ? ('第 ' + best + ' 层' + (run ? ' · 有未完成进度' : '')) : '—'
  $('mWorld').textContent = '×' + DATA.worldK.toFixed(2) + (DATA.leaders.length ? ' · 幽灵会员 ' + DATA.leaders.length : '')
  $('btnStart').textContent = '进入第 ' + Math.max(1, DT.startFloor || 1) + ' 层'
  // G10：有未完成的局就亮出「继续」，从离开的那一层接着打（装备/背包/成就进度一并恢复）
  const rb = $('btnResume')
  if (rb) {
    if (run) {
      rb.style.display = 'block'
      rb.textContent = '继续上次：第 ' + run.floor + ' 层' + (run.kills ? ' · ' + run.kills + ' 杀' : '') + ' · ☁'
    } else rb.style.display = 'none'
  }
  updateDataChip()
  // 开始页（小程序用 wxml 渲染，这里把同一批文案推给页面）
  HOST.ui({
    start: {
      tag: $('mockTag').textContent,
      atk: $('mAtk').textContent,
      hp: $('mHp').textContent,
      crit: $('mCrit').textContent,
      data: $('mData').textContent,
      rank: $('mRank').textContent,
      best: $('mBest').textContent,
      world: $('mWorld').textContent,
      bank: SAVE.bank,
      startText: $('btnStart').textContent,
      hasResume: !!run,
      resumeText: run ? ('继续上次：第 ' + run.floor + ' 层' + (run.kills ? ' · ' + run.kills + ' 杀' : '') + ' · ☁') : ''
    }
  })
}
// 套用服务端快照；announce=true 时对综合分变化弹提示（进入新层的「天赋已更新」）
function applySnapshot (s, announce) {
  const prev = DATA.score
  DATA.version = s.version || DATA.version
  DATA.ready = s.ready !== false
  if (s.member) { DATA.name = s.member.name || DATA.name; PNAME = DATA.name || PNAME; PSEED = s.member.seed || PSEED; DATA.selfId = s.member.seed || DATA.selfId }
  if (s.score) { DATA.score = s.score.total; DATA.lv = s.score.lv; DATA.title = s.score.title }
  if (s.affinityBonus) DATA.affinityBonus = s.affinityBonus
  if (s.gearCap > 0) EQUIP_CAP = Math.max(1, Math.min(12, Math.floor(s.gearCap)))   // 穿戴上限（后台可调，1~12）
  if (s.gearVis) DATA.gearVis = s.gearVis                                          // 装备外观：精简(6件) / 完整(12件)
  // 1.8.0：后台怪物参数与房间人数上限（每层刷新快照时生效）
  if (s.mon && typeof s.mon === 'object') {
    const m = s.mon
    MONCFG.count = Math.max(0, Math.min(80, Math.round(Number(m.count) || 0)))
    MONCFG.mode = m.mode === 'wave' ? 'wave' : 'all'
    MONCFG.aggro = m.aggro === 'frenzy' ? 'frenzy' : 'normal'
    MONCFG.bossScale = Math.max(1, Math.min(4, Number(m.bossScale) || 1.5))
    MONCFG.dmgBase = Math.max(0.2, Math.min(5, Number(m.dmgBase) || 1))
  }
  if (s.roomMax != null) MONCFG.roomMax = Math.max(0, Math.min(99, Math.round(Number(s.roomMax) || 0)))
  if (s.boss) DATA.boss = s.boss
  // G9：幽灵会员怪用榜单 top3（剔除自己）；世界 Boss 缩放 = 榜首分（榜单越卷，首领越厚）
  if (Array.isArray(s.leaders)) {
    DATA.leaders = s.leaders.filter(l => l && l.score > 0 && l.openid !== DATA.selfId).slice(0, 3)
    const top = DATA.leaders.length ? Math.max.apply(null, DATA.leaders.map(l => l.score)) : 0
    DATA.worldK = 1 + Math.min(0.5, top / 500)
  }
  if (s.save) DATA.save = s.save
  if (s.talent) {
    DT.atkMul = s.talent.atkMul; DT.hpMul = s.talent.hpMul; DT.regen = s.talent.regen
    DT.affinity = s.talent.affinity || DT.affinity
    DT.startFloor = s.talent.startFloor || 1
    if (s.view) DT.view = s.view
  }
  if (P && P.hp > 0) P.hp = Math.min(P.hp, pMaxHp())
  renderStartInfo()
  if (announce && prev && DATA.score !== prev) {
    toast('📡 天赋已更新：综合分 ' + prev + ' → <b>' + DATA.score + '</b> · 攻击 ×' + DT.atkMul.toFixed(2) + ' · 生命 ×' + DT.hpMul.toFixed(2))
    floater(P.x, P.y - 104, '▲ 真实身体数据已同步', '#9AD8F0', 13)
    SFX.upgrade()
  }
}
// 调试用模拟快照：折算公式与服务端 talentOf 完全同源（只把三曲线按比例还原）
function mockSnapshot (bonus) {
  const base = Math.max(0, Math.min(100, +(Q.get('score') || 82)))
  const score = Math.max(0, Math.min(100, base + (bonus || 0)))
  const str = score * 0.4, fat = score * 0.4, bmi = score * 0.2
  const r3 = v => Math.round(v * 1000) / 1000
  const lv = score >= 90 ? 10 : score >= 85 ? 9 : score >= 80 ? 8 : score >= 75 ? 7 : score >= 70 ? 6 : score >= 60 ? 5 : score >= 50 ? 4 : score >= 35 ? 3 : score >= 20 ? 2 : 1
  const titles = ['迷雾行者', '见习者', '锻炼者', '训练者', '强者', '精英', '大师', '宗师', '传奇', '满分试炼']
  return {
    changed: true, version: Date.now(),
    member: { name: Q.get('name') || '张伟', seed: Q.get('seed') || 'm0820' },
    ready: true,
    score: { total: score, lv, title: titles[lv - 1] },
    view: { fat: 0.3, muscle: Math.min(1, 0.35 + score / 160), sex: Q.get('sex') === 'f' ? 'f' : 'm' },
    talent: {
      atkMul: r3(1 + 0.30 * str / 40), hpMul: r3(1 + 0.25 * bmi / 20), regen: r3(0.008 * fat / 40),
      affinity: { blade: 0.86, heavy: 0.74, burst: 0.62 },
      startFloor: lv >= 8 ? 4 : lv >= 6 ? 3 : lv >= 4 ? 2 : 1
    },
    boss: { name: '李强', score: Math.min(100, 91 + Math.floor(score / 50)), openid: 'mock-boss' },
    leaders: [
      { name: '李强', score: Math.min(100, 91 + Math.floor(score / 50)), openid: 'mock-boss' },
      { name: '王芳', score: Math.min(99, score + 2), openid: 'mock-l2' },
      { name: '陈磊', score: Math.max(40, score - 6), openid: 'mock-l3' }
    ]
  }
}
// 数据链路就绪信号：?waitdata=1 调试用（initData 无论成败都会触发，autostart 等真实/失败结果再开局）
let DATA_READY_RES = null
const dataReady = new Promise(res => { DATA_READY_RES = res })
let INITD = false
async function initData () {
  if (INITD) return
  INITD = true
  try {
    await initDataReal()
  } catch (e) { console.warn('DATA-INIT', e && e.message) }
  if (DATA_READY_RES) { DATA_READY_RES(); DATA_READY_RES = null }
}
async function initDataReal () {
  // 模拟模式：?mock=1&score=82 —— 演示完整「天赋来自身体数据」链路，无需后端
  if (Q.get('mock')) {
    DATA.mode = 'mock'
    applySnapshot(mockSnapshot(0))
    toast('📡 模拟数据链路就绪（综合分 ' + DATA.score + ' · ' + DATA.title + '）· 每 3 层自动 +1 分')
    return
  }
  const ticket = Q.get('t')
  if (!ticket) {
    // 原生页路径：小程序登录态直连（/api 每次调用都由 code 解出会员身份）。
    // gameSnapshot/gameSaveGet/gameSavePut 服务端只依赖 me，不需要票会话；
    // DATA.session 用占位值满足引擎内部守卫（refreshData/cloudSave），服务端不读它。
    try {
      const s = await apiPost('gameSnapshot', {})
      DATA.session = 'native-login'; DATA.mode = 'real'
      applySnapshot(s)
      if (!s.ready) toast('📡 还没有身体数据，天赋保持中性 · 建议先在小程序录入体测')
      else toast('📡 已接入真实身体数据 · ' + DATA.name + ' ' + DATA.score + ' 分 · ' + DATA.title)
      if (s.save && s.save.data && s.save.data.bestFloor > 0) toast('☁ 云端存档：最佳第 ' + s.save.data.bestFloor + ' 层')
      mergeCloudSave(s.save)
      wardrobeLoad()                      // 角色档案预取（开局自动穿戴）
      if (runOfSave()) toast('☁ 上次没打完：第 ' + runOfSave().floor + ' 层可继续（装备与背包已在存档里）')
    } catch (e) {
      DATA.mode = 'local'
      console.warn('DATA-ERR|' + e.message)
      toast('📡 真实数据链路不可用，已使用本地体态：' + e.message)
    }
    renderStartInfo()
    return
  }
  try {
    const ex = await apiPost('gameSessionExchange', { token: ticket })
    DATA.session = ex.session; DATA.save = ex.save || null
    DATA.mode = 'real'
    // 票在地址栏里只活一次，换完立刻抹掉（避免分享/历史泄漏）
    try { history.replaceState(null, '', location.pathname + location.hash) } catch (e) {}
    const s = await apiPost('gameSnapshot', { session: DATA.session })
    applySnapshot(s)
    if (!s.ready) toast('📡 还没有身体数据，天赋保持中性 · 建议先在小程序录入体测')
    else toast('📡 已接入真实身体数据 · ' + DATA.name + ' ' + DATA.score + ' 分 · ' + DATA.title)
    if (ex.save && ex.save.data && ex.save.data.bestFloor > 0) toast('☁ 云端存档：最佳第 ' + ex.save.data.bestFloor + ' 层')
    mergeCloudSave(ex.save)            // 银行/天赋与云端取并（另一台设备练的进度不丢）
    wardrobeLoad()                     // 角色档案预取（开局自动穿戴）
    if (runOfSave()) toast('☁ 上次没打完：第 ' + runOfSave().floor + ' 层可继续（装备与背包已在存档里）')
  } catch (e) {
    DATA.mode = 'local'
    console.warn('DATA-ERR|' + e.message)
    toast('📡 真实数据链路不可用，已使用本地体态：' + e.message)
    renderStartInfo()
  }
}
// 进入新层的装载点：真实模式带 since 拉增量（无变化 → changed:false 极省流量）
async function refreshData () {
  if (DATA.mode === 'local' || DATA.refreshing) return
  if (DATA.mode === 'mock') {          // 模拟实时制：每 3 层综合分 +1，演示「练完下一层就变强」
    if (floor % 3 === 0) applySnapshot(mockSnapshot(Math.floor(floor / 3)), true)
    return
  }
  DATA.refreshing = true
  try {
    // 原生登录态（session='native-login' 占位）不带 session：服务端 openidFor 见到 session
    // 就走 verifySession，占位值必失败 → 「数据同步失败」。带 wx code 走老路径即可。
    const s = await apiPost('gameSnapshot', DATA.session !== 'native-login'
      ? { session: DATA.session, since: DATA.version }
      : { since: DATA.version })
    if (s.changed) applySnapshot(s, true)
    else DATA.version = s.version || DATA.version
  } catch (e) {
    toast('📡 数据同步失败，沿用上一层天赋（' + e.message + '）')
  } finally { DATA.refreshing = false }
}
// 云端存档（乐观锁；冲突时以服务端为准，不覆盖别人/别设备的进度）
//   withRun=true ：局内进度（层数/装备/背包），每次换层自动写，用于「继续上次」
//   withRun=false：死亡结算，只留银行/天赋/最佳层数
// ---------- 角色档案（装备衣柜）：开局自动穿戴 + 变更防抖同步（服务端 member_wardrobe） ----------
let WARDROBE = null
let wardrobeTimer = null
let EQ_MIGRATED = 0          // 1.9.8：本次开局从旧 12 件档案挪进仓库的件数（开局提示后清零）
async function wardrobeLoad () {
  WARDROBE = localWardrobeGet() || null     // 本地兜底：离线 / 服务端未部署也有档案
  if (DATA.mode !== 'real') return
  try {
    const local = WARDROBE
    const r = await apiPost('wardrobeGet', DATA.session && DATA.session !== 'native-login' ? { session: DATA.session } : {})
    // 1.8.3：本地档案比服务端新时不许旧云端覆盖（换武器已立即落盘，服务端写入可能仍在途）
    if (r && (Array.isArray(r.eq) || r.weapons)) {
      const lt = Number(local && local.updatedAt) || 0
      const rt = Number(r.updatedAt) || 0
      WARDROBE = rt >= lt ? r : local
    }
  } catch (e) { /* 保留本地 */ }
  WARDROBE_LOADED = true
  stashLoad()                                // 合并装载：局中途完成也安全
}
function wardrobeScore () {
  return weaponScoreAll() + P.eq.reduce((a, it) => a + itemScore(it), 0)
}
function wardrobePersist (immediate) {
  if (!P) return
  const snap = {
    session: DATA.session && DATA.session !== 'native-login' ? DATA.session : undefined,
    eq: P.eq.slice(0, 12).map(it => ({ name: it.name, c: it.c, k: it.k, v: it.v, txt: gearTxt(it), pfx: it.pfx || 0, score: itemScore(it), slot: slotOf(it) })),
    weapon: WEAPONS[P.weapon] ? WEAPONS[P.weapon].n : '',
    weapons: {                                // 双持武器原样持久化（kind/rar/bon + 展示名）
      main: Object.assign({}, mainW(), { n: WEAPONS[P.weapon] ? WEAPONS[P.weapon].n : '' }),
      off: offW() ? Object.assign({}, offW(), { n: WEAPONS[P.off.kind] ? WEAPONS[P.off.kind].n : '' }) : null
    },
    look: Object.assign({}, P.look),          // 1.8.8：五官时装随角色档案持久化
    // 1.9.7：仓库永久保存；还没装载过就不带（服务端保留原值），避免空仓库覆盖云端
    stash: STASH_READY ? STASH.slice(0, STASH_MAX) : undefined,
    score: wardrobeScore(),
    updatedAt: Date.now()                     // 1.8.3：档案新鲜度（ms），供 wardrobeLoad 比较
  }
  // 1.8.3：同步内存档案！旧版只写本地/云端，WARDROBE 仍是开局时的旧值，
  // 重新开局 applyWardrobe() 会把刚换的武器改回去（1 技能又变回旧武器的技能）。
  if (!STASH_READY && WARDROBE && Array.isArray(WARDROBE.stash)) snap.stash = WARDROBE.stash
  WARDROBE = snap
  localWardrobeSet(snap)                      // 本地始终写（不依赖服务端）
  if (DATA.mode !== 'real') return
  clearTimeout(wardrobeTimer)
  if (immediate) apiPost('wardrobeSave', snap).catch(() => {})
  else wardrobeTimer = setTimeout(() => apiPost('wardrobeSave', snap).catch(() => {}), 5000)
}
// 存档 / 衣柜 → 开局自动穿戴（装备同词缀只取评分最高；武器主副手原样恢复）
function applyWardrobe () {
  if (!WARDROBE) return
  const eqs = Array.isArray(WARDROBE.eq) ? WARDROBE.eq : []
  if (eqs.length) {
    // 1.9.8：按 5 个部位各取评分最高的一件；旧档多出来的件进仓库（不丢）
    const fit = fitEq(eqs)
    P.eq = fit.eq
    let moved = 0
    for (const it of fit.extra) if (stashPut({ type: 'gear', item: it })) moved++
    if (moved) { EQ_MIGRATED += moved }
  }
  // 1.8.8：五官时装随角色档案恢复（老档案没有 look 字段就用默认）
  if (WARDROBE.look && typeof WARDROBE.look === 'object') {
    P.look = Object.assign({}, P.look, WARDROBE.look)
  }
  const w = WARDROBE.weapons || {}
  let src = w.main
  if (!src && WARDROBE.weapon) {            // 旧档案只存中文武器名 → 反查 kind
    const hit = Object.keys(WEAPONS).find(k => WEAPONS[k].n === WARDROBE.weapon)
    if (hit) src = { kind: hit, rar: 0, bon: null }
  }
  const m = normWeapon(src)
  if (m) { P.weapon = m.kind; P.wr = m.rar; P.wb = m.bon }
  P.off = normWeapon(w.off)
  P.skillCd = 0; P.skillCd2 = 0
}
// 成就上报（一局一票）：局末把本局原始数据交给服务端，成就判定与排行榜全部由服务端算。
// runId 用开局时间戳 + 随机串，同一局只会 die 一次，天然一票；重复调用由 achReported 拦住。
function achReport () {
  if (DATA.mode !== 'real' || BOT || achReported) return
  achReported = true
  const coop = COOP.run ? coopCount() : 1
  apiPost('achReport', {
    session: DATA.session && DATA.session !== 'native-login' ? DATA.session : undefined,
    runId: 'r' + runT0.toString(36) + Math.random().toString(36).slice(2, 8),
    floor, kills,
    boss: bossKills,
    gearCount: P.eq.length,
    power: wardrobeScore(),
    coop,
    bigbag: !!P.ach
  }).then(res => {
    if (!res) return
    ACH_LAST = res
    if (res.newUnlocked && res.newUnlocked.length) {
      if (DEAD) { DEAD = Object.assign({}, DEAD, { newAch: res.newUnlocked }); HOST.ui({ dead: DEAD }) }
      toast('🏆 解锁 ' + res.newUnlocked.length + ' 项成就：' + res.newUnlocked.map(a => a.name).slice(0, 2).join(' · '))
    }
  }).catch(e => console.warn('ACH-ERR|' + e.message))
}
let ACH_LAST = null
function cloudSave (withRun) {
  if (DATA.mode !== 'real' || !DATA.session) return
  const prevBest = (DATA.save && DATA.save.data && DATA.save.data.bestFloor) || 0
  const payload = {
    v: 2,
    bestFloor: Math.max(prevBest, floor), lastFloor: floor, kills, at: Date.now(),
    bank: SAVE.bank, tal: SAVE.tal
  }
  if (withRun && (state === 'play' || state === 'bag' || state === 'choice')) {
    payload.run = {
      floor, kills, gain: Math.floor(runGain),
      weapon: P.weapon, wr: P.wr || 0,
      weapons: { main: mainW(), off: offW() },   // 双持武器原样存档（含加成，不再重算）
      look: Object.assign({}, P.look),           // 1.8.8：五官时装随局存档（恢复局原样还原）
      bagMax: BAG_MAX, bigCnt: P.bigCnt || 0, ach: !!P.ach,
      ups: P.ups.slice(0, 60),                   // 1.9.8：训练卡（恢复局重放）
      hpFrac: Math.max(0.15, Math.min(1, P.hp / pMaxHp())),
      // 只存渲染必需字段，控制体积（服务端上限 32KB）
      eq: P.eq.slice(0, 12).map(it => ({ name: it.name, c: it.c, k: it.k, v: it.v, txt: it.txt, pfx: it.pfx || 0 })),
      // 1.9.7：统一 normEntry（原来外观条目会被当成 gear 存，恢复局后变成坏件）
      bag: P.bag.slice(0, 24).map(normEntry).filter(Boolean)
    }
  } else {
    payload.run = null
  }
  // 原生登录态不带 session（占位值会被服务端 verifySession 拒掉），身份由 wx code 解出
  apiPost('gameSavePut', Object.assign({ version: (DATA.save && DATA.save.version) || 0, save: payload },
    DATA.session !== 'native-login' ? { session: DATA.session } : {}))
    .then(r => {
      if (r.conflict) { DATA.save = r.save; toast('☁ 存档已在其他设备更新，本次不覆盖') }
      else { DATA.save = { data: payload, version: r.version }; DATA.saves++ }
    })
    .catch(() => { /* 断线容忍：本地已存档，下次进入再同步 */ })
}
// 云端存档并入本地：银行取大、天赋逐项取高（跨设备继续养成，不做回退）
function mergeCloudSave (save) {
  const d = save && save.data
  if (!d) return false
  let changed = false
  if (Number(d.bank) > SAVE.bank) { SAVE.bank = Number(d.bank); changed = true }
  if (d.tal && typeof d.tal === 'object') {
    Object.keys(SAVE.tal).forEach(k => {
      const v = Number(d.tal[k]) || 0
      if (v > SAVE.tal[k]) { SAVE.tal[k] = v; changed = true }
    })
  }
  if (changed) { persist(); renderStartInfo() }
  return changed
}

/* ================= 音效（预生成 WAV，经 HOST 通道播放） ================= */
// 小程序无 WebAudio：音效资产由 scripts/gen-game-audio.js 预合成（miniprogram/audio/*.wav），
// host.js 用 wx.createInnerAudioContext 池播放；浏览器测试壳无 wx 时静默降级。
let MUTED = Q.get('mute') === '1'
function sfx (name, arg) { try { HOST.sfx(name, arg) } catch (e) {} }
const SFX = {
  swing () { sfx('swing') },                                        // 挥击破空
  hit (crit) { sfx(crit ? 'crit' : 'hit') },                        // 命中（暴击加重）
  shoot () { sfx('shoot') },                                        // 弹道出膛
  cast () { sfx('cast') },                                          // 施法
  quake () { sfx('quake') },                                        // 砸地重响
  pickup () { sfx('pickup') },                                      // 拾取
  hurt () { sfx('hurt') },                                          // 玩家受击
  upgrade () { sfx('upgrade') },                                    // 升级/加点
  boom () { sfx('boom') },                                          // 自爆/死亡
  jump () { sfx('jump') },                                          // 起跳
  dash () { sfx('dash') },                                          // 突进/冲刺
  chant () { sfx('chant') },                                        // 首领蓄力咏唱
  freeze () { sfx('freeze') },                                      // 冰冻碎裂
  click () { sfx('click') },                                        // 界面点击
  clear () { sfx('clear') }                                         // 清空背包
}

let joy = null // {ox,oy,dx,dy,id}  id=触摸 identifier（多点触控：摇杆手指与按钮手指互不干扰）
// 摇杆输入由页面 bindtouch* 调 onPointerDown/Move/Up 转发（见文件末尾导出）；
// id 缺省（H5 鼠标）时行为与单点一致
function onPointerDown (x, y, id) {
  // 触摸即复活：用户能摸到屏幕 = 页面必然可见。若因 onShow 未触发（开发者工具焦点切换、
  // iOS 生命周期怪癖）导致 pause 后卡在 STOP=true，这里直接把帧链拉起来，杜绝无声冻结。
  // 但「玩家主动暂停」只能由暂停面板的继续按钮解除，不能被随手一摸绕过。
  if (STOP && STARTED) {
    STOP = false
    last = Date.now()
    scheduleFrame()
  }
  joy = { ox: x, oy: y, dx: 0, dy: 0, id: id == null ? null : id }
}
function onPointerMove (x, y, id) {
  if (!joy) return
  if (id != null && joy.id != null && id !== joy.id) return   // 不是摇杆那根手指
  joy.dx = x - joy.ox; joy.dy = y - joy.oy
}
function onPointerUp (id) {
  if (!joy) return
  if (id != null && joy.id != null && id !== joy.id) return   // 抬起的是按钮手指，摇杆保持
  joy = null
}
function inputDir () {
  if (BOT) return botDir()
  let x = 0, y = 0
  if (keys['a'] || keys['arrowleft']) x -= 1
  if (keys['d'] || keys['arrowright']) x += 1
  if (keys['w'] || keys['arrowup']) y -= 1
  if (keys['s'] || keys['arrowdown']) y += 1
  if (joy) { const l = Math.hypot(joy.dx, joy.dy); if (l > 8) { x = joy.dx / l; y = joy.dy / l } }
  const l = Math.hypot(x, y); return l > 1 ? { x: x / l, y: y / l } : { x, y }
}
// bot：走向最近怪，进入攻击距离内绕圈拉扯（简单 kiting）
let botOrbit = 1
function botDir () {
  if (state !== 'play') return { x: 0, y: 0 }
  if (portal) { // 清层后走向传送门
    const d = dist(P, portal) || 1
    return { x: (portal.x - P.x) / d, y: (portal.y - P.y) / d }
  }
  let best = null, bd = 1e9
  for (const m of M) { const d = dist(m, P); if (d < bd) { bd = d; best = m } }
  if (!best) return { x: 0, y: 0 }
  const dx = (best.x - P.x) / bd, dy = (best.y - P.y) / bd
  const ring = pRange() * 0.65
  if (bd > ring + 14) return { x: dx, y: dy }
  if (bd < ring - 14) return { x: -dx, y: -dy }
  if (rnd() < 0.008) botOrbit = -botOrbit
  return { x: -dy * botOrbit, y: dx * botOrbit }
}
function paceLog (ev, extra) {
  if (!BOT) return
  const t = SIMT.toFixed(1)
  const hp = (Math.max(0, P.hp) / pMaxHp() * 100).toFixed(0)
  const line = ev + '@F' + floor + '/' + t + 's/hp' + hp + '%'
  console.log('[pace] ' + line + (extra ? ' ' + extra : ''))
  PACE.push(line)
}
let FR = 0
const PACE = []
let SIMT = 0 // bot 仿真时钟（秒）
let STOP = false // 同步仿真模式下停掉 rAF 渲染循环
// 1.8.0：合作是即时的，不再提供玩家主动暂停；只有切后台的技术性帧冻结（onHide/onShow 自动续帧）

/* ================= 生成 ================= */
function pickFamily () {
  const w = CAT_W(floor)
  const pool = FAM.filter(f => rnd() < w[f[6]] * 2.2)
  const arr = pool.length ? pool : FAM
  return arr[Math.floor(rnd() * arr.length)]
}
function spawnMonster (famIdx, x, y, opts) {
  const f = FAM[famIdx]; const o = opts || {}
  const scale = Math.pow(1.115, floor - 1), ascale = Math.pow(1.085, floor - 1)
  const hp = f[2] * scale * (o.hpMul || 1), atk = f[3] * ascale * (o.atkMul || 1) * MONCFG.dmgBase
  const mon = {
    fam: famIdx, x, y, r: f[5] * (o.size || 1),
    hp, maxHp: hp, atk, spd: f[4] * (o.spdMul || 1),
    sp: f[7], boss: !!o.boss, mini: !!o.mini, gen: o.gen || 0,
    // 归属仲裁 id：每层初始怪（gen=0）按生成序号编号，双方种子一致 → 序号一致；
    // 动态怪（裂变/召唤 gen>0）双方必然错位，mid=-1 不参与仲裁
    mid: o.gen ? -1 : MSEQ++,
    hitT: 0, atkT: rnd() * 0.6, shootT: 1 + rnd(), regenT: 0, thornT: 0, enraged: false, flash: 0, squash: 0,
    walkT: rnd() * Math.PI * 2, dustT: rnd() * 0.3,   // 行走摇摆相位 / 扬尘计时（随机初相避免整齐划一）
    // 怪物技能：低几率施放（加速/跳跃/突进，带 0.55s 施法前奏）；首领另计咏唱冷却
    skillT: 6 + rnd() * 8, cast: null, haste: 0,
    // 低血恐惧（惊慌逃离）：fear={t} 计时，fearCd 防止连续触发；贴身绕游方向
    fear: null, fearCd: 0, strafeDir: 0,
    jt: 0, jx0: 0, jy0: 0, jx1: 0, jy1: 0, dashT: 0, dvx: 0, dvy: 0,
    // 卡障绕行：stkT 采样计时 / stkN 连续卡住次数 / detourT 绕行剩余时间
    stkT: 0, stkX: null, stkY: null, stkN: 0, detourT: 0,
    castT: o.boss ? 5 + rnd() * 3 : 0
  }
  // 1.8.0：狂暴（追击更快、出手更频、几乎不恐惧）
  if (MONCFG.aggro === 'frenzy') {
    mon.spd *= 1.3
    mon.atkT = rnd() * 0.25
    mon.skillT = 3 + rnd() * 4
    mon.fearCd = 9999
  }
  if (o.wave != null) mon.wave = o.wave
  // 逐批：mid 在生成时一次性分配，未登场的先搁在 M_DORMANT，双方序号始终一致
  if (o.dormant) M_DORMANT.push(mon)
  else M.push(mon)
  if (OB.length) obPush(mon, mon.r)   // 出生点避障
}
function edgePos () {
  const CW = WW || W, CH = WH || H
  const m = 80
  if (ARENA.shape !== 'rect') {   // 圆形/椭圆：沿场地边缘一圈刷怪
    const a = rnd() * Math.PI * 2, rr = 0.80 + rnd() * 0.12
    return {
      x: ARENA.cx + Math.cos(a) * ARENA.rx * rr,
      y: ARENA.cy + Math.sin(a) * ARENA.ry * rr
    }
  }
  const side = Math.floor(rnd() * 4)
  if (side === 0) return { x: m + rnd() * (CW - 2 * m), y: m }
  if (side === 1) return { x: CW - m, y: m + rnd() * (CH - 2 * m) }
  if (side === 2) return { x: m + rnd() * (CW - 2 * m), y: CH - m }
  return { x: m, y: m + rnd() * (CH - 2 * m) }
}
// G9 幽灵会员怪：榜单上的真人做成「缩小版镜像」精英——体型/血量随其综合分连续变化，
// 全员程序化绘制（hero 体态 + avatar 头像 + nameTag 名牌），不引入任何图片素材。
function spawnGhost (leader, x, y) {
  const sc = Math.max(0, Math.min(100, Number(leader.score) || 60))
  spawnMonster(Math.floor(rnd() * FAM.length), x, y, { hpMul: 1.5, atkMul: 0.8, size: 0.82 })
  const m = M[M.length - 1]
  m.ghost = true
  m.boss = false
  // 分越高：血量越厚、出手越重、肌肉越明显、体脂越低（和服务端 scoreBody 的语义一致）
  m.maxHp = m.hp = m.hp * (0.62 + sc / 130)
  m.atk *= 0.7 + sc / 220
  m.spd *= 0.92
  m.gfat = Math.max(0.12, Math.min(0.55, 0.66 - sc / 260))
  m.gmus = Math.max(0.22, Math.min(0.95, 0.28 + sc / 150))
  let h = 5381
  const sd = String(leader.openid || leader.name || 'ghost')
  for (let i = 0; i < sd.length; i++) h = ((h * 33) ^ sd.charCodeAt(i)) >>> 0
  m.gsex = h % 2 ? 'f' : 'm'
  m.mname = leader.name + ' · 幽灵'; m.mseed = sd; m.mscore = sc
  m.blinkT = 3 + rnd() * 2
}
let BGM_TRACK = 'field'          // 1.8.2：当前 BGM 轨道 'field' | 'boss'
function syncBgm (isBoss) {
  BGM_TRACK = isBoss ? 'boss' : 'field'
  try { if (!MUTED) HOST.bgm('play', BGM_TRACK) } catch (e) {}
}
function spawnWave () {
  // 1.8.6：房主是世界权威 —— 用「房间人数」定尺寸（不是 6s 活跃数），并写入 COOP.hostPn，
  // 随后 initWorld() 和下发的 wave 都用它，非房主端据此得到同一张地图。
  if (COOP.run && COOP.host) {
    COOP.hostPn = Math.min(6, Math.max(1, COOP.peers.size + 1))
    COOP.hostVer = (COOP.hostVer | 0) + 1     // 1.8.6：新一层 → 层版本号递增（2s 重发时保持不变）
  }
  initWorld(); genObstacles()          // 每层按当前人数重设世界尺寸/场地形状与障碍布局
  if (COOP.run) {                      // 换层时刷新 HUD 的场地角标（人数变化 → 地图随之缩放）
    try { HOST.ui({ coopCnt: coopCount(), coopArena: ARENA.shape === 'circle' ? '圆形' : '椭圆' }) } catch (e) {}
  }
  MSEQ = 0                             // 归属仲裁序号每层重置（双方同种子 → 初始怪序号一致）
  M_DORMANT = []; WAVE_CUR = 0        // 1.8.0：逐批登场队列每层清空
  cleared = false; portal = null
  const isBoss = floor % 5 === 0
  const ghosts = DATA.leaders || []
  syncBgm(isBoss)                // 1.8.2：按层切 BGM（同轨换层不打断）
  // 合作局：怪物血量按并肩人数缩放（×1.5/人，上限 ×2.5），两人的层不会秒空
  const pn = COOP.run ? Math.max(1, COOP.peers.size + 1) : 1
  const coopHp = COOP.run ? 1 + 0.5 * Math.min(3, pn - 1) : 1
  if (isBoss) {
    const fi = Math.floor(rnd() * FAM.length)
    const p = edgePos()
    // 镜像 Boss（← leaderboard 实时第一名）：综合分越高血量越厚（+0~60%），名字实时带分数
    const bm = DATA.boss
    const hpBoost = (bm ? 1 + Math.min(0.6, Math.max(0, (bm.score - 60) / 250)) : 1) * DATA.worldK
    spawnMonster(fi, p.x, p.y, { boss: true, size: MONCFG.bossScale, hpMul: 3.5 * hpBoost * coopHp, atkMul: 1.35 * DATA.worldK })
    if (bm) {
      const mb = M[M.length - 1]
      mb.mname = bm.name + ' 的镜像'; mb.mseed = bm.openid || bm.name; mb.mscore = bm.score
    }
    for (let i = 0; i < BOSS_ADDS; i++) { const q = edgePos(); spawnMonster(Math.floor(rnd() * FAM.length), q.x, q.y, { hpMul: 0.6 * coopHp, size: 0.85 }) }
    // 世界 Boss 战：榜单 2、3 名化为「幽灵护法」随首领登场
    ghosts.slice(0, 2).forEach(g => { const q = edgePos(); spawnGhost(g, q.x, q.y) })
    // 1.8.2 大字广播：特殊 Boss（榜首镜像 / 幽灵护法）红色警示，普通首领金色
    if (bm) announce('⚠ 世界首领降临', '榜首「' + bm.name + '」的镜像 · ' + bm.score + ' 分 · 血量 ×' + hpBoost.toFixed(2), 'special')
    else if (ghosts.length) announce('⚠ 幽灵护法现身', '榜单高手 ×' + Math.min(2, ghosts.length) + ' 随首领登场', 'special')
    else announce('⚔ 首领来袭', FAM[fi][0] + ' · 首领 · 第 ' + floor + ' 层', 'boss')
    toast('⚔ 首领出现 · 第 ' + floor + ' 层')
  } else {
    // 1.8.0：数量由后台设定（0 = 内置公式）；逐批时全部一次生成、mid 一次分配，
    // 后续批次只做「登场演出」，避免延迟随机刷怪破坏合作归属仲裁。
    // 2.0：后台数量（≤80）照数刷满；场上同时最多 MON_CAP_TOTAL 只（防掉帧），
    //   「一次性出现」超过同屏上限时，多出的自动排成后续批次，清完一批再上下一批
    const n = MONCFG.count > 0
      ? Math.min(MONCFG.count, 80)
      : Math.min(MON_BASE + Math.floor(floor * MON_PER_FLOOR), MON_CAP_LAYER)
    const batchSize = MONCFG.mode === 'wave'
      ? Math.min(MON_CAP_TOTAL, Math.max(3, Math.ceil(n / 3)))
      : (n > MON_CAP_TOTAL ? MON_CAP_TOTAL : 0)
    for (let i = 0; i < n; i++) {
      const p = edgePos()
      const wave = batchSize ? Math.floor(i / batchSize) : 0
      spawnMonster(FAM.indexOf(pickFamily()), p.x, p.y, {
        hpMul: (i < 2 && floor > 2 ? 1.3 : 1) * coopHp,
        wave, dormant: wave > 0
      })
    }
    // 幽灵会员：每层 35% 概率来一位榜单对手（第 2 层起，给新手留缓冲）
    if (floor >= 2 && ghosts.length && (Q.get('ghost') || rnd() < 0.35)) {
      const g = ghosts[Math.floor(rnd() * ghosts.length)]
      const q = edgePos(); spawnGhost(g, q.x, q.y)
      toast('👻 幽灵会员 · ' + g.name + ' ' + g.score + ' 分')
    }
  }
  // 1.8.6：房主把本层完整规格广播给全员（怪物种类/坐标/血量 + 障碍 + 人数）——
  // 非房主收到后重建，从此两端看到同一批怪、同一张地图、同一层。
  if (COOP.run && COOP.host) hostBroadcastWave()
}

/* ================= 战斗 ================= */
function hurtMonster (m, dmg, crit, src) {
  if (m.sp.dodge && rnd() < m.sp.dodge) { floater(m.x, m.y - m.r - 6, '闪避', '#9AD0F0', 12); return }
  const real = dmg * (1 - (m.sp.armor || 0))
  m.hp -= real; m.flash = 0.14
  // 打击感：击退（不可动怪除外）+ 受击挤压 + 顿帧（暴击更长）+ 暴击屏震
  if (src && !m.sp.immobile) {
    const d = Math.hypot(m.x - src.x, m.y - src.y) || 1
    const kb = crit ? 15 : 7
    m.x = Math.max(16, Math.min(WW - 16, m.x + (m.x - src.x) / d * kb))
    m.y = Math.max(56, Math.min(WH - 16, m.y + (m.y - src.y) / d * kb))
  }
  if (!m.sp.immobile) m.squash = 0.16
  HITSTOP = Math.min(0.09, HITSTOP + (crit ? 0.06 : 0.02))
  if (crit) { shake = Math.min(10, shake + 2) }
  SFX.hit(crit)
  FX.push({ kind: 'hit', x: m.x, y: m.y - m.r * 0.3, t: 0, life: 0.45, S: Math.max(26, m.r * 1.1) + (crit ? 10 : 0) })
  if (crit) FX.push({ kind: 'crit', x: m.x, y: m.y - m.r - 28, t: 0, life: 0.8, v: Math.round(real) })
  else floater(m.x + (rnd() - 0.5) * 14, m.y - m.r - 8, Math.round(real) + '', '#F0E8D8', 13)
  if (m.sp.thorn && m.thornT <= 0) { m.thornT = 0.6; hurtPlayer(m.atk * m.sp.thorn, '尾刺') }
  if (m.sp.rage && !m.enraged && m.hp < m.maxHp * 0.3) { m.enraged = true; m.atk *= 1.5; m.spd *= 1.3; floater(m.x, m.y - m.r - 14, '狂暴!', '#E05A4E', 15) }
  // 低血恐惧：非首领/非不可动怪，血量 < 32% 时受伤瞬间低几率惊慌逃离（每人有冷却，首领与炮台免疫）
  if (MONCFG.aggro !== 'frenzy' && !m.boss && !m.sp.immobile && !m.fear && m.hp > 0 && m.hp < m.maxHp * 0.32 && m.fearCd <= 0 && rnd() < 0.16) {
    m.fear = { t: 1.4 + rnd() * 1.2 }
    m.fearCd = 7 + rnd() * 4
    m.cast = null                                   // 恐惧打断施法
    floater(m.x, m.y - m.r - 20, '恐惧!', '#F0E0A0', 14)
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.4, c: '#F0E0A0' })
    SFX.jump()
  }
  if (m.hp <= 0) killMonster(m)
}
// 1.8.0：当前批清空后，下一批从待登场队列进入战场（mid 不变，合作归属仲裁安全）
function advanceWave () {
  // 1.8.6：非房主的逐批登场完全由房主快照驱动（快照里出现某个 mid = 房主已放它上场），
  // 否则两端各按自己的节奏放怪，wave 模式下又会重新分叉。
  if (COOP.run && !COOP.host) return
  if (!M_DORMANT.length || M.length) return   // 2.0：一次性模式超同屏上限时也会有后续批次
  const next = M_DORMANT[0].wave
  let moved = 0
  for (let i = M_DORMANT.length - 1; i >= 0; i--) {
    const m = M_DORMANT[i]
    if (m.wave !== next) continue
    M.push(m); M_DORMANT.splice(i, 1); moved++
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.5, S: m.r * 2.4, c: '#E06050' })
  }
  if (moved) { WAVE_CUR = next; toast('⚔ 第 ' + (next + 1) + ' 波 · ' + moved + ' 只怪物登场'); SFX.chant() }
}
function killMonster (m, byPeer) {
  const i = M.indexOf(m)
  if (i >= 0) M.splice(i, 1)
  else {
    const j = M_DORMANT.indexOf(m)
    if (j < 0) return
    M_DORMANT.splice(j, 1)
  }
  advanceWave()
  const boss = !!m.boss
  // 首领：慢镜倒下（1.2s 倾倒 + 1.8s 下沉淡出）；普通怪沿用 0.45s + 0.65s
  CORPSES.push({ fam: m.fam, x: m.x, y: m.y, r: m.r, t: 0,
    life: boss ? 3.0 : 1.1, fall: boss ? 1.2 : 0.45, blast: boss ? 0 : 2,
    boss, ghost: !!m.ghost, gfat: m.gfat, gmus: m.gmus, gsex: m.gsex, dir: m.x >= P.x ? 1 : -1 })
  if (CORPSES.length > 18) {   // 首领尸体优先保留，别被后续小怪挤掉
    const bi = CORPSES.findIndex(c => !c.boss)
    CORPSES.splice(bi < 0 ? 0 : bi, 1)
  }
  // 1.9.8 击杀爆点：亮色火花 + 一圈快速白环（原来 7 粒土黄碎屑，暗地板上几乎看不见）
  for (let k = 0; k < 12; k++) PT.push({ x: m.x, y: m.y, vx: (rnd() - 0.5) * 240, vy: (rnd() - 0.5) * 240 - 30, t: 0, life: 0.35 + rnd() * 0.3, r: 2.5 + rnd() * 2.5, c: k % 3 === 0 ? '#FFF2D0' : k % 3 === 1 ? '#F0B060' : '#E06050' })
  if (!m.boss) FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.22, S: m.r * 2.2, c: '#FFF2D0' })
  if (boss) {
    // 击破瞬间：三层扩散冲击波 + 金色碎屑 + 强屏震（后续 0.55s / 1.35s 还有两波余爆，见 update 尸体循环）
    shake = Math.min(14, shake + 9)
    SFX.boom()
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.75, S: m.r * 3.2, c: '#FFF0C0' })
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.85, S: m.r * 4.8, c: '#F0B840' })
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.95, S: m.r * 6.4, c: '#E06050' })
    for (let k = 0; k < 26; k++) PT.push({ x: m.x, y: m.y, vx: (rnd() - 0.5) * 280, vy: (rnd() - 0.5) * 280 - 40, t: 0, life: 0.7 + rnd() * 0.7, r: 2 + rnd() * 3, c: k % 3 ? '#F0C860' : '#FFF0C0' })
    floater(m.x, m.y - m.r * 2.4, '⚔ 首领击破', '#F0C860', 18)
  }
  // 1.8.6：登记已判死的 mid（含队友击杀），否则房主随后 100ms 的快照会把尸体又补回来，
  // 表现为「打死一只怪又原地复活」。10s 后自动过期清理。
  if (COOP.run && !m.gen && m.mid >= 0) COOP.deadMid.set(m.mid, Date.now())
  // 敌人归属仲裁：byPeer = 队友先打死（kill 事件带回），本地只做尸体演出，
  // 不计击杀 / 不上收益 / 不掉落 / 不触发家族特性 —— 防止双方重复结算。
  if (byPeer) return
  kills++
  // 1.9.8 燃脂爆裂：击杀点小范围爆炸（可连锁，场上怪数有硬上限，不会无限递归）
  if (P.blastLv > 0) {
    const bd = pAtk() * (0.4 + 0.25 * (P.blastLv - 1))
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: 80, c: '#F08A40' })
    for (const o of M.slice()) if (M.indexOf(o) >= 0 && dist(o, m) < 80 + o.r) hurtMonster(o, bd, false, m)
  }
  coopRelay({ k: 'kill', mid: (m.gen ? -1 : m.mid), x: Math.round(m.x), y: Math.round(m.y) })
  if (pLeech() > 0) P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * pLeech())
  if (m.boss) { bossKills++; P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.4); toast('⚔ 首领击破 · 回血 40%') }
  // 幽灵会员：必掉一件装备（打榜单对手有额外回报）
  if (m.ghost) {
    dropEquip(m.x, m.y)
    toast('👻 击破 ' + (m.mname || '幽灵会员').replace(' · 幽灵', '') + ' · 必掉装备')
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.6, S: m.r * 3, c: '#B078F0' })
  }
  // 家族特性
  if (m.sp.split && m.gen === 0) {
    for (let k = 0; k < m.sp.split && M.length < MON_CAP_TOTAL; k++) spawnMonster(m.fam, m.x + (rnd() - 0.5) * 40, m.y + (rnd() - 0.5) * 40, { mini: true, gen: 1, hpMul: 0.3, size: 0.6, atkMul: 0.7 })
  }
  if (m.sp.explode) {
    if (dist(m, P) < 130) hurtPlayer(m.atk * m.sp.explode, '自爆')
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.5, S: 70 })
    SFX.boom()
  }
  if (m.sp.swarm && M.length < MON_CAP_TOTAL && rnd() < 0.3) spawnMonster(m.fam, m.x + (rnd() - 0.5) * 30, m.y + (rnd() - 0.5) * 30, { mini: true, gen: 1, hpMul: 0.4, size: 0.6 })
  // 掉落：怪多了但装备要稀缺 —— 普通怪掉率压到很低并给幸运/合作加成设硬顶；
  // 首领必掉武器、幽灵会员必掉装备作为保底，避免完全拿不到装备
  const coopDropMul = COOP.run ? Math.min(DROP.coopCap, 1 + DROP.coopPerPeer * (coopCount() - 1)) : 1
  const equipChance = Math.min(DROP.equipCap, DROP.equip + pLuck() * DROP.equipLuck) * coopDropMul
  const weaponChance = Math.min(DROP.weaponCap, DROP.weapon + pLuck() * DROP.weaponLuck) * coopDropMul
  if (!m.mini && rnd() < equipChance) dropEquip(m.x, m.y)
  // 1.8.8：五官时装 —— 普通怪小概率、首领必掉一件（纯外观，不影响数值平衡）
  if (m.boss || (!m.mini && rnd() < LOOK_DROP)) dropLookItem(m.x, m.y)
  // 武器掉落：普通怪低概率，首领必掉（掉不同武器 → 拾取切换并获得专属技能）
  if (m.boss || (!m.mini && rnd() < weaponChance)) dropWeapon(m.x, m.y)
  // 健身包（背包扩容道具）：同步收紧，怪多不至于瞬间扩满背包
  if (m.boss ? rnd() < DROP.bossBag : (!m.mini && rnd() < Math.min(DROP.bagCap, DROP.bag + pLuck() * DROP.bagLuck))) DR.push({ bagexp: true, big: false, x: m.x + (rnd() - 0.5) * 30, y: m.y + (rnd() - 0.5) * 30, t: 0 })
  else if (m.boss ? rnd() < DROP.bossBigBag : (!m.mini && rnd() < Math.min(DROP.bigBagCap, DROP.bigBag + pLuck() * DROP.bigBagLuck))) DR.push({ bagexp: true, big: true, x: m.x + (rnd() - 0.5) * 30, y: m.y + (rnd() - 0.5) * 30, t: 0 })
}
// 拾取健身包：行李包扩容（健身包 +4 / 大背包 +8，上限 24）；大背包计入成就【负重行者】（4 个触发隐藏天赋）
function pickBagExp (d) {
  DR.splice(DR.indexOf(d), 1)
  const old = BAG_MAX
  BAG_MAX = Math.min(24, BAG_MAX + (d.big ? 8 : 4))
  SFX.pickup()
  FX.push({ kind: 'ring', x: d.x, y: d.y, t: 0, life: 0.5, S: d.big ? 78 : 66, c: d.big ? '#B078F0' : '#F0B840' })
  let prog = ''
  if (d.big) {
    P.bigCnt++
    prog = ' · 成就进度 <b style="color:#B078F0">' + Math.min(4, P.bigCnt) + '/4</b>'
    if (!P.ach && P.bigCnt >= 4) unlockAch()
  }
  toast('🎒 ' + (d.big ? '大背包' : '健身包') + ' · 行李包 ' + old + ' → ' + BAG_MAX + prog)
  FL.push({ x: P.x, y: P.y - 66, txt: '▲ 行李包扩容 +' + (BAG_MAX - old), c: d.big ? '#B078F0' : '#F0B840', s: 13, t: 0 })
}
// 成就【负重行者】：单局集齐 4 个大背包 → 隐藏天赋【乾坤袋】（负重训练反馈：全属性小幅提升 + 生命全满）
function unlockAch (silent) {
  P.ach = true
  P.atkMul *= 1.12; P.achHp = 1.12; P.atkSpd *= 1.10; P.crit += 0.03; P.luck += 0.10   // 1.9.8：攻速原为 *0.90（反向减速）
  P.hp = pMaxHp()
  if (silent) return                     // 从存档恢复：只补状态，不重播特效与提示
  SFX.upgrade()
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.8, S: 120, c: '#F0B840' })
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0.1, life: 0.7, S: 90, c: '#B078F0' })
  shake = Math.min(10, shake + 4)
  toast('🏆 成就「负重行者」· 隐藏天赋【乾坤袋】激活')
  FL.push({ x: P.x, y: P.y - 84, txt: '🏆 隐藏天赋【乾坤袋】激活!', c: '#F0B840', s: 16, t: 0 })
  paceLog('ACH', 'bigbags=4')
}
function hurtPlayer (dmg, src) {
  if (state !== 'play' || P.invT > 0) return // 全局受击无敌：包围时伤害封顶
  P.invT = 0.5
  let real = dmg * (1 - pDr())
  if (P.shield > 0) {                    // 1.9.8 铁人体魄：护盾先吸收
    const a = Math.min(P.shield, real)
    P.shield -= a; real -= a
    if (a > 0) floater(P.x + 14, P.y - 52, '护盾 -' + Math.round(a), '#7AC0E8', 12)
    if (real <= 0) { SFX.hit(false); return }
  }
  P.hp -= real; P.hurtT = 0.25; shake = Math.min(10, shake + 3)
  floater(P.x, P.y - 40, '-' + Math.round(real), '#E05A4E', 14)
  SFX.hurt()
  if (P.hp <= 0 && P.undyingLv && !P.undyingUsed) {   // 1.9.8 不屈意志：每层一次锁血
    P.undyingUsed = true
    P.hp = pMaxHp() * 0.3
    P.invT = 1.2
    FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.7, S: 110, c: '#B078F0' })
    FL.push({ x: P.x, y: P.y - 88, txt: '不屈意志!', c: '#B078F0', s: 17, t: 0 })
    SFX.upgrade()
    return
  }
  if (P.hp <= 0) die()
}
// 词缀数值格式化 / 已穿同词缀最强值（含当前武器加成）——拾取对比提示用
function fmtV (k, v) {
  const a = AFFIX.find(x => x[1] === k) || AFFIX[0]
  const pct = k.endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(k)
  return a[3] + (pct ? Math.round(v * 100) + '%' : v)
}
function bestEquipped (k) {
  let best = null
  if (P.wb && P.wb.k === k) best = P.wb
  for (const it of P.eq) if (it.k === k && (!best || it.v > best.v)) best = it
  return best
}
// ---- 部位战力评分：把 12 类词缀数值统一折算成「评分」（同层同稀有度下各词缀评分量级一致，同部位对比一目了然） ----
// 权重 = 满配基准值倒数 × 60 左右：普通件（floor1）约 10~25 分，深层传说件可上 60+；稀有度与层数天然放大评分
const SCORE_W = {
  'atk%': 150, 'hp%': 150,      // 输出/生存主词条，权重同级
  'aspd%': 260, 'spd%': 320,    // 频率类：攻速收益高于移速
  crit: 650, critd: 170,        // 暴击率/暴击伤害折算
  leech: 1300, regen: 3200,     // 续航类
  dr: 650,                      // 减伤（0.7 封顶，权重同暴击）
  range: 2.6,                   // 范围（整数值）
  luck: 260, cry: 170           // 收益类
}
function gearScore (k, v) { return Math.max(1, Math.round((v || 0) * (SCORE_W[k] || 150))) }
function itemScore (it) { return gearScore(it.k, it.v * GEAR_MUL) }   // 1.9.8：部位精简后单件 ×GEAR_MUL
function weaponScoreOf (bon, rar) { return bon ? gearScore(bon.k, bon.v) + [0, 6, 14, 24, 40][rar || 0] : 0 }  // 武器另加稀有度底分
// 1.8.8：五官时装掉落 —— 随机部位 + 随机造型，进包后可穿可脱（纯外观，无属性）
function dropLookItem (x, y) {
  const slot = LOOK_SLOTS[Math.floor(rnd() * LOOK_SLOTS.length)].k
  const set = LOOK_SETS[slot]
  const v = set[Math.floor(rnd() * set.length)]
  const item = {
    slot, id: v.id, rar: v.r,
    name: RAR[v.r][0] + ' · ' + v.n + '（' + LOOK_SLOT_LABEL[slot] + '）',
    c: RAR[v.r][1], txt: '外观 · ' + LOOK_SLOT_LABEL[slot]
  }
  if (P.bag.length < BAG_MAX) {
    P.bag.push({ type: 'look', item })
    SFX.pickup()
    FL.push({ x: P.x, y: P.y - 76, txt: '✨ ' + v.n, c: item.c, s: 11, t: 0 })
    toast('✨ <b style="color:' + item.c + '">' + item.name + '</b>')
  } else overflowToStash({ type: 'look', item }, '外观')
  P.hp = Math.min(pMaxHp(), P.hp)
}
function dropEquip (x, y) {
  const r = rnd(); let ri = 0; const th = [0.5, 0.8, 0.92, 0.98]
  while (ri < 4 && r > th[ri]) ri++
  const ai = Math.floor(rnd() * AFFIX.length)
  const a = AFFIX[ai], pct = a[1].endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(a[1])
  const scale = (1 + ri * 0.5) * (0.6 + floor * 0.035)
  const v = pct ? +(a[2] * scale).toFixed(3) : Math.round(a[2] * scale)
  // 前缀（风格流派）：名字与外观共用 —— 前缀决定实时渲染的纹饰画法
  const pfx = rollPfx(ri)
  const pf = GEAR_PFX[pfx]
  const item = {
    name: (pf.n ? pf.n + ' · ' : '') + RAR[ri][0] + ' · ' + a[0] + ITEM_NAMES[ai],
    c: RAR[ri][1], k: a[1], v, pfx,
    txt: a[3] + (pct ? Math.round(v * 100) + '%' : v)
  }
  item.txt = gearTxt(item)
  // 1.9.8 自动换装：部位空着直接穿；比身上那件评分高就自动换上（旧件回包 / 进仓库）；否则进包
  const sl = slotOf(item)
  const cur = eqInSlot(sl)
  const sc = itemScore(item)
  if (!cur && P.eq.length < eqCap()) {
    P.eq.push(item); SFX.pickup()
    FL.push({ x: P.x, y: P.y - 76, txt: '🛡 ' + SLOT_LABEL[sl] + ' · 评分 ' + sc, c: item.c, s: 12, t: 0 })
    toast('🛡 自动穿上 <b style="color:' + item.c + '">' + item.name + '</b>')
    wardrobePersist()
  } else if (cur && sc > itemScore(cur)) {
    P.eq.splice(P.eq.indexOf(cur), 1, item); SFX.pickup()
    if (P.bag.length < BAG_MAX) P.bag.push({ type: 'gear', item: cur })
    else overflowToStash({ type: 'gear', item: cur }, '换下的旧装备')
    FL.push({ x: P.x, y: P.y - 76, txt: '↑ ' + SLOT_LABEL[sl] + ' ' + itemScore(cur) + ' → ' + sc, c: '#58C878', s: 12, t: 0 })
    toast('↑ 自动换上 <b style="color:' + item.c + '">' + item.name + '</b>')
    wardrobePersist()
  } else if (P.bag.length < BAG_MAX) {
    P.bag.push({ type: 'gear', item }); SFX.pickup()
    FL.push({ x: P.x, y: P.y - 76, txt: '评分 ' + sc + ' ↓', c: '#B8C0CC', s: 11, t: 0 })
  } else overflowToStash({ type: 'gear', item }, '装备')
  P.hp = Math.min(pMaxHp(), P.hp)
}

/* ================= 流程 ================= */
// 「本周步赛（异步竞速）」已下线：门店没有实际运营，入口/角标/成绩上交与开始页模块全部移除。
// 服务端 race 模块保留但不注册 action，历史成绩表不动；游戏内排行统一走「成就与排行榜」页。

/* ---------------- 双人实时合作（M-C1） ---------------- */
// 架构：两端各自本地模拟怪物，WebSocket 房间中继只传 位置/事件/层进度 —— 对延迟最鲁棒。
// 队友技能与清场事件会真实影响本地世界（支援伤害 / 跟随进入下一层），怪物血量按人数缩放。
const COOP = {
  link: null, code: '', myId: '', host: false, members: [], phase: 'idle', err: '', floor: 1,
  peers: new Map(), lastSt: 0, run: false, autoStart: false,
  // 1.8.0：房间列表 / 待处理申请 / 等待批准 / 自动建房 / 人数上限
  rooms: [], reqs: [], pending: null, autoBoot: false, roomMax: 0,
  // 1.8.6：房主权威层同步 ------------------------------------------------------------------
  // 各端原先各跑一份单机模拟（rnd=Math.random），怪物种类/坐标/AI/清场时机全不同，
  // 只靠 mid 序号做击杀仲裁 → 画面必然不同步。现改为：房主是世界的唯一权威，
  //   ① wave：换层时房主下发完整层规格（怪物 + 障碍 + 人数），非房主据此重建，不再自己随机
  //   ② st.hs：房主 10Hz 状态广播里附带怪物位置/血量快照，非房主软收敛
  //   ③ fl：清场后由房主统一发换层令，非房主无条件跟随（不再要求同层，避免层数分叉）
  hostPn: 0,          // 房主下发的并肩人数（统一世界尺寸，避免本地 coopCount 抖动导致地图缩放）
  hostVer: 0,         // 房主层版本号：同一层只重建一次（Date.now()）
  waveSpec: null,     // 房主下发的当前层完整规格（补建缺失怪用）
  pendingWave: null,  // 背包 / 阵亡态收到的层规格：等回到 play 再应用，避免被状态检查丢掉
  deadMid: new Map()  // 本地已判死的 mid → 时间戳：防止房主快照把刚打死的怪又补回来（10s 过期）
}
// 上次所在房间（本地持久化）：杀掉小程序重开、或自动重连耗尽后，用它提供「回到房间」入口。
// 只记房间码/身份/层数，不记连接——连接一定是断的。服务端会保留断线席位 30 分钟（1.8.7 起），回来原位认领。
const ROOM_KEY = 'coop_room'
const ROOM_TTL = 6 * 60 * 60 * 1000
function resumeInfo () {
  try {
    const r = JSON.parse(HOST.storage.get(ROOM_KEY) || 'null')
    if (!r || !r.code) return null
    if (r.ts && Date.now() - r.ts > ROOM_TTL) { resumeClear(); return null }
    return { code: String(r.code).toUpperCase(), host: !!r.host, floor: Math.max(1, Math.floor(r.floor || 1)) }
  } catch (e) { return null }
}
function resumeSave (code, host, floor) {
  try {
    HOST.storage.set(ROOM_KEY, JSON.stringify({
      code: String(code || '').toUpperCase(), host: !!host,
      floor: Math.max(1, Math.floor(floor || 1)), ts: Date.now()
    }))
  } catch (e) {}
}
function resumeClear () { try { HOST.storage.set(ROOM_KEY, '') } catch (e) {} }
function coopUI () {
  HOST.ui({
    coop: {
      phase: COOP.phase, code: COOP.code, members: COOP.members.slice(), host: COOP.host,
      floor: COOP.floor, err: COOP.err, resume: resumeInfo(), run: COOP.run,
      rooms: COOP.rooms.slice(), reqs: COOP.reqs.slice(), pending: COOP.pending,
      autoBoot: COOP.autoBoot, roomMax: COOP.roomMax
    }
  })
}
// 当前层实际并肩人数（含自己）：怪物血量按它缩放
function coopCount () {
  let n = 1
  const now = Date.now()
  for (const p of COOP.peers.values()) if (now - p.t < 6000 && p.fl === floor && p.st !== 'dead') n++
  return n
}
// 队友到达过的最深层数：重新进局时对齐到房间进度
function maxPeerFloor () {
  let n = 1
  const now = Date.now()
  for (const p of COOP.peers.values()) if (now - p.t < 15000) n = Math.max(n, p.fl || 1)
  return n
}
function coopRelay (d) { try { if (COOP.link && COOP.link.isActive()) COOP.link.relay(d) } catch (e) {} }

/* ============ 1.8.6 房主权威层同步（服务端零改动，复用 relay 扇出） ============
   原本两端各跑一份单机模拟：rnd=Math.random、各端独立 spawnWave / 怪物 AI / 清场，
   只同步了「自己 x/y/hp/层」和「击杀序号 mid」。结果同层怪的种类与坐标全不同（诊断脚本
   实测 6 只中坐标 0 只相同、相距最大 596 世界单位），mid 仲裁删的是对端不相干的怪，
   清场时机也不同 → 层数一旦错开就永久分叉。
   现在把「世界」收归房主：
     · wave：房主每层生成后广播完整规格（怪物 + 障碍 + 人数），非房主照此重建；
     · st.hs：房主 10Hz 广播附带怪物 [mid,x,y,hp] 快照，非房主软收敛；
     · clear：房主清场后广播，非房主无条件跟随换层。
   ========================================================================== */
// 本层完整规格（怪物含 mid/种类/坐标/血量/首领幽灵标记，障碍含位置半径种类）
function hostWaveSpec () {
  const mons = []
  // 1.8.7：只写有值的字段。原先每只怪固定写 15 个字段（含大量 0 / 空串），
  // 28 只怪 + 障碍会让整包逼近服务端 8KB 单帧上限，超限 ws 直接 1009 断开。
  const push = (m, dormant) => {
    const o = {
      mid: m.mid, fam: m.fam, x: Math.round(m.x), y: Math.round(m.y),
      hp: Math.round(m.hp), mhp: Math.round(m.maxHp)
    }
    if (m.boss) o.boss = 1
    if (m.mini) o.mini = 1
    if (m.gen) o.gen = m.gen
    if (m.wave) o.wave = m.wave
    if (dormant) o.dormant = 1
    if (m.ghost) { o.ghost = 1; o.mn = m.mname || ''; o.ms = String(m.mseed == null ? '' : m.mseed); o.msc = m.mscore || 0 }
    mons.push(o)
  }
  for (const m of M) push(m, false)
  for (const m of M_DORMANT) push(m, true)
  return {
    fl: floor,
    pn: Math.min(6, Math.max(1, COOP.hostPn || (COOP.peers.size + 1))),
    ver: COOP.hostVer || 1,                 // 层版本号：只在换层时变，重发保持不变（幂等）
    mons,
    obs: OB.map(o => ({ x: Math.round(o.x), y: Math.round(o.y), r: Math.round(o.r), kind: o.kind, v: Math.round((o.v || 0) * 100) / 100 }))
  }
}
function hostBroadcastWave () {
  if (!COOP.run || !COOP.host || state === 'start') return null
  const spec = hostWaveSpec()
  COOP.waveSpec = spec
  coopRelay({ k: 'wave', fl: spec.fl, pn: spec.pn, ver: spec.ver, mons: spec.mons, obs: spec.obs })
  return spec
}
// 按房主规格造一只怪：复用 spawnMonster 的初始化（家族特性/体型/技能），再覆盖 mid / 血量 / 幽灵身份
function spawnFromSpec (s, forceActive) {
  const fam = Math.max(0, Math.min(FAM.length - 1, Math.floor(+s.fam || 0)))
  const x = Math.max(16, Math.min((WW || W) - 16, +s.x || (WW || W) / 2))
  const y = Math.max(56, Math.min((WH || H) - 16, +s.y || (WH || H) / 2))
  const dormant = !!s.dormant && !forceActive     // forceActive：房主快照里已出现 → 它已登场
  spawnMonster(fam, x, y, {
    boss: !!s.boss, mini: !!s.mini, gen: Math.floor(+s.gen || 0),
    dormant, wave: Math.floor(+s.wave || 0)
  })
  const arr = dormant ? M_DORMANT : M
  const m = arr[arr.length - 1]
  if (!m) return null
  if (+s.mid >= 0) m.mid = Math.floor(+s.mid)
  m.maxHp = Math.max(1, +s.mhp || m.hp)
  m.hp = Math.max(1, Math.min(m.maxHp, +s.hp || m.maxHp))
  if (s.ghost) { m.ghost = true; m.mname = s.mn || '幽灵会员'; m.mseed = s.ms || 0; m.mscore = +s.msc || 0 }
  return m
}
// 非房主：照房主规格整层重建（世界尺寸 / 障碍 / 怪物一次性对齐）
function rebuildFromWave (d) {
  if (!d || !Array.isArray(d.mons)) return false
  // 背包 / 阵亡态不动世界，但把规格挂起：回到 play（关背包 / 重进局）时再应用，
  // 否则玩家开着包跨层就再也收不到对齐，会一直停在旧层的怪。
  if (state !== 'play' && state !== 'choice') { COOP.pendingWave = d; return false }
  const fl = Math.max(1, Math.floor(+d.fl || 1))
  const ver = Math.floor(+d.ver || 0)
  if (ver && ver === COOP.hostVer && fl === floor) return false  // 同一层重复推送，忽略
  COOP.hostVer = ver || COOP.hostVer
  COOP.waveSpec = d
  if (+d.pn > 0) COOP.hostPn = Math.min(6, Math.floor(+d.pn))
  floor = fl; COOP.floor = fl
  initWorld()                                  // 用 hostPn 重算 WW/WH/场地形状
  OB.length = 0
  for (const o of (d.obs || [])) OB.push({ x: +o.x || 0, y: +o.y || 0, r: Math.max(6, +o.r || 20), kind: o.kind || 'stone', v: +o.v || 0 })
  M = []; M_DORMANT = []; MSEQ = 0
  COOP.deadMid.clear()
  for (const s of d.mons) spawnFromSpec(s)
  let mx = -1                                   // MSEQ 对齐房主：新刷动态怪不能复用已有 mid
  for (const m of M) if (m.mid > mx) mx = m.mid
  for (const m of M_DORMANT) if (m.mid > mx) mx = m.mid
  MSEQ = mx + 1
  cleared = false; portal = null
  COOP.pendingWave = null
  return true
}
// 非房主：房主快照 → 本地怪软收敛（位置设目标点，update 里按 dt 插值；血量直接对齐）
function applyHostSnapshot (hs) {
  if (!Array.isArray(hs) || state !== 'play' || !COOP.run || COOP.host) return
  const now = Date.now()
  for (const [mid, t] of COOP.deadMid) if (now - t > 10000) COOP.deadMid.delete(mid)
  const seen = new Set()
  for (const row of hs) {
    if (!Array.isArray(row) || row.length < 4) continue
    const mid = Math.floor(+row[0]), tx = +row[1], ty = +row[2], hp = +row[3]
    if (!(mid >= 0)) continue
    seen.add(mid)
    if (COOP.deadMid.has(mid)) continue          // 本地已判死，别被快照复活
    let m = M.find(v => v.mid === mid)
    if (!m) {
      // 1.8.6：快照里出现这个 mid = 房主已把它放上场。若本地还在待登场队列，直接移入战场；
      // 否则按层规格补建成「已登场」状态（不再自己按时间放怪）。
      const di = M_DORMANT.findIndex(v => v.mid === mid)
      if (di >= 0) { m = M_DORMANT.splice(di, 1)[0]; M.push(m) }
      else {
        const s = (COOP.waveSpec && COOP.waveSpec.mons || []).find(v => +v.mid === mid)
        if (s) m = spawnFromSpec(s, true)
      }
    }
    if (!m) continue
    if (isFinite(tx) && isFinite(ty)) { m.tx = tx; m.ty = ty }
    if (hp > 0) m.hp = Math.min(m.maxHp, hp)
  }
  // 快照里没有的本地初始怪 → 房主已判死，静默移除（动态怪 mid=-1 不参与）
  for (let i = M.length - 1; i >= 0; i--) {
    const m = M[i]
    if (m.mid >= 0 && !seen.has(m.mid) && !COOP.deadMid.has(m.mid)) M.splice(i, 1)
  }
}
// 换层跟随：房主统一发令，非房主不再要求「同层一致」，层数一旦错开也能追回来
function syncFloorTo (n) {
  const nf = Math.floor(+n || 0)
  if (!(nf > 0) || state !== 'play' || nf <= floor) return false
  floor = nf - 1
  nextFloor()
  toast('👥 队友已开启传送门 · 共同进入第 ' + nf + ' 层')
  return true
}
function coopPeerMsg (id, d) {
  const now = Date.now()
  let p = COOP.peers.get(id)
  if (!p) { p = { name: '队友', x: WW / 2, y: WH / 2 }; COOP.peers.set(id, p) }
  p.t = now
  switch (d.k) {
    case 'st':
      p.x = Math.max(16, Math.min(WW || 400, +d.x || WW / 2)); p.y = Math.max(56, Math.min(WH || 700, +d.y || WH / 2))
      p.hp = +d.hp || 0; p.mhp = +d.mhp || 1; p.fl = Math.floor(+d.fl || 1); p.st = d.st || 'play'
      p.fat = +d.fat || 0.4; p.mus = +d.mus || 0.5; p.sex = d.sex === 'f' ? 'f' : 'm'
      // 1.8.6：房主的 st 附带怪物快照 hs（[mid,x,y,hp]），非房主据此软收敛本地怪。
      // 校验层号：旧层的快照不能作用到刚换到的新层，否则会误删新怪。
      if (d.hs && !COOP.host && (+d.fl || floor) === floor) applyHostSnapshot(d.hs)
      break
    case 'wave':
      // 1.8.6：房主权威层规格（换层 / 新人加入 / 断线重连补发都会走到这里）
      if (rebuildFromWave(d)) toast('👥 已同步房主的第 ' + floor + ' 层')
      break
    case 'skill': coopPartnerSkill(p, d); break
    case 'kill': {
      // 敌人归属仲裁：队友先打死 → 本地同源怪（初始怪按层内序号对应）静默移除，
      // 不计击杀 / 不掉落，防止双方重复结算；动态怪与旧版客户端（无 mid）只出特效
      const mid = Math.floor(+d.mid || -1)
      if (mid >= 0) {
        COOP.deadMid.set(mid, Date.now())      // 1.8.6：登记，防止随后 100ms 快照把它复活
        const m = M.find(x => x.mid === mid) || M_DORMANT.find(x => x.mid === mid)
        if (m) killMonster(m, true)
      } else if (d.x) {
        FX.push({ kind: 'ring', x: Math.max(16, Math.min(WW || 400, +d.x)), y: Math.max(56, Math.min(WH || 700, +d.y)), t: 0, life: 0.4, S: 60, c: '#7AC0E8' })
      }
      break
    }
    case 'clear': {
      // 1.8.6：放宽为「不小于本层就跟随」。原来要求 floor===nf，两端清场时机一旦错开
      // （各端怪表本就不同）就拒绝跟随，层数永久分叉，之后 mid / 人数 / 地图尺寸全错位。
      const nf = Math.floor(+d.fl || 0)
      syncFloorTo(nf + 1)
      break
    }
    case 'die': toast('💀 队友倒下了 · 其重新进局后会自动对齐层数'); break
    default: break
  }
}
// 队友施放技能 → 本地支援特效 + 范围内怪物承受一半伤害（并肩作战的手感）
function coopPartnerSkill (p, d) {
  const x = Math.max(16, Math.min(WW || 400, +d.x || 0)), y = Math.max(56, Math.min(WH || 700, +d.y || 0))
  const dmg = Math.max(0, Math.min(99999, +d.dmg || 0))
  if (state !== 'play') return
  FX.push({ kind: 'ring', x, y, t: 0, life: 0.5, S: 90, c: '#7AC0E8' })
  let hits = 0
  for (const m of M.slice()) {
    if (Math.hypot(m.x - x, m.y - y) <= 90 + m.r) { hurtMonster(m, dmg * 0.5, false, { x, y }); hits++ }
  }
  if (hits) floater(x, y - 46, '👥 队友支援 ×' + hits, '#7AC0E8', 13)
}
// 跟随队友进入更深层（复用 nextFloor 的换层流程）
function jumpFloor (n) {
  if (n <= floor || state !== 'play') return
  floor = n - 1
  nextFloor()
  toast('👥 队友已开启传送门 · 共同进入第 ' + n + ' 层')
}
const COOP_HOOKS = {
  onCreated (code, id) {
    COOP.code = code; COOP.myId = id; COOP.host = true; COOP.phase = 'room'
    COOP.members = [{ id, name: '我（房主）', host: true }]; COOP.err = ''
    COOP.pending = null
    resumeSave(code, true, 1); coopUI()
    // 1.8.0：进游戏默认建房，房主立刻开打；其他会员在「房间」面板申请加入
    if (COOP.autoBoot) {
      COOP.autoBoot = false
      // 分享卡片带入 ?coop=XXXX：建房后立刻申请加入对方（房主批准一次即可）
      const share = String(Q.get('coop') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
      if (share && share !== code && COOP.link && COOP.link.requestJoin) {
        toast('📩 收到合作邀请 · 正在申请加入房间 ' + share)
        COOP.link.requestJoin(share)
        return
      }
      toast('👥 房间 ' + code + ' 已创建 · 直接开打，队友可在「房间」面板申请加入')
      coopStartRun()
      try { COOP.link && COOP.link.markStarted && COOP.link.markStarted() } catch (e) {}
    }
  },
  onJoined (m) {
    const rejoin = COOP.run && COOP.code === m.code   // 战斗中断线重连（房间码一致才算回到原房）
    const iAmHost = m.host === true || (m.members || []).some(x => x.id === m.id && x.host)
    COOP.code = m.code; COOP.myId = m.id; COOP.host = iAmHost; COOP.phase = 'room'
    COOP.peers.clear()                                // 重连后 conn id 全部变化，旧映射作废（新的由 peerJoin 重建）
    COOP.members = (m.members || []).map(x => Object.assign({}, x, { name: x.id === m.id ? (x.name || '我') + '（我）' : x.name }))
    COOP.floor = Math.max(m.floor || 1, rejoin ? floor : 1)
    COOP.lastSt = 0                                   // 立即恢复 10Hz 状态广播（不等节流窗口）
    COOP.err = ''
    resumeSave(m.code, iAmHost, COOP.floor); coopUI()
    if (COOP.autoBoot) {
      // 申请获批准 / 默认建房：入房后直接并肩开打，不再停在房间面板
      COOP.autoBoot = false
      COOP.autoStart = false
      COOP.pending = null
      toast('✅ 已加入房间 ' + m.code + ' · 直接并肩开打')
      coopStartRun()
    } else if (COOP.autoStart) {
      // 点「回到上次房间」：进房成功后不再停在房间面板，直接接着原层开打
      COOP.autoStart = false
      toast('↩ 已回到房间 · 直接继续第 ' + COOP.floor + ' 层')
      coopStartRun()
    } else if (rejoin) toast('✅ 已重连回房间 · 继续并肩战斗')
    else if (m.resumed) toast('✅ 已回到上次房间 · 第 ' + COOP.floor + ' 层' + (iAmHost ? '（房主）' : ''))
  },
  onPeerJoin (m) {
    COOP.reqs = COOP.reqs.filter(r => r.id !== m.id)   // 已入房 → 申请单自动消掉
    COOP.peers.set(m.id, { name: m.name, host: m.host, x: WW / 2, y: WH / 2, fl: COOP.floor, st: 'join', t: 0, hp: 1, mhp: 1 })
    COOP.members.push({ id: m.id, name: m.name, host: m.host }); coopUI()
    toast('👥 <b>' + (m.name || '队友') + '</b> 加入了房间')
    // 1.8.6：新房员进来 → 房主补发当前层规格（他本地是随机生成的，必须对齐到房主的世界）
    if (COOP.host && COOP.run) setTimeout(() => { try { hostBroadcastWave() } catch (e) {} }, 400)
  },
  onPeerLeft (m) {
    COOP.peers.delete(m.id); COOP.members = COOP.members.filter(x => x.id !== m.id); coopUI()
    // reason 由服务端区分：'left' 主动退出 / 其他（down）连接断开，断线者可凭房间码自动重连回来
    toast(m.reason === 'left' ? '👥 队友退出了房间' : '👥 队友连接断开 · 等待其重连…')
  },
  onHost (m) {
    for (const x of COOP.members) x.host = x.id === m.id
    const wasHost = COOP.host
    COOP.host = COOP.myId === m.id; coopUI()
    const r = resumeInfo(); if (r) resumeSave(r.code, COOP.host, COOP.floor)
    // 1.8.6：原房主离线 → 新房主立刻把自己的层规格推给全员，避免两端各自为政
    if (COOP.host && !wasHost && COOP.run) setTimeout(() => { try { hostBroadcastWave() } catch (e) {} }, 200)
  },
  onErr (msg) {
    // 房间不存在/解散：本地「回到房间」记录也作废，别再给一个点不进去的入口
    if (/不存在|已解散|已被管理员解散/.test(msg || '')) resumeClear()
    if (COOP.pending && /房主暂时离线|拒绝/.test(msg || '')) COOP.pending = null
    if (COOP.autoStart) {
      // 「回到房间并继续」失败：取消自动开局，回到房间面板把原因显示给用户
      COOP.autoStart = false; COOP.phase = 'idle'
      try { HOST.ui({ panel: 'rooms' }) } catch (e) {}
    }
    if (COOP.autoBoot) coopBootFallback(msg)
    COOP.err = msg; coopUI()
  },
  onDown (reason) {
    if (reason === 'left') {
      resumeClear()
      COOP.phase = 'idle'; COOP.code = ''; COOP.members = []; COOP.peers.clear(); COOP.host = false
      COOP.pending = null; COOP.reqs = []; coopUI(); return
    }
    // 被顶替 / 被解散：本人已不在房间里，清掉本地记录
    if (/其他设备|解散/.test(reason || '')) resumeClear()
    if (reason) { COOP.err = reason; coopUI(); toast('👥 ' + reason) }
    else toast('👥 连接断开 · 自动重连中…')
  },
  onPeer (id, d) { if (d) coopPeerMsg(id, d) },
  // ---------- 1.8.0：房间列表 / 一次性许可 ----------
  onRooms (list, max) {
    COOP.rooms = Array.isArray(list) ? list : []
    if (Number.isFinite(Number(max))) COOP.roomMax = Math.max(0, Math.round(Number(max)))
    coopUI()
  },
  onNeedApproval (code, host) {
    COOP.pending = { code: String(code || ''), host: host || '房主' }
    COOP.phase = 'pending'
    COOP.err = ''
    coopUI()
    toast('📩 已向 <b>' + COOP.pending.host + '</b> 申请加入房间 ' + COOP.pending.code + ' · 等待批准（只需一次）')
  },
  onJoinReq (id, name, code) {
    if (COOP.reqs.some(r => r.id === id)) return
    COOP.reqs.push({ id, name: name || '会员', code: code || COOP.code })
    coopUI()
    toast('📩 <b>' + (name || '会员') + '</b> 申请加入房间 · 点「房间」处理')
    // 只弹面板、不停帧：合作是即时的，房主处理期间战斗照常进行
    try { HOST.ui({ panel: 'rooms' }) } catch (e) {}
  },
  onApproved (code) {
    COOP.pending = null
    COOP.phase = 'busy'
    COOP.err = ''
    COOP.autoBoot = true          // joined 回来后直接开打
    coopUI()
    toast('✅ 房主已批准 · 正在进入房间 ' + (code || ''))
  },
  onRejected (msg) {
    COOP.pending = null
    COOP.phase = 'idle'
    COOP.err = msg
    coopUI()
    toast('⛔ ' + msg + ' · 继续自己的房间')
    // 被拒绝且还没开局：自己的房间照常开打，不留空场景
    if (!COOP.run) { COOP.autoBoot = false; startRun(null) }
  }
}
// 建房 / 加入（mode: 'create' | 'join'）
async function coopOpen (mode, code) {
  if (COOP.link) COOP.link.leave()
  COOP.err = ''; COOP.phase = 'busy'; coopUI()
  const wsBase = Q.get('wsbase') || HOST.wsBase || ''   // ?wsbase= 调试覆盖（本机 echo 验证 socket 栈）
  console.log('[coop] open', mode, wsBase)
  try {
    COOP.link = createCoop({
      request: a => apiPost(a.action, a.data || {}),
      wsBase,
      getSession: () => (DATA.mode === 'real' && DATA.session !== 'native-login' ? DATA.session : null),
      hooks: COOP_HOOKS
    })
    await COOP.link.begin(mode, code)
  } catch (e) {
    COOP.phase = 'idle'; COOP.err = e.message; coopUI()
    if (COOP.autoBoot) coopBootFallback(e.message)
  }
  // 兜底：10s 后仍未进房则回到 idle（连接静默挂起时 UI 不能永远转圈）
  setTimeout(() => { if (COOP.phase === 'busy') { COOP.phase = 'idle'; COOP.err = '连接超时 · 请检查网络后重试'; coopUI() } }, 10000)
}
// 房主/队员离线后回来：凭本地持久化的房间码重新进入（服务端保留的席位会原位认领，含房主身份与层数）
async function coopRejoin () {
  const r = resumeInfo()
  if (!r) { COOP.err = '没有可返回的房间'; coopUI(); return }
  COOP.err = ''; COOP.phase = 'busy'; COOP.autoStart = true; coopUI()
  try {
    if (COOP.link && typeof COOP.link.rejoin === 'function') {
      await COOP.link.rejoin(r.code)     // 静默换链，不发 leave（否则席位会被当成主动退出删掉）
    } else {
      await coopOpen('join', r.code)     // 进程重启：没有旧连接，直接新建链路加入
    }
  } catch (e) {
    COOP.autoStart = false; COOP.phase = 'idle'; COOP.err = e.message; coopUI()
    try { HOST.ui({ panel: 'coop' }) } catch (err) {}
  }
  setTimeout(() => {
    if (COOP.phase === 'busy') {
      COOP.autoStart = false; COOP.phase = 'idle'; COOP.err = '连接超时 · 请检查网络后重试'; coopUI()
      try { HOST.ui({ panel: 'coop' }) } catch (err) {}
    }
  }, 10000)
}
// 1.8.7：切回前台时调用 —— 连接还活着就什么都不做；已经断了就静默重连一次。
// 之前 onShow 只恢复帧循环，socket 断了只能手动点「回到房间」；补上这段后，
// 切后台 / 锁屏 / 断网恢复只要席位还在（服务端保留 30 分钟）就能自动续上。
function coopResume () {
  if (!COOP.run && !COOP.code) return
  if (COOP.phase === 'busy') return
  try {
    const lat = COOP.link && typeof COOP.link.isActive === 'function' && COOP.link.isActive()
    const cid = COOP.link && typeof COOP.link.myId === 'function' && COOP.link.myId()
    if (lat && cid) return                      // 连接正常且已完成握手
  } catch (e) {}
  const r = resumeInfo()
  const code = (r && r.code) || COOP.code
  if (!code) return
  COOP.err = ''
  setTimeout(() => { try { coopRejoin() } catch (e) {} }, 250)
}
// 房主是否已经掉线：看房主 peer 的状态包是否还在更新（10s 没更新视为离线）。
// 用于「房主掉线时不把全队卡在当前层」的降级换层。
function hostOffline () {
  if (!COOP.run || COOP.host) return false
  const hm = (COOP.members || []).find(m => m.host)
  if (!hm || !hm.id) return false
  const p = COOP.peers.get(hm.id)
  if (!p) return false
  return Date.now() - (p.t || 0) > 10000
}
function coopLeaveRoom () {
  const midRun = COOP.run && (state === 'play' || state === 'choice')
  resumeClear()                          // 主动离开：不再提供「回到房间」
  if (COOP.link) COOP.link.leave()      // 主动退出：先发 leave（服务端据此告知队友「退出了房间」）再断链
  COOP.run = false; COOP.phase = 'idle'; COOP.code = ''; COOP.members = []; COOP.peers.clear()
  COOP.host = false; coopUI()
  try { HOST.ui({ coopRun: false }) } catch (e) {}
  if (midRun) {
    // 战斗中主动退出：放弃可继续进度（run 置空），但银行/天赋/最佳层照常入云档
    cloudSave(false)
    state = 'start'
    toast('👥 已退出合作局 · 银行与天赋已结算')
  }
  if (state === 'start' || state === 'dead') { HOST.ui({ panel: 'start' }); renderStartInfo() }
}
// ---------- 1.8.0：进游戏默认建房并直接开打 ----------
let AUTO_BOOTED = false
async function autoCoopBoot () {
  if (AUTO_BOOTED || COOP.link) return
  AUTO_BOOTED = true
  // headless 验收 / 没有 WebSocket 能力的环境：不建链，保持由调用方显式 startRun
  // （真实小程序一定有 wx.connectSocket，自动建房照常生效）
  if (typeof wx === 'undefined' || typeof wx.connectSocket !== 'function') {
    COOP.autoBoot = false; COOP.phase = 'idle'; coopUI(); return
  }
  COOP.autoBoot = true
  COOP.err = ''
  COOP.phase = 'busy'
  coopUI()
  toast('👥 正在创建房间…')
  try { await coopOpen('create') } catch (e) { coopBootFallback(e && e.message) }
}
// 连接异常的兜底：不让游戏白屏。明确提示这是异常降级，不是可选的单人开局模式。
function coopBootFallback (msg) {
  if (!COOP.autoBoot) return
  COOP.autoBoot = false
  COOP.phase = 'idle'
  COOP.run = false
  toast('⚠ 房间连接失败，已转入本地练习（可在「房间」面板重试）· ' + (msg || ''))
  startRun(null)
  try { HOST.ui({ panel: '' }) } catch (e) {}
}
function coopReboot () {          // 结算页「再次进入」/ 房间面板「重试建房」
  AUTO_BOOTED = false
  COOP.autoBoot = false
  COOP.autoStart = false
  COOP.pending = null
  COOP.reqs = []
  if (COOP.link) { try { COOP.link.leave() } catch (e) {} }
  COOP.link = null
  COOP.run = false
  COOP.phase = 'idle'
  COOP.code = ''
  COOP.peers.clear()
  try { HOST.ui({ panel: '' }) } catch (e) {}
  autoCoopBoot()
}
function coopOpenRooms () {
  try { COOP.link && COOP.link.listRooms && COOP.link.listRooms() } catch (e) {}
  HOST.ui({ panel: 'rooms' })
  coopUI()
}
function coopRequestJoin (code) {
  const c = String(code || '').toUpperCase().trim()
  if (!c || !COOP.link) { COOP.err = '尚未连接房间服务'; coopUI(); return }
  COOP.err = ''; COOP.pending = null
  coopUI()
  COOP.link.requestJoin(c)
}
function coopApprove (id) {
  try { COOP.link && COOP.link.approve(id) } catch (e) {}
  COOP.reqs = COOP.reqs.filter(r => r.id !== id)
  coopUI()
}
function coopReject (id) {
  try { COOP.link && COOP.link.reject(id) } catch (e) {}
  COOP.reqs = COOP.reqs.filter(r => r.id !== id)
  coopUI()
}
// 房主可 1 人直接开局；队友中途点卡片加入后同样进房对齐层数再开战
function coopStartRun () {
  if (COOP.phase !== 'room' || !COOP.link) { COOP.err = '请先创建或加入房间'; coopUI(); return }
  COOP.run = true
  // 层数：实时队友进度 > 入房时服务器对齐的房间进度（st 尚未到达时兜底）
  COOP.floor = Math.max(1, maxPeerFloor(), COOP.floor || 1)
  startRun(null)
}
// resume：云端存档里的 run 对象（G10 局内进度恢复）——层数、装备、背包、成就进度都接着上次
function startRun (resume) {
  if (STOP) { STOP = false; last = Date.now(); scheduleFrame() }
  const R = resume && resume.floor ? resume : null
  // 起始层：合作局对齐房间进度 > ?floor= 调试 > 局内恢复 > 段位起始层
  floor = COOP.run ? Math.max(1, maxPeerFloor(), COOP.floor || 1)
    : (Q.get('floor') ? +Q.get('floor') : (R ? R.floor : Math.max(1, DT.startFloor || 1)))
  kills = R ? (R.kills || 0) : 0; runGain = 0; runT0 = Date.now()
  bossKills = 0; achReported = false     // 新的一局：首领计数与成就上报标记归零
  P.eq = []
  if (R && Array.isArray(R.eq)) {        // 1.9.8：恢复局同样按部位收敛，溢出件回包 / 进仓库
    const fit = fitEq(R.eq.slice(0, 12))
    P.eq = fit.eq
    for (const it of fit.extra) if (stashPut({ type: 'gear', item: it })) EQ_MIGRATED++
  }
  // 1.8.8：五官时装按局恢复；非恢复局先回默认，再由 applyWardrobe() 套用角色档案
  P.look = Object.assign({ hair: 'normal', face: 'round', eyes: 'normal', brows: 'normal', nose: 'normal', mouth: 'normal', beard: '', paint: 'none' }, (R && R.look) || {})
  P.dir = 'down'; P.turnT = 0
  BAG_MAX = R ? Math.max(8, Math.min(24, R.bagMax || 8)) : 8   // 行李包容量每局重置（恢复局沿用存档值）
  P.weapon = HEROES[heroIdx].w; P.skillCd = 0; P.wr = 0; P.wb = wbon(P.weapon, 0); P.bag = []
  P.off = null; P.skillCd2 = 0; P.atkHand = 'main'
  if (!R) applyWardrobe()            // 非恢复局：自动穿上角色档案（装备 + 主/副手武器）
  if (!STASH_READY) stashLoad()      // 1.9.7：仓库只在首次开局装载一次，之后以内存为准（每次变更都写回档案）
  // 1.9.7：放弃了「继续上次」直接开新局 → 旧局行李包并入仓库，不再随旧局作废
  let abandoned = 0
  const oldRun = !R ? runOfSave() : null
  if (oldRun && Array.isArray(oldRun.bag) && oldRun.bag.length) {
    for (const e of oldRun.bag) if (stashPut(e)) abandoned++
    if (DATA.save && DATA.save.data) DATA.save.data.run = null
  }
  P.bigCnt = 0; P.ach = false; P.achHp = 1   // 成就【负重行者】按局重置（恢复局下面按存档补回）
  if (R) {
    const rw = R.weapons || {}
    const src = rw.main || (WEAPONS[R.weapon] ? { kind: R.weapon, rar: R.wr || 0, bon: null } : null)
    const m = normWeapon(src)
    if (m) { P.weapon = m.kind; P.wr = m.rar; P.wb = m.bon }
    else { P.wr = R.wr || 0; P.wb = wbon(P.weapon, P.wr) }
    P.off = normWeapon(rw.off)
    P.skillCd = 0; P.skillCd2 = 0
    P.bag = Array.isArray(R.bag) ? R.bag.slice(0, 24).map(normEntry).filter(Boolean) : []
    P.bigCnt = R.bigCnt || 0
  }
  DR = []; PB = []; HITSTOP = 0; AL.length = 0; spawnAllies()
  P.atkMul = 1; P.atkSpd = 1; P.crit = 0.10
  P.leech = 0; P.regen = 0; P.dr = 0; P.range = 115; P.luck = 0; P.cryMul = 1
  P.spd = 175
  P.air = 0; P.jumpCd = 0; P.frz = 0; P.slowT = 0; P.poisT = 0; P.dieT = 0
  // 1.9.8 训练卡：新局清零；恢复局按存档顺序重放（原来恢复局会丢掉全部训练增益）
  P.ups = []; P.upHp = 1; P.cdMul = 1; P.comboLv = 0; P.comboN = 0; P.blastLv = 0; P.cleaveLv = 0
  P.magnet = false; P.shieldLv = 0; P.shield = 0; P.undyingLv = 0; P.undyingUsed = false
  CHOICE = null
  if (R && Array.isArray(R.ups)) for (const id of R.ups.slice(0, 60)) applyUp(String(id))
  // 成就状态要在基础属性重置之后补回（unlockAch 是乘算，早调用会被覆盖）
  if (R && R.ach) unlockAch(true)
  P.hp = pMaxHp() * (R && R.hpFrac ? Math.max(0.15, Math.min(1, R.hpFrac)) : 1)
  P.shield = shieldCap()
  M = []; M_DORMANT = []; E = []; FX = []; FL = []; PT = []; CORPSES = []
  if (R) renderBag()
  // 1.8.2：开局首播当前层的 BGM 轨道（boss 层直接起紧张曲）
  BGM_TRACK = floor % 5 === 0 ? 'boss' : 'field'
  try { if (!MUTED) HOST.bgm('start', BGM_TRACK) } catch (e) {}
  // 1.8.6：非房主重进局 → 清空层版本，等房主 2s 内的 wave 把世界重建过来
  if (COOP.run && !COOP.host) COOP.hostVer = 0
  state = 'play'           // 先置 play：spawnWave 里房主才能广播层规格（原顺序在 spawnWave 之后）
  spawnWave()
  P.x = WW / 2; P.y = WH / 2                                  // 世界中心出生
  camX = Math.max(0, Math.min(WW - W, P.x - W / 2)); camY = Math.max(0, Math.min(WH - H, P.y - H / 2 - 30))   // 镜头立即对准
  HOST.ui({ panel: '' })   // 关掉开始/结算弹窗
  // 1.8.6：非房主若已有房主层规格（重进局 / 换房主），立刻重建，不必等 2s 补课
  if (COOP.run && !COOP.host) {
    const pw = COOP.pendingWave || COOP.waveSpec
    COOP.pendingWave = null
    if (pw && +pw.fl === floor) { try { rebuildFromWave(pw) } catch (e) {} }
  }
  try { HOST.ui({ coopRun: COOP.run, coopCnt: coopCount(), coopArena: COOP.run ? (ARENA.shape === 'circle' ? '圆形' : '椭圆') : '' }) } catch (e) {}
  // BGM 已在 spawnWave 前按轨道起播（见上）
  if (COOP.run) toast('👥 合作 · 第 ' + floor + ' 层 · ' + ARENA.pn + ' 人')
  else if (R) toast('☁ 继续上次进度：第 ' + floor + ' 层 · 击杀 ' + kills + ' · 行李包 ' + P.bag.length + '/' + BAG_MAX)
  else toast('第 ' + floor + ' 层 · 击败所有怪物开启传送门')
  hud(true)   // 1.8.3：开局立即按当前档案刷新技能名，不等第一帧
  if (EQ_MIGRATED) {
    toast('🛡 装备改为 5 个部位：多出的 ' + EQ_MIGRATED + ' 件已存入仓库')
    EQ_MIGRATED = 0
    wardrobePersist(true)
  }
  if (abandoned) {
    toast('📦 上一局行李包里的 ' + abandoned + ' 件物品已存入仓库')
    wardrobePersist(true)
    cloudSave(true)                  // 覆盖旧局进度，避免旧背包被「继续上次」再领一次
  }
}
function nextFloor () {
  floor++
  refreshData()                       // 装载点：重新拉身体数据（单层内不跳变）
  P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.30)
  M = []; M_DORMANT = []; E = []; DR = []; CORPSES = []   // 换层：清掉落与尸体
  P.air = 0; P.frz = 0; P.slowT = 0; P.poisT = 0
  P.undyingUsed = false                // 不屈意志：每层重置一次
  P.shield = Math.max(P.shield, shieldCap())   // 铁人体魄：每层开始补满护盾
  const due = floor > 1 && (floor - 1) % UPGRADE_EVERY === 0
  spawnWave()
  toast('第 ' + floor + ' 层')
  cloudSave(true)                     // 换层写入可继续进度（装备/背包/成就进度一并恢复）
  if (due) {
    const gain = offerUpgrade()
    if (gain) toast('第 ' + floor + ' 层 · 训练收获 <b>' + gain + '</b>')
  }
}
function autoUpgrade () { return offerUpgrade() }   // 兼容旧调用：合作/仿真下自动挑一张
function die () {
  if (state !== 'play') return
  state = 'dying'                       // 先播倒下动作（0.9s），再弹结算
  P.dieT = 0.9
  paceLog('DEATH', 'gain=' + Math.floor(runGain))
  coopRelay({ k: 'die' })
  if (!BOT) persist()
  cloudSave(false)                      // 1.8.0：死亡结算只写最佳层，局内进度作废
  SFX.boom()
}
function finishDeath () {               // 倒下动作结束 → 结算面板
  state = 'dead'
  const kept = bagToStash()            // 1.9.7：本局行李包里剩下的东西全部进仓库，不随死亡丢失
  if (kept) toast('📦 行李包里的 ' + kept + ' 件物品已存入仓库')
  wardrobePersist(true)                // 死亡结算：立即把当前穿戴 + 仓库写进角色档案
  const s = Math.floor((Date.now() - runT0) / 1000)
  DEAD = {
    floor,
    kills,
    time: Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'),
    gain: Math.floor(runGain),
    bank: SAVE.bank,
    ach: P.ach ? '乾坤袋（负重行者 ✓）' : '未达成（大背包 ' + Math.min(4, P.bigCnt) + '/4）',
    newAch: [],      // 服务端判定出的新解锁成就（achReport 回来后回填并二次推送）
    data: DATA.mode === 'real' ? ('真实 · ' + DATA.name + ' ' + DATA.score + ' 分')
      : DATA.mode === 'mock' ? '模拟数据' : '本地体态'
  }
  renderTalent()
  HOST.ui({ panel: 'dead', dead: DEAD })
  achReport()          // 局末上报：服务端判定成就、累计排行榜数据（一局一票）
}
let DEAD = null
function talCost (t) { return Math.round(t.base * Math.pow(1.6, SAVE.tal[t.k])) }
// 天赋树 → 数据推送（原 renderTalent 往 #talList 塞 DOM 按钮）
// 1.8.0：结晶与「结晶升级永久属性」机制取消，天赋树不再渲染、不再提供加点入口
function renderTalent () { HOST.ui({ talents: [] }) }
function buyTalent () { return false }

/* ================= 武器系统（掉宝 / 背包 / 技能 / 队友占位） ================= */
let BAG_MAX = 8   // 行李包容量：武器 + 装备混装（健身包扩容道具 +4，上限 20）
function dropWeapon (x, y, force) {
  const pool = Object.keys(WEAPONS).filter(k => k !== P.weapon && !(P.off && P.off.kind === k))
  const kind = force || pool[Math.floor(rnd() * pool.length)]
  const r = rnd(); const rar = r < 0.55 ? 0 : r < 0.82 ? 1 : r < 0.95 ? 2 : 3
  DR.push({ x, y, kind, rar, t: 0, bon: wbon(kind, rar) })   // 稀有度决定属性加成强弱
}
function pickWeapon (d) {   // 拾取 → 行李包（游戏中开包换装）；包满进仓库
  if (P.bag.length >= BAG_MAX) {
    if (overflowToStash({ type: 'weapon', kind: d.kind, rar: d.rar, bon: d.bon }, '武器')) { DR.splice(DR.indexOf(d), 1); SFX.pickup() }
    return
  }
  DR.splice(DR.indexOf(d), 1)
  SFX.pickup()
  P.bag.push({ type: 'weapon', kind: d.kind, rar: d.rar, bon: d.bon })
  const wp = WEAPONS[d.kind]
  // 1.8.2：浮字只留评分与优劣箭头，详情去背包看
  const dsc = weaponScoreOf(d.bon, d.rar)
  const same = !!(P.wb && P.wb.k === d.bon.k)
  const up = same && d.bon.v > P.wb.v
  FL.push({ x: P.x, y: P.y - 76, txt: '评分 ' + dsc + (same ? (up ? ' ↑' : ' ↓') : ''), c: same ? (up ? '#58C878' : '#E07070') : '#B8C0CC', s: 11, t: 0 })
  toast('⚔ <b style="color:' + RAR[d.rar][1] + '">' + RAR[d.rar][0] + ' · ' + wp.n + '</b>')
  FX.push({ kind: 'ring', x: d.x, y: d.y, t: 0, life: 0.5, S: 60, c: RAR[d.rar][1] })
}
// 行李包 UI（打开时暂停战斗）：点按背包武器/装备即穿上，换下的回包
function openBag () {
  if (state !== 'play') return
  state = 'bag'
  SFX.click()
  renderBag()
  HOST.ui({ panel: 'bag' })
}
function closeBag () {
  if (state !== 'bag') return
  state = 'play'
  SFX.click()
  HOST.ui({ panel: '' })
  // 1.8.6：背包开着时房主换了层 → 现在补应用，避免一直停在旧层的怪
  if (COOP.run && !COOP.host && COOP.pendingWave) {
    const d = COOP.pendingWave
    if (rebuildFromWave(d)) toast('👥 已同步房主的第 ' + floor + ' 层')
  }
}
// 一键清空行李包（只清包内物品，不动手持武器与已穿装备）
// 1.9.7：「清空」改为整包存进仓库（不再直接销毁）；真正删除只在仓库里逐件「丢弃」
function clearBag () {
  if (state !== 'bag') return
  if (!P.bag.length) { toast('包里已经空了'); return }
  const n = bagToStash()
  SFX.clear()
  if (P.bag.length) toast('已存入仓库 ' + n + ' 件 · 仓库已满，剩 ' + P.bag.length + ' 件留在包里')
  else toast('已把 ' + n + ' 件物品存入仓库')
  renderBag(true)
}
// 仓库 → 行李包（取出后可在包里穿戴）
function stashTake (i) {
  const e = STASH[i]
  if (!e) return
  if (P.bag.length >= BAG_MAX) { toast('🎒 行李包已满 · 先穿上或存回仓库'); return }
  STASH.splice(i, 1)
  P.bag.push(e)
  SFX.pickup()
  renderBag(true)
}
// 仓库里丢弃一件（唯一的真正删除入口）
function stashDrop (i) {
  const e = STASH[i]
  if (!e) return
  STASH.splice(i, 1)
  SFX.clear()
  toast('已丢弃 ' + entryView(e).name)
  renderBag(true)
}
function equipWeaponFromBag (bi, hand) {
  const it = P.bag[bi]
  if (!it || it.type !== 'weapon' || !WEAPONS[it.kind]) return
  const toOff = hand === 'off'
  const cur = toOff ? offW() : mainW()
  const old = cur ? { type: 'weapon', kind: cur.kind, rar: cur.rar, bon: cur.bon } : null
  if (toOff) { P.off = { kind: it.kind, rar: it.rar, bon: it.bon }; P.skillCd2 = 0 }
  else { P.weapon = it.kind; P.wr = it.rar; P.wb = it.bon; P.skillCd = 0 }
  if (cur) P.bag[bi] = old          // 换下的回包；副手原本空位则直接消耗这一件
  else P.bag.splice(bi, 1)
  SFX.pickup()
  toast('⚔ <b style="color:' + RAR[it.rar][1] + '">' + RAR[it.rar][0] + ' · ' + WEAPONS[it.kind].n + '</b> → ' + (toOff ? '副手' : '主手'))
  renderBag(true)   // 1.8.3：武器变更立即同步档案，不走 5s 防抖
  hud(true)         // 1.8.3：立即刷新 1/2 技能名与原型，不依赖帧链
}
// 卸下副手武器（纸娃娃副手槽）：放回行李包，包满时拒绝
function unequipOff () {
  if (!P.off) return
  const ent = { type: 'weapon', kind: P.off.kind, rar: P.off.rar, bon: P.off.bon }
  if (P.bag.length < BAG_MAX) { P.bag.push(ent); toast('已卸下副手武器，放回行李包') }
  else if (stashPut(ent)) toast('已卸下副手武器 · 包满，存入仓库')
  else { toast('🎒 行李包和仓库都满了 · 先腾出空位再卸下副手'); return }
  P.off = null; P.skillCd2 = 0
  SFX.click()
  renderBag(true)
  hud(true)
}
function equipGearFromBag (bi) {
  const entry = P.bag[bi]
  if (!entry || !entry.item) return
  const item = entry.item
  // 传奇规则：同部位（同词缀）唯一——穿上必替换，旧件回包（包满则分解）；弱于已穿也允许换（给出提示）
  const cur = eqInSlot(slotOf(item))              // 1.9.8：每个部位至多一件
  if (cur) {
    P.bag.splice(bi, 1)
    P.eq.splice(P.eq.indexOf(cur), 1); P.eq.push(item)
    if (P.bag.length < BAG_MAX) P.bag.push({ type: 'gear', item: cur })
    else overflowToStash({ type: 'gear', item: cur }, '换下的旧装备')
    SFX.pickup()
    const up = item.v > cur.v
    toast((up ? '↑ 替换 ' : '↓ 换上 ') + '<b style="color:' + item.c + '">' + item.name + '</b> · 评分 ' + itemScore(cur) + ' → ' + itemScore(item))
    P.hp = Math.min(pMaxHp(), P.hp)
    renderBag()
  } else if (P.eq.length < eqCap()) {
    P.bag.splice(bi, 1); P.eq.push(item)
    SFX.pickup()
    toast('🛡 <b style="color:' + item.c + '">' + item.name + '</b> · 评分 ' + itemScore(item))
    P.hp = Math.min(pMaxHp(), P.hp)
    renderBag()
  } else toast('装备栏已满（' + eqCap() + ' 件）· 先脱掉另一件再穿')
}
// 1.8.8：五官时装穿脱 —— 与装备同一套流程（旧的回包、包满分解、立即重绘并落盘）
function equipLookFromBag (bi) {
  const entry = P.bag[bi]
  if (!entry || entry.type !== 'look' || !entry.item) return
  const it = entry.item
  const prevId = P.look[it.slot]
  P.bag.splice(bi, 1)
  P.look[it.slot] = it.id
  const prev = LOOK_BY_ID[it.slot] && LOOK_BY_ID[it.slot][prevId]
  if (prev && prev.id !== lookDefault(it.slot)) {
    const old = lookEntry(it.slot, prev.id)
    if (P.bag.length < BAG_MAX) P.bag.push(old)
    else overflowToStash(old, '换下的旧外观')
  }
  SFX.pickup()
  toast('✨ 换上 <b style="color:' + it.c + '">' + it.name + '</b>')
  renderBag(true)        // 立即刷新背包 + 纸娃娃（外观立刻出现在角色身上）
  hud(true)
}
function unequipLook (slot) {
  const id = P.look[slot]
  if (!id || id === lookDefault(slot)) { toast('这个部位没有可卸的外观'); return }
  const v = LOOK_BY_ID[slot] && LOOK_BY_ID[slot][id]
  P.look[slot] = lookDefault(slot)
  if (v) {
    const old = lookEntry(slot, v.id)
    if (P.bag.length < BAG_MAX) P.bag.push(old)
    else overflowToStash(old, '外观')
  }
  SFX.click()
  toast('已卸下' + LOOK_SLOT_LABEL[slot] + '外观')
  renderBag(true)
  hud(true)
}
// 人形穿装部位表：词缀 → 槽位标签（原位是绝对定位百分比，小程序版改为列表展示，顺序不变）
const DOLL_SLOTS = [
  { k: 'regen',  label: '头' },   // 护齿
  { k: 'luck',   label: '额' },   // 头带
  { k: 'critd',  label: '胸' },   // 背心
  { k: 'spd%',   label: '手' },   // 拳套
  { k: 'range',  label: '握' },   // 握把
  { k: 'hp%',    label: '腕' },   // 护腕
  { k: 'dr',     label: '片' },   // 杠铃片
  { k: 'aspd%',  label: '腰' },   // 腰带
  { k: 'atk%',   label: '腰' },   // 束腰
  { k: 'leech',  label: '腿' },   // 绑带
  { k: 'crit',   label: '踝' },   // 护踝
  { k: 'cry',    label: '膝' }    // 护膝
]
// 装备穿戴上限：默认 12（全部部位），服务端快照下发 gearCap 可在管理后台调低（1~12）
let EQUIP_CAP = 12
// 装备前缀（风格流派）：掉落时按稀有度指派，决定外观纹饰 —— 同一部位不同前缀画法不同。
// pat/accent 传给 sprites.hero() 实时渲染（无贴图，纯 canvas 参数化绘制）；pfx:0 朴素为兼容缺省。
const GEAR_PFX = [
  { n: '',         pat: 'plain',   accent: '' },        // 0 朴素（旧装备/缺省）
  { n: '健身狂人', pat: 'stripes', accent: '#6AE8A0' }, // 1 现代健身：对称荧光条纹
  { n: '武术大师', pat: 'bands',   accent: '#E2B85C' }, // 2 武道：束带描金 + 飘带
  { n: '街头王者', pat: 'studs',   accent: '#F06A9A' }, // 3 街头：斜纹铆钉
  { n: '竞技精英', pat: 'sash',    accent: '#6AB8F0' }, // 4 竞技：双色斜切 + 反光边
  { n: '隐世高手', pat: 'halo',    accent: '#B8C8D8' }, // 5 内敛：内圈光环
  { n: '炼体宗师', pat: 'runes',   accent: '#C09AF8' }  // 6 宗师：符文点阵 + 气焰辉光
]
// 掉落指派：稀有度越高，前缀池越靠后（高级风格越常见）
function rollPfx (ri) {
  const pool = ri <= 0 ? [0, 0, 1, 2] : ri === 1 ? [1, 2, 3, 4] : ri === 2 ? [2, 3, 4, 5, 6] : [3, 4, 5, 6]
  return pool[Math.floor(rnd() * pool.length)]
}
// 点已穿槽 → 收回背包（原来是 renderDoll 里 chip.onclick，小程序改由页面调）
function unequipSlot (k) {
  const it = eqInSlot(k) || P.eq.find(x => x.k === k)   // 1.9.8：k = 部位 id（兼容旧词缀 k）
  if (!it) return
  if (P.bag.length >= BAG_MAX && STASH.length >= STASH_MAX) { toast('🎒 行李包和仓库都满了，无法收回'); return }
  P.eq.splice(P.eq.indexOf(it), 1)
  if (P.bag.length < BAG_MAX) P.bag.push({ type: 'gear', item: it })
  else overflowToStash({ type: 'gear', item: it }, '卸下的装备')
  P.hp = Math.min(pMaxHp(), P.hp)
  renderBag()
}
// 背包装备面板 → 数据推送（原 renderDoll + updateBagMeta + renderBag 合并）
function renderBag (immediate) {
  const wsc = weaponScoreAll()
  const eqSum = P.eq.reduce((a, it) => a + itemScore(it), 0)
  const off = offW()
  const offWp = wpInfo(off)
  const slots = GEAR_SLOTS.map(s => {
    const it = eqInSlot(s.id)
    return it
      ? { k: s.id, label: s.label, filled: true, txt: gearTxt(it), score: itemScore(it), color: it.c, name: it.name }
      : { k: s.id, label: s.label, filled: false, txt: '评分 —', score: 0, color: '', name: '' }
  })
  // 1.9.8 前缀套装进度：只列身上穿了的流派
  const scn = setCounts()
  const sets = Object.keys(scn).map(pf => {
    const b = SET_BONUS[pf], n = scn[pf], tier = setTier(n)
    const pct = Math.round(b.v * 100)
    return {
      pf: +pf, name: GEAR_PFX[pf].n, n, tier, color: GEAR_PFX[pf].accent,
      txt: tier ? b.d + ' +' + pct * tier + '%' + (tier < 2 ? '（5 件 +' + pct * 2 + '%）' : '') : '3 件激活：' + b.d + ' +' + pct + '%'
    }
  }).sort((a, b) => b.n - a.n)
  const items = P.bag.map((entry, bi) => {
    if (entry.type === 'weapon') {
      const wp = WEAPONS[entry.kind]
      const sc = weaponScoreOf(entry.bon, entry.rar)
      const cw = weaponScoreOf(P.wb, P.wr)
      const ds = sc - cw
      // 1.8.4：副手也要有比较信息。副手词缀按 OFF_SCALE 计入属性/评分，
      // 所以「这件装到副手值不值」要拿缩放后的评分跟当前副手缩放评分比，
      // 不能沿用主手的未缩放分，否则差值会虚高一倍。
      const offCur = offW()
      const ocw = offCur ? Math.round(weaponScoreOf(offCur.bon, offCur.rar) * OFF_SCALE) : 0
      const ods = Math.round(sc * OFF_SCALE) - ocw
      return {
        i: bi,
        type: 'weapon',
        color: RAR[entry.rar][1],
        name: RAR[entry.rar][0] + ' · ' + wp.n + '（' + wp.cat + '）',
        sub: '加成 ' + entry.bon.txt + ' · 技能【' + wp.sk.n + '】',
        score: sc,
        delta: (ds > 0 ? '+' : '') + ds,
        deltaColor: ds > 0 ? '#58C878' : ds < 0 ? '#E07070' : '#B8C0CC',
        deltaLabel: '主手 ' + cw,
        offDelta: (ods > 0 ? '+' : '') + ods,
        offDeltaColor: ods > 0 ? '#58C878' : ods < 0 ? '#E07070' : '#B8C0CC',
        offDeltaLabel: offCur ? '副手 ' + ocw : '副手空缺 · 装上即得分'
      }
    }
    if (entry.type === 'look') {
      // 1.8.8：五官时装条目（纯外观，没有评分，只有「穿上 / 当前已穿」）
      const li = entry.item
      const curId = P.look[li.slot]
      return {
        i: bi, type: 'look', color: li.c, name: li.name,
        sub: '外观 · ' + LOOK_SLOT_LABEL[li.slot] + ' · 穿上立即生效',
        score: 0, delta: '外观', deltaColor: '#7AC0E8',
        deltaLabel: curId === li.id ? '当前已穿' : '点「穿上」更换造型',
        slot: li.slot, lookId: li.id
      }
    }
    const it = entry.item
    const sc = itemScore(it)
    const cur = eqInSlot(slotOf(it))                  // 同部位已穿件：评分差一目了然
    let delta = '', deltaColor = '#B8C0CC', deltaLabel = '该部位空缺，穿上即得分'
    if (cur) {
      const ds = sc - itemScore(cur)
      delta = (ds > 0 ? '+' : '') + ds
      deltaColor = ds > 0 ? '#58C878' : ds < 0 ? '#E07070' : '#B8C0CC'
      deltaLabel = '同部位 ' + itemScore(cur)
    }
    return {
      i: bi, type: 'gear', color: it.c, name: it.name,
      sub: SLOT_LABEL[slotOf(it)] + ' · ' + gearTxt(it) + (it.pfx > 0 ? ' · ' + GEAR_PFX[it.pfx].n + '套' : ''),
      score: sc, delta, deltaColor, deltaLabel
    }
  })
  HOST.ui({
    panel: 'bag',
    bag: {
      count: P.bag.length,
      max: BAG_MAX,
      score: wsc + eqSum,
      wsc,
      eqSum,
      ach: !!P.ach,
      bigCnt: Math.min(4, P.bigCnt),
      weaponName: WEAPONS[P.weapon].n,
      weaponCat: WEAPONS[P.weapon].cat,
      weaponTxt: P.wb ? P.wb.txt : '',
      weaponScore: wsc,
      weaponSk: WEAPONS[P.weapon].sk.n,
      weaponColor: RAR[P.wr || 0][1],
      weaponRar: RAR[P.wr || 0][0],
      offName: offWp ? offWp.n : '',
      offCat: offWp ? offWp.cat : '',
      offTxt: off && off.bon ? off.bon.txt : '',
      offScore: off ? Math.round(weaponScoreOf(off.bon, off.rar) * OFF_SCALE) : 0,
      offSk: offWp ? offWp.sk.n : '',
      offColor: off ? RAR[off.rar || 0][1] : '',
      offRar: off ? RAR[off.rar || 0][0] : '',
      slots,
      // 纸娃娃布局：5 个部位拆左右两列环抱人物（头/身/手 | 腰/腿）
      slotsL: slots.slice(0, 3),
      slotsR: slots.slice(3),
      sets,
      // 1.8.8：已穿五官（纸娃娃下方一行小标签，点一下卸下）
      look: LOOK_SLOTS.map(s => {
        const id = P.look[s.k]
        const v = LOOK_BY_ID[s.k] && LOOK_BY_ID[s.k][id]
        const on = !!id && id !== lookDefault(s.k)
        return { k: s.k, label: s.label, filled: on, name: v ? v.n : '', color: v ? RAR[v.r][1] : '' }
      }),
      items,
      // 1.9.7：仓库（跨局永久保存）
      stashCount: STASH.length,
      stashMax: STASH_MAX,
      stash: STASH.map((e, i) => Object.assign({ i }, entryView(e)))
    }
  })
  wardrobePersist(!!immediate)   // 1.8.3：换武器传 true 立即落盘；穿脱装备仍走 5s 防抖
}
// 已穿装备 → 实时渲染外观列表：外观 = 部位形状(按 k) × 稀有度颜色(c) × 前缀纹饰(pat/accent)
// ⚠ 精简：12 部位全画时「腰 3 件 / 手 3 件 / 腿 3 件」叠在同一小块画布上，颜色互相打架、
//   轮廓糊成一团，反而不好看。默认只画 6 件轮廓大件（头带/背心/肩片/腰带/拳套/腿绑带），
//   其余 6 件小环、短棒、弧片仍生效数值、仍在纸娃娃槽位与角色档案里显示，只是不叠到人物身上。
//   后台「装备外观」= 完整，或 URL ?gear=all，可切回全 12 件。
const GEAR_VISIBLE = ['luck', 'critd', 'dr', 'aspd%', 'spd%', 'leech']
function gearVisuals () {
  const full = DATA.gearVis === 'full' || Q.get('gear') === 'all'
  // 1.9.8：最多 5 件（每部位一件），全部画上身，不再按 GEAR_VISIBLE 精简
  return P.eq.filter(it => full || GEAR_VISIBLE.indexOf(it.k) >= 0 || P.eq.length <= GEAR_SLOTS.length).map(it => {
    const pf = GEAR_PFX[Math.max(0, Math.min(GEAR_PFX.length - 1, it.pfx || 0))]
    return { k: it.k, c: it.c, pfx: it.pfx || 0, pat: pf.pat, accent: pf.accent }
  })
}
// 人形预览画布（背包/角色档案共用）：与游戏同源 hero()，含呼吸/持械/装备外观
// 注意：不重置变换——调用方（play.js）设了 2x 超采样，重置会让人物缩在画布左上四分之一
function renderDollTo (ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = 'rgba(255,255,255,0.05)'
  ctx.beginPath(); ctx.ellipse(w / 2, h * 0.94, w * 0.30, h * 0.04, 0, 0, 7); ctx.fill()
  const o = Object.assign({}, effBody(), {
    weapon: P.weapon, weaponLen: 0.55,
    offWeapon: P.off ? P.off.kind : '',
    gearList: gearVisuals(),
    look: P.look, faceDir: 'down', turnT: 0   // 预览固定正面，方便看五官
  })
  hero(ctx, w / 2, h * 0.54, h * 0.76, t, o)
}
function spawnAllies () {
  // 电脑队友已按用户要求移除（不再生成跟随型模拟队友）；AL 保持为空，
  // 相关 update/render 循环空转零开销，保留结构以便未来接入真实联机队友。
}
// 瞄准方向：摇杆/按键方向 > 最近怪自动瞄准（360 范围内）> 面向。跳跃与技能共用，
// 解决「站着不动时跳跃原地起跳、技能只会左右打」的问题
function aimDir () {
  const d = inputDir()
  if (Math.hypot(d.x, d.y) > 0.25) return { x: d.x, y: d.y }
  let tgt = null, bd = 360
  for (const m of M) { const dd = dist(m, P); if (dd < bd) { bd = dd; tgt = m } }
  if (tgt) { const l = Math.hypot(tgt.x - P.x, tgt.y - P.y) || 1; return { x: (tgt.x - P.x) / l, y: (tgt.y - P.y) / l } }
  return { x: P.face, y: 0 }
}
// 点到线段距离（冲刺/光束走廊判定用）
function segDist (px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy
  if (l2 < 1) return Math.hypot(px - x1, py - y1)
  let t = ((px - x1) * dx + (py - y1) * dy) / l2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t))
}
// 跳跃技能：K / Shift / 屏上按钮；跳距 ← 身体数据（肌肉↑更远，体脂↑更近），空中免疫接触与弹道
function castJump () {
  if (state !== 'play' || P.jumpCd > 0 || P.air > 0 || P.frz > 0) return
  P.jumpCd = 5
  const d = pJumpDist(), dur = 0.42 + d / 900        // 距离越远滞空略长
  const dir = BOT ? botJumpDir() : aimDir()
  const l = Math.hypot(dir.x, dir.y) || 1
  P.air = dur; P.airDur = dur
  P.jvx = dir.x / l * d / dur; P.jvy = dir.y / l * d / dur
  if (l > 0.2 && Math.abs(dir.x) > 0.2) P.face = dir.x > 0 ? 1 : -1
  for (let k = 0; k < 6; k++) PT.push({ x: P.x + (rnd() - 0.5) * 16, y: P.y + 38, vx: (rnd() - 0.5) * 90, vy: -rnd() * 60, t: 0, life: 0.3 + rnd() * 0.2, r: 2.5 + rnd() * 2, c: '#A8A090' })
  SFX.jump()
}
// bot 跳跃方向：被包围时跳向怪最少方向脱困
function botJumpDir () {
  let bx = 0, by = 0
  for (const m of M) {
    const d = dist(m, P) || 1
    if (d < 130) { bx -= (m.x - P.x) / d; by -= (m.y - P.y) / d }
  }
  if (bx || by) { const l = Math.hypot(bx, by); return { x: bx / l, y: by / l } }
  return botDir()
}
// 技能施放（手动）：8 种原型映射 18 件武器；主手 / 副手各带一个独立技能与独立冷却。
// 副手技能伤害 ×0.9，避免双持变成两套满额爆发；副手词缀按 50% 计入属性（见 stat()）。
function castSkill () { castSkillWith('main') }
function castSkill2 () { castSkillWith('off') }
function castSkillWith (hand) {
  if (state !== 'play') return
  const isOff = hand === 'off'
  const w = isOff ? offW() : mainW()
  const wp = wpInfo(w)
  const cdKey = isOff ? 'skillCd2' : 'skillCd'
  if (!wp || P[cdKey] > 0) return
  P[cdKey] = wp.sk.cd * (P.cdMul || 1)   // 1.9.8 技能精通
  const mul = wp.sk.mul * (isOff ? 0.9 : 1)
  const hitOne = m => hurtMonster(m, pAtk() * mul * (wp.sk.type === 'arc' && w.kind === 'mace' ? 1.2 : 1), rnd() < pCrit(), P)
  const aoe = (cx, cy, rad) => { for (const m of M.slice()) if (dist(m, { x: cx, y: cy }) < rad + m.r) hitOne(m) }
  const aim = aimDir()               // 瞄准方向：摇杆 > 最近怪 > 面向
  const dir = aim.x >= 0 ? 1 : -1    // 兼容仅水平参数的旧特效
  const aimA = Math.atan2(aim.y, aim.x)
  const S = wp.sk.type
  P.atkHand = isOff ? 'off' : 'main'      // 绘制：这一击由哪只手挥出
  SFX.cast()
  coopRelay({ k: 'skill', x: Math.round(P.x), y: Math.round(P.y), skt: S, hand: isOff ? 2 : 1, dmg: Math.round(pAtk() * mul) })
  if (S === 'arc') {              // 扇形横斩：瞄准方向 130° 半径 165（带上下角度）
    for (const m of M.slice()) {
      const dx = m.x - P.x, dy = m.y - P.y, dd = Math.hypot(dx, dy) || 1
      if (dd < 165 + m.r && (dx * aim.x + dy * aim.y) / dd > 0.38) hitOne(m)
    }
    FX.push({ kind: 'slash', x: P.x + aim.x * 80, y: P.y + aim.y * 80, t: 0, life: 0.3, S: 60, dir: 1, rot: aimA + 0.6 })
  } else if (S === 'quake') {     // 砸地：周身 155 AOE + 屏震
    aoe(P.x, P.y, 155)
    FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.55, S: 155, c: '#E2A13C' })
    FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0.05, life: 0.5, S: 110, c: '#F0C878' })
    shake = Math.min(10, shake + 7)
    SFX.quake()
    HITSTOP = Math.min(0.12, HITSTOP + 0.07)
  } else if (S === 'dash') {      // 冲刺贯穿：沿瞄准方向矩形路径伤害
    const ox = P.x, oy = P.y
    P.x = Math.max(24, Math.min(WW - 24, P.x + aim.x * 185))
    P.y = Math.max(56, Math.min(WH - 16, P.y + aim.y * 185))
    obPush(P, P.r)
    for (const m of M.slice()) {
      if (segDist(m.x, m.y, ox, oy, P.x, P.y) < 46 + m.r) hitOne(m)
    }
    FX.push({ kind: 'slash', x: (ox + P.x) / 2, y: (oy + P.y) / 2, t: 0, life: 0.28, S: 52, dir: 1, rot: aimA + 0.6 })
    PT.push({ x: P.x, y: P.y + 30, vx: -aim.x * 60, vy: -20, t: 0, life: 0.3, r: 3, c: '#B8C0CC' })
  } else if (S === 'beam') {      // 贯穿光束：瞄准方向直线走廊
    const x2 = P.x + aim.x * 360, y2 = P.y + aim.y * 360
    for (const m of M.slice()) {
      if (segDist(m.x, m.y, P.x, P.y - 26, x2, y2 - 26) < 30 + m.r) hitOne(m)
    }
    FX.push({ kind: 'beam', x: P.x, y: P.y - 26, x2, y2, t: 0, life: 0.35, c: '#F0D8A0' })
  } else if (S === 'whirl') {     // 旋棍/回旋：周身 360° 半径 130
    aoe(P.x, P.y, 130)
    FX.push({ kind: 'whirl', x: P.x, y: P.y, t: 0, life: 0.45, S: 130 })
  } else if (S === 'splash') {    // 蛋白溅射：最近怪位置腐蚀 AOE
    let tgt = null, bd = 1e9
    for (const m of M) { const d = dist(m, P); if (d < bd) { bd = d; tgt = m } }
    const px = tgt ? tgt.x : P.x + aim.x * 90, py = tgt ? tgt.y : P.y + aim.y * 90
    aoe(px, py, 105)
    FX.push({ kind: 'poison', x: px, y: py, t: 0, life: 1.1, S: 80 })
    FX.push({ kind: 'ring', x: px, y: py, t: 0, life: 0.5, S: 100, c: '#8AC05A' })
  } else if (S === 'hook') {      // 勾拽：最近怪拉到面前重击
    let tgt = null, bd = 300
    for (const m of M) { const d = dist(m, P) - m.r; if (d < bd) { bd = d; tgt = m } }
    if (tgt) {
      tgt.x = P.x + aim.x * 46; tgt.y = P.y + aim.y * 46
      hitOne(tgt)
      FX.push({ kind: 'beam', x: P.x, y: P.y - 22, x2: tgt.x, y2: tgt.y - 20, t: 0, life: 0.22, c: '#C8C0A8' })
      FX.push({ kind: 'hit', x: tgt.x, y: tgt.y - tgt.r * 0.3, t: 0, life: 0.5, S: 44 })
    } else { P[cdKey] = 0.4 }    // 空放返还大部分冷却
  } else if (S === 'bolt') {      // 三束连击：瞄准方向 ±21.8° 三走廊
    for (const a of [aimA - 0.38, aimA, aimA + 0.38]) {
      const dx = Math.cos(a), dy = Math.sin(a), x2 = P.x + dx * 250, y2 = P.y - 24 + dy * 250
      for (const m of M.slice()) {
        if (segDist(m.x, m.y, P.x, P.y - 24, x2, y2) < 34 + m.r) hitOne(m)
      }
      FX.push({ kind: 'beam', x: P.x, y: P.y - 24, x2, y2, t: 0, life: 0.25, c: '#D8C8F0' })
    }
  }
  P.swingT = 0.30
}

// 首领魔法五系：咏唱结束后结算（d = 施放时与玩家距离）
function bossCast (m, spell, d) {
  const RNG = 260
  if (spell === 'freeze') {          // 冻结：1.2s 锁走位（冰晶浮字 + 音效）
    if (d < RNG) {
      P.frz = 1.2
      floater(P.x, P.y - 46, '被冻结!', '#9AD8F0', 15)
      FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.5, S: 44, c: '#9AD8F0' })
      SFX.freeze()
    }
  } else if (spell === 'slow') {     // 减速：移速减半 4s
    if (d < RNG + 40) {
      P.slowT = 4
      floater(P.x, P.y - 46, '被减速!', '#7FB0D0', 14)
      FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.5, S: 40, c: '#7FB0D0' })
    }
  } else if (spell === 'poison') {   // 放毒：3s 持续掉血（绿色泡泡）
    if (d < RNG - 20) {
      P.poisT = 3
      floater(P.x, P.y - 46, '中毒!', '#8AC05A', 14)
      FX.push({ kind: 'poison', x: P.x, y: P.y + 10, t: 0, life: 1.0, S: 44 })
    }
  } else if (spell === 'empower') {  // 蓄暴：下次接触攻击必暴 ×2.5（自身泛红光）
    m.emp = 1
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.55, S: m.r * 2.6, c: '#E05A4E' })
    floater(m.x, m.y - m.r - 26, '蓄暴!', '#E05A4E', 15)
  } else {                           // nova 新星：周身 200 半径群伤 + 屏震
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.6, S: 200, c: '#C090E0' })
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0.06, life: 0.5, S: 150, c: '#E0B0F0' })
    SFX.quake(); shake = Math.min(10, shake + 6)
    HITSTOP = Math.min(0.1, HITSTOP + 0.04)
    if (d < 200 + P.r) hurtPlayer(m.atk * 1.8, '新星')
  }
}

/* ================= 更新 ================= */
function update (dt) {
  if (state !== 'play') return
  SIMT += dt
  const t = Date.now() / 1000
  // 跳跃 / 控制状态计时
  P.jumpCd = Math.max(0, P.jumpCd - dt)
  P.frz = Math.max(0, P.frz - dt); P.slowT = Math.max(0, P.slowT - dt)
  P.turnT = Math.max(0, P.turnT - dt * 6)   // 1.8.8：转身挤压约 0.17s 衰减完
  if (P.poisT > 0) {
    P.poisT -= dt
    P.hp -= pMaxHp() * 0.014 * dt                    // 中毒：持续掉血
    if (rnd() < dt * 6) PT.push({ x: P.x + (rnd() - 0.5) * 22, y: P.y + (rnd() - 0.5) * 40, vx: 0, vy: -30, t: 0, life: 0.5, r: 3, c: '#8AC05A' })
    if (P.hp <= 0) die()
  }
  // 玩家移动（冻结时锁走位；空中沿跳跃轨迹位移，免疫接触/弹道）
  const dir = P.frz > 0 ? { x: 0, y: 0 } : inputDir()
  if (P.air > 0) {
    P.air -= dt
    P.x = Math.max(20, Math.min(WW - 20, P.x + P.jvx * dt))
    P.y = Math.max(70, Math.min(WH - 20, P.y + P.jvy * dt))
    if (P.air <= 0) {
      obPush(P, P.r)   // 落点避障（跳跃可越过障碍）
      for (let k = 0; k < 5; k++) PT.push({ x: P.x + (rnd() - 0.5) * 20, y: P.y + 38, vx: (rnd() - 0.5) * 70, vy: -rnd() * 40, t: 0, life: 0.28, r: 2.4, c: '#989080' })
    }
  } else {
    const sm = P.slowT > 0 ? 0.5 : 1                  // 减速：移速减半
    P.x = Math.max(20, Math.min(WW - 20, P.x + dir.x * pSpd() * sm * dt))
    P.y = Math.max(70, Math.min(WH - 20, P.y + dir.y * pSpd() * sm * dt))
    obPush(P, P.r)   // 行走被障碍阻挡（推出而不是穿墙）
    // 行走步态：相位随移速推进，步幅平滑过渡；移动时脚下扬尘
    const moving = (dir.x !== 0 || dir.y !== 0) ? 1 : 0
    P.moveAmp += (moving - P.moveAmp) * Math.min(1, dt * 12)
    if (moving) {
      P.walkT = (P.walkT + dt * pSpd() / 70) % 1
      if (Math.abs(dir.x) > 0.2) P.face = dir.x > 0 ? 1 : -1
      // 1.8.8：四向朝向 —— 横轴优先（左右转身更直观），纵向幅度够大才切上/下；
      // 切方向时触发一次 0.17s 的转身挤压（见 update 末尾 turnT 衰减），避免姿态硬切。
      let nd = P.dir
      if (Math.abs(dir.x) > 0.25 && Math.abs(dir.x) >= Math.abs(dir.y)) nd = dir.x > 0 ? 'right' : 'left'
      else if (Math.abs(dir.y) > 0.25) nd = dir.y > 0 ? 'down' : 'up'
      if (nd !== P.dir) { P.dir = nd; P.turnT = 1 }
      P.dustT -= dt
      if (P.dustT <= 0) {
        P.dustT = 0.18
        PT.push({ x: P.x - dir.x * 8 + (rnd() - 0.5) * 8, y: P.y + 38, vx: (rnd() - 0.5) * 26 - dir.x * 12, vy: -10 - rnd() * 10, t: 0, life: 0.35 + rnd() * 0.2, r: 2.5 + rnd() * 2, c: '#9A9282' })
      }
    }
  }
  if (P.regen > 0) P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * P.regen * dt)
  // 自动攻击
  P.atkT -= dt
  P.invT = Math.max(0, P.invT - dt)
  P.hurtT = Math.max(0, P.hurtT - dt)
  P.swingT = Math.max(0, P.swingT - dt)
  if (P.atkT <= 0) {
    const RW = RANGED[P.weapon]
    let best = null, bd = pRange() + (RW ? 75 : 0)   // 远程武器攻击距离更远
    for (const m of M) { const d = dist(m, P) - m.r; if (d < bd) { bd = d; best = m } }
    if (best) {
      P.atkT = pAtkCd()
      P.swingT = 0.30                                  // 挥击动作相位窗口
      P.face = best.x >= P.x ? 1 : -1                  // 出手朝向目标
      const crit = rnd() < pCrit()
      // 1.9.8 连击训练：每第 4 次普攻爆发
      P.comboN++
      const comboHit = P.comboLv > 0 && P.comboN % 4 === 0
      const hitMul = comboHit ? 1.5 + P.comboLv : 1
      if (comboHit) floater(best.x, best.y - best.r - 26, '连击!', '#F0B840', 15)
      if (RW) {
        // 远程武器：发射弹道，弹着点结算伤害
        const d = dist(best, P) || 1
        PB.push({
          x: P.x, y: P.y - 24,
          vx: (best.x - P.x) / d * RW.spd, vy: (best.y - 20 - (P.y - 24)) / d * RW.spd,
          dmg: pAtk() * (crit ? pCritD() : 1) * hitMul, crit, len: RW.len, c: RW.c, k: P.weapon, t: 0
        })
        SFX.shoot()
      } else {
        const dmg0 = pAtk() * (crit ? pCritD() : 1) * hitMul
        // 1.9.8 横扫千军：主目标之外再砍最近的 cleaveLv 个（先选目标再结算，结算会改 M）
        const extra = P.cleaveLv > 0
          ? M.filter(m => m !== best && dist(m, P) - m.r < pRange() + 20).sort((a, b) => dist(a, P) - dist(b, P)).slice(0, P.cleaveLv)
          : []
        hurtMonster(best, dmg0, crit, P)
        FX.push({ kind: 'slash', x: best.x, y: best.y, t: 0, life: 0.26, S: comboHit ? 46 : 30, dir: best.x >= P.x ? 1 : -1 })
        for (const m of extra) {
          if (M.indexOf(m) < 0) continue
          hurtMonster(m, dmg0 * 0.5, false, P)
          FX.push({ kind: 'slash', x: m.x, y: m.y, t: 0, life: 0.22, S: 24, dir: m.x >= P.x ? 1 : -1 })
        }
        SFX.swing()
      }
    }
  }
  // 玩家/队友弹道：飞行、命中怪物结算（可暴击，弹着点触发打击感与音效）
  for (let i = PB.length - 1; i >= 0; i--) {
    const b = PB[i]; b.t += dt
    b.x += b.vx * dt; b.y += b.vy * dt
    if (b.t > 1.4 || b.x < 0 || b.x > WW || b.y < 40 || b.y > WH) { PB.splice(i, 1); continue }
    for (const m of M) {
      if (dist(b, m) < m.r + 8) {
        hurtMonster(m, b.dmg, b.crit, { x: b.x - b.vx * 0.02, y: b.y - b.vy * 0.02 })
        if (b.k === 'shaker') FX.push({ kind: 'poison', x: b.x, y: b.y, t: 0, life: 0.6, S: 24 })
        PB.splice(i, 1)
        break
      }
    }
  }
  // 双武器技能（主手 J / 副手 U、I 或屏上按钮，各自独立冷却）与跳跃（K / Shift / 按钮）
  P.skillCd = Math.max(0, P.skillCd - dt)
  P.skillCd2 = Math.max(0, P.skillCd2 - dt)
  if (keys['j'] || keys['e'] || keys[' ']) castSkill()
  if (keys['u'] || keys['i']) castSkill2()
  if (keys['k'] || keys['shift']) castJump()
  if (BOT) { // bot：≥3 只怪逼近时自动跳跃脱困
    let near = 0
    for (const m of M) if (dist(m, P) < 100) near++
    if (near >= 3 && P.jumpCd <= 0) castJump()
  }
  // 武器掉落：触碰拾取
  for (let i = DR.length - 1; i >= 0; i--) {
    const d = DR[i]; d.t += dt
    const dd = dist(d, P)
    if (P.magnet && dd < 220 && dd > 1) {   // 1.9.8 能量吸附：掉落物飞向玩家
      const sp = Math.min(dd, 420 * dt)
      d.x += (P.x - d.x) / dd * sp; d.y += (P.y - d.y) / dd * sp
    }
    if (dd < (P.magnet ? 78 : 26)) d.bagexp ? pickBagExp(d) : pickWeapon(d)
  }
  // 队友（多人在线占位）：跟随玩家阵位，自动攻击近身怪
  for (let i = 0; i < AL.length; i++) {
    const a = AL[i]
    const tx = P.x + (i % 2 ? 66 : -66), ty = P.y + 44
    const dx = tx - a.x, dy = ty - a.y, dd = Math.hypot(dx, dy)
    if (dd > 14) {
      const sp = Math.min(165, dd * 3)
      a.x += dx / dd * sp * dt; a.y += dy / dd * sp * dt
      if (Math.abs(dx) > 4) a.face = dx > 0 ? 1 : -1
      a.walkT = (a.walkT + dt * sp / 70) % 1
      a.moveAmp += (1 - a.moveAmp) * Math.min(1, dt * 12)
      a.dustT -= dt
      if (a.dustT <= 0) { a.dustT = 0.24; PT.push({ x: a.x, y: a.y + 38, vx: (rnd() - 0.5) * 20, vy: -8, t: 0, life: 0.3, r: 2.2, c: '#8A8578' }) }
    } else a.moveAmp += (0 - a.moveAmp) * Math.min(1, dt * 12)
    a.atkT -= dt; a.swingT = Math.max(0, (a.swingT || 0) - dt)
    if (a.atkT <= 0) {
      let best = null, bd = 150
      for (const m of M) { const d = dist(m, a) - m.r; if (d < bd) { bd = d; best = m } }
      if (best) {
        a.atkT = 0.8; a.swingT = 0.30; a.face = best.x >= a.x ? 1 : -1
        const arw = RANGED[a.w]
        if (arw) {
          const d = dist(best, a) || 1
          PB.push({
            x: a.x, y: a.y - 22,
            vx: (best.x - a.x) / d * arw.spd, vy: (best.y - 20 - (a.y - 22)) / d * arw.spd,
            dmg: a.dmg, crit: false, len: arw.len, c: arw.c, k: a.w, t: 0
          })
        } else {
          hurtMonster(best, a.dmg, false, a)
        }
        FX.push({ kind: 'hit', x: best.x, y: best.y - best.r * 0.3, t: 0, life: 0.4, S: 20 })
      }
    }
  }
  // 怪物
  for (const m of M) {
    m.flash = Math.max(0, m.flash - dt)
    m.squash = Math.max(0, m.squash - dt)
    m.atkT -= dt; m.thornT -= dt
    m.haste = Math.max(0, m.haste - dt)
    m.fearCd = Math.max(0, m.fearCd - dt)
    if (m.sp.regen) { m.regenT += dt; if (m.regenT > 2) { m.regenT = 0; m.hp = Math.min(m.maxHp, m.hp + m.maxHp * m.sp.regen) } }
    const d = dist(m, P)
    // 怪物技能：可动小怪（非首领）低几率施放（加速/跳跃/突进），前奏 0.55s（黄圈+感叹号）
    if (!m.sp.immobile && !m.boss && !m.cast && !m.fear && m.jt <= 0 && m.dashT <= 0) {
      m.skillT -= dt
      if (m.skillT <= 0) {
        m.skillT = 7 + rnd() * 6
        if (rnd() < 0.5) {
          m.cast = { type: ['haste', 'jump', 'dash'][Math.floor(rnd() * 3)], t: 0.55 }
          floater(m.x, m.y - m.r - 16, '!', '#F0C040', 16)
          SFX.chant()
        }
      }
    }
    if (m.cast) {
      m.cast.t -= dt
      if (m.cast.t <= 0) {
        const ty = m.cast.type
        m.cast = null
        if (ty === 'haste') { m.haste = 3.0; FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.2, c: '#F0C040' }); floater(m.x, m.y - m.r - 14, '加速!', '#F0C040', 13) }
        else if (ty === 'jump') { // 扑跳：0.5s 弧线跃向玩家当前位置
          m.jt = 0.5; m.jx0 = m.x; m.jy0 = m.y; m.jx1 = P.x; m.jy1 = P.y
          SFX.jump()
        } else {                  // 突进：0.28s 高速冲向玩家
          const dd = dist(m, P) || 1
          m.dashT = 0.28; m.dvx = (P.x - m.x) / dd * m.spd * 4.2; m.dvy = (P.y - m.y) / dd * m.spd * 4.2
          SFX.dash()
        }
      }
    }
    // 幽灵会员：定时「消散→在玩家身侧重聚」，躲不掉也追不上，压迫感来自位置不可预测
    if (m.ghost) {
      m.blinkT -= dt
      if (m.blinkT <= 0 && d > 110) {
        m.blinkT = 4.2 + rnd() * 2.2
        FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.2, c: '#B078F0' })
        const a = rnd() * Math.PI * 2, rr = 120 + rnd() * 70
        m.x = Math.max(30, Math.min(WW - 30, P.x + Math.cos(a) * rr))
        m.y = Math.max(70, Math.min(WH - 30, P.y + Math.sin(a) * rr))
        obPush(m, m.r)
        FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.2, c: '#B078F0' })
        SFX.dash()
      }
    }
    // 位移：恐惧逃离 > 跳跃弧线 > 突进直线 > 常规追踪（加速时 1.8 倍速）> 贴身绕游
    if (m.fear) {
      m.fear.t -= dt
      if (m.fear.t <= 0) { m.fear = null }
      else {
        // 惊慌逃离：远离玩家（1.6 倍速）；靠近边界时方向向地图中心偏折，避免贴墙抖动
        const dd = d || 1
        let ax = (m.x - P.x) / dd, ay = (m.y - P.y) / dd
        if (m.x < 90) ax += 0.9; else if (m.x > WW - 90) ax -= 0.9
        if (m.y < 130) ay += 0.9; else if (m.y > WH - 90) ay -= 0.9
        const al = Math.hypot(ax, ay) || 1
        const es = m.spd * 1.6
        m.x = Math.max(16, Math.min(WW - 16, m.x + ax / al * es * dt))
        m.y = Math.max(56, Math.min(WH - 16, m.y + ay / al * es * dt))
        obPush(m, m.r)
        m.walkT += dt * 10
        m.dustT -= dt
        if (m.dustT <= 0) { m.dustT = 0.14; PT.push({ x: m.x, y: m.y + m.r * 0.85, vx: (rnd() - 0.5) * 30, vy: -14, t: 0, life: 0.3, r: 2 + rnd() * 1.6, c: '#F0E0A0' }) }
      }
    } else if (m.jt > 0) {
      m.jt -= dt
      const p = Math.max(0, 1 - m.jt / 0.5)
      m.x = m.jx0 + (m.jx1 - m.jx0) * p
      m.y = m.jy0 + (m.jy1 - m.jy0) * p
      m.walkT += dt * 6
      if (m.jt <= 0) for (let k = 0; k < 4; k++) PT.push({ x: m.x + (rnd() - 0.5) * m.r, y: m.y + m.r * 0.9, vx: (rnd() - 0.5) * 80, vy: -rnd() * 50, t: 0, life: 0.3, r: 2.5, c: '#857E70' })
    } else if (m.dashT > 0) {
      m.dashT -= dt
      m.x = Math.max(16, Math.min(WW - 16, m.x + m.dvx * dt))
      m.y = Math.max(56, Math.min(WH - 16, m.y + m.dvy * dt))
      obPush(m, m.r)
      PT.push({ x: m.x, y: m.y + m.r * 0.8, vx: -m.dvx * 0.1, vy: -10, t: 0, life: 0.25, r: 2.5, c: '#B0A890' })
      m.walkT += dt * 8
    } else if (!m.sp.immobile && !m.cast && d > m.r + P.r - 4) {
      const es = m.spd * (m.haste > 0 ? 1.8 : 1)
      if (m.detourT > 0) {          // 卡障绕行中：沿障碍切向绕，绕完自动回正追踪
        m.detourT -= dt
        m.x += m.dvx * es * dt; m.y += m.dvy * es * dt
      } else {
        m.x += (P.x - m.x) / d * es * dt; m.y += (P.y - m.y) / d * es * dt
      }
      obPush(m, m.r)   // 追踪路径被障碍阻挡；持续顶障 0.9s → 触发切向绕行
      // 卡障检测：每 0.3s 采样位移，连续 3 次（0.9s）位移 < 8px 判定卡住
      m.stkT -= dt
      if (m.stkT <= 0) {
        if (m.stkX != null && Math.hypot(m.x - m.stkX, m.y - m.stkY) < 8) m.stkN++
        else m.stkN = 0
        m.stkX = m.x; m.stkY = m.y; m.stkT = 0.3
        if (m.stkN >= 3) {
          m.stkN = 0
          const px = -(P.y - m.y) / d, py = (P.x - m.x) / d     // 目标方向切向
          const sgn = obFree(m.x + px * 44, m.y + py * 44, m.r) ? 1 : -1   // 选不撞障的一侧
          m.detourT = 0.8; m.dvx = px * sgn; m.dvy = py * sgn
        }
      }
      // 行走摇摆：大体型/慢速怪摇摆更沉；移动时脚下扬尘
      m.walkT += dt * (1.2 + m.spd / 14)
      m.dustT -= dt
      if (m.dustT <= 0 && m.spd > 30) {
        m.dustT = 0.24
        PT.push({ x: m.x + (rnd() - 0.5) * m.r * 1.2, y: m.y + m.r * 0.9, vx: (rnd() - 0.5) * 22, vy: -8 - rnd() * 8, t: 0, life: 0.3 + rnd() * 0.2, r: 2 + rnd() * 1.8, c: '#857E70' })
      }
    } else if (!m.sp.immobile && !m.cast && !m.fear) {
      // 贴身绕游：进入接触距离后不再呆站，沿玩家切向慢速游走（偶尔换向），近身也有动态压迫感
      if (!m.strafeDir) m.strafeDir = rnd() < 0.5 ? 1 : -1
      if (rnd() < dt * 0.6) m.strafeDir = -m.strafeDir
      const sd = d || 1
      const es = m.spd * 0.42
      m.x = Math.max(16, Math.min(WW - 16, m.x + (-(P.y - m.y) / sd) * es * dt * m.strafeDir))
      m.y = Math.max(56, Math.min(WH - 16, m.y + ((P.x - m.x) / sd) * es * dt * m.strafeDir))
      obPush(m, m.r)
      m.walkT += dt * (1 + m.spd / 16)
    }
    if (m.sp.ranged) {
      m.shootT -= dt
      if (m.shootT <= 0 && !m.fear && d < 420) { m.shootT = 2.2; const a = Math.atan2(P.y - m.y, P.x - m.x); E.push({ x: m.x, y: m.y, vx: Math.cos(a) * 230, vy: Math.sin(a) * 230, dmg: m.atk, t: 0 }) }
    }
    // 首领魔法：咏唱 0.8s（紫魔法阵）→ 五系法术（冻结/减速/放毒/蓄暴/新星群伤）
    if (m.boss) {
      if (!m.cast) {
        m.castT -= dt
        if (m.castT <= 0) {
          m.castT = 7 + rnd() * 4
          const spell = ['freeze', 'slow', 'poison', 'empower', 'nova'][Math.floor(rnd() * 5)]
          m.cast = { type: spell, t: 0.8, boss: true }
          floater(m.x, m.y - m.r - 30, '✦ 蓄力…', '#C090E0', 15)
          SFX.chant()
        }
      } else if (m.cast.boss) {
        m.cast.t -= dt
        if (m.cast.t <= 0) {
          const spell = m.cast.type; m.cast = null
          bossCast(m, spell, d)
        }
      }
    }
    // 接触伤害：玩家空中免疫；恐惧中放弃攻击；突进中 ×1.4；蓄暴后下次 ×2.5
    if (d < m.r + P.r + 2 && m.atkT <= 0 && P.air <= 0 && !m.fear) {
      m.atkT = 1.2
      const em = m.dashT > 0 ? 1.4 : 1
      const crit = m.emp > 0
      if (crit) m.emp = 0
      hurtPlayer(m.atk * em * (crit ? 2.5 : 1), crit ? '暴击' : '接触')
    }
  }
  // 尸体倒下动作：旋转倾倒 + 下沉淡出（非交互）；首领多段余爆（自爆式演出）
  for (let i = CORPSES.length - 1; i >= 0; i--) {
    const c = CORPSES[i]; c.t += dt
    if (c.boss && c.blast < 2) {
      const marks = [0.55, 1.35]
      while (c.blast < 2 && c.t >= marks[c.blast]) {
        const R = c.r * (c.blast ? 5.2 : 3.6)
        FX.push({ kind: 'ring', x: c.x, y: c.y, t: 0, life: 0.65, S: R, c: c.blast ? '#E06050' : '#F0B840' })
        for (let k = 0; k < 10; k++) PT.push({ x: c.x, y: c.y, vx: (rnd() - 0.5) * 220, vy: (rnd() - 0.5) * 220 - 30, t: 0, life: 0.5 + rnd() * 0.5, r: 2 + rnd() * 2, c: k % 3 ? '#F0C860' : '#FFF0C0' })
        shake = Math.min(12, shake + 3)
        SFX.boom()
        c.blast++
      }
    }
    if (c.t > (c.life || 1.1)) CORPSES.splice(i, 1)
  }
  // 怪物分离
  for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
    const a = M[i], b = M[j], d = dist(a, b), min = a.r + b.r
    if (d > 0 && d < min) { const push = (min - d) / 2, ux = (a.x - b.x) / d, uy = (a.y - b.y) / d; a.x += ux * push; a.y += uy * push; b.x -= ux * push; b.y -= uy * push }
  }
  // 弹道
  for (let i = E.length - 1; i >= 0; i--) {
    const e = E[i]; e.x += e.vx * dt; e.y += e.vy * dt; e.t += dt
    if (e.t > 3 || e.x < 0 || e.x > WW || e.y < 0 || e.y > WH) { E.splice(i, 1); continue }
    if (P.air <= 0 && dist(e, P) < P.r + 6) { hurtPlayer(e.dmg, '毒弹'); FX.push({ kind: 'poison', x: e.x, y: e.y, t: 0, life: 0.9, S: 26 }); E.splice(i, 1) }
  }
  // 特效 / 漂字 / 粒子（特效各自带 life）
  for (let i = FX.length - 1; i >= 0; i--) { FX[i].t += dt; if (FX[i].t > (FX[i].life || 0.3)) FX.splice(i, 1) }
  for (let i = FL.length - 1; i >= 0; i--) { FL[i].t += dt; FL[i].y -= 26 * dt; if (FL[i].t > 0.9) FL.splice(i, 1) }
  for (let i = PT.length - 1; i >= 0; i--) { const p = PT[i]; p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.t > p.life) PT.splice(i, 1) }
  shake = Math.max(0, shake - dt * 22)
  // 1.8.6：非房主的本地怪向房主快照目标点软收敛 —— 本地 AI 仍在跑（保留追击/恐惧/走位手感），
  // 但每帧按 dt 把手感位移的一部分拉回权威点，两端的怪最终落在同一处。
  if (COOP.run && !COOP.host) {
    const ks = Math.min(1, dt * 9)
    for (const m of M) { if (m.tx == null) continue; m.x += (m.tx - m.x) * ks; m.y += (m.ty - m.y) * ks }
    for (const m of M_DORMANT) { if (m.tx == null) continue; m.x += (m.tx - m.x) * ks; m.y += (m.ty - m.y) * ks }
  }
  // 场地边界：每帧末把所有实体拉回可行走范围（椭圆/圆形竞技场，视觉与逻辑一致）
  clampArena(P, 20)
  for (const m of M) clampArena(m, 16)
  for (const a of AL) clampArena(a, 16)
  for (const d of DR) clampArena(d, 16)
  if (portal) clampArena(portal, 60)
  camUpdate(dt)   // 镜头平滑跟随（世界边界钳制）
  // 过关判定
  if (!cleared && M.length === 0 && M_DORMANT.length === 0) {
    cleared = true
    toast('第 ' + floor + ' 层肃清 · 传送门已开启')
    let px = 0, py = 0, tries = 0
    do {
      if (ARENA.shape === 'rect') {
        px = WW / 2 + (rnd() - 0.5) * (WW - 200); py = WH / 2 + (rnd() - 0.5) * (WH - 220)
      } else {
        const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 0.62
        px = ARENA.cx + Math.cos(a) * ARENA.rx * rr
        py = ARENA.cy + Math.sin(a) * ARENA.ry * rr
      }
      tries++
    } while ((!obFree(px, py, 34) || !inArena(px, py, 50)) && tries < 30)
    portal = { x: px, y: py }
    floater(P.x, P.y - 90, '传送门已开启', '#F6D488', 14)   // 1.9.8：屏幕边缘箭头指路，不再弹提示条
  }
  if (portal && dist(P, portal) < 34) {
    paceLog('clear', 'floor=' + floor); portal = null
    if (COOP.run) floater(P.x, P.y - 84, '👥 合作通关', '#7AC0E8', 15)
    if (COOP.run && !COOP.host) {
      // 1.8.6：换层由房主统一发令（房主 nextFloor → spawnWave → 广播 wave），
      // 非房主不再自己 nextFloor，否则两台手机的层数会各走各的。
      if (hostOffline()) {
        // 1.8.7 降级：房主掉线 / 切后台超过 10s → 由在线成员继续推进换层，
        // 否则全队会永远卡在清空后的这一层。代价是暂时退回「各自本地生成」的松散同步，
        // 房主回来（或服务端 2 分钟后交接房主）会重新回到权威同步。
        toast('👥 房主暂时离线 · 由你继续推进')
        coopRelay({ k: 'clear', fl: floor })
        nextFloor()
      } else {
        toast('👥 等待房主进入下一层…')
      }
    } else {
      coopRelay({ k: 'clear', fl: floor })   // 兼容旧版客户端；新版靠随后的 wave 跟随
      nextFloor()
    }
  }
  if (BOT && FLOORS && floor > FLOORS) { paceLog('GOAL-REACHED'); state = 'dead' }
}

/* ================= 渲染 ================= */
  // —— 幽灵会员怪：离屏染色资源（必须只建一次，放在 render 外）——
  // ⚠ 历史教训：曾声明在 render() 内部，每帧重建导致 GHOST_BROKEN 归零 →
  //    iOS 真机 drawImage(OffscreenCanvas) 每帧抛 invalid params（红字 ×帧数刷屏），
  //    且 render 在 hud() 之前中断 → 血条/技能/背包按钮全失踪。
  // 低版本基础库无 createOffscreenCanvas 时 GHOST_CV 为 null，直接走 ghostPlain 直画。
  const GHOST_HW = 150, GHOST_HH = 170
  const GHOST_CV = HOST.offscreen ? HOST.offscreen(GHOST_HW, GHOST_HH) : null
  const GHOST_CTX = GHOST_CV && GHOST_CV.getContext ? GHOST_CV.getContext('2d') : null
  let GHOST_BROKEN = false
  // 降级画法：没有离屏 canvas（或离屏源不被 drawImage 接受）就直画人形，用透明度表达"幽灵"
  function ghostPlain (ctx, m, bob, GH, t) {
    ctx.save()
    ctx.globalAlpha = 0.6 + Math.sin(t * 2.4 + m.walkT) * 0.07
    hero(ctx, m.x, m.y + bob, GH, t, {
      fat: m.gfat, muscle: m.gmus, sex: m.gsex,
      step: (m.walkT % (Math.PI * 2)) / (Math.PI * 2), moveAmp: 0.6, face: P.x >= m.x ? 1 : -1
    })
    ctx.restore()
  }

function render () {
  const t = Date.now() / 1000
  ctx.save()
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake)
  ctx.translate(-Math.round(camX), -Math.round(camY))   // 镜头：世界 → 视口
  // 背景：层区场景（每层轮换六类主题，首领层 = 应激雷场）；世界比屏幕大，铺满世界
  const sk = sceneKey()
  drawFloor(ctx, t, sk)   // 1.9.8：俯视地胶（原侧视墙+地拉伸背景 + 120px 层号水印已移除）
  if (isLight) { ctx.fillStyle = 'rgba(242,240,234,0.22)'; ctx.fillRect(camX, camY, W, H) }
  drawArena(ctx, t)   // 可行走范围（合作局圆形/椭圆，随人数缩放）画在实体之下

  // 行走障碍（画在实体之下：岩石/木箱/石柱，主题配色）
  drawObstacles(ctx, t)

  // 传送门
  if (portal) {
    const pu = 1 + Math.sin(t * 5) * 0.08
    ctx.save(); ctx.translate(portal.x, portal.y)
    for (let i = 0; i < 2; i++) {
      ctx.beginPath(); ctx.arc(0, 0, (26 - i * 8) * pu, t * (i ? -2.4 : 2.4), t * (i ? -2.4 : 2.4) + Math.PI * 1.4)
      ctx.strokeStyle = i ? 'rgba(226,161,60,0.9)' : 'rgba(120,190,240,0.7)'; ctx.lineWidth = 3 - i; ctx.stroke()
    }
    ctx.restore()
    // 1.9.8：传送门底座光盘 + 描边字，远看也认得出
    ctx.save(); ctx.globalAlpha = 0.35 + Math.sin(t * 4) * 0.1
    ell0(ctx, portal.x, portal.y + 6, 40, 14, '#F0C860'); ctx.restore()
    ctx.font = '700 13px sans-serif'; ctx.textAlign = 'center'
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(20,16,14,0.85)'; ctx.strokeText('下一层 ▼', portal.x, portal.y - 38)
    ctx.fillStyle = '#F6D488'; ctx.fillText('下一层 ▼', portal.x, portal.y - 38)
  }
  // 粒子
  for (const p of PT) { ctx.globalAlpha = 1 - p.t / p.life; ctx.fillStyle = p.c; ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r) }
  ctx.globalAlpha = 1
  // 实体（按 y 排序）；尸体垫底（普通怪 0.45s 倾倒 / 首领 1.2s 慢倒 + 能量环渐隐）
  for (const c of CORPSES) {
    const fall = c.fall || 0.45, life = c.life || 1.1
    const p = Math.min(1, c.t / fall)
    const fade = Math.max(0, 1 - Math.max(0, c.t - fall) / Math.max(0.1, life - fall))
    if (c.boss) {   // 首领倒地时外圈金色能量环逐渐扩散淡出（自爆余韵）
      const hp2 = Math.min(1, c.t / life)
      ctx.save()
      ctx.globalAlpha = (1 - hp2) * 0.55
      ctx.strokeStyle = '#F0C860'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r * (1.5 + hp2 * 3.2), 0, 7); ctx.stroke()
      ctx.restore()
    }
    ctx.save()
    ctx.translate(c.x, c.y + c.r * 1.05 + p * c.r * 0.35)
    ctx.rotate(c.dir * p * Math.PI / 2)                 // 朝击杀方向倾倒
    ctx.globalAlpha = fade * 0.9
    toonOn(Math.max(1.2, c.r * 0.055))
    if (c.ghost) hero(ctx, 0, -c.r * 0.55, c.r * 2.9, 0, { fat: c.gfat || 0.3, muscle: c.gmus || 0.5, sex: c.gsex || 'm' })
    else FAM[c.fam][1](ctx, 0, -c.r * 1.05, c.r * 2.2, 0, {})
    toonOff()
    ctx.restore()
    ctx.globalAlpha = 1
  }
  // 幽灵会员：英雄体态离屏渲染 → source-atop 整体染紫 → 半透明回贴（hero 内部会重置 globalAlpha，直接外层设透明度无效）
    // 离屏画英雄 → 染成幽紫（资源与降级标记见 render 外的模块级声明）
  function drawGhost (ctx, m, t) {
    const bob = Math.sin(t * 1.9 + m.walkT) * 3
    shadow(ctx, m.x, m.y + m.r * 0.95, m.r * 0.85, 0.10)
    const g = ctx.createRadialGradient(m.x, m.y, m.r * 0.3, m.x, m.y, m.r * 2.1)
    g.addColorStop(0, 'rgba(176,120,240,0.42)')
    g.addColorStop(1, 'rgba(176,120,240,0)')
    ctx.save(); ctx.globalAlpha = 0.55 + Math.sin(t * 3) * 0.12
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 2.1, 0, 7); ctx.fill()
    ctx.restore()
    // 离屏画英雄 → 染成幽紫
    const GH = Math.max(64, m.r * 3.4)          // 幽灵按真人体格画（比碰撞半径大，人形观感）
    if (GHOST_CTX && GHOST_CV && !GHOST_BROKEN) {
      try {
        const c = GHOST_CTX
        c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, GHOST_HW, GHOST_HH)
        hero(c, GHOST_HW / 2, GHOST_HH / 2 - GH * 0.42, GH, t, {
          fat: m.gfat, muscle: m.gmus, sex: m.gsex,
          step: (m.walkT % (Math.PI * 2)) / (Math.PI * 2), moveAmp: 0.6, face: P.x >= m.x ? 1 : -1
        })
        c.globalCompositeOperation = 'source-atop'
        c.fillStyle = 'rgba(140,90,220,0.5)'
        c.fillRect(0, 0, GHOST_HW, GHOST_HH)
        c.globalCompositeOperation = 'source-over'
        ctx.save()
        ctx.globalAlpha = 0.68 + Math.sin(t * 2.4 + m.walkT) * 0.07
        ctx.drawImage(GHOST_CV, Math.round(m.x - GHOST_HW / 2), Math.round(m.y - GHOST_HH / 2 + bob))
        ctx.restore()
      } catch (e) {
        // ⚠ 关键兜底：iOS 真机不接受 OffscreenCanvas 作为 drawImage 源（开发者工具/PC 正常）。
        // 不降级的话这里每帧抛错、render 在 hud() 之前中断 → 红字刷屏 + HUD/装备/按钮全失踪
        GHOST_BROKEN = true
        LAST_ERR = 'ghost-offscreen: ' + ((e && e.message) || e)
        console.warn('ghost offscreen failed, fallback to plain:', e && (e.message || e))
        ghostPlain(ctx, m, bob, GH, t)
      }
    } else {
      ghostPlain(ctx, m, bob, GH, t)
    }
    if (m.flash > 0) { ctx.globalAlpha = 0.35; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1 }
    nameTag(ctx, m.x, m.y - m.r * 1.95, 7.8, m.mname, { seed: m.mseed, tag: String(m.mscore) + ' 分', tagColor: '#B078F0' })
    const bw = m.r * 1.7, hpf = Math.max(0, m.hp / m.maxHp)
    if (hpf < 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.35, bw, 3.5)
      ctx.fillStyle = '#B078F0'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.35, bw * hpf, 3.5)
    }
  }
  const ents = M.slice(); ents.sort((a, b) => a.y - b.y)
  for (const m of ents) {
    if (m.ghost) { drawGhost(ctx, m, t); continue }
    const f = FAM[m.fam]
    if (m.boss) aura(ctx, m.x, m.y + m.r * 0.9, m.r * 1.25, t)
    // 行走细节：以脚底为锚点——左右摇摆（waddle）+ 呼吸挤压 + 面向玩家翻转 + 受击挤压；跳跃时整体抬升
    const mv = !m.sp.immobile && m.spd > 5
    // 固定怪（瓶颈藤等）：植物根系摆动呼吸，避免看起来像死机
    const wob = mv ? Math.sin(m.walkT) : (m.sp.immobile ? Math.sin(t * 2.2 + (m.mseed || 0)) * 0.7 : 0)
    const sq = (m.squash || 0) / 0.16          // 受击挤压 0→1 衰减
    const lift = m.jt > 0 ? Math.sin(Math.PI * (1 - m.jt / 0.5)) * m.r * 2.4 : 0
    shadow(ctx, m.x, m.y + m.r * 0.95, m.r * (1.05 - lift / (m.r * 8)), 0.22 - lift / (m.r * 30))
    ctx.save()
    ctx.translate(m.x, m.y + m.r * 1.05 - lift)
    ctx.rotate(wob * 0.06)
    ctx.scale((P.x >= m.x ? 1 : -1) * (1 - wob * 0.04) * (1 + sq * 0.10), (1 + wob * 0.045) * (1 - sq * 0.08))
    toonOn(Math.max(1.2, m.r * 0.055))   // 1.9.8：统一卡通描边
    f[1](ctx, 0, -m.r * 1.05, m.r * 2.2, t, m.enraged ? { rage: true } : {})
    toonOff()
    ctx.restore()
    ctx.globalAlpha = 1
    // 施法前奏：小怪黄环脉冲，首领紫魔法阵（旋转双环 + 符文点）
    if (m.cast) {
      const cw = m.cast.t / (m.cast.boss ? 0.8 : 0.55)
      if (m.cast.boss) {
        const rr = m.r * 1.8
        ctx.save(); ctx.translate(m.x, m.y + m.r * 0.8)
        ctx.globalAlpha = 0.75; ctx.lineWidth = 2.5
        ctx.strokeStyle = '#C090E0'
        ctx.beginPath(); ctx.arc(0, 0, rr * (0.7 + cw * 0.3), t * 3, t * 3 + Math.PI * 1.7); ctx.stroke()
        ctx.strokeStyle = '#E0B0F0'
        ctx.beginPath(); ctx.arc(0, 0, rr * 0.62, -t * 4.4, -t * 4.4 + Math.PI * 1.3); ctx.stroke()
        ctx.fillStyle = '#E0C8F0'
        for (let k = 0; k < 6; k++) { const a = t * 2.2 + k * Math.PI / 3; ctx.fillRect(Math.cos(a) * rr * 0.85 - 1.5, Math.sin(a) * rr * 0.5 - 1.5, 3, 3) }
        ctx.restore(); ctx.globalAlpha = 1
      } else {
        ctx.globalAlpha = 0.6 + Math.sin(t * 18) * 0.25
        ctx.strokeStyle = '#F0C040'; ctx.lineWidth = 2
        ctx.beginPath(); ctx.arc(m.x, m.y + m.r * 0.8, m.r * 1.5, 0, 7); ctx.stroke()
        ctx.globalAlpha = 1
      }
    }
    // 蓄暴：自身红光环
    if (m.emp > 0) { ctx.globalAlpha = 0.4 + Math.sin(t * 10) * 0.2; ctx.strokeStyle = '#E05A4E'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 1.3, 0, 7); ctx.stroke(); ctx.globalAlpha = 1 }
    if (m.flash > 0) {   // 1.9.8 受击闪白：柔光叠加（原来是一块半透明白圆片，像贴了张纸）
      const fa = Math.min(1, m.flash / 0.14)
      const fg = ctx.createRadialGradient(m.x, m.y, m.r * 0.15, m.x, m.y, m.r * 1.25)
      fg.addColorStop(0, 'rgba(255,255,255,' + (0.75 * fa).toFixed(3) + ')'); fg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = fg
      ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 1.25, 0, 7); ctx.fill(); ctx.restore()
    }
    if (m.boss) crown(ctx, m.x, m.y - m.r * 1.45, m.r * 0.9, m.r * 0.4, '#E2BA5C')
    // 镜像 Boss 名牌：真实会员名 + 实时综合分（← leaderboard，可与小程序排行榜对上号）
    if (m.boss && m.mname) nameTag(ctx, m.x, m.y - m.r * 2.05, 8.5, m.mname, { seed: m.mseed, tag: String(m.mscore) + ' 分', tagColor: '#E2A13C' })
    // 血条
    const bw = m.r * 2, hpf = Math.max(0, m.hp / m.maxHp)
    if (hpf < 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.7, bw, 4)
      ctx.fillStyle = m.boss ? '#F0B840' : '#E05A4E'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.7, bw * hpf, 4)
    }
  }
  // 弹道（毒弹：素材库蛋白弹道函数，绿色配毒液语义）
  for (const e of E) fxBolt(ctx, e.x, e.y, 18, t, { one: 0.16, col: ['rgba(138,192,90,', 'rgba(170,220,110,'] })
  // 合作队友：hero 直画（与幽灵降级同路径，iOS 安全）+ 青色标识圈 + 名牌 + 血条
  for (const p of COOP.peers.values()) coopDrawPartner(ctx, p, t)
  // 我方远程弹道（弓箭/钢索镖/蛋白液弹：白热弹头 + 拖尾）
  for (const b of PB) {
    const a = Math.atan2(b.vy, b.vx)
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(a)
    // 拖尾
    const tg = ctx.createLinearGradient(-b.len * 2.4, 0, 0, 0)
    tg.addColorStop(0, 'rgba(255,255,255,0)'); tg.addColorStop(1, b.c[0])
    ctx.fillStyle = tg
    ctx.fillRect(-b.len * 2.4, -2.5, b.len * 2.4, 5)
    // 弹头（沿弹道方向的小梭形）
    poly(ctx, [[b.len * 0.6, 0], [-b.len * 0.4, -3.4], [-b.len * 0.4, 3.4]], b.c[1], 'rgba(40,44,50,0.5)', 1)
    ctx.restore()
  }
  // 玩家（体态 + 持械 + 攻击挥动相位）；跳跃整体抬升（影子留地缩小），死亡倒下旋转
  const plift = P.air > 0 ? Math.sin(Math.PI * (1 - P.air / P.airDur)) * 54 : 0
  shadow(ctx, P.x, P.y + 40, 30 * (1 - plift / 110), 0.25 * (1 - plift / 140))
  ctx.save()
  ctx.translate(0, -plift)
  if (P.hurtT > 0) { ctx.globalAlpha = 0.5 + Math.sin(t * 50) * 0.3 }
  if (state === 'dying') {
    // 倒下动作：绕脚底旋转 90°（朝最后面向方向），尾段淡出
    const fp = 1 - P.dieT / 0.9
    ctx.translate(P.x, P.y + 40)
    ctx.rotate(P.face * Math.min(1, fp * 1.6) * Math.PI / 2)
    ctx.translate(-P.x, -P.y - 40)
    ctx.globalAlpha = fp < 0.7 ? 1 : Math.max(0.35, 1 - (fp - 0.7) / 0.3 * 0.6)
  }
  const ho = Object.assign({}, effBody())   // 与背包预览、联机广播同源：装备只走 gearList，不改身形
  LAST_HERO_BODY = { fat: ho.fat, muscle: ho.muscle, sex: ho.sex }
  ho.step = P.walkT; ho.moveAmp = P.moveAmp; ho.face = P.face
  ho.faceDir = P.dir || 'down'; ho.turnT = P.turnT || 0   // 1.8.8：四向姿态 + 转身挤压
  ho.look = P.look                                    // 1.8.8：五官时装（穿上立即显示）
  ho.gearList = gearVisuals()   // 穿戴装备即时外观（12 部位独立画法 × 前缀纹饰）
  if (P.weapon) { ho.weapon = P.weapon; ho.weaponLen = 0.55 }
  if (P.off) { ho.offWeapon = P.off.kind; ho.offWeaponLen = 0.46 }
  if (P.swingT > 0) { ho.atk = 1 - P.swingT / 0.30; ho.armSide = P.atkHand === 'off' ? -1 : 1 }
  toonOn(1.6)
  hero(ctx, P.x, P.y, 78, t, ho)
  toonOff()
  ctx.restore()
  ctx.globalAlpha = 1
  if (P.shield > 0) {   // 1.9.8 铁人体魄护盾：脚下蓝环 + 身周弧光，厚度随护盾量
    const sf = Math.min(1, P.shield / Math.max(1, pMaxHp() * 0.25))
    ctx.save(); ctx.globalAlpha = 0.45 + 0.2 * Math.sin(t * 5)
    ctx.strokeStyle = '#7AC0E8'; ctx.lineWidth = 2 + sf * 2
    ctx.beginPath(); ctx.ellipse(P.x, P.y + 38 - plift, 34, 11, 0, 0, 7); ctx.stroke()
    ctx.beginPath(); ctx.arc(P.x, P.y - 6 - plift, 46, Math.PI * 1.1 + t, Math.PI * 1.6 + t); ctx.stroke()
    ctx.restore()
  }
  // 控制状态着色：冻结蓝 / 减速蓝滴 / 中毒绿雾
  if (P.frz > 0) { ctx.globalAlpha = 0.30; ell(ctx, P.x, P.y, 26, 34, '#9AD8F0'); ctx.globalAlpha = 1 }
  else if (P.slowT > 0) { ctx.globalAlpha = 0.18; ell(ctx, P.x, P.y, 24, 32, '#7FB0D0'); ctx.globalAlpha = 1 }
  else if (P.poisT > 0) { ctx.globalAlpha = 0.18; ell(ctx, P.x, P.y, 24, 32, '#8AC05A'); ctx.globalAlpha = 1 }
  // 队友（多人在线占位）：同款渲染 + 会员名牌
  for (const a of AL) {
    shadow(ctx, a.x, a.y + 40, 28, 0.22)
    const ao = Object.assign({ step: a.walkT, moveAmp: a.moveAmp, face: a.face, weapon: a.w, weaponLen: 0.55, offWeapon: a.w2 || '' }, a.o)
    if (a.swingT > 0) ao.atk = 1 - a.swingT / 0.30
    toonOn(1.5); hero(ctx, a.x, a.y, 74, t, ao); toonOff()
    nameTag(ctx, a.x, a.y - 62, 8.5, a.name, { seed: a.seed, tag: '队友', tagColor: '#7FC8F0' })
  }
  // 会员名牌（玩家）
  nameTag(ctx, P.x, P.y - 62, 9.5, PNAME, { seed: PSEED })
  // 武器掉落（稀有度光环 + 悬浮武器 + 名签）；健身包扩容道具（金色光柱 + 包体）
  for (const d of DR) {
    const bob = Math.sin(t * 3 + d.x * 0.1) * 4
    const yy = d.y + bob
    ctx.globalAlpha = 0.35 + Math.sin(t * 4) * 0.15
    const g = ctx.createRadialGradient(d.x, yy, 4, d.x, yy, 30)
    if (d.bagexp) {
      // 健身包/大背包：光柱 + 程序化包体（圆角包身 + 背带 + 提手 + 拉链）；大背包紫色、更大
      const bc = d.big ? '#B078F0' : '#F0B840'                 // 主题色（光柱/名签/描边）
      const bw = d.big ? 17 : 13, bh = d.big ? 26 : 20          // 包体宽高
      const bmx = d.big ? 9 : 7                                 // 提手半径
      g.addColorStop(0, d.big ? 'rgba(176,120,240,0.9)' : 'rgba(240,184,64,0.9)'); g.addColorStop(1, 'rgba(0,0,0,0)')
      ell(ctx, d.x, yy, 30, 30, g)
      ctx.globalAlpha = 1
      ctx.save(); ctx.globalAlpha = 0.5
      const lg = ctx.createLinearGradient(d.x, yy - 60, d.x, yy)
      lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(1, d.big ? 'rgba(176,120,240,0.55)' : 'rgba(240,184,64,0.55)')
      ctx.fillStyle = lg; ctx.fillRect(d.x - bw * 0.7, yy - 60, bw * 1.4, 60)
      ctx.restore()
      shadow(ctx, d.x, d.y + 22, 14, 0.2)
      // 包体
      ctx.fillStyle = d.big ? '#8C5CB8' : '#C89A3C'; ctx.beginPath()
      ctx.roundRect ? ctx.roundRect(d.x - bw, yy - bh * 0.5, bw * 2, bh, 6) : ctx.rect(d.x - bw, yy - bh * 0.5, bw * 2, bh)
      ctx.fill()
      ctx.fillStyle = d.big ? '#74499C' : '#A87C28'; ctx.fillRect(d.x - bw, yy + bh * 0.1, bw * 2, 4)
      ctx.strokeStyle = d.big ? '#5C3A80' : '#8A6420'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(d.x, yy - bh * 0.5, bmx, Math.PI, 0); ctx.stroke()             // 提手
      ctx.beginPath(); ctx.moveTo(d.x - bw * 0.77, yy - bh * 0.4); ctx.quadraticCurveTo(d.x - bw * 1.25, yy + bh * 0.1, d.x - bw * 0.9, yy + bh * 0.5); ctx.stroke()  // 背带
      ctx.fillStyle = d.big ? '#E2CCF8' : '#F0D8A0'; ctx.fillRect(d.x - 2, yy - bh * 0.5 - 1, 4, 3)   // 拉链扣
      if (d.big) {  // 大背包高亮描边
        ctx.strokeStyle = '#B078F0'; ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.roundRect ? ctx.roundRect(d.x - bw, yy - bh * 0.5, bw * 2, bh, 6) : ctx.rect(d.x - bw, yy - bh * 0.5, bw * 2, bh)
        ctx.stroke()
      }
      ctx.font = '600 10px sans-serif'; ctx.textAlign = 'center'
      ctx.fillStyle = 'rgba(14,16,22,0.72)'
      ctx.fillRect(d.x - 33, yy - 40, 66, 15)
      ctx.fillStyle = bc
      ctx.fillText(d.big ? '大背包 +8' : '健身包 +4', d.x, yy - 29)
      continue
    }
    g.addColorStop(0, RAR[d.rar][1]); g.addColorStop(1, 'rgba(0,0,0,0)')
    ell(ctx, d.x, yy, 30, 30, g)
    ctx.globalAlpha = 1
    shadow(ctx, d.x, d.y + 22, 14, 0.2)
    toonOn(1.2); weapon(ctx, d.x, yy - 8, 38, 0.5, d.kind, t, {}); toonOff()
    ctx.font = '600 10px sans-serif'
    ctx.fillStyle = 'rgba(14,16,22,0.72)'
    const nm = WEAPONS[d.kind].n
    ctx.fillRect(d.x - nm.length * 5.6 - 5, yy - 44, nm.length * 11.2 + 10, 15)
    ctx.fillStyle = RAR[d.rar][1]; ctx.textAlign = 'center'
    ctx.fillText(nm, d.x, yy - 33)
  }
  // 攻击特效（素材库 fx 函数，一次性相位 = f.t / f.life）
  for (const f of FX) {
    const pr = Math.min(1, f.t / (f.life || 0.3))
    if (f.kind === 'slash') fxSlash(ctx, f.x, f.y, f.S, t, { one: pr, dir: f.dir })
    else if (f.kind === 'hit') fxHit(ctx, f.x, f.y, f.S, t, { one: pr })
    else if (f.kind === 'ring') fxRing(ctx, f.x, f.y, f.S, t, { one: pr })
    else if (f.kind === 'poison') fxPoison(ctx, f.x, f.y, f.S, t, { one: pr })
    else if (f.kind === 'crit') fxCrit(ctx, f.x, f.y, 62, t, { one: pr, v: f.v, crit: true })
    else if (f.kind === 'beam') {
      // 贯穿光束（技能）：亮芯 + 外晕，随相位淡出收窄
      ctx.globalAlpha = 1 - pr
      ctx.lineCap = 'round'
      ctx.strokeStyle = f.c; ctx.lineWidth = 9 * (1 - pr) + 2
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke()
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3 * (1 - pr)
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke()
      ctx.globalAlpha = 1
    } else if (f.kind === 'whirl') {
      // 旋击（技能）：两道旋转弧 + 外环
      ctx.globalAlpha = 1 - pr
      const rr = 30 + f.S * pr
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(240,225,190,0.9)'
      ctx.beginPath(); ctx.arc(f.x, f.y, rr, t * 14, t * 14 + 2.0); ctx.stroke()
      ctx.beginPath(); ctx.arc(f.x, f.y, rr * 0.72, -t * 16, -t * 16 + 2.4); ctx.stroke()
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(226,161,60,0.7)'
      ctx.beginPath(); ctx.arc(f.x, f.y, f.S, 0, 7); ctx.stroke()
      ctx.globalAlpha = 1
    }
  }
  // 漂字
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  for (const l of FL) {
    // 1.9.8：弹出放大（前 0.12s 从 1.6 倍回弹）+ 深色描边，任何地板颜色上都读得清
    const pop = l.t < 0.12 ? 1 + (1 - l.t / 0.12) * 0.6 : 1
    ctx.globalAlpha = Math.max(0, Math.min(1, (0.9 - l.t) / 0.35))
    ctx.font = '800 ' + Math.round(l.s * pop) + 'px sans-serif'
    ctx.lineWidth = Math.max(2.5, l.s * 0.22); ctx.strokeStyle = 'rgba(20,16,14,0.9)'
    ctx.strokeText(l.txt, l.x, l.y)
    ctx.fillStyle = l.c; ctx.fillText(l.txt, l.x, l.y)
  }
  ctx.globalAlpha = 1
  ctx.restore()   // 世界层结束（镜头/屏震归零）——以下为屏幕空间覆盖层

  // 1.9.8 屏幕空间反馈：受击红边、低血脉冲、传送门方向箭头
  drawScreenFx(ctx, t)
  // 摇杆（屏幕空间：触摸坐标本来就是视口坐标）
  if (joy) {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(joy.ox, joy.oy, 36, 0, 7); ctx.stroke()
    const l = Math.hypot(joy.dx, joy.dy), cl = Math.min(l, 36)
    ctx.fillStyle = 'rgba(255,255,255,0.3)'
    ctx.beginPath(); ctx.arc(joy.ox + (l ? joy.dx / l * cl : 0), joy.oy + (l ? joy.dy / l * cl : 0), 14, 0, 7); ctx.fill()
  }
  // 小地图（屏幕空间，右上角）：玩家/怪物/掉落/传送门方位一览
  drawMinimap(ctx, t)
  hud()
}

function edgeGlow (ctx, rgb, a) {
  if (a <= 0.01) return
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75)
  g.addColorStop(0, 'rgba(' + rgb + ',0)'); g.addColorStop(1, 'rgba(' + rgb + ',' + Math.min(0.7, a).toFixed(3) + ')')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
}
function drawScreenFx (ctx, t) {
  if (state !== 'play' && state !== 'dying' && state !== 'choice' && state !== 'bag') return
  const hpf = P.hp / Math.max(1, pMaxHp())
  if (P.hurtT > 0) edgeGlow(ctx, '224,64,56', P.hurtT / 0.25 * 0.55)
  else if (hpf < 0.3 && state === 'play') edgeGlow(ctx, '200,40,40', (0.3 - hpf) / 0.3 * (0.35 + 0.2 * Math.sin(t * 6)))
  // 传送门在视口外：屏幕边缘画一个指向它的箭头（原来只发一条「看小地图」的提示）
  if (portal) {
    const sx = portal.x - camX, sy = portal.y - camY
    if (sx < 0 || sx > W || sy < 60 || sy > H) {
      const cx = W / 2, cy = H / 2, dx = sx - cx, dy = sy - cy
      const k = Math.min((W / 2 - 34) / Math.max(1, Math.abs(dx)), (H / 2 - 90) / Math.max(1, Math.abs(dy)))
      const ax = cx + dx * k, ay = cy + dy * k, ang = Math.atan2(dy, dx)
      const pu = 1 + Math.sin(t * 6) * 0.12
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang); ctx.scale(pu, pu)
      poly(ctx, [[16, 0], [-10, -11], [-5, 0], [-10, 11]], '#F6D488', 'rgba(20,16,14,0.9)', 2.5)
      ctx.restore()
    }
  }
}
// 小地图：世界缩略 + 视口框 + 实体点（世界不存在或与屏幕等大时不画）
// 合作队友绘制：位置插值平滑 + 状态淡出（6s 无更新即隐藏）
function coopDrawPartner (ctx, p, t) {
  const now = Date.now()
  if (!p.t || now - p.t > 6000) return
  if (p.fl !== floor) return
  if (!isFinite(p.x) || !isFinite(p.y)) return
  if (p.ix == null) { p.ix = p.x; p.iy = p.y }
  // 1.8.6：按帧时长插值。原固定 0.25/帧 → 30fps 追 350ms、120fps 只追 125ms，
  // 两台不同帧率的手机看到的队友位置天然不在同一点；改成时间常数后与帧率无关。
  const kk = Math.min(1, (LAST_DT || 1 / 60) * 14)
  p.ix += (p.x - p.ix) * kk; p.iy += (p.y - p.iy) * kk
  const bob = Math.sin(t * 2.1) * 2.5
  const alive = p.st !== 'dead' && p.hp > 0
  shadow(ctx, p.ix, p.iy + 40, 16, 0.18)
  ctx.save()
  if (!alive) ctx.globalAlpha = 0.45
  hero(ctx, p.ix, p.iy + bob, 60, t, {
    fat: p.fat || 0.4, muscle: p.mus || 0.5, sex: p.sex || 'm',
    step: (t * 3) % 1, moveAmp: 0.5, face: P.x >= p.ix ? 1 : -1
  })
  ctx.restore()
  // 队友标识圈（青色，区别于敌怪红系）
  ctx.globalAlpha = alive ? 0.85 : 0.4
  ctx.strokeStyle = '#7AC0E8'; ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(p.ix, p.iy + 6, 34, 0, 7); ctx.stroke()
  ctx.globalAlpha = 1
  nameTag(ctx, p.ix, p.iy - 46, 8, p.name || '队友', { seed: p.name || 'p', tag: '队友', tagColor: '#7FC8F0' })
  if (p.mhp > 0) {
    const bw = 52, bh = 5, bx = p.ix - bw / 2, by = p.iy - 36
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(bx, by, bw, bh)
    ctx.fillStyle = alive ? '#7AC0E8' : '#8A8578'
    ctx.fillRect(bx, by, bw * Math.max(0, Math.min(1, p.hp / p.mhp)), bh)
  }
}

function drawMinimap (ctx, t) {
  if (!WW || WW <= W) return
  const mw = 104, mh = Math.max(52, Math.round(mw * WH / WW))
  const mx = W - mw - 12, my = 104
  ctx.save()
  ctx.globalAlpha = 0.88
  ctx.fillStyle = 'rgba(8,10,14,0.62)'
  ctx.fillRect(mx, my, mw, mh)
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1
  ctx.strokeRect(mx + 0.5, my + 0.5, mw - 1, mh - 1)
  const sx = mw / WW, sy = mh / WH
  // 合作局场地轮廓（圆形/椭圆），与真实可行走范围一致
  if (ARENA.shape !== 'rect') {
    ctx.strokeStyle = 'rgba(232,184,64,0.50)'
    ctx.beginPath()
    ctx.ellipse(mx + ARENA.cx * sx, my + ARENA.cy * sy, ARENA.rx * sx, ARENA.ry * sy, 0, 0, 7)
    ctx.stroke()
  }
  // 视口范围框
  ctx.strokeStyle = 'rgba(255,255,255,0.30)'
  ctx.strokeRect(mx + camX * sx, my + camY * sy, W * sx, H * sy)
  // 掉落（黄点）
  ctx.fillStyle = '#E8B840'
  for (const d of DR) ctx.fillRect(mx + d.x * sx - 1, my + d.y * sy - 1, 2, 2)
  // 怪物（红点，首领大点）
  for (const m of M) {
    ctx.fillStyle = m.boss ? '#F0B840' : m.ghost ? '#B078F0' : '#E06050'
    const r = m.boss ? 2.6 : 1.8
    ctx.fillRect(mx + m.x * sx - r / 2, my + m.y * sy - r / 2, r, r)
  }
  // 传送门（金点闪烁）
  if (portal) {
    ctx.fillStyle = Math.sin(t * 6) > 0 ? '#F0C860' : '#A87820'
    ctx.beginPath(); ctx.arc(mx + portal.x * sx, my + portal.y * sy, 3, 0, 7); ctx.fill()
  }
  // 玩家（白点）
  ctx.fillStyle = '#F0EADC'
  ctx.beginPath(); ctx.arc(mx + P.x * sx, my + P.y * sy, 2.6, 0, 7); ctx.fill()
  // 合作队友（青点）
  const nowMs = Date.now()
  for (const p of COOP.peers.values()) {
    if (p.t && nowMs - p.t < 6000) {
      ctx.fillStyle = '#7AC0E8'
      ctx.beginPath(); ctx.arc(mx + p.x * sx, my + p.y * sy, 2.4, 0, 7); ctx.fill()
    }
  }
  ctx.restore()
}

// —— 真机诊断条：画在帧循环层（render 抛错也一定画得到），贴底部避开灵动岛/状态栏 ——
let LAST_ERR = ''
let LAST_DT = 1 / 60      // 1.8.6：上一帧时长（队友插值 / 本地怪收敛共用，与帧率无关）
function drawDiag () {
  FRAMES++
  try {
    ctx.save()
    ctx.textAlign = 'left'; ctx.globalAlpha = 1
    ctx.font = '11px sans-serif'
    const label = 'F:' + FRAMES + ' st:' + state + ' P:' + Math.round(P.x) + ',' + Math.round(P.y) + ' E:' + FRAME_ERR
    const w = (ctx.measureText ? ctx.measureText(label).width : label.length * 6) + 12
    const dy = HOST.height - 30
    ctx.fillStyle = 'rgba(0,20,8,.55)'
    ctx.fillRect(4, dy, w, 20)
    ctx.fillStyle = 'rgba(140,255,160,.92)'
    ctx.fillText(label, 8, dy + 14)
    ctx.restore()
  } catch (_) {}
  try {
    if (FRAMES % 60 === 1) HOST.ui({ fcnt: FRAMES })
    // 错误信息推 WXML 原生层（不受 canvas 裁剪/遮挡），节流 30 帧
    if (LAST_ERR && FRAME_ERR > 0 && FRAMES % 30 === 0) HOST.ui({ ferr: 'E' + FRAME_ERR + ' ' + LAST_ERR.slice(0, 110) })
  } catch (_) {}
}

/* ================= 主循环 ================= */
let last = Date.now()
let FRAME_ERR = 0
// —— 帧链调度守卫：无论调度源（canvas rAF / setTimeout）哪一环被系统吞掉，
//    下方 watchdog 都会在 ≤1.6s 内自动续链，杜绝「画面永久冻结」这类静默死亡 ——
let FRAMES = 0               // 已渲染帧数（画在画面上，真机冻结时可直接看出循环是否存活）
let SCHED_PENDING = false    // 已有一帧在排队（防止重复链导致双倍速度）
let SCHED_AT = 0             // 排队时刻（用于识别「回调被吞、pending 卡死」）
function scheduleFrame () {
  if (SCHED_PENDING || STOP || !STARTED) return
  SCHED_PENDING = true
  SCHED_AT = Date.now()
  HOST.raf(now => {
    SCHED_PENDING = false
    frame(now)
  })
}
let WATCHDOG = null
// 暂停提示：画一帧覆盖层，让「页面被 onHide 暂停」可见（而不是无声冻结）
function drawPaused () {
  try {
    ctx.save()
    ctx.fillStyle = 'rgba(8,10,13,.55)'
    ctx.fillRect(0, H / 2 - 34, W, 68)
    ctx.fillStyle = '#e8c060'
    ctx.font = '14px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('⏸ 切到后台已冻结 · 点按屏幕继续', W / 2, H / 2 + 5)
    ctx.restore()
  } catch (_) {}
}

function startWatchdog () {
  if (WATCHDOG) return
  WATCHDOG = setInterval(() => {
    if (STOP) return
    const now = Date.now()
    if (SCHED_PENDING) {
      // 排队超过 1.5s 仍未执行：回调被系统吞了，放弃这次排队重新调度
      if (now - SCHED_AT > 1500) SCHED_PENDING = false
      else return
    }
    if (now - last > 1000) scheduleFrame()   // 帧链断了（last 长时间未刷新）→ 自动复活
  }, 600)
}
function frame (now) {
  if (STOP) return
  CTX_ERR = ''
  try {
    const dt = Math.max(0, Math.min(0.033, (now - last) / 1000)); last = now
    LAST_DT = dt                                 // 1.8.6：给队友插值用，帧率无关
    // 位置自愈：任何原因（极端物理/除零/数据缺项）导致坐标非有限值时立即复位，
    // 否则 NaN 会沿渲染链扩散（hero→createLinearGradient→每帧抛错）
    if (!isFinite(P.x) || !isFinite(P.y)) { P.x = (WW || W) / 2; P.y = (WH || H) / 2 + 20 }
    for (const m of M) { if (!isFinite(m.x)) m.x = (WW || W) / 2; if (!isFinite(m.y)) m.y = (WH || H) / 2 + 20 }
    for (const a of AL) { if (!isFinite(a.x)) a.x = (WW || W) / 2; if (!isFinite(a.y)) a.y = (WH || H) / 2 + 20 }
    DR = DR.filter(d => isFinite(d.x) && isFinite(d.y))
    PB = PB.filter(b => isFinite(b.x) && isFinite(b.y))
    FX = FX.filter(f => isFinite(f.x) && isFinite(f.y))
    PT = PT.filter(p => isFinite(p.x) && isFinite(p.y))
    // 命中顿帧：短暂冻结物理（渲染继续），只影响实时模式，仿真不受影响
    if (HITSTOP > 0) { HITSTOP -= dt; render(); scheduleFrame(); return }
    for (let i = 0; i < SIM; i++) update(dt)
    // 合作局：10Hz 广播自己的状态（位置/血量/层数/武器）——服务器只中继，不模拟
    if (COOP.run && state === 'play' && now - COOP.lastSt > 100) {
      COOP.lastSt = now
      const vw = effBody()   // 广播自己的真实身形（与本地渲染一致），同样不含装备
      const payload = {
        k: 'st', x: Math.round(P.x), y: Math.round(P.y),
        hp: Math.round(Math.max(0, P.hp)), mhp: Math.round(pMaxHp()),
        fl: floor, st: state, wep: P.weapon, w2: P.off ? P.off.kind : '',
        skt: (WEAPONS[P.weapon] && WEAPONS[P.weapon].sk) ? WEAPONS[P.weapon].sk.type : '',
        fat: vw.fat || 0.4, mus: vw.muscle || 0.5, sex: vw.sex || 'm'
      }
      // 1.8.6：房主顺带怪物快照 —— 最多 28 只 × [mid,x,y,hp]，约 0.5KB/帧
      if (COOP.host) {
        const hs = []
        for (const m of M) if (m.mid >= 0) hs.push([m.mid, Math.round(m.x), Math.round(m.y), Math.round(m.hp)])
        payload.hs = hs
        payload.wv = COOP.hostVer
      }
      coopRelay(payload)
    }
    // 1.8.6：房主每 2s 重发一次层规格（ver 不变 → 已对齐的端直接忽略），
    // 给「刚重进局 / 刚加入 / 断线重连」的端补课。
    if (COOP.run && COOP.host && state === 'play' && now - COOP.lastWave > 2000) {
      COOP.lastWave = now
      try { hostBroadcastWave() } catch (e) {}
    }
    if (state === 'dying') {        // 倒下动作计时，结束弹结算（特效/尸体继续衰减）
      P.dieT -= dt
      for (let i = FX.length - 1; i >= 0; i--) { FX[i].t += dt; if (FX[i].t > (FX[i].life || 0.3)) FX.splice(i, 1) }
      for (let i = FL.length - 1; i >= 0; i--) { FL[i].t += dt; FL[i].y -= 26 * dt; if (FL[i].t > 0.9) FL.splice(i, 1) }
      for (let i = PT.length - 1; i >= 0; i--) { const p = PT[i]; p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.t > p.life) PT.splice(i, 1) }
      for (let i = CORPSES.length - 1; i >= 0; i--) { CORPSES[i].t += dt; if (CORPSES[i].t > (CORPSES[i].life || 1.1)) CORPSES.splice(i, 1) }
      if (P.dieT <= 0) finishDeath()
    }
    render()
    drawDiag()
    scheduleFrame()
  } catch (e) {
    // 单帧异常不再断链：错误画在屏幕底部（左对齐换行，不再受 textAlign 残留影响），循环继续
    FRAME_ERR++
    LAST_ERR = CTX_ERR || ((e && e.message) ? e.message : String(e))   // ctx 守卫命中时优先显示具体调用
    console.error('frame error', e)
    try {
      ctx.save()
      ctx.textAlign = 'left'; ctx.globalAlpha = 1
      ctx.fillStyle = 'rgba(255,70,70,.95)'
      ctx.font = '11px sans-serif'
      const msg = '⚠ E' + FRAME_ERR + ' ' + LAST_ERR
      const lines = []
      for (let i = 0; i < msg.length && lines.length < 5; i += 36) lines.push(msg.slice(i, i + 36))
      const baseY = HOST.height - 52 - (lines.length - 1) * 14
      ctx.fillStyle = 'rgba(30,0,0,.6)'
      ctx.fillRect(4, baseY - 12, 380, lines.length * 14 + 6)
      for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 8, baseY + i * 14)
      ctx.restore()
    } catch (_) {}
    drawDiag()
    last = now
    scheduleFrame()
  }
}

/* ================= 启动（页面 onReady 拿到 canvas 后调用一次） ================= */
let STARTED = false
function start () {
  if (STARTED) return
  STARTED = true
  resize()
  $('mBank').textContent = '◆ ' + SAVE.bank
  if (MUTED) $('btnMute').textContent = '🔇'
  try { HOST.setMuted(MUTED) } catch (e) {}    // 同步静音状态到音频层
  renderStartInfo()
  coopUI()            // 下发「回到房间」记录（上次离线前所在房间，供页面显示入口）
  initData()
  startWatchdog()     // 秒级自愈看门狗：任何原因导致的帧链断裂都会被自动续上
  scheduleFrame()
  // 1.8.0：进游戏即默认建房并开打（等数据链路就绪，避免用错体态）。
  // 调试/仿真参数（autostart / sim / bag / enterresume）保持原有离线开局行为，不建链。
  if (!(Q.get('autostart') || Q.get('sim') || Q.get('simshow') || Q.get('bag') || Q.get('enterresume'))) {
    dataReady.then(() => { autoCoopBoot() })
  }
}

/* ================= 调试启动 ================= */
if (Q.get('floor')) floor = +Q.get('floor')
function autoStartDebug () {   // ?autostart=1：跳过开始页直接开局（截图/仿真验收用）
  if (Q.get('hp')) { SAVE.tal.hp = +Q.get('hp') }
  initWorld()
  P.hp = pMaxHp(); P.x = WW / 2; P.y = WH / 2
  P.weapon = HEROES[heroIdx].w; P.skillCd = 0; P.wr = 0; P.wb = wbon(P.weapon, 0)
  P.off = null; P.skillCd2 = 0; P.atkHand = 'main'
  DR = []; PB = []; HITSTOP = 0; AL.length = 0; spawnAllies()
  spawnWave(); state = 'play'; HOST.ui({ panel: '' })
  if (Q.get('drop')) Q.get('drop').split(',').forEach((k, i) => { if (WEAPONS[k]) P.bag.push({ type: 'weapon', kind: k, rar: Math.min(3, i % 4), bon: wbon(k, Math.min(3, i % 4)) }) })
  if (Q.get('off') && WEAPONS[Q.get('off')]) { const ok = Q.get('off'); P.off = { kind: ok, rar: 1, bon: wbon(ok, 1) } }
  if (Q.get('gear')) Q.get('gear').split(',').forEach(gi => {   // ?gear=atk%,hp%,crit... 调试：直接穿装备（人形界面截图用）
    const a = AFFIX.find(x => x[1] === gi); if (!a) return
    const pct = a[1].endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(a[1])
    const v = pct ? +(a[2] * 1.4).toFixed(3) : Math.round(a[2] * 1.4)
    P.eq.push({ name: '稀有 · ' + a[0] + ITEM_NAMES[AFFIX.indexOf(a)], c: RAR[2][1], k: a[1], v, txt: a[3] + (pct ? Math.round(v * 100) + '%' : v) })
  })
  if (Q.get('bagx')) { const bx = Q.get('bagx'); DR.push({ bagexp: true, big: bx === '8', x: P.x + 20, y: P.y, t: 0 }) }   // 调试：地上放健身包（?bagx=8 大背包；放在拾取半径内便于链路验证）
  if (Q.get('ach')) { P.bigCnt = Math.max(0, +Q.get('ach') || 0); if (P.bigCnt >= 4) unlockAch() }   // 调试：成就进度（?ach=4 直接触发隐藏天赋）
  if (Q.get('w')) P.weapon = WEAPONS[Q.get('w')] ? Q.get('w') : P.weapon
}
if (Q.get('world')) { DATA.worldK = Math.max(1, +Q.get('world') || 1); renderStartInfo() }   // 调试：强制世界强度
if (Q.get('resume')) {   // 调试：伪造一份「有未完成的局」的存档，验证 G10 继续入口
  const rf = Math.max(2, +Q.get('resume') || 2)
  DATA.save = {
    version: 1,
    data: {
      v: 2, bestFloor: rf, lastFloor: rf, at: Date.now(), bank: 30, tal: SAVE.tal,
      run: {
        floor: rf, kills: 12, gain: 24, weapon: P.weapon, wr: 1, bagMax: 12, bigCnt: 1, ach: false, hpFrac: 0.72,
        eq: [], bag: []
      }
    }
  }
  renderStartInfo()
}
if (Q.get('enterresume') && runOfSave()) startRun(runOfSave())   // 调试：直接点「继续上次」验收 G10 恢复链路
if (Q.get('autostart')) {
  // ?waitdata=1：等真实数据链路就绪再开局（否则快照回包晚于同步仿真，画面仍是本地体态）
  if (Q.get('waitdata')) dataReady.then(() => { autoStartDebug(); if (Q.get('simshow')) { const S = +Q.get('simshow'); for (let i = 0; i < S && state === 'play'; i++) update(0.033) } })
  else autoStartDebug()
}
if (Q.get('bag')) {
  const bs = +Q.get('bag') || 0                     // ?bag=步数：先快进让 bot 捡装备，再开包（截图验收用）
  for (let i = 0; i < bs && state === 'play'; i++) update(0.033)
  openBag()
}
// 同步仿真：?sim=N 直接跑 N 个物理步（dt=33ms），跳过渲染，用于手感/节奏验证
if (Q.get('simshow')) {
  // 快进 N 步后继续实时渲染（截图观察战斗中状态用）
  const STEPS = +Q.get('simshow')
  for (let i = 0; i < STEPS && state === 'play'; i++) update(0.033)
}
if (Q.get('sim')) {
  STOP = true
  const STEPS = +Q.get('sim')
  let lastClear = 0, done = 0
  for (let i = 0; i < STEPS; i++) {
    update(0.033); done = i + 1
    if (Math.floor(SIMT) > lastClear) { lastClear = Math.floor(SIMT); if (lastClear % 30 === 0) paceLog('tick', 'M=' + M.length) }
    if (state !== 'play') break
  }
  paceLog('SIM-END', 'steps=' + done)
  hud()
}

  // ---------- 对外接口（页面调这些） ----------
  return {
    start,
    resize,
    // 1.8.2 验收钩子
    dbgBanner: () => BANNER_CUR,
    dbgBgm: () => ({ track: BGM_TRACK, muted: MUTED }),
    dbgToasts: () => TOASTS.slice(),
    dbgSetBossData: (v) => { DATA.boss = (v && v.boss) || null; DATA.leaders = (v && v.leaders) || []; DATA.worldK = (v && v.worldK) || 1 },
    // 页面切后台/被盖住时暂停，回来再续（避免后台空转渲染）
    pause: () => {
      if (STOP) return
      flushProgress()       // 1.9.7：切后台可能被系统直接杀掉，先把进度和仓库写出去
      STOP = true
      try { HOST.bgm('pause') } catch (e) {}
      drawPaused()          // 画面上留可见提示；触摸屏幕（onPointerDown）会自动复活
    },
    resume: () => {
      if (!STOP) return
      STOP = false
      last = Date.now()
      try { if (!MUTED) HOST.bgm('resume', BGM_TRACK) } catch (e) {}
      scheduleFrame()
    },
    destroy: () => {           // 页面卸载：停看门狗 + 停帧链 + 释放音频，页面可置空 engine 引用
      flushProgress()          // 1.9.7：离开页面前把本层捡到的东西写进存档（原来只在换层时写）
      STOP = true
      if (WATCHDOG) { clearInterval(WATCHDOG); WATCHDOG = null }
      // 页面卸载只静默断链：不发 leave，服务端按断线保留席位，下次进来可「回到房间」
      try { if (COOP.link) COOP.link.drop() } catch (e) {}
      try { HOST.destroyAudio() } catch (e) {}
    },
    // 输入
    onPointerDown,
    onPointerMove,
    onPointerUp,
    // 按钮
    castSkill,
    castSkill2,
    castJump,
    renderDollTo,
    openBag,
    closeBag,
    startRun,
    // 双人合作（M-C1）
    coopCreate: () => coopOpen('create'),
    coopJoin: code => coopOpen('join', code),
    coopRejoin,
    coopResume,          // 1.8.7：页面 onShow 调用，断线时静默重连
    dbgHostOffline: () => hostOffline(),
    coopStartRun,
    coopLeaveRoom,
    coopLeave: coopLeaveRoom,
    // 1.8.0：默认建房 / 房间列表 / 一次性许可
    coopOpenRooms,
    coopRequestJoin,
    coopApprove,
    coopReject,
    coopReboot,
    coopClosePanel: () => { try { HOST.ui({ panel: '' }) } catch (e) {} },
    resumeRun: () => { const r = runOfSave(); if (r) startRun(r) },
    toggleMute: () => { MUTED = !MUTED; $('btnMute').textContent = MUTED ? '🔇' : '🔊'; try { HOST.setMuted(MUTED); if (!MUTED) HOST.bgm('play', BGM_TRACK) } catch (e) {} ; if (!MUTED) SFX.click(); hud() },
    // 状态查询（页面渲染弹窗用）
    state: () => state,
    // 调试/测试钩子：怪物实时状态（仅自动化测试用，生产不调用）
    dbgMon: () => M,
    dbgDormant: () => M_DORMANT,
    dbgMonCfg: () => Object.assign({}, MONCFG),
    dbgSetMonCfg: (c) => Object.assign(MONCFG, c || {}),
    dbgP: () => P,   // 测试钩子：玩家实时状态
    dbgWardrobe: () => WARDROBE,
    dbgWardrobeApply: (w) => { WARDROBE = w; applyWardrobe() },
    dbgWeaponState: () => ({ main: mainW(), off: offW(), score: weaponScoreAll(), atk: Math.round(pAtk()) }),
    dbgLocalWardrobe: () => localWardrobeGet(),
    dbgSpawn: (f, x, y) => spawnMonster(f, x, y),          // 测试钩子：定向生成怪物
    dbgDR: () => DR,                                       // 测试钩子：地面掉落物（掉率统计用）
    dbgOb: (ob) => OB.push(ob),                            // 测试钩子：注入障碍
    dbgHurt: (i, dmg) => { const m = M[i]; if (m) hurtMonster(m, Math.max(0, dmg), false, null) },
    // 地图随人数缩放 / 场地形状：测试钩子（harness 专用）
    dbgArena: () => Object.assign({}, ARENA, { WW, WH, coopRun: COOP.run }),
    dbgSetCoopPeers: (n) => {
      COOP.run = n >= 1
      COOP.peers.clear()
      for (let i = 1; i < n; i++) COOP.peers.set('dbg' + i, { name: 'T' + i, t: Date.now(), fl: floor, st: 'play', hp: 1, mhp: 1 })
    },
    dbgInitWorld: () => { initWorld(); genObstacles(); return Object.assign({}, ARENA, { WW, WH }) },
    dbgClampArena: (x, y, pad) => { const o = { x, y }; clampArena(o, pad); return o },
    dbgEdgePos: () => edgePos(),
    dbgCorpses: () => CORPSES,
    dbgGearVisuals: () => gearVisuals(),
    dbgSetGearVis: (v) => { DATA.gearVis = v },
    dbgEffBody: () => effBody(),
    dbgLastHeroBody: () => LAST_HERO_BODY,
    dbgCoopResume: () => resumeInfo(),
    // 场地俯视图（测试用）：把整个世界按 w×h 等比画出来，直观验证尺寸与圆形/椭圆形状
    dbgRenderArena: (ctx, w, h, t) => {
      const s = Math.min(w / WW, h / WH)
      ctx.save()
      ctx.setTransform(s, 0, 0, s, (w - WW * s) / 2, (h - WH * s) / 2)
      scene(ctx, WW, WH, t, sceneKey())
      drawArena(ctx, t)
      ctx.fillStyle = 'rgba(190,195,205,0.45)'
      for (const o of OB) { ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, 7); ctx.fill() }
      for (const m of M) { ctx.fillStyle = m.boss ? '#F0B840' : '#E06050'; ctx.beginPath(); ctx.arc(m.x, m.y, Math.max(5, m.r * 0.8), 0, 7); ctx.fill() }
      ctx.fillStyle = '#F0EADC'; ctx.beginPath(); ctx.arc(P.x, P.y, 8, 0, 7); ctx.fill()
      // 蓝色虚线 = 手机一屏的视口范围（人少时几乎装下整张场地，人多时只看到一小块）
      const vx = Math.max(0, Math.min(WW - W, P.x - W / 2))
      const vy = Math.max(0, Math.min(WH - H, P.y - H / 2 - 30))
      ctx.setLineDash([10, 8]); ctx.strokeStyle = 'rgba(120,200,255,0.75)'; ctx.lineWidth = 1.5 / s
      ctx.strokeRect(vx, vy, W, H)
      ctx.setLineDash([])
      ctx.restore()
    },
    snapshot: () => ({
      state,
      floor,
      kills,
      runGain: Math.floor(runGain),
      bank: SAVE.bank,
      tal: SAVE.tal,
      bagCount: P.bag.length,
      eqCount: P.eq.length,
      weapon: P.weapon,
      off: P.off ? P.off.kind : '',
      skillCd: Math.round(P.skillCd * 100) / 100,
      skillCd2: Math.round(P.skillCd2 * 100) / 100,
      wardrobeScore: wardrobeScore(),
      ach: P.ach,
      bigCnt: P.bigCnt,
      hp: P.hp,
      maxHp: pMaxHp(),
      atk: Math.round(baseAtk()),
      crit: P.crit,
      dataMode: DATA.mode,
      dataName: DATA.name,
      dataScore: DATA.score,
      lv: DATA.lv,
      title: DATA.title,
      startFloor: DT.startFloor,
      best: DATA.save && DATA.save.data && DATA.save.data.bestFloor,
      hasRun: !!runOfSave(),
      runFloor: runOfSave() ? runOfSave().floor : 0,
      worldK: DATA.worldK,
      leaders: DATA.leaders.length
    }),
    // 面板交互
    toggleBag: () => { state === 'bag' ? closeBag() : openBag() },
    clearBag,
    useBagItem: (i, hand) => {
      const entry = P.bag[i]
      if (!entry) return
      if (entry.type === 'weapon') equipWeaponFromBag(i, hand)
      else if (entry.type === 'look') equipLookFromBag(i)   // 1.8.8：五官时装
      else equipGearFromBag(i)
    },
    unequipLook,                       // 1.8.8：卸下五官时装（按部位）
    dbgLook: () => Object.assign({}, P.look),
    dbgDir: () => P.dir,
    dbgLookSets: () => LOOK_SETS,
    dbgSetDir: d => { P.dir = (d === 'up' || d === 'left' || d === 'right') ? d : 'down'; P.turnT = 0; return P.dir },
    dbgSetTurn: v => { P.turnT = Math.max(0, Math.min(1, +v || 0)); return P.turnT },
    dbgGiveLook: (slot, id) => {       // 验收：定向给一件外观进包（不依赖掉落随机）
      const v = LOOK_BY_ID[slot] && LOOK_BY_ID[slot][id]
      if (!v) return null
      if (P.bag.length >= BAG_MAX) { toast('包满'); return null }
      const item = { slot, id, rar: v.r, name: RAR[v.r][0] + ' · ' + v.n + '（' + LOOK_SLOT_LABEL[slot] + '）', c: RAR[v.r][1], txt: '外观 · ' + LOOK_SLOT_LABEL[slot] }
      P.bag.push({ type: 'look', item })
      renderBag(true)
      return item
    },
    dbgBagItems: () => P.bag.map((e, i) => ({ i, type: e.type || 'gear', name: e.item ? e.item.name : (e.kind || '') })),
    unequipOff,
    pickUpgrade,                       // 1.9.8：训练三选一
    dbgUps: () => ({ ups: P.ups.slice(), choice: CHOICE ? CHOICE.map(u => u.id) : null, shield: P.shield }),
    dbgOffer: () => { offerUpgrade(); return CHOICE ? CHOICE.map(u => u.id) : null },
    dbgSetState: v => { state = v },
    stashTake,                         // 1.9.7：仓库取出 / 丢弃
    stashDrop,
    dbgStash: () => STASH.slice(),
    buyTalent,
    unequipSlot,
    // 1.8.6：房主权威同步的测试钩子（验收脚本双实例桥接 relay 用）
    dbgCoop: () => COOP,
    dbgHostWave: () => hostBroadcastWave(),
    dbgPeerMsg: (id, d) => coopPeerMsg(id || 'peer', d),
    dbgWaveSpec: () => COOP.waveSpec,
    dbgRebuildWave: (d) => rebuildFromWave(d),
    dbgSnapshotApply: (hs) => applyHostSnapshot(hs),
    // 调试/验收：当前状态摘要
    debugState: () => ({ state, floor, kills, monsters: M.length, hp: Math.round(P.hp), paused: false, stopped: STOP, monCfg: Object.assign({}, MONCFG), dormant: M_DORMANT.length })
  }
}
