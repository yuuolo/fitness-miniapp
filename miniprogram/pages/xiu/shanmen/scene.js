// 炼体宗山门：可走动的小场景引擎（和页面分开，页面只管加载、按钮和跳转）。
//
// 坐标一律用「图片像素」（场景图 384×680），画的时候乘 s（屏幕 px / 图片 px）。
// 走法：
//   - 单指拖动 = 浮动摇杆，放开就停；贴着墙走会顺着墙滑；
//   - 轻点 = 自动走过去（4px 网格 A* 寻路 + 拉直），点到建筑 / 同门就走到门口 / 跟前再触发。
// 能走的地方是 layout.walk 里矩形的并集；同门站的地方算障碍。
const { createRig, dirOf } = require('../../trib/fighter')

const CELL = 4
const SPEED = 74          // 图片像素 / 秒
const NEAR_SPOT = 16      // 离「门口」多近算到了（摇杆走过去时弹提示）
const NEAR_NPC = 26
const NPC_R = 8           // 同门占的地方（半径）

function createScene (o) {
  const L = o.layout
  const ctx = o.ctx
  const W = o.width
  const H = o.height
  // 铺满屏幕（宽高取大的那个比例），多出来的部分镜头跟着人走
  const s = Math.max(W / L.w, H / L.h)
  const sceneW = L.w * s
  const sceneH = L.h * s
  const charH = L.charH || 34

  // ---------- 可走网格 ----------
  const GW = Math.ceil(L.w / CELL)
  const GH = Math.ceil(L.h / CELL)
  const grid = new Uint8Array(GW * GH)
  const inWalk = (x, y) => {
    for (const r of L.walk) if (x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) return true
    return false
  }
  const npcs = (L.npcs || []).map(n => ({
    key: n.key, name: n.name, x: n.at[0], y: n.at[1], dir: n.dir || 0, lines: n.lines || [],
    rig: o.rigs && o.rigs.npcs && o.rigs.npcs[n.key] ? createRig(o.rigs.npcs[n.key]) : null,
    bh: (o.rigs && o.rigs.npcs && o.rigs.npcs[n.key] && o.rigs.npcs[n.key].body.height) || 77
  }))
  npcs.forEach(n => { if (n.rig) { n.rig.dir = n.dir; n.rig.play('breathe', { rate: 5 }); n.rig.t = Math.random() * 3 } })
  const nearNpc = (x, y, r) => npcs.some(n => (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y) < r * r)
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const x = gx * CELL + CELL / 2
      const y = gy * CELL + CELL / 2
      grid[gy * GW + gx] = inWalk(x, y) && !nearNpc(x, y, NPC_R) ? 1 : 0
    }
  }
  const free = (x, y) => {
    const gx = Math.floor(x / CELL)
    const gy = Math.floor(y / CELL)
    return gx >= 0 && gy >= 0 && gx < GW && gy < GH && grid[gy * GW + gx] === 1
  }
  // 离 (x, y) 最近的可走格子（点到墙上 / 屋顶上时，走到最近能站的地方）
  function nearestFree (x, y) {
    if (free(x, y)) return [x, y]
    const cx = Math.floor(x / CELL)
    const cy = Math.floor(y / CELL)
    for (let r = 1; r < 40; r++) {
      let best = null
      let bd = 1e9
      for (let gy = cy - r; gy <= cy + r; gy++) {
        for (let gx = cx - r; gx <= cx + r; gx++) {
          if (Math.abs(gx - cx) !== r && Math.abs(gy - cy) !== r) continue
          if (gx < 0 || gy < 0 || gx >= GW || gy >= GH || !grid[gy * GW + gx]) continue
          const d = (gx - cx) * (gx - cx) + (gy - cy) * (gy - cy)
          if (d < bd) { bd = d; best = [gx * CELL + CELL / 2, gy * CELL + CELL / 2] }
        }
      }
      if (best) return best
    }
    return null
  }
  // 两点之间一路都能走（拉直路径用）
  function clear (ax, ay, bx, by) {
    const d = Math.hypot(bx - ax, by - ay)
    const n = Math.max(1, Math.ceil(d / 2))
    for (let i = 1; i <= n; i++) if (!free(ax + (bx - ax) * i / n, ay + (by - ay) * i / n)) return false
    return true
  }
  // A*（8 方向，不切墙角）→ 拉直
  function findPath (sx, sy, tx, ty) {
    const a = nearestFree(sx, sy)
    const b = nearestFree(tx, ty)
    if (!a || !b) return null
    const S0 = Math.floor(a[1] / CELL) * GW + Math.floor(a[0] / CELL)
    const T0 = Math.floor(b[1] / CELL) * GW + Math.floor(b[0] / CELL)
    if (S0 === T0) return [b]
    const g = new Float32Array(GW * GH).fill(1e9)
    const from = new Int32Array(GW * GH).fill(-1)
    const closed = new Uint8Array(GW * GH)
    const tgx = T0 % GW
    const tgy = (T0 / GW) | 0
    const hOf = i => { const dx = Math.abs(i % GW - tgx); const dy = Math.abs(((i / GW) | 0) - tgy); return Math.max(dx, dy) + 0.414 * Math.min(dx, dy) }
    // 简单二叉堆
    const heap = []
    const push = (i, f) => {
      heap.push([f, i])
      let k = heap.length - 1
      while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p }
    }
    const pop = () => {
      const top = heap[0]
      const last = heap.pop()
      if (heap.length) {
        heap[0] = last
        let k = 0
        for (;;) {
          const l = k * 2 + 1
          const r = l + 1
          let m = k
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r
          if (m === k) break
          const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m
        }
      }
      return top[1]
    }
    g[S0] = 0
    push(S0, hOf(S0))
    let found = false
    let guard = 0
    while (heap.length && guard++ < 40000) {
      const cur = pop()
      if (closed[cur]) continue
      if (cur === T0) { found = true; break }
      closed[cur] = 1
      const cx = cur % GW
      const cy = (cur / GW) | 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue
          const ni = ny * GW + nx
          if (!grid[ni] || closed[ni]) continue
          if (dx && dy && (!grid[cy * GW + nx] || !grid[ny * GW + cx])) continue
          const ng = g[cur] + (dx && dy ? 1.414 : 1)
          if (ng < g[ni]) { g[ni] = ng; from[ni] = cur; push(ni, ng + hOf(ni)) }
        }
      }
    }
    if (!found) return null
    const raw = []
    for (let i = T0; i !== -1 && i !== S0; i = from[i]) raw.push([(i % GW) * CELL + CELL / 2, ((i / GW) | 0) * CELL + CELL / 2])
    raw.reverse()
    raw[raw.length - 1] = b
    // 拉直：从当前点能直接走到的最远一点
    const out = []
    let cx = sx
    let cy = sy
    let k = 0
    while (k < raw.length) {
      let far = k
      for (let j = raw.length - 1; j > k; j--) if (clear(cx, cy, raw[j][0], raw[j][1])) { far = j; break }
      out.push(raw[far])
      cx = raw[far][0]
      cy = raw[far][1]
      k = far + 1
    }
    return out
  }

  // ---------- 角色 ----------
  const sp = o.spawn || [L.w / 2, L.h / 2, 0]
  const st0 = nearestFree(sp[0], sp[1]) || [sp[0], sp[1]]
  const P = { x: st0[0], y: st0[1], dir: sp[2] || 0, path: null, target: null, moving: false }
  const rig = o.rigs && o.rigs.player ? createRig(o.rigs.player) : null
  const pBH = (o.rigs && o.rigs.player && o.rigs.player.body.height) || 77
  if (rig) { rig.dir = P.dir; rig.play('idle') }
  let joy = null              // 摇杆方向（单位向量 × 力度 0~1）
  let marker = null           // 点地面的落点圈
  let near = null             // 当前靠近的门口 / 同门
  let camX = 0
  let camY = 0
  let t = 0
  let raf = 0
  let gen = 0
  let last = 0
  let running = false
  // 飘落的松针 / 灵光点，给画面一点活气
  const motes = []
  for (let i = 0; i < 10; i++) motes.push({ x: Math.random() * L.w, y: Math.random() * L.h, vx: 4 + Math.random() * 6, vy: 6 + Math.random() * 8, ph: Math.random() * 6, leaf: i % 3 !== 0 })

  function camTarget () {
    const x = sceneW <= W ? (sceneW - W) / 2 : Math.max(0, Math.min(sceneW - W, P.x * s - W / 2))
    const y = sceneH <= H ? (sceneH - H) / 2 : Math.max(0, Math.min(sceneH - H, P.y * s - H * 0.55))
    return [x, y]
  }
  ;[camX, camY] = camTarget()

  function setNear (n) {
    const key = n ? n.kind + ':' + n.key : ''
    const old = near ? near.kind + ':' + near.key : ''
    near = n
    if (key !== old && o.onNear) o.onNear(n)
  }

  function arrive () {
    const tg = P.target
    P.target = null
    if (!tg) return
    if (tg.kind === 'npc') {
      P.dir = dirOf(tg.ref.x - P.x, tg.ref.y - P.y)
      tg.ref.dir = dirOf(P.x - tg.ref.x, P.y - tg.ref.y)
      if (tg.ref.rig) tg.ref.rig.dir = tg.ref.dir
    } else if (tg.kind === 'spot') {
      // 面朝建筑（建筑中心）
      const r = tg.ref.rect
      P.dir = dirOf((r[0] + r[2]) / 2 - P.x, (r[1] + r[3]) / 2 - P.y)
    }
    if (rig) rig.dir = P.dir
    if (o.onArrive) o.onArrive(tg)
  }

  function update (dt) {
    t += dt
    let vx = 0
    let vy = 0
    if (joy && (joy.x || joy.y)) {
      P.path = null
      P.target = null
      marker = null
      const sp2 = SPEED * Math.min(1, joy.m)
      vx = joy.x * sp2
      vy = joy.y * sp2
      // 分轴走：撞墙就顺着墙滑
      const nx = P.x + vx * dt
      const ny = P.y + vy * dt
      if (free(nx, P.y)) P.x = nx
      if (free(P.x, ny)) P.y = ny
    } else if (P.path && P.path.length) {
      const wp = P.path[0]
      const dx = wp[0] - P.x
      const dy = wp[1] - P.y
      const d = Math.hypot(dx, dy)
      const step = SPEED * dt
      if (d <= step) {
        P.x = wp[0]; P.y = wp[1]
        P.path.shift()
        if (!P.path.length) { P.path = null; arrive() }
      } else {
        vx = dx / d * SPEED
        vy = dy / d * SPEED
        P.x += vx * dt
        P.y += vy * dt
      }
    }
    const moving = !!(vx || vy)
    if (moving) P.dir = dirOf(vx, vy)
    if (rig) {
      rig.dir = P.dir
      if (moving) rig.play('run', { rate: 11 }); else rig.play('idle')
      rig.update(dt)
    }
    const wasMoving = P.moving
    P.moving = moving
    if (moving !== wasMoving && o.onMove) o.onMove(moving)
    npcs.forEach(n => { if (n.rig) n.rig.update(dt) })
    // 靠近谁：同门优先，其次门口
    let nb = null
    let bd = 1e9
    for (const n of npcs) {
      const d = Math.hypot(n.x - P.x, n.y - P.y)
      if (d < NEAR_NPC && d < bd) { bd = d; nb = { kind: 'npc', key: n.key, name: n.name, ref: n } }
    }
    if (!nb) {
      for (const sp3 of L.spots) {
        const d = Math.hypot(sp3.at[0] - P.x, sp3.at[1] - P.y)
        if (d < NEAR_SPOT && d < bd) { bd = d; nb = { kind: 'spot', key: sp3.key, name: sp3.name, ref: sp3 } }
      }
    }
    setNear(nb)
    // 镜头
    const ct = camTarget()
    const ck = Math.min(1, dt * 6)
    camX += (ct[0] - camX) * ck
    camY += (ct[1] - camY) * ck
    if (marker) { marker.t += dt; if (marker.t > 0.9 && !P.path) marker = null }
    for (const m of motes) {
      m.ph += dt
      m.x += (m.vx + Math.sin(m.ph * 1.3) * 8) * dt
      m.y += m.vy * dt
      if (m.y > L.h + 4 || m.x > L.w + 4) { m.y = -4; m.x = Math.random() * L.w * 0.9 - 20 }
    }
  }

  // ---------- 画 ----------
  function roundRect (x, y, w, h, r) {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
  }
  function drawChar (r, bh, x, y, alpha) {
    const sx = x * s - camX
    const sy = y * s - camY
    ctx.fillStyle = 'rgba(0,0,0,0.28)'
    ctx.beginPath()
    ctx.ellipse(sx, sy, 7 * s, 2.6 * s, 0, 0, Math.PI * 2)
    ctx.fill()
    if (r) {
      ctx.imageSmoothingEnabled = true
      r.draw(ctx, sx, sy, charH * s / bh, { alpha })
    } else {
      // 纸娃娃没加载出来：画个小人影
      ctx.fillStyle = '#e8dcc0'
      ctx.beginPath(); ctx.arc(sx, sy - charH * s * 0.85, 4 * s, 0, Math.PI * 2); ctx.fill()
      ctx.fillRect(sx - 4 * s, sy - charH * s * 0.72, 8 * s, charH * s * 0.7)
    }
  }
  function label (sp3) {
    const badge = (o.badges && o.badges[sp3.key]) || ''
    const isNear = near && near.kind === 'spot' && near.key === sp3.key
    const x = sp3.label[0] * s - camX
    const y = sp3.label[1] * s - camY
    if (y < -20 || y > H + 20 || x < -60 || x > W + 60) return
    ctx.font = (isNear ? 'bold ' : '') + Math.round(12 * Math.min(1.15, s)) + 'px sans-serif'
    const tw = ctx.measureText(sp3.name).width
    const pw = tw + 14
    const ph = 20
    ctx.globalAlpha = isNear ? 1 : 0.88
    ctx.fillStyle = 'rgba(24,16,10,0.78)'
    roundRect(x - pw / 2, y - ph / 2, pw, ph, 5)
    ctx.fill()
    ctx.strokeStyle = isNear ? '#f2cf7a' : 'rgba(214,180,110,0.55)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = isNear ? '#ffe7a8' : '#f1e4c8'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(sp3.name, x, y + 0.5)
    if (badge) {
      const bx = x + pw / 2 - 2
      const by = y - ph / 2 + 1
      ctx.fillStyle = '#d9483b'
      ctx.beginPath(); ctx.arc(bx, by, 7, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 10px sans-serif'
      ctx.fillText(String(badge), bx, by + 0.5)
    }
    ctx.globalAlpha = 1
  }
  function draw () {
    ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0)
    ctx.fillStyle = '#15110d'
    ctx.fillRect(0, 0, W, H)
    if (o.bg) {
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(o.bg, -camX, -camY, sceneW, sceneH)
    }
    // 落点圈
    if (marker) {
      const p = Math.min(1, marker.t / 0.6)
      ctx.strokeStyle = 'rgba(255,236,170,' + (0.9 * (1 - p * 0.6)) + ')'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.ellipse(marker.x * s - camX, marker.y * s - camY, (4 + 6 * p) * s, (2 + 2.6 * p) * s, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
    // 人按脚底 y 排前后
    const list = npcs.map(n => ({ y: n.y, f: () => drawChar(n.rig, n.bh, n.x, n.y) }))
    list.push({ y: P.y, f: () => drawChar(rig, pBH, P.x, P.y) })
    list.sort((a, b) => a.y - b.y)
    list.forEach(c => c.f())
    // 飘落物
    for (const m of motes) {
      const x = m.x * s - camX
      const y = m.y * s - camY
      if (m.leaf) {
        ctx.fillStyle = 'rgba(122,150,82,0.85)'
        ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(m.ph * 2) * 0.9); ctx.fillRect(-2 * s, -0.6 * s, 4 * s, 1.2 * s); ctx.restore()
      } else {
        ctx.fillStyle = 'rgba(255,246,200,' + (0.35 + 0.35 * Math.sin(m.ph * 3)) + ')'
        ctx.beginPath(); ctx.arc(x, y, 1.2 * s, 0, Math.PI * 2); ctx.fill()
      }
    }
    // 名字牌
    L.spots.forEach(label)
    // 同门：靠近时头顶出名字
    npcs.forEach(n => {
      if (!(near && near.kind === 'npc' && near.key === n.key)) return
      ctx.font = 'bold 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = 'rgba(24,16,10,0.75)'
      const tw = ctx.measureText(n.name).width + 12
      const y = (n.y - charH - 8) * s - camY
      roundRect(n.x * s - camX - tw / 2, y - 9, tw, 18, 5); ctx.fill()
      ctx.fillStyle = '#ffe7a8'
      ctx.fillText(n.name, n.x * s - camX, y + 0.5)
    })
    // 摇杆
    if (o.joyView && o.joyView()) {
      const j = o.joyView()
      ctx.strokeStyle = 'rgba(255,240,210,0.35)'
      ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(j.ox, j.oy, 38, 0, Math.PI * 2); ctx.stroke()
      ctx.fillStyle = 'rgba(255,240,210,0.35)'
      ctx.beginPath(); ctx.arc(j.kx, j.ky, 16, 0, Math.PI * 2); ctx.fill()
    }
  }

  function frame (my) {
    return ts => {
      if (!running || my !== gen) return
      const now = ts || Date.now()
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016
      last = now
      try { update(dt); draw() } catch (e) { console.error('scene', e) }
      raf = o.canvas.requestAnimationFrame(frame(my))
    }
  }

  // ---------- 对外 ----------
  const api = {
    start () {
      if (running) return
      running = true
      last = 0
      gen++
      raf = o.canvas.requestAnimationFrame(frame(gen))
    },
    stop () {
      running = false
      gen++
      try { if (raf) o.canvas.cancelAnimationFrame(raf) } catch (e) {}
      raf = 0
    },
    // 摇杆：方向 (x, y) 单位向量，m 力度 0~1；null 停
    setJoy (v) { joy = v },
    // 屏幕上点了一下（canvas 坐标，css px）
    tap (cx, cy) {
      const x = (cx + camX) / s
      const y = (cy + camY) / s
      // 点到同门（身体范围）
      for (const n of npcs) {
        if (Math.abs(x - n.x) < 10 && y > n.y - charH - 2 && y < n.y + 5) { api.walkTo({ kind: 'npc', key: n.key, name: n.name, ref: n }); return }
      }
      // 点到建筑 / 名字牌（名字牌按屏幕大小算，好点）
      for (const sp3 of L.spots) {
        const lx = sp3.label[0] * s - camX
        const ly = sp3.label[1] * s - camY
        if (Math.abs(cx - lx) < 40 && Math.abs(cy - ly) < 16) { api.walkTo({ kind: 'spot', key: sp3.key, name: sp3.name, ref: sp3 }); return }
      }
      if (!free(x, y)) {
        let hit = null
        for (const sp3 of L.spots) {
          const r = sp3.rect
          if (x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) {
            const area = (r[2] - r[0]) * (r[3] - r[1])
            if (!hit || area < hit.area) hit = { sp: sp3, area }
          }
        }
        if (hit) { api.walkTo({ kind: 'spot', key: hit.sp.key, name: hit.sp.name, ref: hit.sp }); return }
      }
      const path = findPath(P.x, P.y, x, y)
      if (!path) return
      P.path = path
      P.target = null
      const end = path[path.length - 1]
      marker = { x: end[0], y: end[1], t: 0 }
    },
    // 走到某个门口 / 同门跟前，到了回调 onArrive
    walkTo (tg) {
      let gx
      let gy
      if (tg.kind === 'npc') {
        // 站在同门朝着自己这一侧 16px 处
        const n = tg.ref
        const dx = P.x - n.x
        const dy = P.y - n.y
        const d = Math.hypot(dx, dy) || 1
        gx = n.x + dx / d * 16
        gy = n.y + dy / d * 16
        if (Math.hypot(P.x - n.x, P.y - n.y) < NEAR_NPC) { P.path = null; P.target = tg; arrive(); return }
      } else {
        gx = tg.ref.at[0]
        gy = tg.ref.at[1]
        if (Math.hypot(P.x - gx, P.y - gy) < 6) { P.path = null; P.target = tg; arrive(); return }
      }
      const path = findPath(P.x, P.y, gx, gy)
      if (!path) return
      P.path = path
      P.target = tg
      marker = null
    },
    near () { return near },
    pos () { return { x: P.x, y: P.y, dir: P.dir } },
    // 测试用：图片坐标 → 屏幕坐标
    _screen (x, y) { return [x * s - camX, y * s - camY] },
    _free: free,
    _findPath: findPath
  }
  return api
}

module.exports = { createScene }
