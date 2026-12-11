// 炼体宗 · 首领 AI、招式释放、玄冰蛟冰雾与地面残留更新
const { BOSS_KIT, FROST_SWEEP_T, MIST_SPEED, MIST_DRAG } = require('./arena-defs')

function createBossEngine (env) {
  const {
    ctx, opt, P0, P, A, S, MJ, ZW, BOSS_DMG, red, C_BOSS_SK_MUL, rnd,
    E, B, FX, STK, FIRE, FROST, PATCH, WAVES, MIST,
    dist, randInArena, clampToArena, spawnBatch, hurtPlayer, knockPlayer,
    playFx, sfx, music, text, monOf, monAct, QM, zwPose, puffAt, glow, quakeCracks,
    getTotal, getShrink, getEnded, getBoss, getStats2,
    setBanner, setRoarFlash, bumpShake, setShake
  } = env

  function mjBossAi (e, dt) {
    const marks = [0.7, 0.35]
    if (!e.shielded && e.shieldIdx < marks.length && e.hp <= e.maxHp * marks[e.shieldIdx]) {
      e.shieldIdx++
      e.shielded = true
      e.lunge = null
      for (let i = 0; i < 3; i++) {
        let q = randInArena(26 * S)
        for (let k = 0; k < 12 && Math.hypot(q.x - e.x, q.y - e.y) < 60 * S; k++) q = randInArena(26 * S)
        E.push({ kind: 'node', x: q.x, y: q.y, r: 10 * S, size: 34 * S, hp: (P0.minionHp || 60) * 1.6, maxHp: (P0.minionHp || 60) * 1.6, spd: 0, hitCd: 9, flash: 0, bob: 0, slowT: 0, rootT: 0, stunT: 0, elem: '' })
      }
      setBanner({ t1: (P0.bossName || '首领') + '护体！', t2: P0.boss === 'zhuwang' ? '猪叫震得你每秒掉血：快击碎三个阵眼' : '击碎场上三个阵眼', life: 2.4 })
    }
    if (!e.phase2 && e.hp < e.maxHp * 0.5) {
      e.phase2 = true
      e.spd *= 1.3
      setBanner({ t1: (P0.bossName || '首领') + '狂躁了', t2: '出招更快更狠', life: 2 })
      music('bgm_boss2')
      const roar = { zhuwang: 'pig', jiao: 'boss_jiao', chanwang: 'boss_chan', zhanjiang: 'boss_zhanjiang' }[P0.boss] || 'boss_mo'
      sfx(roar)
    }
    if (e.shielded && P0.boss === 'zhuwang') {
      e.roarT = (e.roarT === undefined ? 0.6 : e.roarT) - dt
      e.squealT = (e.squealT || 0) - dt
      if (e.squealT <= 0) { e.squealT = 2.4; sfx('pig') }
      if (e.roarT <= 0) {
        e.roarT = 1
        FX.push({ k: 'roar', x: e.x, y: e.y - e.size * 0.45, t: 0, life: 0.9 })
        setRoarFlash(0.35)
        bumpShake(0.1)
        hurtPlayer(P.maxHp * BOSS_DMG * 0.28, 'roar')
      }
    } else if (!e.shielded) { e.roarT = undefined; e.squealT = 0 }
    if (e.shielded) dt *= 0.6
    if (!e.shielded) e.addT -= dt
    if (e.addT <= 0) {
      e.addT = e.phase2 ? 9 : 12
      if (E.filter(o => !o.dead && !o.boss && o.kind !== 'node').length < 4) spawnBatch(2)
    }
  }

  function bossBase (e) {
    const b = (MJ ? BOSS_DMG : (P0.bossDmg || 0.08)) * 1.35 * C_BOSS_SK_MUL
    return b * (1 + 0.1 * (e.stacks || 0))
  }

  function bossShout (e, name) {
    e.shout = { s: name, t: 0 }
    sfx('cast')
  }

  function bossDodgeDir (e) {
    for (const b of B) {
      if (!b.mine || !(b.fire || b.ice || b.flysword || b.qi)) continue
      const bd = Math.hypot(b.x - e.x, b.y - e.y)
      if (bd < 100 * S && (b.vx * (e.x - b.x) + b.vy * (e.y - b.y)) > 0) {
        const l = Math.hypot(b.vx, b.vy) || 1
        let sx = -b.vy / l
        let sy = b.vx / l
        if ((e.x + sx * 40 * S - A.cx) * (e.x - A.cx) > 0 && Math.abs(e.x - A.cx) > A.rx * 0.6) { sx = -sx; sy = -sy }
        return { x: sx, y: sy }
      }
    }
    if (P.act && P.act.kind === 'atk' && P.act.i === 2 && dist(e, P) < 75 * S) {
      const l = dist(e, P) || 1
      return { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
    }
    return null
  }

  function bossStart (e, ai, sk) {
    ai.sk = sk
    ai.t = 0
    ai.cds[sk.key] = sk.cd * (e.phase2 ? 0.75 : 1)
    ai.mode = sk.big ? 'retreat' : 'cast'
    if (!sk.big) { ai.aim = { x: P.x, y: P.y }; if (!sk.silent) bossShout(e, sk.name) }
    if (sk.silent) bossCastStart(e, sk)
  }

  function bossBrain (e, dt) {
    const K = BOSS_KIT[P0.boss]
    if (!K) return null
    const ai = e.ai || (e.ai = { mode: 'move', t: 0, cds: {}, basicCd: 1.6, dodgeCd: 1.5, strafe: rnd() < 0.5 ? 1 : -1, strafeT: 2 })
    if (!e.ai.init) { e.ai.init = true; K.skills.forEach(k => { ai.cds[k.key] = 2 + rnd() * 3 }) }
    ai.t += dt
    ai.basicCd -= dt
    ai.dodgeCd -= dt
    for (const k in ai.cds) ai.cds[k] -= dt
    if (e.shout) { e.shout.t += dt; if (e.shout.t > 1.6) e.shout = null }
    const stay = { x: e.x, y: e.y, k: 0 }
    const d = dist(e, P)
    const ux = (P.x - e.x) / (d || 1)
    const uy = (P.y - e.y) / (d || 1)
    if (ai.dash) {
      ai.dash.t -= dt
      e.x += ai.dash.vx * dt
      e.y += ai.dash.vy * dt
      clampToArena(e, e.r)
      if (ai.dash.t <= 0) ai.dash = null
      return stay
    }
    if (ai.mode === 'move') {
      if (ai.dodgeCd <= 0) {
        const dd = bossDodgeDir(e)
        if (dd) {
          const t = 0.22
          ai.dash = { vx: dd.x * 60 * S / t, vy: dd.y * 60 * S * 0.85 / t, t }
          ai.dodgeCd = e.phase2 ? 2.2 : 3.2
          playFx('dash', e.x, e.y + 2 * S, { flip: dd.x < 0 })
          return stay
        }
      }
      const ready = K.skills.filter(k => (!k.p2 || e.phase2) && ai.cds[k.key] <= 0)
      if (ready.length && ai.t > 0.5) { bossStart(e, ai, ready[Math.floor(rnd() * ready.length)]); return stay }
      const B0 = K.basic
      const inReach = B0.type === 'melee' ? d < (B0.reach + 6) * S + P.r : d < 260 * S
      if (ai.basicCd <= 0 && inReach) {
        ai.mode = 'wind'
        ai.t = 0
        ai.aim = { x: P.x, y: P.y }
        if (ZW && monOf(e) && monOf(e).anims.tusk) { e.tusk = { rel: -1 }; e.ma = null } else monAct(e, 'attack')
        return stay
      }
      ai.strafeT -= dt
      if (ai.strafeT <= 0) { ai.strafeT = 1.4 + rnd() * 1.4; ai.strafe *= -1 }
      const lo = K.range[0] * S
      const hi = K.range[1] * S
      if (d > hi) return { x: P.x, y: P.y, k: K.walk }
      if (d < lo) return { x: e.x - ux * 60 * S, y: e.y - uy * 60 * S, k: K.walk }
      return { x: e.x - uy * 60 * S * ai.strafe, y: e.y + ux * 60 * S * ai.strafe, k: K.walk * 0.7 }
    }
    if (ai.mode === 'wind') {
      if (ai.t < K.basic.wind * 0.6) ai.aim = { x: P.x, y: P.y }
      if (ai.t >= K.basic.wind) { bossBasic(e, K.basic, ai.aim); ai.mode = 'recover'; ai.t = 0; ai.basicCd = K.basic.cd * (e.phase2 ? 0.8 : 1) }
      return stay
    }
    if (ai.mode === 'retreat') {
      if (d >= 150 * S || ai.t > 0.9) { ai.mode = 'cast'; ai.t = 0; ai.aim = { x: P.x, y: P.y }; if (!ai.sk.silent) { bossShout(e, ai.sk.name); bossCastStart(e, ai.sk) } return stay }
      return { x: e.x - ux * 80 * S, y: e.y - uy * 80 * S, k: 2.6 * K.walk }
    }
    if (ai.mode === 'cast') {
      if (ai.t >= ai.sk.wind) { ai.mode = 'act'; ai.t = 0; bossRelease(e, ai.sk, ai.aim) }
      return stay
    }
    if (ai.mode === 'act') return bossActing(e, ai, dt) || stay
    if (ai.mode === 'recover') { if (ai.t > 0.45 && !e.spray) { ai.mode = 'move'; ai.t = 0 } return stay }
    return stay
  }

  function bossCastStart (e, sk) {
    if (sk.key === 'quake') {
      e.ai.jump = { ph: 'crouch', t: 0, x0: e.x, y0: e.y }
    } else if (sk.key === 'charge') {
      e.lunge = { x: P.x, y: P.y, wind: sk.wind, t: 0, far: true }
      if (ZW && QM()) { e.quad = { ph: 'stomp', t: 0, n: 0, sn: 0, dir: P.x < e.x ? -1 : 1, jolt: 0, ram: 0, ag: -1, lf: -1 }; e.ma = null; puffAt(e.x, e.y, 6, 0.9) }
    }
  }

  function bossBasic (e, B0, aim) {
    const base = P.maxHp * bossBase(e) * B0.dmg
    const l = Math.hypot(aim.x - e.x, aim.y - e.y) || 1
    const ax = (aim.x - e.x) / l
    const ay = (aim.y - e.y) / l
    if (B0.type === 'melee') {
      const dx = P.x - e.x
      const dy = (P.y - e.y) / 0.85
      const d = Math.hypot(dx, dy)
      let da = Math.abs(Math.atan2(dy, dx) - Math.atan2(ay, ax))
      if (da > Math.PI) da = Math.PI * 2 - da
      if (ZW && e.tusk) {
        e.tusk.rel = 0
        FX.push({ k: 'tusk', x: e.x, y: e.y, sz: e.size, ax, t: 0, life: 0.2 })
      } else FX.push({ k: 'claw', x: e.x + ax * B0.reach * 0.6 * S, y: e.y - 20 * S + ay * B0.reach * 0.4 * S, ang: Math.atan2(ay, ax), r: B0.reach * S, t: 0, life: 0.22 })
      sfx('swing')
      if (d < B0.reach * S + P.r && da < B0.arc) {
        hurtPlayer(base, 'boss')
        knockPlayer(e.x, e.y, 55, 0.12)
        playFx('hit_big', P.x, P.y - 24 * S)
      }
    } else if (B0.type === 'orb') {
      B.push({ x: e.x + ax * (e.r + 6 * S), y: e.y - e.size * 0.35, vx: ax * 105 * S, vy: ay * 105 * S * 0.85, r: 9 * S, dmg: base, mine: false, life: 3.2, c: 'lazy', drowsy: true })
      sfx('cast')
    } else if (B0.type === 'frostSpray') {
      startFrostSpray(e, aim, base, false)
    }
  }

  function jiaoMouth (e, flip) {
    const sz = e.size
    return { x: e.x + (flip ? -1 : 1) * sz * 0.09, y: e.y - sz * 0.63 }
  }

  function startFrostSpray (e, aim, dmg, wide) {
    const flip = P.x < e.x
    const m = jiaoMouth(e, flip)
    const angle = Math.atan2(aim.y - 18 * S - m.y, aim.x - m.x)
    const f = { wide, flip, dmg, t: 0, hit: false, x: m.x, y: m.y }
    if (wide) {
      Object.assign(f, { ux: Math.cos(angle), uy: Math.sin(angle), angle, reach: 320 * S, width: (e.phase2 ? 60 : 43) * S, duration: 0.95, length: 0 })
    } else {
      let ly = aim.y - 18 * S
      if (Math.abs(ly - m.y) < 70 * S) ly = m.y + 70 * S * (ly >= m.y ? 1 : -1)
      const half = A.rx * getShrink() * 1.1
      const dir = rnd() < 0.5 ? 1 : -1
      Object.assign(f, { ly, x0: A.cx - dir * half, x1: A.cx + dir * half, dir, duration: FROST_SWEEP_T, emit: 0, angle })
    }
    e.spray = f
    monAct(e, 'attack')
    sfx('ice_cast')
    if (wide) sfx('boss_jiao')
    const st2 = getStats2()
    const C = st2.spray || (st2.spray = { basic: 0, breath: 0, hits: 0 })
    C[wide ? 'breath' : 'basic']++
  }

  function sweepX (f) {
    const p = Math.min(1, f.t / f.duration)
    const q = p * p * (3 - 2 * p)
    return f.x0 + (f.x1 - f.x0) * q
  }

  function frostHitPlayer (f) {
    if (f.hit) return
    f.hit = true
    const st2 = getStats2()
    if (st2.spray) st2.spray.hits++
    hurtPlayer(f.dmg, 'frost')
    P.slowT = Math.max(P.slowT, 2)
    playFx('ice_hit', P.x, P.y - 18 * S, { scale: 0.6 })
  }

  function updateFrostSpray (e, dt) {
    const f = e.spray
    f.t += dt
    if (e.dead || e.hp <= 0 || e.shielded || e.sleepT > 0 || e.stunT > 0 || e.frozenT > 0 || f.t >= f.duration) {
      e.spray = null
      return
    }
    const m = jiaoMouth(e, f.flip)
    f.x = m.x; f.y = m.y
    if (f.wide) {
      f.length = f.reach * Math.min(1, f.t / 0.32)
      const dx = P.x - f.x
      const dy = P.y - 18 * S - f.y
      const along = dx * f.ux + dy * f.uy
      const across = Math.abs(dy * f.ux - dx * f.uy)
      if (along >= -P.r && along <= f.length + P.r && across <= P.r + 3 * S + f.width * Math.max(0, Math.min(1, along / f.reach))) frostHitPlayer(f)
      return
    }
    const tx = sweepX(f)
    f.angle = Math.atan2(f.ly - f.y, tx - f.x)
    const ramp = Math.min(1, f.t / 0.2) * Math.min(1, (f.duration - f.t) / 0.15)
    f.emit += dt * 90 * Math.max(0.3, ramp)
    while (f.emit >= 1) {
      f.emit -= 1
      const a = f.angle + (rnd() - 0.5) * 0.12
      const sp = MIST_SPEED * S * (0.9 + rnd() * 0.2)
      MIST.push({ x: f.x, y: f.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.9 + rnd() * 0.15, r0: 3 * S, r1: (13 + rnd() * 6) * S, s: f, seed: rnd() * 6.28 })
      if (rnd() < 0.5) MIST.push({ spark: true, x: f.x, y: f.y, vx: Math.cos(a + (rnd() - 0.5) * 0.4) * sp * 1.05, vy: Math.sin(a + (rnd() - 0.5) * 0.4) * sp * 1.05, t: 0, life: 0.6 + rnd() * 0.3, s: f, seed: rnd() * 6.28 })
    }
  }

  function updateMist (dt) {
    const drag = Math.exp(-MIST_DRAG * dt)
    const py = P.y - 18 * S
    const ended = getEnded()
    for (let i = MIST.length - 1; i >= 0; i--) {
      const m = MIST[i]
      m.t += dt
      if (m.t >= m.life) { MIST.splice(i, 1); continue }
      m.vx *= drag; m.vy *= drag
      m.vy -= 14 * S * dt
      m.x += m.vx * dt; m.y += m.vy * dt
      if (m.spark || m.s.hit || m.t > m.life * 0.8 || P.invul > 0 || ended) continue
      const r = m.r0 + (m.r1 - m.r0) * Math.min(1, m.t / m.life * 1.4)
      if (Math.hypot(P.x - m.x, py - m.y) < r * 0.8 + P.r * 0.6) frostHitPlayer(m.s)
    }
  }

  let PUFF = null
  function puffImg () {
    if (PUFF !== null) return PUFF
    PUFF = false
    try {
      const c = opt.offscreen && opt.offscreen(64, 64)
      if (c) {
        const g = c.getContext('2d')
        const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
        gr.addColorStop(0, 'rgba(244,254,255,1)')
        gr.addColorStop(0.4, 'rgba(196,238,255,0.75)')
        gr.addColorStop(1, 'rgba(150,215,250,0)')
        g.fillStyle = gr
        g.fillRect(0, 0, 64, 64)
        PUFF = c
      }
    } catch (er) { PUFF = false }
    return PUFF
  }

  function drawMist () {
    if (!MIST.length) return
    ctx.save()
    ctx.lineCap = 'round'
    let prev = null
    for (const m of MIST) {
      if (m.spark) continue
      const p = m.t / m.life
      if (prev && prev.s === m.s && p < 0.55 && Math.hypot(prev.x - m.x, prev.y - m.y) < 30 * S) {
        const r = m.r0 + (m.r1 - m.r0) * Math.min(1, p * 1.4)
        ctx.globalAlpha = 0.4 * (1 - p / 0.55)
        ctx.strokeStyle = 'rgb(225,250,255)'
        ctx.lineWidth = r * 0.8
        ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(m.x, m.y); ctx.stroke()
      }
      prev = m
    }
    const PF = puffImg()
    for (const m of MIST) {
      if (m.spark) continue
      const p = m.t / m.life
      const r = (m.r0 + (m.r1 - m.r0) * Math.min(1, p * 1.4)) * 1.5 * (1 + 0.12 * Math.sin(m.seed + m.t * 14))
      const a = p < 0.04 ? p / 0.04 : (1 - p) / 0.96
      if (PF) {
        ctx.globalAlpha = 0.5 * a
        ctx.drawImage(PF, m.x - r, m.y - r, r * 2, r * 2)
      } else {
        ctx.globalAlpha = 0.3 * a
        ctx.fillStyle = 'rgb(190,236,255)'
        ctx.beginPath(); ctx.arc(m.x, m.y, r * 0.7, 0, Math.PI * 2); ctx.fill()
      }
    }
    for (const m of MIST) {
      if (!m.spark) continue
      const p = m.t / m.life
      ctx.globalAlpha = (1 - p) * (0.6 + 0.4 * Math.sin(m.seed + m.t * 30))
      ctx.fillStyle = '#ffffff'
      const z = (p < 0.5 ? 2 : 1.4) * S
      ctx.fillRect(m.x - z / 2, m.y - z / 2, z, z)
    }
    ctx.restore()
  }

  function drawMouthGlow (e) {
    const f = e.spray
    const winding = !f && e.ai && e.ai.mode === 'wind'
    if (!f && !winding) return
    const total = getTotal()
    const m = f ? { x: f.x, y: f.y } : jiaoMouth(e, P.x < e.x)
    const k = f ? 1 : Math.min(1, e.ai.t / 0.5)
    glow(m.x, m.y, (8 + 10 * k) * S, '200,240,255', 0.25 + 0.35 * k)
    if (winding) {
      ctx.save(); ctx.fillStyle = '#e8fbff'
      for (let i = 0; i < 6; i++) {
        const a = i * 1.047 + total * 2
        const d = (1 - ((total * 2.2 + i * 0.17) % 1)) * 26 * S
        ctx.globalAlpha = 0.8 * k
        ctx.fillRect(m.x + Math.cos(a) * d - S, m.y + Math.sin(a) * d * 0.7 - S, 2 * S, 2 * S)
      }
      ctx.restore()
    }
  }

  function drawFrostSpray (f) {
    if (!f.wide || !f.length) return
    ctx.save()
    ctx.translate(f.x, f.y)
    ctx.rotate(f.angle)
    ctx.globalAlpha = Math.min(1, (f.duration - f.t) / 0.14)
    const mist = ctx.createLinearGradient(0, 0, f.length, 0)
    mist.addColorStop(0, 'rgba(225,253,255,0.85)')
    mist.addColorStop(0.45, 'rgba(131,221,251,0.52)')
    mist.addColorStop(1, 'rgba(160,223,255,0)')
    ctx.fillStyle = mist
    ctx.beginPath()
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 12; i++) {
        const x = f.length * (side < 0 ? i : 12 - i) / 12
        const w = 3 * S + f.width * x / f.reach
        const y = side * w * (0.90 + 0.10 * Math.sin(x / (12 * S) - f.t * 16 + side))
        if (side < 0 && !i) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    }
    ctx.closePath(); ctx.fill()
    for (let i = 0; i < 64; i++) {
      const u = (i * 0.618034 + f.t * (1.4 + (i % 4) * 0.14)) % 1
      const x = u * f.reach
      if (x > f.length) continue
      const y = Math.sin(i * 37.7 + u * 3) * (2 * S + f.width * u)
      ctx.fillStyle = i % 3 ? 'rgba(212,249,255,0.65)' : '#fff'
      ctx.fillRect(x, y, Math.min(f.length - x, (i % 3 ? 5 : 2) * S), 1.4 * S)
    }
    ctx.restore()
  }

  function bossRelease (e, sk, aim) {
    const base = P.maxHp * bossBase(e)
    const ai = e.ai
    ai.actT = 0
    if (sk.key === 'doze') {
      const n = e.phase2 ? 14 : 10
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2 + rnd() * 0.2
        B.push({ x: e.x + Math.cos(a) * (e.r + 6 * S), y: e.y - e.size * 0.3 + Math.sin(a) * (e.r + 6 * S) * 0.8, vx: Math.cos(a) * 85 * S, vy: Math.sin(a) * 85 * S * 0.8, r: 7 * S, dmg: base * 1.1, mine: false, life: 3.2, c: 'lazy', drowsy: true })
      }
      monAct(e, 'attack')
    } else if (sk.key === 'vinebind') {
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 3 : 2); i++) { const a = rnd() * Math.PI * 2; pts.push({ x: aim.x + Math.cos(a) * 55 * S, y: aim.y + Math.sin(a) * 40 * S }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 34 * S, warn: 0.8 + i * 0.12, t: 0, hit: false, slam: true, kind: 'vine', dmg: base * 0.9 }))
    } else if (sk.key === 'dream') {
      for (let i = 0; i < 3; i++) WAVES.push({ x: e.x, y: e.y, r: e.r, spd: 95 * S, delay: i * 0.55, t: 0, dmg: base, hit: false })
      monAct(e, 'attack')
    } else if (sk.key === 'pounce') {
      e.lunge = { x: P.x, y: P.y, wind: 0.6, t: 0 }
      ai.mode = 'act'
    } else if (sk.key === 'devour') {
      ai.pullT = 1.6
    } else if (sk.key === 'spit') {
      for (let i = -1; i <= 1; i++) {
        const a = Math.atan2(aim.y - e.y, aim.x - e.x) + i * 0.35
        B.push({ x: e.x, y: e.y - e.size * 0.35, vx: Math.cos(a) * 140 * S, vy: Math.sin(a) * 140 * S * 0.85, r: 7 * S, dmg: base * 0.6, mine: false, life: 1.3, c2: 'water', puddle: true })
      }
      monAct(e, 'attack')
    } else if (sk.key === 'charge') {
      ai.mode = 'act'
    } else if (sk.key === 'quake') {
      ai.mode = 'act'
    } else if (sk.key === 'breath') {
      startFrostSpray(e, aim, base * 0.6, true)
      monAct(e, 'attack')
    } else if (sk.key === 'pool') {
      FROST.push({ x: aim.x, y: aim.y, r: 30 * S, t: 0, life: 10 })
    } else if (sk.key === 'firespit') {
      for (let i = -1; i <= 1; i++) {
        const a = Math.atan2(aim.y - e.y, aim.x - e.x) + i * 0.32
        B.push({ x: e.x, y: e.y - e.size * 0.35, vx: Math.cos(a) * 150 * S, vy: Math.sin(a) * 150 * S * 0.85, r: 7 * S, dmg: base * 0.65, mine: false, life: 1.3, c2: 'fire', lavaPuddle: true })
      }
      monAct(e, 'attack')
    } else if (sk.key === 'firerain') {
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 6 : 4); i++) { const a = rnd() * Math.PI * 2; const r = (25 + rnd() * 50) * S; pts.push({ x: aim.x + Math.cos(a) * r, y: aim.y + Math.sin(a) * r * 0.8 }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 24 * S, warn: 0.75 + i * 0.14, t: 0, hit: false, slam: true, kind: 'fire', dmg: base * 0.9 }))
      monAct(e, 'attack')
    } else if (sk.key === 'seat') {
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 3 : 2); i++) { const a = rnd() * Math.PI * 2; pts.push({ x: aim.x + Math.cos(a) * 60 * S, y: aim.y + Math.sin(a) * 44 * S }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 26 * S, warn: 0.9 + i * 0.12, t: 0, hit: false, slam: true, kind: 'seat', dmg: base * 0.5 }))
      monAct(e, 'attack')
    } else if (sk.key === 'icerain') {
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 6 : 4); i++) { const a = rnd() * Math.PI * 2; const r = (25 + rnd() * 45) * S; pts.push({ x: aim.x + Math.cos(a) * r, y: aim.y + Math.sin(a) * r * 0.8 }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 22 * S, warn: 0.7 + i * 0.14, t: 0, hit: false, slam: true, kind: 'ice', dmg: base * 0.9 }))
    }
  }

  function bossActing (e, ai, dt) {
    ai.actT = (ai.actT || 0) + dt
    const sk = ai.sk
    if (sk.key === 'pounce' || sk.key === 'charge') {
      if (!e.lunge) { ai.mode = 'recover'; ai.t = 0; return null }
      e.lunge.t += dt
      if (e.lunge.t < e.lunge.wind) { e.lunge.x = P.x; e.lunge.y = P.y; return { x: e.x, y: e.y, k: 0 } }
      if (e.lunge.t > e.lunge.wind + (e.lunge.far ? 0.75 : 0.5)) { e.lunge = null; ai.mode = 'recover'; ai.t = 0; return null }
      if (ZW && e.quad) {
        const k = Math.floor(e.lunge.t * 10)
        if (k !== e.quad.ag) { e.quad.ag = k; const z = zwPose(e); if (z) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.18, mon: e, snap: z }) }
      } else if (Math.floor(e.lunge.t * 20) % 2 === 0) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.2, mon: e })
      return { x: e.lunge.x, y: e.lunge.y, k: e.lunge.far ? 5.4 : 4.2 }
    }
    if (sk.key === 'quake') {
      const J = ai.jump
      if (!J) { ai.mode = 'recover'; ai.t = 0; return null }
      J.t += dt
      const UP = 0.42
      const SLIDE = 0.34
      const DROP = 0.1
      const TOP = 120 * S
      if (J.ph === 'crouch') {
        e.squash = Math.min(1, J.t / 0.12)
        if (J.t >= 0.12) { J.ph = 'up'; J.t = 0; e.squash = 0; sfx('whoosh'); playFx('dash', e.x, e.y + 2 * S, {}) }
      } else if (J.ph === 'up') {
        const p = Math.min(1, J.t / UP)
        e.hop = TOP * (1 - Math.pow(1 - p, 2))
        e.spin = p * Math.PI * 3
        e.x += (P.x - e.x) * Math.min(1, dt * 1.5)
        e.y += (P.y - e.y) * Math.min(1, dt * 1.5)
        if (p >= 1) { J.ph = 'slide'; J.t = 0; J.sx = e.x; J.sy = e.y; J.tx = P.x; J.ty = P.y }
      } else if (J.ph === 'slide') {
        const p = Math.min(1, J.t / SLIDE)
        const k = p * p * (3 - 2 * p)
        e.x = J.sx + (J.tx - J.sx) * k
        e.y = J.sy + (J.ty - J.sy) * k
        e.hop = TOP + Math.sin(p * Math.PI) * 8 * S
        e.spin = Math.PI * 3 + p * Math.PI * 0.9
        if (p >= 1) { J.ph = 'drop'; J.t = 0 }
      } else if (J.ph === 'drop') {
        const p = Math.min(1, J.t / DROP)
        e.hop = TOP * (1 - p * p)
        e.spin = Math.PI * 3.9 + p * Math.PI * 0.1
        if (p >= 1) {
          e.hop = 0; e.spin = 0
          bossHazardLand({ kind: 'quake', x: e.x, y: e.y, r: 46 * S })
          J.ph = 'land'; J.t = 0
        }
      } else if (J.ph === 'land') {
        e.squash = Math.max(0, 1 - J.t / 0.25)
        if (J.t >= 0.3) { ai.jump = null; e.squash = 0; ai.mode = 'recover'; ai.t = 0 }
      }
      return { x: e.x, y: e.y, k: 0 }
    }
    if (sk.key === 'devour') {
      if (ai.pullT > 0) {
        ai.pullT -= dt
        if (!P.dash) {
          const d = dist(e, P) || 1
          const f = (70 + 60 * (1 - Math.min(1, d / (200 * S)))) * S
          P.x += (e.x - P.x) / d * f * dt
          P.y += (e.y - P.y) / d * f * dt * 0.85
          clampToArena(P, P.r)
        }
        if (rnd() < 0.3) FX.push({ k: 'ring', x: e.x, y: e.y - e.size * 0.35, r: 70 * S, c: 'rgba(120,190,255,', t: 0, life: 0.5 })
        if (ai.pullT <= 0) {
          monAct(e, 'attack')
          playFx('fire_hit', e.x, e.y - e.size * 0.3, { scale: 0.6 })
          if (dist(e, P) < 70 * S) { hurtPlayer(P.maxHp * bossBase(e) * 1.6, 'boss'); knockPlayer(e.x, e.y, 95, 0.25) }
          ai.mode = 'recover'
          ai.t = 0
        }
      }
      return { x: e.x, y: e.y, k: 0 }
    }
    ai.mode = 'recover'
    ai.t = 0
    return null
  }

  function bossHazardLand (s) {
    if (s.kind === 'quake' && ZW) {
      setShake(0.35)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) { hurtPlayer(P.maxHp * bossBase(getBoss() || {}) * 1.4, 'slam'); knockPlayer(s.x, s.y, 95, 0.3) }
      PATCH.push(quakeCracks(s.x, s.y, s.r))
      sfx('spike')
    } else if (s.kind === 'quake') {
      setShake(0.35)
      playFx('spike', s.x, s.y + 4 * S, { scale: 1.1 })
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.4, c: 'rgba(255,170,120,', t: 0, life: 0.5 })
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) { hurtPlayer(P.maxHp * bossBase(getBoss() || {}) * 1.4, 'slam'); knockPlayer(s.x, s.y, 95, 0.3) }
      const cracks = []
      for (let i = 0; i < 5; i++) {
        const a = rnd() * Math.PI * 2
        const pts = [[0, 0]]
        let x = 0; let y = 0
        for (let j = 0; j < 4; j++) { x += Math.cos(a + (rnd() - 0.5) * 0.9) * 14 * S; y += Math.sin(a + (rnd() - 0.5) * 0.9) * 10 * S; pts.push([x, y]) }
        cracks.push(pts)
      }
      PATCH.push({ kind: 'crack', x: s.x, y: s.y, r: 62 * S, t: 0, life: 2.6, cracks, tick: 0 })
      sfx('spike')
    } else if (s.kind === 'vine') {
      playFx('vine', s.x, s.y + 2 * S, { scale: 1.2 })
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) {
        hurtPlayer(s.dmg, 'boss')
        P.rootT = Math.max(P.rootT, 1.2)
        text(P.x, P.y - 52 * S, '被枯藤缠住！', '#8fd48a', 13)
      }
      PATCH.push({ kind: 'vine', x: s.x, y: s.y, r: s.r, t: 0, life: 3.5, tick: 0 })
      sfx('vine')
    } else if (s.kind === 'blade') {
      if (!playFx('slash', s.x, s.y - 10 * S, { scale: 1.3 })) FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.2, c: 'rgba(255,214,107,', t: 0, life: 0.45 })
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.15, c: 'rgba(255,214,107,', t: 0, life: 0.4 })
      bumpShake(0.16)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) hurtPlayer(s.dmg, 'boss', '金')
      sfx('slice_big')
    } else if (s.kind === 'fire' || s.kind === 'lava') {
      const big = s.kind === 'lava'
      if (!playFx('fire_hit', s.x, s.y - 6 * S, { scale: big ? 1.2 : 0.9 })) FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.2, c: 'rgba(255,140,60,', t: 0, life: 0.45 })
      if (big) bumpShake(0.15)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) hurtPlayer(s.dmg, 'boss', '火')
      FIRE.push({ x: s.x, y: s.y, r: (big ? 24 : 18) * S, t: 0, life: big ? 6 : 4 })
      sfx('boom')
    } else if (s.kind === 'seat') {
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.3, c: 'rgba(185,166,224,', t: 0, life: 0.45 })
      bumpShake(0.12)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) {
        hurtPlayer(s.dmg, 'boss')
        P.rootT = Math.max(P.rootT, 1.0)
        text(P.x, P.y - 52 * S, '被按在蒲团上！', '#c9b8ff', 13)
      }
      PATCH.push({ kind: 'seat', x: s.x, y: s.y, r: s.r, t: 0, life: 6, tick: 0 })
      sfx('spike')
    } else if (s.kind === 'ice') {
      playFx('ice_hit', s.x, s.y - 6 * S, { scale: 0.9 })
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.1) { hurtPlayer(s.dmg, 'boss'); P.slowT = Math.max(P.slowT, 2) }
      FROST.push({ x: s.x, y: s.y, r: 20 * S, t: 0, life: 4 })
      sfx('shatter')
    }
  }

  function updatePatches (dt) {
    for (let i = PATCH.length - 1; i >= 0; i--) {
      const p = PATCH[i]
      p.t += dt
      if (p.t >= p.life) { PATCH.splice(i, 1); continue }
      p.tick -= dt
      const inside = Math.hypot((P.x - p.x) / p.r, (P.y - p.y) / (p.r * 0.7)) < 1
      if (!inside || P.dash) continue
      if (p.kind === 'zap') {
        P.slowT = Math.max(P.slowT, 0.5)
        if (p.tick <= 0) { p.tick = 0.45; hurtPlayer(P.maxHp * 0.015 * (1 - red), 'fire'); sfx('zap') }
      } else if (p.kind === 'vine') {
        P.slowT = Math.max(P.slowT, 0.4)
      } else if (p.kind === 'crack') {
        P.slowT = Math.max(P.slowT, 0.4)
        if (p.tick <= 0) { p.tick = 0.6; hurtPlayer(P.maxHp * 0.012, 'fire') }
      } else if (p.kind === 'water') {
        P.slowT = Math.max(P.slowT, 0.5)
      } else if (p.kind === 'seat') {
        if (p.tick <= 0) { p.tick = 2.5; P.rootT = Math.max(P.rootT, 0.8); text(P.x, P.y - 52 * S, '坐下了……起不来', '#c9b8ff', 12) }
      }
    }
    for (let i = WAVES.length - 1; i >= 0; i--) {
      const w = WAVES[i]
      w.t += dt
      if (w.t < w.delay) continue
      w.r += w.spd * dt
      if (w.r > Math.max(A.rx, A.ry) * 2.2) { WAVES.splice(i, 1); continue }
      const d = Math.hypot(P.x - w.x, (P.y - w.y) / 0.75)
      if (!w.hit && Math.abs(d - w.r) < 10 * S) {
        w.hit = true
        if (P.dash) continue
        if (P.stillT > 0.2) {
          hurtPlayer(w.dmg * 1.2, 'boss')
          P.stunT = Math.max(P.stunT, 1.0)
          text(P.x, P.y - 52 * S, '睡着了…', '#c9b8ff', 14)
        } else hurtPlayer(w.dmg * 0.3, 'boss')
      }
    }
  }

  return {
    mjBossAi, bossBase, bossShout, bossDodgeDir, bossStart, bossBrain,
    bossCastStart, bossBasic, jiaoMouth, startFrostSpray, sweepX,
    frostHitPlayer, updateFrostSpray, updateMist, puffImg,
    drawMist, drawMouthGlow, drawFrostSpray,
    bossRelease, bossActing, bossHazardLand, updatePatches
  }
}

module.exports = { createBossEngine }
