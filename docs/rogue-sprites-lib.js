// 炼体者 · 程序化素材库（从 rogue-sprites-demo.html 提取，M1 游戏与 demo 共用）
'use strict'
const clamp01 = v => Math.min(1, Math.max(0, v))

function makeCell(parent, name, stat, draw) {
  const wrap = document.createElement('div')
  wrap.className = 'cell'
  const cv = document.createElement('canvas')
  cv.width = 150 * DPR; cv.height = 150 * DPR
  wrap.appendChild(cv)
  const n = document.createElement('div'); n.className = 'name'; n.textContent = name
  const s = document.createElement('div'); s.className = 'stat'; s.innerHTML = stat
  wrap.appendChild(n); wrap.appendChild(s)
  parent.appendChild(wrap)
  cells.push({ ctx: cv.getContext('2d'), draw })
}

// ---------- 公共基元 ----------
function ell(ctx, x, y, rx, ry, fill) {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  ctx.fillStyle = fill; ctx.fill()
}
function poly(ctx, pts, fill, stroke, lw) {
  ctx.beginPath()
  pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
  ctx.closePath()
  if (fill) { ctx.fillStyle = fill; ctx.fill() }
  if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke() }
}
function shadow(ctx, x, y, r, a) { ell(ctx, x, y, r, r * 0.26, 'rgba(0,0,0,' + (a || 0.22) + ')') }
function aura(ctx, x, y, r, t) {
  ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.4, 0, 0, Math.PI * 2)
  ctx.lineWidth = 3
  ctx.strokeStyle = 'rgba(226,186,92,' + (0.45 + 0.25 * Math.sin(t * 3)) + ')'
  ctx.stroke()
}
function crown(ctx, x, y, w, h, fill) {
  poly(ctx, [[x - w/2, y + h/2], [x - w/2, y - h*0.1], [x - w/4, y + h*0.15],
    [x, y - h/2], [x + w/4, y + h*0.15], [x + w/2, y - h*0.1], [x + w/2, y + h/2]],
    fill, 'rgba(0,0,0,0.4)', 1.5)
}
function seeded(seed) {
  let s = seed
  return () => (s = (s * 9301 + 49297) % 233280) / 233280
}
// 椭圆域内撒噪声点（脂肪颗粒/苔藓）
function noiseDots(ctx, cx, cy, rx, ry, n, seed, rgb, aMax, rMax) {
  const rnd = seeded(seed)
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd())
    const x = cx + Math.cos(a) * rx * d, y = cy + Math.sin(a) * ry * d
    ell(ctx, x, y, rMax * (0.4 + rnd() * 0.6), rMax * (0.4 + rnd() * 0.6),
        'rgba(' + rgb + ',' + (aMax * rnd()).toFixed(3) + ')')
  }
}

// ---------- 角色模型：参数化人体（fat 体脂 / muscle 肌肉 / sex 性别） ----------
// 性别二态只作用于比例与轮廓，不改肤色；sex 取自 members.gender，
// 体脂满意区间另按性别分档（男 15–20% / 女 22–27%，见 scoreBody 的 fatRange）。
function hero(ctx, cx, cy, H, t, o) {
  const fat = clamp01(o.fat), mus = clamp01(o.muscle)
  const F = o.sex === 'f'
  const breathe = Math.sin(t * 1.6) * 1.4
  // 训练痕迹清晰度（连续值 0-1）：肌肉↑清晰、体脂↑模糊——细微数值变化即有视觉差
  const def = clamp01((mus - 0.30) / 0.40) * clamp01((0.72 - fat) / 0.50)
  // 腹部饱满度（连续值 0-1）：0.30 起持续凸起，不再阈值开关
  const belly = clamp01((fat - 0.30) / 0.60)
  // 面部饱满度（连续值 0-1）：下颌/脸颊随体脂渐变
  const jaw = clamp01((fat - 0.28) / 0.72)
  shadow(ctx, cx, cy + H * 0.5, H * 0.30, 0.18)

  // ---- 行走步态（o.step 相位 0-1 循环 / o.moveAmp 步幅幅度 / o.face 朝向 ±1）----
  const walkOn = o.step != null && (o.moveAmp || 0) > 0.01
  const amp = clamp01(o.moveAmp || 0)
  const ph = (o.step || 0) * Math.PI * 2
  const groundY = cy + H * 0.5
  // 朝向翻转：武器与挥击随之镜像，动作逻辑不变
  ctx.save()
  if ((o.face || 1) < 0) { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0) }

  // 性别二态系数：女 = 窄肩 / 细腰 / 宽臀 / 细臂 / 修长腿 / 小头细颈
  const shK = F ? 0.87 : 1.00
  const waK = F ? 0.82 : 1.00
  const hipK = F ? 1.10 : 0.96
  const armK = F ? 0.86 : 1.00
  const legK = F ? 0.91 : 1.00
  const headK = F ? 0.93 : 1.00
  const neckK = F ? 0.78 : 1.00

  // 行走重心起伏：双腿张开（支撑面大）时重心最低，单腿支撑时最高
  if (walkOn) cy += (1 - Math.abs(Math.cos(ph))) * H * 0.020 * amp

  // 皮肤垂直渐变（写实体积）
  const skin = ctx.createLinearGradient(cx - H * 0.2, cy - H * 0.5, cx + H * 0.2, cy + H * 0.5)
  skin.addColorStop(0, '#E9C29B'); skin.addColorStop(0.55, '#D8A878'); skin.addColorStop(1, '#A8764E')

  // 围度映射：幅度做了放大调校——游戏内角色仅 ~80px，体脂/肌肉每 +0.04 也要肉眼可辨
  const shW = H * (0.135 + mus * 0.100 + fat * 0.024) * shK
  const waW = H * (0.082 + fat * 0.185 - mus * 0.024) * waK
  const haW = waW * (F ? 1.32 : 1.08)              // 臀宽 / 腰宽 = 腰臀比外化
  const shY = cy - H * 0.20 + breathe * 0.5
  const waistY = cy - H * (F ? 0.035 : 0.02)
  const hipY = cy + H * (F ? 0.10 : 0.12)          // 女性髋位更高 → 腿显长
  const footY = groundY
  const headR = H * 0.085 * headK
  const headY = cy - H * 0.385 + breathe * 0.3

  // 0. 长发后层（女）：披至肩胛，画在身体之前
  if (F) {
    ctx.beginPath()
    ctx.moveTo(cx - headR * 1.02, headY - headR * 0.15)
    ctx.quadraticCurveTo(cx - headR * 1.55, headY + H * 0.11, cx - headR * 1.18, shY + H * 0.15)
    ctx.quadraticCurveTo(cx, shY + H * 0.19, cx + headR * 1.18, shY + H * 0.15)
    ctx.quadraticCurveTo(cx + headR * 1.55, headY + H * 0.11, cx + headR * 1.02, headY - headR * 0.15)
    ctx.closePath()
    const hb = ctx.createLinearGradient(cx - headR, headY, cx + headR, shY + H * 0.18)
    hb.addColorStop(0, '#3B2B22'); hb.addColorStop(0.45, '#221913'); hb.addColorStop(1, '#402D22')
    ctx.fillStyle = hb; ctx.fill()
  }

  // 1. 腿（粗细 ← 下肢肌肉 + 体脂）；行走时两腿相位差半周摆动，摆动腿抬脚 + 鞋
  const legW = H * (0.040 + mus * 0.020 + fat * 0.032) * legK
  const legLen = footY - hipY
  for (const s of [-1, 1]) {
    const hx = cx + s * H * (0.055 + fat * 0.038) * (F ? 1.10 : 1.00)
    const wph = ph + (s > 0 ? 0 : Math.PI)
    const dx = walkOn ? Math.sin(wph) * legLen * 0.24 * amp : 0
    const lift = walkOn ? Math.max(0, Math.cos(wph)) * H * 0.045 * amp : 0
    const fx2 = hx + s * H * 0.02 + dx, fy2 = footY - lift
    poly(ctx, [
      [hx - legW, hipY], [hx + legW, hipY],
      [fx2 + legW * 0.7, fy2], [fx2 - legW * 0.7, fy2]
    ], skin)
    // 运动鞋（行走时随步幅前探）
    ell(ctx, fx2 + (walkOn ? Math.sign(dx || 1) * legW * 0.35 : s * H * 0.008),
        fy2 - legW * 0.18, legW * 1.2, legW * 0.52, '#2E3440')
    ell(ctx, fx2, fy2 - legW * 0.42, legW * 0.9, legW * 0.3, '#3C4552')
  }

  // 2. 躯干梯形：肩宽 ← mus，腰宽 ← fat，臀宽 ← 腰臀比
  const torso = ctx.createLinearGradient(cx - shW, 0, cx + shW, 0)
  torso.addColorStop(0, '#C08A5E'); torso.addColorStop(0.35, '#D8A878'); torso.addColorStop(1, '#9C6440')
  poly(ctx, [
    [cx - shW, shY], [cx + shW, shY],
    [cx + waW, waistY], [cx + haW, hipY], [cx - haW, hipY], [cx - waW, waistY]
  ], torso)

  // 3. 短裤（女：高腰短款，腰头上提至腰线）
  const topY = hipY - H * (F ? 0.085 : 0.05)
  poly(ctx, [
    [cx - haW * 0.97, topY], [cx + haW * 0.97, topY],
    [cx + haW * 0.99, hipY + H * (F ? 0.042 : 0.05)],
    [cx - haW * 0.99, hipY + H * (F ? 0.042 : 0.05)]
  ], '#3A4250', 'rgba(255,255,255,0.10)', 1)

  // 4. 性别化胸腹：女 = 胸部体块 + 运动抹胸；男 = 胸腹肌线
  const bx = shW * 0.40, by = shY + H * 0.085
  const br = shW * (0.33 + fat * 0.10)
  if (F) {
    for (const s of [-1, 1]) {
      const g = ctx.createRadialGradient(
        cx + s * bx - s * br * 0.28, by - br * 0.35, br * 0.08,
        cx + s * bx, by + br * 0.1, br)
      g.addColorStop(0, 'rgba(246,214,180,0.98)')
      g.addColorStop(0.68, 'rgba(212,162,122,0.55)')
      g.addColorStop(1, 'rgba(178,118,78,0)')
      ell(ctx, cx + s * bx, by, br, br * 0.95, g)
    }
    // 抹胸：底缘沿胸部下弧走，布面竖向渐变 + 上缘高光（肩带省略，避免小尺寸糊成一团）
    const braTop = shY + H * 0.030
    const braMid = shY + H * 0.120
    const braLow = by + br * 0.80
    ctx.beginPath()
    ctx.moveTo(cx - shW * 0.90, braTop)
    ctx.lineTo(cx + shW * 0.90, braTop)
    ctx.lineTo(cx + shW * 0.90, braMid)
    ctx.quadraticCurveTo(cx + bx, braLow, cx, braMid - H * 0.006)
    ctx.quadraticCurveTo(cx - bx, braLow, cx - shW * 0.90, braMid)
    ctx.closePath()
    const bg = ctx.createLinearGradient(0, braTop, 0, braLow)
    bg.addColorStop(0, '#4E5D75'); bg.addColorStop(0.45, '#38445A'); bg.addColorStop(1, '#222B3A')
    ctx.fillStyle = bg; ctx.fill()
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.20)'
    ctx.beginPath()
    ctx.moveTo(cx - shW * 0.86, braTop + 1.2); ctx.lineTo(cx + shW * 0.86, braTop + 1.2)
    ctx.stroke()
    // 抹胸下缘暗缝（体积收束）
    ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(0,0,0,0.35)'
    ctx.beginPath()
    ctx.moveTo(cx - shW * 0.88, braMid)
    ctx.quadraticCurveTo(cx - bx, braLow, cx, braMid - H * 0.006)
    ctx.quadraticCurveTo(cx + bx, braLow, cx + shW * 0.88, braMid)
    ctx.stroke()
    // 训练痕迹：腹线清晰度连续渐变（def 由肌肉与体脂共同决定）
    if (def > 0.06) {
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(130,82,50,' + (0.45 * def).toFixed(3) + ')'
      for (let i = 0; i < 2; i++) {
        const ay = braMid + H * 0.055 + i * H * 0.048
        ctx.beginPath(); ctx.moveTo(cx - waW * 0.5, ay); ctx.lineTo(cx + waW * 0.5, ay); ctx.stroke()
      }
      ctx.beginPath(); ctx.moveTo(cx, braMid + H * 0.03); ctx.lineTo(cx, waistY); ctx.stroke()
    }
  } else if (def > 0.06) {
    // 胸腹线条清晰度随 def 连续渐变：肌肉微涨/体脂微降都能看出线条变深
    ctx.lineWidth = 0.8 + def * 0.6
    ctx.strokeStyle = 'rgba(120,72,44,' + (0.18 + 0.42 * def).toFixed(3) + ')'
    const pecY = shY + H * 0.075
    ctx.beginPath(); ctx.arc(cx - bx, pecY, shW * 0.36, 0.15, Math.PI - 0.15); ctx.stroke()
    ctx.beginPath(); ctx.arc(cx + bx, pecY, shW * 0.36, 0.15, Math.PI - 0.15); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(cx, pecY + shW * 0.3); ctx.lineTo(cx, waistY); ctx.stroke()
    for (let i = 1; i <= 2; i++) {
      const ay = waistY - H * 0.06 * i
      ctx.beginPath(); ctx.moveTo(cx - waW * 0.6, ay); ctx.lineTo(cx + waW * 0.6, ay); ctx.stroke()
    }
    if (def > 0.62) {   // 高清晰度：第三行腹肌 + 侧腹斜线（男低体脂高肌肉专属细节）
      const ay3 = waistY - H * 0.06 * 3
      ctx.beginPath(); ctx.moveTo(cx - waW * 0.6, ay3); ctx.lineTo(cx + waW * 0.6, ay3); ctx.stroke()
      ctx.strokeStyle = 'rgba(120,72,44,' + (0.30 * def).toFixed(3) + ')'
      for (const s of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(cx + s * waW * 0.55, waistY - H * 0.04)
        ctx.lineTo(cx + s * haW * 0.9, hipY - H * 0.02)
        ctx.stroke()
      }
    }
  }
  // 腹部饱满度（连续）：体脂 0.30 起渐进凸起，每 +0.05 体脂都肉眼可见地多一圈
  if (belly > 0.02) {
    ell(ctx, cx, waistY + H * 0.06,
        waW * (0.94 + belly * 0.26), H * (F ? 0.062 : 0.075) * (0.45 + belly * 0.90),
        'rgba(216,168,120,' + (0.22 + 0.62 * belly).toFixed(3) + ')')
    if (belly > 0.42) {   // 凸起明显后叠腹部褶弧（幅度与透明度随体脂继续加深）
      ctx.lineWidth = 1.4
      ctx.strokeStyle = 'rgba(130,80,48,' + ((belly - 0.42) / 0.58 * 0.55).toFixed(3) + ')'
      ctx.beginPath(); ctx.arc(cx, waistY + H * 0.02, waW * (0.75 + belly * 0.18), 0.3, Math.PI - 0.3); ctx.stroke()
    }
  }

  // 5. 手臂（三角肌 ← 上肢肌肉）；o.atk / o.atkAng 时持械臂摆动（攻击动作三阶段）
  const armW = H * (0.028 + mus * 0.026 + fat * 0.018) * armK
  const armEndY = hipY + H * 0.02
  // 摆动角 swA：0 = 臂垂下，+2.9 = 举过头顶（经右侧），正号方向 = 角色右手侧
  // 前摇(0–0.35) 举械 → 斩击(0.35–0.62) 快劈 → 收招(0.62–1) 回位
  let swA = null, swinging = false
  if (o.atkAng != null) { swA = o.atkAng; swinging = true }
  else if (o.atk != null) {
    const p = Math.max(0, Math.min(1, o.atk))
    if (p < 0.35) { const q = p / 0.35; swA = 0.25 + 2.65 * (1 - (1 - q) * (1 - q)) }
    else if (p < 0.62) { const q = (p - 0.35) / 0.27; swA = 2.9 - 2.2 * q * q }
    else { const q = (p - 0.62) / 0.38; swA = 0.7 - 0.45 * q * (2 - q) }
    swinging = true
  }
  const sAtk = o.armSide || 1
  const mainKind = o.weapon || ''
  const offKind = o.offWeapon || ''                 // 1.7.0 双持：副手画在左手
  const lenOf = s => s === 1 ? (o.weaponLen || 0.55) : (o.offWeaponLen || 0.46)
  for (const s of [-1, 1]) {
    const ax = cx + s * (shW + armW * 0.6)
    const sy = shY + H * 0.02
    if (swinging && s === sAtk) {
      // 持械臂：肩为枢轴的两段摆动臂（上臂深色 + 前臂亮色 = 体积）
      const L = H * 0.30
      const hx2 = ax + Math.sin(swA) * L * 0.92
      const hy2 = sy + Math.cos(swA) * L * 0.92
      const ex = (ax + hx2) / 2 + armW * 0.4, ey = (sy + hy2) / 2
      ctx.lineCap = 'round'
      ctx.lineWidth = armW * 2.1; ctx.strokeStyle = '#C08A5E'
      ctx.beginPath(); ctx.moveTo(ax, sy); ctx.lineTo(ex, ey); ctx.stroke()
      ctx.lineWidth = armW * 1.8; ctx.strokeStyle = '#D8A878'
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(hx2, hy2); ctx.stroke()
      ell(ctx, hx2, hy2, armW * 1.05, armW * 1.05, '#D8A878')   // 拳
      // 斩击相位：挥击轨迹残影（从举械角扫到当前角，随相位淡出）
      if (o.atkAng == null && o.atk > 0.36 && o.atk < 0.78) {
        ctx.lineWidth = armW * 1.7
        ctx.strokeStyle = 'rgba(255,248,230,' + (0.30 * (1 - (o.atk - 0.36) / 0.42)) + ')'
        ctx.beginPath()
        ctx.arc(ax, sy, L * 1.05, Math.PI / 2 - 2.9, Math.PI / 2 - swA, false)
        ctx.stroke()
      }
      const sk = s === -1 ? (offKind || mainKind) : mainKind
      if (sk) weapon(ctx, hx2, hy2, H * lenOf(s), swA, sk, t, o)
    } else if (!swinging && ((s === 1 && mainKind) || (s === -1 && offKind))) {
      // 待机持械：主手在右、副手在左，两把武器都随呼吸轻晃
      const kind = s === 1 ? mainKind : offKind
      const hx = ax + s * (H * 0.045 + armW * 0.6), hy = armEndY
      const wAng = (s === 1 ? 0.25 : -0.25) + Math.sin(t * 1.6 + (s === 1 ? 0 : 1)) * 0.05
      ell(ctx, ax, sy, armW * (1 + mus * 0.5), armW * (1 + mus * 0.5), skin)
      poly(ctx, [
        [ax - armW, sy + H * 0.01], [ax + armW, sy + H * 0.01],
        [hx, armEndY], [ax + s * (H * 0.045 - armW * 0.6), armEndY]
      ], skin)
      ell(ctx, hx, hy, armW, armW, '#D8A878')
      weapon(ctx, hx, hy, H * lenOf(s), wAng, kind, t, o)
    } else {
      ell(ctx, ax, sy, armW * (1 + mus * 0.5), armW * (1 + mus * 0.5), skin)
      // 行走摆臂：与同侧腿相位相反（自然交叉步态）
      const wph2 = ph + (s > 0 ? Math.PI : 0)
      const asx = walkOn ? Math.sin(wph2) * H * 0.055 * amp : 0
      const hx = ax + s * H * 0.045 + armW * 0.6 + asx
      const hy = armEndY - Math.abs(asx) * 0.5
      poly(ctx, [
        [ax - armW, shY + H * 0.03], [ax + armW, shY + H * 0.03],
        [hx, hy], [ax + s * H * 0.045 - armW * 0.6 + asx, hy]
      ], skin)
      // 挥击中的另一只手：双持时仍握着另一把武器
      const otherKind = swinging ? (s === 1 ? mainKind : offKind) : ''
      if (otherKind) weapon(ctx, hx, hy, H * lenOf(s), Math.atan2(hx - ax, Math.max(1, hy - sy)), otherKind, t, o)
    }
  }

  // 6. 颈 + 头
  const neckW = H * 0.028 * neckK
  ctx.fillStyle = skin
  ctx.fillRect(cx - neckW, headY, neckW * 2, shY - headY + 2)
  ell(ctx, cx, headY, headR * 0.92, headR, skin)
  // 面部饱满度：体脂细微变化在下颌/脸颊即可感知（脸变圆、下颌线变软）
  if (jaw > 0.03) {
    ctx.globalAlpha = 0.30 + jaw * 0.45
    ell(ctx, cx, headY + headR * 0.38, headR * (0.66 + jaw * 0.20), headR * (0.30 + jaw * 0.16), skin)
    ctx.globalAlpha = 1
  }
  if (!F) {
    // 男性喉结（小结节，一眼分辨性别）
    poly(ctx, [
      [cx - headR * 0.13, headY + headR * 0.62],
      [cx + headR * 0.13, headY + headR * 0.62],
      [cx, headY + headR * 0.94]
    ], 'rgba(196,146,104,0.9)')
  }
  // 7. 发型（女：发帽 + 两侧垂落发绺；男：短发平推）
  if (F) {
    ctx.beginPath()
    ctx.arc(cx, headY - headR * 0.06, headR * 1.04, Math.PI * 1.0, Math.PI * 2.0)
    ctx.lineTo(cx + headR * 1.04, headY + headR * 0.22)
    ctx.quadraticCurveTo(cx, headY + headR * 0.06, cx - headR * 1.04, headY + headR * 0.22)
    ctx.closePath()
    const hf = ctx.createLinearGradient(0, headY - headR, 0, headY + headR * 0.3)
    hf.addColorStop(0, '#4E382B'); hf.addColorStop(0.6, '#33241B'); hf.addColorStop(1, '#241A14')
    ctx.fillStyle = hf; ctx.fill()
    for (const s of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(cx + s * headR * 0.96, headY - headR * 0.45)
      ctx.quadraticCurveTo(cx + s * headR * 1.38, headY + H * 0.06, cx + s * headR * 1.02, shY + H * 0.045)
      ctx.quadraticCurveTo(cx + s * headR * 0.80, headY + H * 0.05, cx + s * headR * 0.84, headY - headR * 0.35)
      ctx.closePath()
      ctx.fillStyle = 'rgba(46,32,24,0.96)'; ctx.fill()
    }
    // 发梢高光
    ctx.lineWidth = 1.1; ctx.strokeStyle = 'rgba(150,116,88,0.5)'
    ctx.beginPath()
    ctx.arc(cx, headY - headR * 0.10, headR * 0.94, Math.PI * 1.12, Math.PI * 1.42)
    ctx.stroke()
  } else {
    ctx.beginPath()
    ctx.arc(cx, headY - headR * 0.15, headR * 0.92, Math.PI * 1.05, Math.PI * 1.95)
    ctx.fillStyle = '#2E2620'; ctx.fill()
  }
  // 8. 左缘冷色 rim light（沿肩-腰-臀剪影走，男女同规则）
  ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(255,244,230,0.35)'
  ctx.beginPath()
  ctx.moveTo(cx - shW, shY + 2); ctx.lineTo(cx - waW, waistY); ctx.lineTo(cx - haW, hipY)
  ctx.stroke()
  ctx.restore()   // 结束朝向翻转
}

// ---------- 怪物 1：脂肪团（写实：皮下褶皱 + 脂肪颗粒） ----------
function fatBlob(ctx, cx, cy, size, t, o) {
  const S = size, sq = 1 + 0.035 * Math.sin(t * 1.5)
  shadow(ctx, cx, cy + S * 0.46, S * 0.44)
  const g = ctx.createRadialGradient(cx - S * 0.18, cy - S * 0.22, S * 0.06, cx, cy + S * 0.05, S * 0.62)
  g.addColorStop(0, '#F0C39A'); g.addColorStop(0.45, '#D89468'); g.addColorStop(0.8, '#A86440'); g.addColorStop(1, '#6E3A24')
  ell(ctx, cx, cy, S * 0.44 * sq, S * 0.38 / sq, g)
  ell(ctx, cx - S * 0.30, cy + S * 0.14, S * 0.19 * sq, S * 0.15 / sq, g)
  ell(ctx, cx + S * 0.32, cy + S * 0.12, S * 0.21 * sq, S * 0.16 / sq, g)
  // 皮下褶皱
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(110,58,36,0.55)'
  ctx.beginPath(); ctx.arc(cx + S * 0.05, cy + S * 0.10, S * 0.30, 0.4, Math.PI - 0.5); ctx.stroke()
  ctx.beginPath(); ctx.arc(cx - S * 0.22, cy - S * 0.02, S * 0.24, 0.5, Math.PI - 0.6); ctx.stroke()
  noiseDots(ctx, cx, cy, S * 0.38, S * 0.30, 42, 11, '150,90,56', 0.35, S * 0.012)
  ell(ctx, cx - S * 0.16, cy - S * 0.20, S * 0.13, S * 0.07, 'rgba(255,236,220,0.45)')
  // 深陷小眼 + 裂口（非卡通笑脸）
  ell(ctx, cx - S * 0.09, cy - S * 0.06, S * 0.022, S * 0.03, '#2E1A10')
  ell(ctx, cx + S * 0.09, cy - S * 0.06, S * 0.022, S * 0.03, '#2E1A10')
  ctx.lineWidth = 2; ctx.strokeStyle = '#4A2818'
  ctx.beginPath(); ctx.moveTo(cx - S * 0.06, cy + S * 0.10); ctx.lineTo(cx + S * 0.05, cy + S * 0.13); ctx.stroke()
  if (o.crown) crown(ctx, cx, cy - S * 0.46, S * 0.32, S * 0.15, '#E2BA5C')
}

// ---------- 怪物 2：惰性灵（写实：兜帽残破布形体） ----------
function slothWisp(ctx, cx, cy, size, t, o) {
  const S = size, fy = cy + S * 0.06 * Math.sin(t * 1.0)
  const fog = ctx.createRadialGradient(cx, fy, S * 0.05, cx, fy, S * 0.52)
  fog.addColorStop(0, 'rgba(90,84,120,0.55)'); fog.addColorStop(1, 'rgba(70,66,100,0)')
  ell(ctx, cx, fy, S * 0.5, S * 0.48, fog)
  // 兜帽斗篷：钟形 + 残破锯齿下摆
  const cloak = ctx.createLinearGradient(0, fy - S * 0.4, 0, fy + S * 0.42)
  cloak.addColorStop(0, '#5E5878'); cloak.addColorStop(0.6, '#443E5E'); cloak.addColorStop(1, '#2E2A44')
  const hem = []
  for (let i = 0; i <= 8; i++) {
    const px = cx - S * 0.36 + (i / 8) * S * 0.72
    hem.push([px, fy + S * (0.34 + (i % 2 ? 0.10 : 0.02) + Math.sin(t + i) * 0.012)])
  }
  poly(ctx, [[cx - S * 0.30, fy - S * 0.10], [cx - S * 0.20, fy - S * 0.36],
    [cx + S * 0.20, fy - S * 0.36], [cx + S * 0.30, fy - S * 0.10], ...hem], cloak)
  // 兜帽空洞 + 幽灵冷光眼
  ell(ctx, cx, fy - S * 0.16, S * 0.16, S * 0.19, '#161326')
  ell(ctx, cx - S * 0.065, fy - S * 0.16, S * 0.022, S * 0.034, 'rgba(190,200,255,0.9)')
  ell(ctx, cx + S * 0.065, fy - S * 0.16, S * 0.022, S * 0.034, 'rgba(190,200,255,0.9)')
  // 残魂尾迹
  for (let i = 0; i < 3; i++) {
    const p = ((t * 0.3 + i * 0.33) % 1)
    ell(ctx, cx - S * (0.16 + p * 0.32), fy + S * (0.05 + p * 0.2),
        S * 0.08 * (1 - p), S * 0.08 * (1 - p), 'rgba(110,104,150,' + (0.4 * (1 - p)) + ')')
  }
  if (o.crown) crown(ctx, cx, fy - S * 0.44, S * 0.3, S * 0.14, '#E2BA5C')
}

// ---------- 怪物 3：皮质醇兽（写实：肌肉块体积 + 獠爪） ----------
function cortisolBeast(ctx, cx, cy, size, t, o) {
  const S = size, rage = o.rage
  const jit = rage ? Math.sin(t * 42) * S * 0.012 : 0
  shadow(ctx, cx, cy + S * 0.46, S * 0.4)
  const skin = ctx.createLinearGradient(0, cy - S * 0.4, 0, cy + S * 0.4)
  skin.addColorStop(0, rage ? '#D4503A' : '#7E3A34'); skin.addColorStop(1, rage ? '#6E1E14' : '#3A1814')
  // 躯干宽肩收腰
  poly(ctx, [
    [cx - S * 0.34 + jit, cy - S * 0.22], [cx + S * 0.34 + jit, cy - S * 0.22],
    [cx + S * 0.24 + jit, cy + S * 0.30], [cx - S * 0.24 + jit, cy + S * 0.30]
  ], skin)
  // 胸大肌两块 + 中缝
  ell(ctx, cx - S * 0.14 + jit, cy - S * 0.04, S * 0.13, S * 0.10, 'rgba(255,200,180,' + (rage ? 0.30 : 0.14) + ')')
  ell(ctx, cx + S * 0.14 + jit, cy - S * 0.04, S * 0.13, S * 0.10, 'rgba(255,200,180,' + (rage ? 0.30 : 0.14) + ')')
  ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(30,8,6,0.6)'
  ctx.beginPath(); ctx.moveTo(cx + jit, cy - S * 0.14); ctx.lineTo(cx + jit, cy + S * 0.22); ctx.stroke()
  // 双臂（三角肌球 + 前臂 + 三趾爪）
  for (const s of [-1, 1]) {
    const ax = cx + s * S * 0.40 + jit
    ell(ctx, ax, cy - S * 0.16, S * 0.10, S * 0.09, skin)
    poly(ctx, [[ax - S * 0.07, cy - S * 0.10], [ax + S * 0.07, cy - S * 0.10],
      [ax + s * S * 0.03, cy + S * 0.24], [ax + s * S * 0.03 - S * 0.07, cy + S * 0.24]], skin)
    for (let f = -1; f <= 1; f++) {
      poly(ctx, [[ax + s * S * 0.03 + f * S * 0.03, cy + S * 0.24],
        [ax + s * S * 0.03 + f * S * 0.03 + S * 0.02, cy + S * 0.24],
        [ax + s * S * 0.03 + f * S * 0.034, cy + S * 0.33]], '#E8E0D0')
    }
  }
  // 头：眉嵴 + 裂口獠牙
  const hy = cy - S * 0.30
  poly(ctx, [[cx - S * 0.14 + jit, hy - S * 0.10], [cx + S * 0.14 + jit, hy - S * 0.10],
    [cx + S * 0.10 + jit, hy + S * 0.10], [cx - S * 0.10 + jit, hy + S * 0.10]], skin)
  ctx.lineWidth = 2.4; ctx.strokeStyle = rage ? '#FFD9C2' : '#1E0806'
  ctx.beginPath()
  ctx.moveTo(cx - S * 0.10 + jit, hy - S * 0.01); ctx.lineTo(cx - S * 0.02 + jit, hy + S * 0.02)
  ctx.moveTo(cx + S * 0.10 + jit, hy - S * 0.01); ctx.lineTo(cx + S * 0.02 + jit, hy + S * 0.02); ctx.stroke()
  poly(ctx, [[cx - S * 0.07 + jit, hy + S * 0.10], [cx - S * 0.04 + jit, hy + S * 0.10], [cx - S * 0.055 + jit, hy + S * 0.18]], '#E8E0D0')
  poly(ctx, [[cx + S * 0.07 + jit, hy + S * 0.10], [cx + S * 0.04 + jit, hy + S * 0.10], [cx + S * 0.055 + jit, hy + S * 0.18]], '#E8E0D0')
  // 狂暴：红雾 + 金色兽瞳
  if (rage) {
    const rg = ctx.createRadialGradient(cx, hy, S * 0.02, cx, hy, S * 0.3)
    rg.addColorStop(0, 'rgba(255,80,50,0.25)'); rg.addColorStop(1, 'rgba(255,80,50,0)')
    ell(ctx, cx, hy, S * 0.3, S * 0.3, rg)
    ell(ctx, cx - S * 0.06 + jit, hy, S * 0.018, S * 0.018, '#FFD050')
    ell(ctx, cx + S * 0.06 + jit, hy, S * 0.018, S * 0.018, '#FFD050')
  }
  if (o.crown) crown(ctx, cx, hy - S * 0.16, S * 0.28, S * 0.13, '#E2BA5C')
}

// ---------- 怪物 4：平台期石像（写实：分面假光照 + 裂纹双线） ----------
function plateauGolem(ctx, cx, cy, size, t, o) {
  const S = size
  shadow(ctx, cx, cy + S * 0.48, S * 0.46)
  // 每面独立明度 = 伪光照
  const F = (pts, lum) => poly(ctx, pts, 'hsl(215,7%,' + lum + '%)', 'rgba(18,22,28,0.55)', 1.4)
  F([[cx - S*0.14, cy - S*0.44], [cx + S*0.10, cy - S*0.44], [cx + S*0.16, cy - S*0.30], [cx - S*0.10, cy - S*0.28]], 34)
  F([[cx - S*0.22, cy - S*0.30], [cx + S*0.16, cy - S*0.30], [cx + S*0.30, cy - S*0.02], [cx - S*0.34, cy]], 40)
  F([[cx + S*0.16, cy - S*0.30], [cx + S*0.30, cy - S*0.30], [cx + S*0.42, cy - S*0.02], [cx + S*0.30, cy - S*0.02]], 26)
  F([[cx - S*0.34, cy], [cx + S*0.30, cy - S*0.02], [cx + S*0.36, cy + S*0.24], [cx - S*0.42, cy + S*0.26]], 33)
  F([[cx - S*0.40, cy - S*0.24], [cx - S*0.24, cy - S*0.20], [cx - S*0.30, cy + S*0.14], [cx - S*0.46, cy + S*0.10]], 30)
  F([[cx - S*0.44, cy + S*0.26], [cx + S*0.38, cy + S*0.24], [cx + S*0.46, cy + S*0.46], [cx - S*0.50, cy + S*0.46]], 22)
  // 裂纹：暗缝 + 亮缘双线
  const rnd = seeded(13)
  for (let c = 0; c < 3; c++) {
    let px = cx + (rnd() - 0.5) * S * 0.4, py = cy - S * 0.36 + c * S * 0.26
    ctx.lineWidth = 2.2; ctx.strokeStyle = 'rgba(12,16,22,0.7)'
    ctx.beginPath(); ctx.moveTo(px, py)
    const pts = [[px, py]]
    for (let k = 0; k < 3; k++) { px += (rnd() - 0.5) * S * 0.18; py += S * 0.08; ctx.lineTo(px, py); pts.push([px, py]) }
    ctx.stroke()
    ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgba(200,210,220,0.35)'
    ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x + 1.5, y) : ctx.moveTo(x + 1.5, y)); ctx.stroke()
  }
  // 苔藓噪声簇
  noiseDots(ctx, cx - S * 0.24, cy + S * 0.24, S * 0.16, S * 0.06, 26, 5, '110,150,86', 0.5, S * 0.014)
  noiseDots(ctx, cx + S * 0.20, cy + S * 0.40, S * 0.14, S * 0.05, 18, 9, '110,150,86', 0.45, S * 0.012)
  // 凿槽石眼（凹槽 + 金光）
  ell(ctx, cx - S * 0.07, cy - S * 0.36, S * 0.024, S * 0.024, '#0E1218')
  ell(ctx, cx + S * 0.03, cy - S * 0.36, S * 0.024, S * 0.024, '#0E1218')
  ell(ctx, cx - S * 0.07, cy - S * 0.36, S * 0.012, S * 0.012, '#E8C060')
  ell(ctx, cx + S * 0.03, cy - S * 0.36, S * 0.012, S * 0.012, '#E8C060')
  if (o.crown) crown(ctx, cx, cy - S * 0.56, S * 0.32, S * 0.14, '#E2BA5C')
}

// ---------- 怪物 5：伤病妖（写实：囊体脉络 + 脓疱 + 骨刺） ----------
function ailmentSprite(ctx, cx, cy, size, t, o) {
  const S = size
  const pulse = 1 + 0.05 * Math.sin(t * 2.2)
  const fy = cy - S * 0.05
  shadow(ctx, cx, cy + S * 0.46, S * 0.3)
  if (o.puddle) {
    ell(ctx, cx, cy + S * 0.44, S * 0.42, S * 0.09, 'rgba(120,170,80,0.30)')
    noiseDots(ctx, cx, cy + S * 0.44, S * 0.36, S * 0.06, 20, 3, '90,140,60', 0.5, S * 0.012)
  }
  // 囊体：半透明膜 + 内核渐变
  const g = ctx.createRadialGradient(cx - S * 0.06, fy - S * 0.06, S * 0.04, cx, fy, S * 0.24 * pulse)
  g.addColorStop(0, 'rgba(190,220,120,0.95)'); g.addColorStop(0.5, 'rgba(120,160,70,0.9)')
  g.addColorStop(0.85, 'rgba(70,100,44,0.92)'); g.addColorStop(1, 'rgba(50,74,32,0.85)')
  ell(ctx, cx, fy, S * 0.24 * pulse, S * 0.22 * pulse, g)
  ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(230,245,200,0.5)'
  ctx.beginPath(); ctx.ellipse(cx, fy, S * 0.24 * pulse, S * 0.22 * pulse, 0, Math.PI * 1.15, Math.PI * 1.75); ctx.stroke()
  // 表面脉络（分叉细线）
  const rnd = seeded(21)
  ctx.lineWidth = 1.1; ctx.strokeStyle = 'rgba(60,90,36,0.55)'
  for (let v = 0; v < 4; v++) {
    let px = cx + (rnd() - 0.5) * S * 0.2, py = fy + (rnd() - 0.5) * S * 0.2
    let a = rnd() * Math.PI * 2
    ctx.beginPath(); ctx.moveTo(px, py)
    for (let k = 0; k < 3; k++) {
      a += (rnd() - 0.5) * 1.2
      px += Math.cos(a) * S * 0.05; py += Math.sin(a) * S * 0.05
      ctx.lineTo(px, py)
    }
    ctx.stroke()
  }
  // 骨刺
  for (const [dx, dy, ang] of [[-0.20, -0.12, -2.4], [0.18, -0.16, -0.7], [0.02, -0.26, -1.57]]) {
    const bx = cx + dx * S, by = fy + dy * S
    poly(ctx, [[bx - S * 0.025, by], [bx + S * 0.025, by],
      [bx + Math.cos(ang) * S * 0.09, by + Math.sin(ang) * S * 0.09]], '#D8D4C4', 'rgba(60,60,50,0.5)', 1)
  }
  // 脓疱 + 破溃滴落
  ell(ctx, cx - S * 0.08, fy + S * 0.05, S * 0.05, S * 0.045, 'rgba(220,235,160,0.85)')
  ell(ctx, cx - S * 0.09, fy + S * 0.038, S * 0.016, S * 0.012, 'rgba(255,255,240,0.8)')
  ell(ctx, cx + S * 0.09, fy - S * 0.04, S * 0.04, S * 0.036, 'rgba(190,210,130,0.85)')
  for (let i = 0; i < 3; i++) {
    const p = ((t * 0.45 + i * 0.33) % 1)
    ell(ctx, cx + (i - 1) * S * 0.12, fy + S * 0.20 + p * S * 0.26,
        S * 0.032 * (1 - p * 0.4), S * 0.042 * (1 - p * 0.4), 'rgba(150,190,90,' + (0.85 - p * 0.6) + ')')
  }
  if (o.crown) crown(ctx, cx, fy - S * 0.38, S * 0.26, S * 0.12, '#E2BA5C')
}

// ---------- 怪物 6：乳酸蛛（DOMS 延迟性酸痛：八足节肢 + 关节亮结） ----------
// 语义：训练后 24–72h 的酸痛——腿越多越缠人，打到它=熬过恢复期
function lactateSpider(ctx, cx, cy, S, t, o) {
  const fy = cy + S * 0.05
  shadow(ctx, cx, cy + S * 0.44, S * 0.36)
  const ph = t * 1.4
  // 八足：股节 + 胫节两段折线，关节处琥珀亮结（炎症点）
  ctx.lineCap = 'round'
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const a = 0.55 - i * 0.36 + Math.sin(ph + i * 0.8) * 0.045
      const ox = cx + s * S * 0.11, oy = fy - S * 0.03 + i * S * 0.030
      const kx = ox + s * Math.cos(a) * S * 0.25, ky = oy - Math.sin(a) * S * 0.20
      const ex = kx + s * Math.cos(a) * S * 0.14, ey = ky + S * 0.30
      ctx.lineWidth = S * 0.030; ctx.strokeStyle = '#3A2E28'
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(kx, ky); ctx.stroke()
      ctx.lineWidth = S * 0.017; ctx.strokeStyle = '#523E32'
      ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(ex, ey); ctx.stroke()
      ell(ctx, kx, ky, S * 0.025, S * 0.025, 'rgba(214,142,54,0.9)')
      ell(ctx, kx - S * 0.006, ky - S * 0.006, S * 0.010, S * 0.010, 'rgba(255,222,160,0.85)')
    }
  }
  // 腹部椭球 + 背甲条纹
  const g = ctx.createRadialGradient(cx - S * 0.10, fy - S * 0.13, S * 0.03, cx, fy, S * 0.33)
  g.addColorStop(0, '#7A5C48'); g.addColorStop(0.5, '#4E382C'); g.addColorStop(1, '#241A16')
  ell(ctx, cx, fy, S * 0.29, S * 0.235, g)
  ctx.lineWidth = S * 0.014; ctx.strokeStyle = 'rgba(28,18,14,0.6)'
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.ellipse(cx, fy - S * 0.04, S * (0.17 - i * 0.045), S * (0.12 - i * 0.03), 0, Math.PI * 1.1, Math.PI * 1.9)
    ctx.stroke()
  }
  // 头胸部 + 四只小眼（深陷，非卡通）
  ell(ctx, cx, fy - S * 0.175, S * 0.105, S * 0.085, '#5C4436')
  for (const [dx, dy] of [[-0.045, -0.005], [0.045, -0.005], [-0.022, -0.045], [0.022, -0.045]]) {
    ell(ctx, cx + dx * S, fy - S * 0.14 + dy * S, S * 0.017, S * 0.014, '#120C0A')
  }
  // 上缘高光
  ctx.lineWidth = S * 0.012; ctx.strokeStyle = 'rgba(255,232,200,0.35)'
  ctx.beginPath(); ctx.ellipse(cx, fy, S * 0.26, S * 0.20, 0, Math.PI * 1.12, Math.PI * 1.62); ctx.stroke()
  if (o.crown) crown(ctx, cx, fy - S * 0.40, S * 0.26, S * 0.12, '#E2BA5C')
}

// ---------- 怪物 7：糖化黏体（高糖饮食 / AGEs：焦糖半透明不定形 + 气泡） ----------
function glycationSlime(ctx, cx, cy, S, t, o) {
  const sq = 1 + 0.055 * Math.sin(t * 1.2)
  const fy = cy + S * 0.10
  shadow(ctx, cx, cy + S * 0.46, S * 0.38)
  // 底部积液（黏着在地面）
  ell(ctx, cx, cy + S * 0.42, S * 0.40, S * 0.075, 'rgba(150,86,26,0.32)')
  // 主体：上窄下宽的滴落块
  ctx.beginPath()
  ctx.moveTo(cx - S * 0.10, fy - S * 0.36 * sq)
  ctx.quadraticCurveTo(cx - S * 0.34, fy - S * 0.10, cx - S * 0.38, fy + S * 0.16)
  ctx.quadraticCurveTo(cx - S * 0.30, fy + S * 0.34, cx, fy + S * 0.34)
  ctx.quadraticCurveTo(cx + S * 0.30, fy + S * 0.34, cx + S * 0.38, fy + S * 0.16)
  ctx.quadraticCurveTo(cx + S * 0.34, fy - S * 0.10, cx + S * 0.10, fy - S * 0.36 * sq)
  ctx.closePath()
  const g = ctx.createRadialGradient(cx - S * 0.08, fy - S * 0.18, S * 0.04, cx, fy, S * 0.42)
  g.addColorStop(0, 'rgba(246,196,110,0.96)')
  g.addColorStop(0.42, 'rgba(206,132,44,0.94)')
  g.addColorStop(0.78, 'rgba(146,74,20,0.94)')
  g.addColorStop(1, 'rgba(94,44,12,0.92)')
  ctx.fillStyle = g; ctx.fill()
  ctx.lineWidth = S * 0.010; ctx.strokeStyle = 'rgba(255,226,168,0.45)'; ctx.stroke()
  // 内嵌气泡（糖化终产物）
  const rnd = seeded(37)
  for (let i = 0; i < 11; i++) {
    const bx = cx + (rnd() - 0.5) * S * 0.56, by = fy + (rnd() - 0.5) * S * 0.52
    const br = S * (0.012 + rnd() * 0.026)
    ell(ctx, bx, by, br, br, 'rgba(255,226,170,0.30)')
    ctx.beginPath(); ctx.arc(bx, by, br, Math.PI * 1.1, Math.PI * 1.7)
    ctx.lineWidth = Math.max(0.6, S * 0.007); ctx.strokeStyle = 'rgba(255,240,200,0.55)'; ctx.stroke()
  }
  // 顶部拉丝（黏稠度）
  for (let i = 0; i < 3; i++) {
    const p = (t * 0.35 + i * 0.33) % 1
    ctx.lineWidth = Math.max(1, S * 0.014 * (1 - p * 0.6))
    ctx.strokeStyle = 'rgba(226,164,78,' + (0.6 - p * 0.5) + ')'
    const sx = cx + (i - 1) * S * 0.16
    ctx.beginPath(); ctx.moveTo(sx, fy - S * 0.30 * sq)
    ctx.quadraticCurveTo(sx + S * 0.05, fy - S * 0.30 * sq - p * S * 0.18, sx + S * 0.02, fy - S * 0.30 * sq - p * S * 0.26)
    ctx.stroke()
  }
  // 下垂滴落
  for (let i = 0; i < 2; i++) {
    const p = (t * 0.5 + i * 0.5) % 1
    ell(ctx, cx + (i ? 1 : -1) * S * 0.26, fy + S * 0.30 + p * S * 0.14,
        S * 0.022 * (1 - p * 0.35), S * 0.030 * (1 + p * 0.5), 'rgba(206,132,44,0.85)')
  }
  // 深色空腔眼（糖化后的混沌）
  ell(ctx, cx - S * 0.085, fy - S * 0.06, S * 0.028, S * 0.034, 'rgba(46,22,6,0.85)')
  ell(ctx, cx + S * 0.085, fy - S * 0.06, S * 0.028, S * 0.034, 'rgba(46,22,6,0.85)')
  if (o.crown) crown(ctx, cx, fy - S * 0.46, S * 0.26, S * 0.12, '#E2BA5C')
}

// ---------- 怪物 8：脱水幽灵（水分率偏低：瘦长裂体 + 蒸发沙尘） ----------
function dehydraWraith(ctx, cx, cy, S, t, o) {
  const fy = cy + S * 0.30
  const sway = Math.sin(t * 0.9) * 0.02
  shadow(ctx, cx, cy + S * 0.46, S * 0.24, 0.16)
  // 主体：极瘦长的人形轮廓，下摆撕裂成条
  const topY = cy - S * 0.34
  const g = ctx.createLinearGradient(cx - S * 0.16, topY, cx + S * 0.16, fy)
  g.addColorStop(0, '#C9B79A'); g.addColorStop(0.45, '#9A8468'); g.addColorStop(1, '#4E4032')
  ctx.beginPath()
  ctx.moveTo(cx - S * 0.115, topY)
  ctx.quadraticCurveTo(cx - S * (0.20 + sway), cy - S * 0.10, cx - S * 0.14, cy + S * 0.10)
  ctx.lineTo(cx - S * 0.20, fy - S * 0.05)
  ctx.lineTo(cx - S * 0.10, fy + S * 0.02)
  ctx.lineTo(cx - S * 0.04, fy - S * 0.07)
  ctx.lineTo(cx, fy + S * 0.04)
  ctx.lineTo(cx + S * 0.05, fy - S * 0.06)
  ctx.lineTo(cx + S * 0.12, fy + S * 0.02)
  ctx.lineTo(cx + S * 0.20, fy - S * 0.05)
  ctx.lineTo(cx + S * 0.14, cy + S * 0.10)
  ctx.quadraticCurveTo(cx + S * (0.20 - sway), cy - S * 0.10, cx + S * 0.115, topY)
  ctx.closePath()
  ctx.fillStyle = g; ctx.fill()
  ctx.lineWidth = S * 0.008; ctx.strokeStyle = 'rgba(60,48,36,0.6)'; ctx.stroke()
  // 龟裂纹（干枯皮肤）：确定性分叉线
  const rnd = seeded(53)
  ctx.lineWidth = Math.max(0.7, S * 0.008); ctx.strokeStyle = 'rgba(58,44,32,0.55)'
  for (let i = 0; i < 7; i++) {
    let px = cx + (rnd() - 0.5) * S * 0.22, py = cy - S * 0.22 + rnd() * S * 0.44
    ctx.beginPath(); ctx.moveTo(px, py)
    for (let k = 0; k < 2; k++) {
      px += (rnd() - 0.5) * S * 0.07; py += S * 0.045 * (0.4 + rnd())
      ctx.lineTo(px, py)
    }
    ctx.stroke()
  }
  // 头部：窄颅 + 深陷空眼眶
  ell(ctx, cx, topY - S * 0.035, S * 0.075, S * 0.088, '#B6A288')
  ell(ctx, cx - S * 0.030, topY - S * 0.045, S * 0.019, S * 0.026, 'rgba(30,22,16,0.9)')
  ell(ctx, cx + S * 0.030, topY - S * 0.045, S * 0.019, S * 0.026, 'rgba(30,22,16,0.9)')
  // 蒸发：向上飘散的沙尘（与惰性灵的向下尾迹区分）
  const rnd2 = seeded(67)
  for (let i = 0; i < 12; i++) {
    const p = ((t * 0.30 + rnd2()) % 1)
    const bx = cx + (rnd2() - 0.5) * S * 0.34
    ell(ctx, bx + Math.sin(p * 4 + i) * S * 0.02, fy - S * 0.05 - p * S * 0.62,
        S * 0.010 * (1 - p * 0.5), S * 0.010 * (1 - p * 0.5), 'rgba(196,176,146,' + (0.55 - p * 0.5) + ')')
  }
  if (o.crown) crown(ctx, cx, topY - S * 0.16, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 9：代偿蝎（动作代偿：分段甲壳 + 双螯 + 尾刺指向自己） ----------
// 语义：尾刺朝内 = 代偿最终伤的是自己
function compensateScorpion(ctx, cx, cy, S, t, o) {
  const fy = cy + S * 0.14
  const br = 1 + 0.02 * Math.sin(t * 1.6)
  shadow(ctx, cx, cy + S * 0.46, S * 0.40)
  // 六足
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const ox = cx + s * S * 0.10, oy = fy + i * S * 0.03
      const kx = ox + s * S * 0.16, ky = oy + S * 0.02
      const ex = kx + s * S * 0.10, ey = ky + S * 0.22
      ctx.lineWidth = S * 0.022; ctx.strokeStyle = '#4A2E22'
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(kx, ky); ctx.lineTo(ex, ey); ctx.stroke()
    }
  }
  // 尾部：上翘弧线越过背脊，尾刺回指躯干
  const tail = [[cx + S * 0.04, fy + S * 0.04], [cx + S * 0.30, fy - S * 0.02],
                [cx + S * 0.40, fy - S * 0.30], [cx + S * 0.24, fy - S * 0.45],
                [cx + S * 0.06, fy - S * 0.42]]
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.lineWidth = S * 0.075; ctx.strokeStyle = '#59321F'
  ctx.beginPath(); ctx.moveTo(tail[0][0], tail[0][1])
  for (let i = 1; i < tail.length; i++) {
    const m = [(tail[i - 1][0] + tail[i][0]) / 2, (tail[i - 1][1] + tail[i][1]) / 2]
    ctx.quadraticCurveTo(tail[i - 1][0], tail[i - 1][1], m[0], m[1])
  }
  ctx.stroke()
  // 尾节分节线
  ctx.lineWidth = S * 0.010; ctx.strokeStyle = 'rgba(28,16,10,0.55)'
  for (let i = 1; i < tail.length - 1; i++) {
    const nx = tail[i][0], ny = tail[i][1]
    ctx.beginPath(); ctx.moveTo(nx - S * 0.03, ny - S * 0.04); ctx.lineTo(nx + S * 0.03, ny + S * 0.02); ctx.stroke()
  }
  // 尾刺（粗大弯钩，尖端朝内）
  poly(ctx, [[cx + S * 0.045, fy - S * 0.38], [cx + S * 0.055, fy - S * 0.49],
    [cx - S * 0.005, fy - S * 0.40]], '#2A1810', 'rgba(0,0,0,0.4)', 1)
  // 体节甲壳（三节，从前到后）
  for (let i = 0; i < 3; i++) {
    const w = S * (0.155 - i * 0.028) * br, h = S * (0.115 - i * 0.018)
    const ex = cx - S * 0.06 + i * S * 0.075, ey = fy - S * 0.01 + i * S * 0.045
    const g = ctx.createRadialGradient(ex - w * 0.35, ey - h * 0.5, w * 0.15, ex, ey, w * 1.25)
    g.addColorStop(0, '#8A5232'); g.addColorStop(0.5, '#5C3520'); g.addColorStop(1, '#2E1A10')
    ell(ctx, ex, ey, w, h, g)
    ctx.lineWidth = S * 0.007; ctx.strokeStyle = 'rgba(240,200,160,0.28)'
    ctx.beginPath(); ctx.ellipse(ex, ey, w, h, 0, Math.PI * 1.08, Math.PI * 1.75); ctx.stroke()
  }
  // 双螯（左右钳，一大一小 = 身体两侧失衡）
  for (const s of [-1, 1]) {
    const k = s < 0 ? 1.0 : 0.86
    const ax0 = cx + s * S * 0.16, ay0 = fy - S * 0.10
    const ax1 = cx + s * S * 0.30, ay1 = fy - S * 0.20
    ctx.lineWidth = S * 0.050 * k; ctx.strokeStyle = '#5C3520'
    ctx.beginPath(); ctx.moveTo(ax0, ay0); ctx.lineTo(ax1, ay1); ctx.stroke()
    ctx.lineWidth = S * 0.036 * k; ctx.strokeStyle = '#6E4028'
    ctx.beginPath(); ctx.moveTo(ax1, ay1); ctx.lineTo(ax1 + s * S * 0.10, ay1 - S * 0.04); ctx.stroke()
    // 钳（两片颚，开口朝下）
    poly(ctx, [[ax1 + s * S * 0.08, ay1 - S * 0.03], [ax1 + s * S * 0.20, ay1 - S * 0.10],
      [ax1 + s * S * 0.22, ay1 - S * 0.02]], '#7A4A2C', 'rgba(20,10,6,0.5)', 1)
    poly(ctx, [[ax1 + s * S * 0.08, ay1 - S * 0.01], [ax1 + s * S * 0.21, ay1 + S * 0.06],
      [ax1 + s * S * 0.20, ay1 - S * 0.03]], '#4A2818', 'rgba(20,10,6,0.5)', 1)
  }
  // 头部复眼（多发深色小点，节肢读法）
  ell(ctx, cx - S * 0.135, fy - S * 0.045, S * 0.055, S * 0.048, '#3A2016')
  for (const [dx, dy] of [[-0.02, -0.012], [0.008, -0.02], [-0.004, 0.008]]) {
    ell(ctx, cx - S * 0.135 + dx * S, fy - S * 0.045 + dy * S, S * 0.011, S * 0.009, 'rgba(214,120,40,0.9)')
  }
  if (o.crown) crown(ctx, cx - S * 0.06, fy - S * 0.30, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 10：炎症火灵（内脏脂肪 / 慢性炎症：人形火舌 + 余烬） ----------
function inflammationFlame(ctx, cx, cy, S, t, o) {
  const flick = Math.sin(t * 5.5) * 0.03 + Math.sin(t * 9.1) * 0.015
  const baseY = cy + S * 0.34
  shadow(ctx, cx, cy + S * 0.46, S * 0.30, 0.16)
  // 地面辉光
  const gg = ctx.createRadialGradient(cx, baseY, S * 0.02, cx, baseY, S * 0.44)
  gg.addColorStop(0, 'rgba(240,120,40,0.35)'); gg.addColorStop(1, 'rgba(240,120,40,0)')
  ell(ctx, cx, baseY, S * 0.44, S * 0.16, gg)
  // 外焰：分叉人形轮廓
  const flame = (k, col, alpha) => {
    ctx.beginPath()
    ctx.moveTo(cx - S * 0.24 * k, baseY - S * 0.02)
    ctx.quadraticCurveTo(cx - S * (0.28 + flick) * k, cy + S * 0.02, cx - S * 0.13 * k, cy - S * (0.16 + flick) * k)
    ctx.quadraticCurveTo(cx - S * 0.10 * k, cy - S * (0.30 - flick) * k, cx - S * 0.03 * k, cy - S * (0.40 + flick) * k)
    ctx.quadraticCurveTo(cx + S * 0.01 * k, cy - S * (0.24 + flick) * k, cx + S * 0.10 * k, cy - S * (0.20 - flick) * k)
    ctx.quadraticCurveTo(cx + S * (0.20 - flick) * k, cy - S * 0.06, cx + S * 0.20 * k, baseY - S * 0.06)
    ctx.quadraticCurveTo(cx + S * 0.26 * k, baseY + S * 0.04, cx, baseY + S * 0.06)
    ctx.quadraticCurveTo(cx - S * 0.26 * k, baseY + S * 0.04, cx - S * 0.24 * k, baseY - S * 0.02)
    ctx.closePath()
    ctx.fillStyle = col; ctx.globalAlpha = alpha; ctx.fill(); ctx.globalAlpha = 1
  }
  flame(1.0, 'rgba(200,58,22,0.90)', 1)
  flame(0.74, 'rgba(238,116,26,0.95)', 1)
  flame(0.46, 'rgba(252,196,74,0.95)', 1)
  flame(0.24, 'rgba(255,240,190,0.95)', 1)
  // 暗色空洞眼（火中的黑色负空间）
  ell(ctx, cx - S * 0.048, cy - S * 0.10, S * 0.026, S * 0.036, 'rgba(60,16,4,0.75)')
  ell(ctx, cx + S * 0.048, cy - S * 0.10, S * 0.026, S * 0.036, 'rgba(60,16,4,0.75)')
  // 余烬上升
  const rnd = seeded(83)
  for (let i = 0; i < 9; i++) {
    const p = ((t * 0.42 + rnd()) % 1)
    const ex = cx + (rnd() - 0.5) * S * 0.40 + Math.sin(p * 7 + i) * S * 0.03
    ell(ctx, ex, baseY - S * 0.15 - p * S * 0.55,
        S * 0.009 * (1 - p * 0.5), S * 0.009 * (1 - p * 0.5), 'rgba(255,190,90,' + (0.8 - p * 0.75) + ')')
  }
  if (o.crown) crown(ctx, cx, cy - S * 0.52, S * 0.26, S * 0.12, '#E2BA5C')
}

// ---------- 怪物 11：瓶颈藤（平台期缠绕：扭曲藤柱 + 倒刺 + 枯花） ----------
function plateauVine(ctx, cx, cy, S, t, o) {
  const sway = Math.sin(t * 0.8) * 0.012
  const baseY = cy + S * 0.40
  const topY = cy - S * 0.34
  shadow(ctx, cx, cy + S * 0.44, S * 0.28)
  // 四条互相缠绕的藤（phase 错开 → 螺旋）
  const colors = ['#4E6B38', '#5F7E42', '#3E5730', '#6B8A4A']
  for (let i = 0; i < 4; i++) {
    const ph = i * Math.PI * 0.5 + t * 0.25
    ctx.beginPath()
    ctx.lineWidth = S * (0.042 - i * 0.004)
    ctx.strokeStyle = colors[i]
    ctx.lineCap = 'round'
    for (let k = 0; k <= 10; k++) {
      const p = k / 10
      const y = baseY + (topY - baseY) * p
      const amp = S * 0.115 * (1 - p * 0.45)
      const x = cx + Math.sin(ph + p * Math.PI * 2.1) * amp + sway * S * p
      k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
    }
    ctx.stroke()
  }
  // 藤皮高光（沿最前侧的一条）
  ctx.lineWidth = S * 0.010; ctx.strokeStyle = 'rgba(190,214,150,0.30)'
  ctx.beginPath()
  for (let k = 0; k <= 10; k++) {
    const p = k / 10
    const y = baseY + (topY - baseY) * p
    const amp = S * 0.115 * (1 - p * 0.45)
    const x = cx + Math.sin(0.9 + p * Math.PI * 2.1) * amp - S * 0.012
    k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
  }
  ctx.stroke()
  // 倒刺（不规则朝向）
  const rnd = seeded(97)
  for (let i = 0; i < 14; i++) {
    const p = 0.08 + rnd() * 0.84
    const y = baseY + (topY - baseY) * p
    const amp = S * 0.115 * (1 - p * 0.45)
    const x = cx + Math.sin(i * 1.7 + p * Math.PI * 2.1) * amp
    const s = i % 2 ? 1 : -1
    poly(ctx, [[x, y - S * 0.012], [x + s * S * 0.055, y - S * 0.030], [x, y + S * 0.012]],
      '#9CA86A', 'rgba(50,64,32,0.6)', 1)
  }
  // 勒痕（缠绕压出的横向暗带）
  ctx.lineWidth = S * 0.016; ctx.strokeStyle = 'rgba(30,42,22,0.35)'
  for (const p of [0.28, 0.55, 0.78]) {
    const y = baseY + (topY - baseY) * p
    const amp = S * 0.10 * (1 - p * 0.45)
    ctx.beginPath(); ctx.moveTo(cx - amp, y); ctx.lineTo(cx + amp, y); ctx.stroke()
  }
  // 顶部枯花（五瓣下垂 = 停滞/凋谢）
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i - 2) * 0.62
    const px = cx + Math.cos(a) * S * 0.075, py = topY + Math.sin(a) * S * 0.055
    ctx.beginPath()
    ctx.ellipse(px, py + S * 0.02, S * 0.045, S * 0.022, a + Math.PI / 2, 0, Math.PI * 2)
    ctx.fillStyle = i % 2 ? 'rgba(154,132,74,0.9)' : 'rgba(122,102,58,0.9)'
    ctx.fill()
  }
  ell(ctx, cx, topY + S * 0.005, S * 0.030, S * 0.024, '#3E5730')
  if (o.crown) crown(ctx, cx, topY - S * 0.16, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 12：尿酸结晶兽（高嘌呤/痛风：石躯 + 放射棱柱结晶） ----------
function uricCrystal(ctx, cx, cy, S, t, o) {
  const fy = cy + S * 0.14
  const pulse = 1 + 0.02 * Math.sin(t * 2.4)
  shadow(ctx, cx, cy + S * 0.46, S * 0.34)
  // 石躯（低饱和灰蓝，结晶附着的基底）
  const g = ctx.createRadialGradient(cx - S * 0.12, fy - S * 0.16, S * 0.04, cx, fy, S * 0.36)
  g.addColorStop(0, '#767E8A'); g.addColorStop(0.55, '#48505C'); g.addColorStop(1, '#20242C')
  ell(ctx, cx, fy, S * 0.29, S * 0.215 * pulse, g)
  // 结晶棱柱：底宽 + 尖端，双面明暗（每根独立朝向）
  const spikes = [
    [-0.26, -0.09, -0.62, 0.26], [0.24, -0.12, 0.66, 0.27],
    [-0.10, -0.24, -0.14, 0.33], [0.09, -0.26, 0.22, 0.31],
    [-0.30, 0.07, -1.02, 0.19], [0.30, 0.05, 1.02, 0.19]
  ]
  for (const [dx, dy, ang, len] of spikes) {
    const bx = cx + dx * S, by = fy + dy * S
    const w = S * 0.036
    const ex = bx + Math.sin(ang) * len * S, ey = by - Math.cos(ang) * len * S
    // 棱柱左半（背光）
    poly(ctx, [[bx - w, by], [bx, by], [ex, ey - S * 0.012], [ex - w * 0.35, ey + S * 0.02]],
      'rgba(168,178,140,0.92)', 'rgba(46,52,38,0.55)', 1)
    // 棱柱右半（受光）
    poly(ctx, [[bx, by], [bx + w, by], [ex + w * 0.35, ey + S * 0.02], [ex, ey - S * 0.012]],
      'rgba(226,232,196,0.95)')
    // 尖端高光
    ell(ctx, ex, ey, S * 0.008, S * 0.011, 'rgba(255,255,240,0.9)')
  }
  // 发炎关节：结晶根部橙红光（痛风病灶）
  for (const [dx, dy] of [[-0.26, -0.09], [0.24, -0.12], [0.30, 0.05]]) {
    ell(ctx, cx + dx * S, fy + dy * S, S * 0.030, S * 0.024, 'rgba(226,110,50,0.55)')
    ell(ctx, cx + dx * S, fy + dy * S, S * 0.014, S * 0.011, 'rgba(255,178,110,0.8)')
  }
  // 躯干裂隙 + 深陷眼
  ctx.lineWidth = Math.max(0.7, S * 0.008); ctx.strokeStyle = 'rgba(22,26,32,0.65)'
  ctx.beginPath(); ctx.moveTo(cx - S * 0.05, fy - S * 0.05); ctx.lineTo(cx - S * 0.01, fy + S * 0.03)
  ctx.lineTo(cx + S * 0.05, fy + S * 0.01); ctx.stroke()
  ell(ctx, cx - S * 0.055, fy + S * 0.02, S * 0.021, S * 0.026, 'rgba(18,20,26,0.85)')
  ell(ctx, cx + S * 0.055, fy + S * 0.02, S * 0.021, S * 0.026, 'rgba(18,20,26,0.85)')
  if (o.crown) crown(ctx, cx, fy - S * 0.52, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 13：血脂浮游体（高血脂：多层油滴 + 油膜虹彩） ----------
function lipidDrifter(ctx, cx, cy, S, t, o) {
  const bob = Math.sin(t * 1.15) * S * 0.028
  const fy = cy + bob
  shadow(ctx, cx, cy + S * 0.44, S * 0.29, 0.14)
  // 三颗大小不一的油滴叠成团（后→前）
  const blobs = [[-0.13, 0.03, 0.235], [0.15, -0.05, 0.20], [0.01, 0.11, 0.165]]
  for (const [dx, dy, r] of blobs) {
    const bx = cx + dx * S, by = fy + dy * S
    const g = ctx.createRadialGradient(bx - r * S * 0.38, by - r * S * 0.42, S * 0.02, bx, by, r * S * 1.25)
    g.addColorStop(0, 'rgba(255,248,214,0.94)')
    g.addColorStop(0.45, 'rgba(236,212,132,0.90)')
    g.addColorStop(0.8, 'rgba(190,156,72,0.86)')
    g.addColorStop(1, 'rgba(132,102,38,0.82)')
    ell(ctx, bx, by, r * S, r * S * 0.94, g)
    // 油膜虹彩：三段色散细弧（青→紫→橙）
    const iris = ['rgba(126,222,206,0.55)', 'rgba(186,152,240,0.48)', 'rgba(255,192,140,0.5)']
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.ellipse(bx, by, r * S * (1 - i * 0.055), r * S * 0.94 * (1 - i * 0.055), 0,
        Math.PI * (1.06 + i * 0.11), Math.PI * (1.30 + i * 0.11))
      ctx.lineWidth = Math.max(0.7, S * 0.012); ctx.strokeStyle = iris[i]; ctx.stroke()
    }
  }
  // 脱落的小油珠（缓慢下坠，重复利用）
  for (let i = 0; i < 3; i++) {
    const p = ((t * 0.22 + i * 0.34) % 1)
    ell(ctx, cx + (i - 1) * S * 0.20 + Math.sin(p * 6 + i) * S * 0.02,
        fy + S * 0.20 + p * S * 0.22, S * 0.020 * (1 - p * 0.4), S * 0.024 * (1 - p * 0.3),
        'rgba(216,188,112,0.7)')
  }
  // 深色乳化核心（浑浊）
  ell(ctx, cx - S * 0.06, fy, S * 0.045, S * 0.038, 'rgba(120,88,30,0.45)')
  ell(ctx, cx + S * 0.09, fy + S * 0.04, S * 0.030, S * 0.026, 'rgba(120,88,30,0.35)')
  // 两只深陷小眼
  ell(ctx, cx - S * 0.05, fy - S * 0.06, S * 0.017, S * 0.021, 'rgba(48,34,10,0.85)')
  ell(ctx, cx + S * 0.05, fy - S * 0.06, S * 0.017, S * 0.021, 'rgba(48,34,10,0.85)')
  if (o.crown) crown(ctx, cx, fy - S * 0.40, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 14：泡沫细胞团（血管斑块：多孔泡状团簇 + 薄膜高光） ----------
function foamCluster(ctx, cx, cy, S, t, o) {
  const br = 1 + 0.025 * Math.sin(t * 1.9)
  const fy = cy + S * 0.06
  shadow(ctx, cx, cy + S * 0.46, S * 0.36)
  // 团簇：五个泡状单元互相挤压
  const cells = [
    [-0.16, 0.02, 0.19], [0.15, -0.02, 0.175], [0.0, -0.15, 0.145],
    [-0.02, 0.15, 0.155], [-0.26, 0.14, 0.11]
  ]
  for (const [dx, dy, r] of cells) {
    const bx = cx + dx * S, by = fy + dy * S, rr = r * S * br
    const g = ctx.createRadialGradient(bx - rr * 0.35, by - rr * 0.4, rr * 0.1, bx, by, rr * 1.12)
    g.addColorStop(0, 'rgba(250,238,190,0.92)')
    g.addColorStop(0.5, 'rgba(214,188,110,0.90)')
    g.addColorStop(1, 'rgba(132,106,44,0.88)')
    ell(ctx, bx, by, rr, rr * 0.96, g)
    ctx.lineWidth = Math.max(0.7, S * 0.008); ctx.strokeStyle = 'rgba(84,64,20,0.45)'
    ctx.beginPath(); ctx.ellipse(bx, by, rr, rr * 0.96, 0, 0, Math.PI * 2); ctx.stroke()
  }
  // 泡孔（脂质空泡：暗色小圆 + 亮缘新月）
  const rnd = seeded(113)
  for (let i = 0; i < 14; i++) {
    const bx = cx + (rnd() - 0.5) * S * 0.62, by = fy + (rnd() - 0.5) * S * 0.50
    const rr = S * (0.012 + rnd() * 0.022)
    ell(ctx, bx, by, rr, rr, 'rgba(96,74,26,0.55)')
    ctx.beginPath(); ctx.arc(bx, by, rr * 1.05, Math.PI * 1.05, Math.PI * 1.55)
    ctx.lineWidth = Math.max(0.6, S * 0.006); ctx.strokeStyle = 'rgba(255,250,220,0.55)'; ctx.stroke()
  }
  // 破溃口（斑块破裂点：暗红）
  ell(ctx, cx + S * 0.10, fy + S * 0.10, S * 0.055, S * 0.040, 'rgba(120,34,26,0.75)')
  ell(ctx, cx + S * 0.10, fy + S * 0.09, S * 0.026, S * 0.018, 'rgba(68,16,12,0.85)')
  // 深陷眼（在团簇缝隙里）
  ell(ctx, cx - S * 0.045, fy - S * 0.055, S * 0.018, S * 0.022, 'rgba(52,36,10,0.8)')
  ell(ctx, cx + S * 0.035, fy - S * 0.055, S * 0.018, S * 0.022, 'rgba(52,36,10,0.8)')
  if (o.crown) crown(ctx, cx, fy - S * 0.44, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 15：圆肩鹰（上交叉综合征：弓背 + 收翼 + 前伸颈） ----------
function kyphosisVulture(ctx, cx, cy, S, t, o) {
  const bob = Math.sin(t * 1.3) * S * 0.012
  const peck = Math.max(0, Math.sin(t * 2.1)) * S * 0.02
  const fy = cy + S * 0.12 + bob
  shadow(ctx, cx, cy + S * 0.46, S * 0.32)
  // 主体：明显驼背的弓形（背部隆起在前，头颈被拉向前下）
  const g = ctx.createLinearGradient(cx - S * 0.2, fy - S * 0.3, cx + S * 0.2, fy + S * 0.1)
  g.addColorStop(0, '#6A5A4A'); g.addColorStop(0.5, '#4A3C30'); g.addColorStop(1, '#241C16')
  ctx.beginPath()
  ctx.moveTo(cx - S * 0.30, fy - S * 0.02)
  ctx.quadraticCurveTo(cx - S * 0.34, fy - S * 0.30, cx - S * 0.02, fy - S * 0.26)  // 驼背弧
  ctx.quadraticCurveTo(cx + S * 0.20, fy - S * 0.22, cx + S * 0.20, fy - S * 0.06)
  ctx.quadraticCurveTo(cx + S * 0.20, fy + S * 0.14, cx, fy + S * 0.18)
  ctx.quadraticCurveTo(cx - S * 0.22, fy + S * 0.16, cx - S * 0.30, fy - S * 0.02)
  ctx.closePath()
  ctx.fillStyle = g; ctx.fill()
  // 收拢的翼：三层羽片（贴体，不展开——圆肩的翼也是收的）
  ctx.lineCap = 'round'
  for (let i = 0; i < 3; i++) {
    ctx.lineWidth = S * (0.030 - i * 0.006)
    ctx.strokeStyle = i === 0 ? '#584636' : (i === 1 ? '#463628' : '#33271D')
    ctx.beginPath()
    ctx.moveTo(cx - S * (0.24 - i * 0.02), fy - S * 0.14)
    ctx.quadraticCurveTo(cx - S * 0.02, fy - S * (0.20 - i * 0.03), cx + S * 0.16, fy - S * (0.04 + i * 0.02))
    ctx.stroke()
  }
  // 羽缘细线（羽毛分片）
  ctx.lineWidth = Math.max(0.6, S * 0.006); ctx.strokeStyle = 'rgba(200,178,146,0.28)'
  for (let i = 0; i < 5; i++) {
    ctx.beginPath()
    ctx.moveTo(cx - S * (0.20 - i * 0.055), fy - S * (0.15 - i * 0.008))
    ctx.lineTo(cx - S * (0.16 - i * 0.055), fy - S * (0.04 - i * 0.004))
    ctx.stroke()
  }
  // 前伸的颈 + 钩喙头（颈前探是圆肩的代偿姿态）
  const nx = cx + S * 0.20, ny = fy - S * 0.16 + peck
  ctx.lineWidth = S * 0.048; ctx.strokeStyle = '#4A3C30'
  ctx.beginPath(); ctx.moveTo(cx + S * 0.10, fy - S * 0.16)
  ctx.quadraticCurveTo(nx + S * 0.02, ny - S * 0.06, nx + S * 0.03, ny); ctx.stroke()
  ell(ctx, nx + S * 0.04, ny - S * 0.02, S * 0.055, S * 0.048, '#5A4A3A')
  // 钩喙
  poly(ctx, [[nx + S * 0.085, ny - S * 0.045], [nx + S * 0.145, ny - S * 0.005],
    [nx + S * 0.088, ny + S * 0.012]], '#C8A862', 'rgba(50,36,16,0.6)', 1)
  // 秃颈皮褶 + 眼
  ctx.lineWidth = Math.max(0.7, S * 0.008); ctx.strokeStyle = 'rgba(160,120,96,0.5)'
  ctx.beginPath(); ctx.arc(cx + S * 0.135, ny - S * 0.015, S * 0.030, 0.4, 2.4); ctx.stroke()
  ell(ctx, nx + S * 0.055, ny - S * 0.035, S * 0.014, S * 0.012, 'rgba(20,14,10,0.9)')
  // 爪（三趾，抓地）
  for (let i = 0; i < 3; i++) {
    poly(ctx, [[cx - S * (0.12 - i * 0.06), fy + S * 0.17], [cx - S * (0.15 - i * 0.06), fy + S * 0.26],
      [cx - S * (0.09 - i * 0.06), fy + S * 0.24]], '#8A7452', 'rgba(30,22,14,0.5)', 1)
  }
  if (o.crown) crown(ctx, cx - S * 0.02, fy - S * 0.34, S * 0.22, S * 0.10, '#E2BA5C')
}

// ---------- 怪物 16：骨盆前倾蛇（APT：S 形脊柱 + 高抬头） ----------
function aptSerpent(ctx, cx, cy, S, t, o) {
  const ph = t * 1.15
  const baseY = cy + S * 0.36
  shadow(ctx, cx + S * 0.06, cy + S * 0.46, S * 0.32, 0.18)
  // S 形躯干：中心线沿正弦摆动，S 的前凸对应骨盆前倾的腰椎过伸
  const pt = p => [cx + Math.sin(p * 2.5 + ph * 0.35) * S * 0.185 * (1 - p * 0.18),
                   baseY - p * S * 0.60]
  // 底层暗边（体积）
  ctx.lineCap = 'round'
  ctx.lineWidth = S * 0.115; ctx.strokeStyle = '#2E3A26'
  ctx.beginPath()
  for (let k = 0; k <= 20; k++) { const [x, y] = pt(k / 20); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y) }
  ctx.stroke()
  // 主体
  ctx.lineWidth = S * 0.098; ctx.strokeStyle = '#44582F'
  ctx.beginPath()
  for (let k = 0; k <= 20; k++) { const [x, y] = pt(k / 20); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y) }
  ctx.stroke()
  // 背部鳞片（沿曲线的短弧，逐节错位）
  for (let k = 1; k < 20; k++) {
    const [x, y] = pt(k / 20)
    const [x2, y2] = pt((k + 1) / 20)
    const ang = Math.atan2(y2 - y, x2 - x)
    ctx.lineWidth = Math.max(0.7, S * 0.009)
    ctx.strokeStyle = k % 2 ? 'rgba(150,178,110,0.35)' : 'rgba(24,32,18,0.35)'
    ctx.beginPath()
    ctx.ellipse(x, y, S * 0.055, S * 0.040, ang, Math.PI * 1.05, Math.PI * 1.85)
    ctx.stroke()
  }
  // 腹鳞亮带（前侧高光）
  ctx.lineWidth = S * 0.012; ctx.strokeStyle = 'rgba(210,226,170,0.35)'
  ctx.beginPath()
  for (let k = 0; k <= 20; k++) {
    const [x, y] = pt(k / 20)
    k ? ctx.lineTo(x - S * 0.032, y) : ctx.moveTo(x - S * 0.032, y)
  }
  ctx.stroke()
  // 高抬的头（颈过伸 = 骨盆前倾的体态补偿）
  const [hx, hy] = pt(1)
  ell(ctx, hx + S * 0.005, hy - S * 0.045, S * 0.085, S * 0.062, '#4E6435')
  ell(ctx, hx + S * 0.005, hy - S * 0.045, S * 0.085, S * 0.062, 'rgba(0,0,0,0)')
  // 下颌缝 + 分叉舌
  ctx.lineWidth = Math.max(0.8, S * 0.008); ctx.strokeStyle = 'rgba(24,30,16,0.6)'
  ctx.beginPath(); ctx.moveTo(hx - S * 0.06, hy - S * 0.025); ctx.lineTo(hx + S * 0.07, hy - S * 0.030); ctx.stroke()
  const tg = (Math.sin(t * 4.2) + 1) / 2
  ctx.lineWidth = S * 0.009; ctx.strokeStyle = 'rgba(206,86,86,0.9)'
  ctx.beginPath(); ctx.moveTo(hx + S * 0.075, hy - S * 0.028)
  ctx.lineTo(hx + S * (0.10 + tg * 0.03), hy - S * 0.020)
  ctx.stroke()
  ctx.beginPath(); ctx.moveTo(hx + S * (0.10 + tg * 0.03), hy - S * 0.020)
  ctx.lineTo(hx + S * (0.125 + tg * 0.03), hy - S * 0.036); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(hx + S * (0.10 + tg * 0.03), hy - S * 0.020)
  ctx.lineTo(hx + S * (0.128 + tg * 0.03), hy - S * 0.004); ctx.stroke()
  // 竖瞳眼（冷绿）
  ell(ctx, hx + S * 0.035, hy - S * 0.060, S * 0.020, S * 0.016, 'rgba(214,206,120,0.9)')
  ell(ctx, hx + S * 0.035, hy - S * 0.060, S * 0.006, S * 0.015, 'rgba(16,20,10,0.95)')
  if (o.crown) crown(ctx, hx + S * 0.005, hy - S * 0.14, S * 0.20, S * 0.09, '#E2BA5C')
}

// ---------- 怪物 17：筋膜粘连网（筋膜粘连：半透明膜 + 粘连结节） ----------
function fasciaWeb(ctx, cx, cy, S, t, o) {
  const br = 1 + 0.02 * Math.sin(t * 1.4)
  const fy = cy + S * 0.02
  shadow(ctx, cx, cy + S * 0.46, S * 0.34, 0.14)
  // 膜面：不规则六边膜，半透明
  const pts = []
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 - Math.PI / 2
    const r = S * (0.34 + (i % 3) * 0.028) * br
    pts.push([cx + Math.cos(a) * r, fy + Math.sin(a) * r * 0.90])
  }
  const mg = ctx.createRadialGradient(cx - S * 0.08, fy - S * 0.10, S * 0.03, cx, fy, S * 0.40)
  mg.addColorStop(0, 'rgba(232,226,206,0.55)')
  mg.addColorStop(0.55, 'rgba(196,190,168,0.40)')
  mg.addColorStop(1, 'rgba(140,136,120,0.30)')
  poly(ctx, pts, mg, 'rgba(90,86,74,0.45)', Math.max(0.8, S * 0.008))
  // 放射丝（膜内纤维）
  ctx.lineWidth = Math.max(0.7, S * 0.008); ctx.strokeStyle = 'rgba(96,92,78,0.5)'
  for (let i = 0; i < 9; i += 1) {
    if (i % 2) continue
    ctx.beginPath(); ctx.moveTo(cx, fy); ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke()
  }
  // 同心丝（两圈）
  for (const rr of [0.45, 0.72]) {
    ctx.beginPath()
    for (let i = 0; i <= 9; i++) {
      const p = pts[i % 9]
      const x = cx + (p[0] - cx) * rr, y = fy + (p[1] - fy) * rr
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
    }
    ctx.stroke()
  }
  // 粘连结节（增粗的纤维结：暗黄小团 + 嫩白高光）
  const rnd = seeded(131)
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2, d = S * (0.10 + rnd() * 0.22)
    const nx = cx + Math.cos(a) * d, ny = fy + Math.sin(a) * d * 0.9
    const rr = S * (0.022 + rnd() * 0.020)
    ell(ctx, nx, ny, rr, rr * 0.92, 'rgba(178,164,116,0.85)')
    ell(ctx, nx - rr * 0.25, ny - rr * 0.3, rr * 0.45, rr * 0.4, 'rgba(246,242,220,0.6)')
    // 牵拉丝（结节向外的张力线）
    ctx.lineWidth = Math.max(0.6, S * 0.006); ctx.strokeStyle = 'rgba(120,114,96,0.45)'
    ctx.beginPath(); ctx.moveTo(nx, ny)
    ctx.lineTo(nx + Math.cos(a) * S * 0.07, ny + Math.sin(a) * S * 0.06); ctx.stroke()
  }
  // 膜缘撕裂（下缘锯齿 = 被扯开的粘连）
  ctx.lineWidth = Math.max(0.8, S * 0.008); ctx.strokeStyle = 'rgba(70,66,56,0.6)'
  ctx.beginPath()
  for (let i = 0; i < 5; i++) {
    const x = cx - S * 0.18 + i * S * 0.09
    ctx.moveTo(x, fy + S * 0.30); ctx.lineTo(x + S * 0.03, fy + S * 0.36)
  }
  ctx.stroke()
  // 深色空洞眼（膜上的两处破洞）
  ell(ctx, cx - S * 0.055, fy - S * 0.035, S * 0.024, S * 0.028, 'rgba(28,26,22,0.75)')
  ell(ctx, cx + S * 0.055, fy - S * 0.035, S * 0.024, S * 0.028, 'rgba(28,26,22,0.75)')
  if (o.crown) crown(ctx, cx, fy - S * 0.46, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 18：失眠蝠（睡眠不足：宽翼膜 + 眼下黑影） ----------
function insomniaBat(ctx, cx, cy, S, t, o) {
  const flap = Math.sin(t * 3.4)
  const fy = cy + S * 0.04
  shadow(ctx, cx, cy + S * 0.46, S * 0.34, 0.16)
  // 双翼：膜 + 三根指骨，翼尖随拍动上下
  for (const s of [-1, 1]) {
    const tipY = fy - S * (0.14 + flap * 0.10)
    ctx.beginPath()
    ctx.moveTo(cx + s * S * 0.06, fy - S * 0.10)
    ctx.quadraticCurveTo(cx + s * S * 0.28, fy - S * (0.30 + flap * 0.06), cx + s * S * 0.46, tipY)
    ctx.quadraticCurveTo(cx + s * S * 0.34, fy + S * 0.06, cx + s * S * 0.20, fy + S * 0.14)
    ctx.lineTo(cx + s * S * 0.06, fy - S * 0.02)
    ctx.closePath()
    const wg = ctx.createLinearGradient(cx, fy - S * 0.2, cx + s * S * 0.46, fy + S * 0.1)
    wg.addColorStop(0, 'rgba(70,52,68,0.95)'); wg.addColorStop(1, 'rgba(38,28,40,0.92)')
    ctx.fillStyle = wg; ctx.fill()
    // 指骨
    ctx.lineWidth = Math.max(0.8, S * 0.010); ctx.strokeStyle = 'rgba(122,98,120,0.55)'
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.moveTo(cx + s * S * 0.08, fy - S * 0.09)
      ctx.quadraticCurveTo(cx + s * S * (0.24 + i * 0.03), fy - S * (0.16 - i * 0.02),
        cx + s * S * (0.30 + i * 0.06), fy + S * (0.02 + i * 0.045))
      ctx.stroke()
    }
    // 翼膜磨损破洞
    ell(ctx, cx + s * S * 0.30, fy - S * (0.06 + flap * 0.02), S * 0.026, S * 0.020, 'rgba(18,14,20,0.55)')
  }
  // 躯干（毛绒：边缘细毛线）
  const bg = ctx.createRadialGradient(cx - S * 0.03, fy - S * 0.08, S * 0.02, cx, fy, S * 0.17)
  bg.addColorStop(0, '#5C4658'); bg.addColorStop(0.6, '#3E2E3C'); bg.addColorStop(1, '#241A24')
  ell(ctx, cx, fy, S * 0.135, S * 0.165, bg)
  ctx.lineWidth = Math.max(0.5, S * 0.005); ctx.strokeStyle = 'rgba(150,126,148,0.30)'
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI * 0.85 + i * 0.19
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * S * 0.13, fy + Math.sin(a) * S * 0.16)
    ctx.lineTo(cx + Math.cos(a) * S * 0.155, fy + Math.sin(a) * S * 0.185); ctx.stroke()
  }
  // 头 + 大耳（薄，可透视血色）
  ell(ctx, cx, fy - S * 0.175, S * 0.088, S * 0.078, '#4A3848')
  for (const s of [-1, 1]) {
    poly(ctx, [[cx + s * S * 0.045, fy - S * 0.225], [cx + s * S * 0.115, fy - S * 0.345],
      [cx + s * S * 0.085, fy - S * 0.195]], '#4A3848', 'rgba(20,14,20,0.5)', 1)
    poly(ctx, [[cx + s * S * 0.055, fy - S * 0.225], [cx + s * S * 0.098, fy - S * 0.300],
      [cx + s * S * 0.078, fy - S * 0.205]], 'rgba(160,96,110,0.45)')
  }
  // 红眼 + 眼下黑影（失眠的视觉锚点）
  for (const s of [-1, 1]) {
    ell(ctx, cx + s * S * 0.033, fy - S * 0.190, S * 0.014, S * 0.011, 'rgba(226,96,86,0.95)')
    ell(ctx, cx + s * S * 0.033, fy - S * 0.155, S * 0.022, S * 0.013, 'rgba(34,22,34,0.55)')
  }
  // 小尖牙
  poly(ctx, [[cx - S * 0.018, fy - S * 0.135], [cx - S * 0.008, fy - S * 0.135],
    [cx - S * 0.013, fy - S * 0.115]], '#EDE6DC')
  poly(ctx, [[cx + S * 0.008, fy - S * 0.135], [cx + S * 0.018, fy - S * 0.135],
    [cx + S * 0.013, fy - S * 0.115]], '#EDE6DC')
  if (o.crown) crown(ctx, cx, fy - S * 0.32, S * 0.22, S * 0.10, '#E2BA5C')
}

// ---------- 怪物 19：自由基火花（氧化应激：核心球 + 锯齿电弧） ----------
function radicalSpark(ctx, cx, cy, S, t, o) {
  const fy = cy
  const flick = 0.85 + 0.15 * Math.sin(t * 13)
  // 外辉光
  const halo = ctx.createRadialGradient(cx, fy, S * 0.02, cx, fy, S * 0.42)
  halo.addColorStop(0, 'rgba(160,220,255,0.45)')
  halo.addColorStop(0.45, 'rgba(110,170,255,0.20)')
  halo.addColorStop(1, 'rgba(90,140,255,0)')
  ell(ctx, cx, fy, S * 0.42, S * 0.42, halo)
  // 锯齿电弧：6 条，随机折点每帧按 t 相位变化（确定性）：用 seeded(t 取整) 会跳，改用正弦扰动
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2 + t * 0.9
    ctx.beginPath()
    ctx.moveTo(cx, fy)
    let px = cx, py = fy
    const seg = 4
    for (let k = 1; k <= seg; k++) {
      const p = k / seg
      const jitter = Math.sin(t * 17 + i * 2.3 + k * 5.1) * S * 0.045
      const ang = a0 + jitter / (S * 0.18)
      px = cx + Math.cos(ang) * S * 0.36 * p
      py = fy + Math.sin(ang) * S * 0.36 * p
      ctx.lineTo(px, py)
    }
    ctx.lineWidth = Math.max(0.8, S * 0.011 * flick)
    ctx.strokeStyle = i % 2 ? 'rgba(180,232,255,0.85)' : 'rgba(120,186,255,0.85)'
    ctx.stroke()
  }
  // 核心球：白热内核 + 青蓝外层
  const core = ctx.createRadialGradient(cx - S * 0.03, fy - S * 0.03, S * 0.01, cx, fy, S * 0.17)
  core.addColorStop(0, 'rgba(255,255,255,0.98)')
  core.addColorStop(0.35, 'rgba(198,236,255,0.95)')
  core.addColorStop(0.75, 'rgba(96,168,240,0.90)')
  core.addColorStop(1, 'rgba(46,96,180,0.85)')
  ell(ctx, cx, fy, S * 0.165 * flick, S * 0.165 * flick, core)
  // 核心扰动（不稳定的白斑）
  const rnd = seeded(149)
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2 + t * 2
    const d = S * 0.06 * rnd()
    ell(ctx, cx + Math.cos(a) * d, fy + Math.sin(a) * d, S * 0.022, S * 0.018, 'rgba(255,255,255,0.55)')
  }
  // 游离粒子（脱离核心的火花）
  for (let i = 0; i < 5; i++) {
    const p = ((t * 0.6 + i * 0.2) % 1)
    const a = i * 1.26 + t * 0.5
    ell(ctx, cx + Math.cos(a) * S * (0.18 + p * 0.26), fy + Math.sin(a) * S * (0.18 + p * 0.26),
        S * 0.010 * (1 - p * 0.6), S * 0.010 * (1 - p * 0.6), 'rgba(200,240,255,' + (0.8 - p * 0.7) + ')')
  }
  if (o.crown) crown(ctx, cx, fy - S * 0.32, S * 0.22, S * 0.10, '#E2BA5C')
}

// ---------- 怪物 20：食欲蠕虫（食欲失控：环节蠕虫，吞噬回血） ----------
function appetiteWorm(ctx, cx, cy, S, t, o) {
  const baseY = cy + S * 0.26
  shadow(ctx, cx, cy + S * 0.46, S * 0.36, 0.18)
  const N = 9
  const segs = []
  for (let i = 0; i < N; i++) {
    const p = i / (N - 1)
    const wave = Math.sin(t * 2.0 - p * 3.4) * S * 0.055 * (0.4 + p * 0.9)
    segs.push([cx - S * 0.30 + p * S * 0.62, baseY - Math.sin(p * Math.PI * 0.85) * S * 0.18 + wave,
               S * (0.075 - p * 0.030)])
  }
  // 腹足（底部的短小足点，环节动物读法）
  for (let i = 1; i < N - 1; i += 1) {
    const [x, y, r] = segs[i]
    ell(ctx, x, y + r * 0.85, r * 0.34, r * 0.20, 'rgba(122,74,58,0.7)')
  }
  // 体节：从尾到头逐节绘制，带体积渐变与环节沟
  for (let i = 0; i < N; i++) {
    const [x, y, r] = segs[i]
    const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.45, r * 0.12, x, y, r * 1.15)
    g.addColorStop(0, '#B98A72'); g.addColorStop(0.5, '#8A5A48'); g.addColorStop(1, '#4E2E26')
    ell(ctx, x, y, r, r * 0.92, g)
    // 环节沟（深色细弧，压在节间）
    if (i < N - 1) {
      const [x2, y2] = segs[i + 1]
      const ang = Math.atan2(y2 - y, x2 - x)
      ctx.lineWidth = Math.max(0.7, S * 0.009); ctx.strokeStyle = 'rgba(58,32,26,0.55)'
      ctx.beginPath(); ctx.ellipse(x, y, r * 0.98, r * 0.90, ang, Math.PI * 0.55, Math.PI * 1.45); ctx.stroke()
    }
    // 背脊高光
    ctx.lineWidth = Math.max(0.6, S * 0.007); ctx.strokeStyle = 'rgba(246,214,190,0.30)'
    ctx.beginPath(); ctx.arc(x, y, r * 0.9, Math.PI * 1.15, Math.PI * 1.55); ctx.stroke()
  }
  // 头部：口环 + 环状齿（吞噬的语义）
  const [hx, hy, hr] = segs[N - 1]
  const mouth = 0.5 + 0.5 * Math.sin(t * 3.2)
  ell(ctx, hx, hy, hr * 1.05, hr * 0.95, '#5E3830')
  ell(ctx, hx, hy, hr * (0.62 + mouth * 0.14), hr * (0.55 + mouth * 0.12), 'rgba(30,14,12,0.9)')
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + t * 0.3
    const rr = hr * (0.60 + mouth * 0.12)
    poly(ctx, [[hx + Math.cos(a) * rr, hy + Math.sin(a) * rr * 0.9],
      [hx + Math.cos(a + 0.12) * rr, hy + Math.sin(a + 0.12) * rr * 0.9],
      [hx + Math.cos(a + 0.06) * rr * 0.72, hy + Math.sin(a + 0.06) * rr * 0.72]], '#E8DCC0')
  }
  // 两枚退化眼点
  ell(ctx, hx - hr * 0.5, hy - hr * 0.6, S * 0.010, S * 0.012, 'rgba(30,16,12,0.85)')
  ell(ctx, hx + hr * 0.5, hy - hr * 0.6, S * 0.010, S * 0.012, 'rgba(30,16,12,0.85)')
  if (o.crown) crown(ctx, hx, hy - hr * 1.55, S * 0.22, S * 0.10, '#E2BA5C')
}

// ---------- 怪物 21：焦虑蜂群（焦虑：多只小蜂环绕，单体弱但数量多） ----------
function anxietySwarm(ctx, cx, cy, S, t, o) {
  const fy = cy
  shadow(ctx, cx, cy + S * 0.46, S * 0.30, 0.14)
  // 蜂群核心云（密度指示：中央淡黄雾）
  const cloud = ctx.createRadialGradient(cx, fy, S * 0.04, cx, fy, S * 0.38)
  cloud.addColorStop(0, 'rgba(232,196,86,0.22)')
  cloud.addColorStop(1, 'rgba(232,196,86,0)')
  ell(ctx, cx, fy, S * 0.38, S * 0.34, cloud)
  // 9 只小蜂：半径/相位/高度错开，避免一眼看出规律
  const flies = [
    [0.20, 0.0, -0.10], [0.27, 1.9, 0.06], [0.16, 3.5, -0.16],
    [0.31, 0.8, 0.14], [0.12, 2.6, 0.02], [0.24, 4.4, -0.02],
    [0.34, 5.2, -0.12], [0.19, 1.2, 0.18], [0.28, 3.1, 0.10]
  ]
  flies.forEach(([r, ph, dy], i) => {
    const a = t * (0.7 + i * 0.06) + ph
    const bx = cx + Math.cos(a) * S * r
    const by = fy + Math.sin(a * 1.7) * S * (r * 0.62) + S * dy
    const bs = S * (0.026 + (i % 3) * 0.005)
    // 拖影（高频振翅的视觉）
    ell(ctx, bx - Math.cos(a) * S * 0.03, by - Math.sin(a) * S * 0.02, bs * 0.8, bs * 0.6, 'rgba(220,182,72,0.25)')
    // 翅（半透明）
    const wf = Math.sin(t * 22 + i) * 0.35
    for (const s of [-1, 1]) {
      ctx.beginPath()
      ctx.ellipse(bx + s * bs * 0.7, by - bs * 0.85, bs * 0.85, bs * 0.34, s * (0.5 + wf), 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(240,246,255,0.55)'; ctx.fill()
    }
    // 体节：黄黑相间（三节）
    ell(ctx, bx, by + bs * 0.2, bs * 0.5, bs * 0.55, 'rgba(58,44,20,0.95)')
    ell(ctx, bx, by, bs * 0.55, bs * 0.62, 'rgba(226,182,54,0.98)')
    ell(ctx, bx, by - bs * 0.42, bs * 0.42, bs * 0.40, 'rgba(58,44,20,0.95)')
    // 尾针
    poly(ctx, [[bx, by + bs * 0.7], [bx - bs * 0.12, by + bs * 1.05], [bx + bs * 0.12, by + bs * 1.05]],
      'rgba(40,30,14,0.9)')
  })
  if (o.crown) crown(ctx, cx, fy - S * 0.42, S * 0.24, S * 0.11, '#E2BA5C')
}

// ---------- 怪物 22：倦怠巨像（职业倦怠：巨石人形 + 肩上重压） ----------
function burnoutColossus(ctx, cx, cy, S, t, o) {
  const br = 1 + 0.012 * Math.sin(t * 0.9)   // 极慢呼吸（沉重感）
  const fy = cy + S * 0.10
  shadow(ctx, cx, cy + S * 0.47, S * 0.38, 0.24)
  // 腿（粗短石柱）
  for (const s of [-1, 1]) {
    poly(ctx, [[cx + s * S * 0.06, fy + S * 0.10], [cx + s * S * 0.20, fy + S * 0.10],
      [cx + s * S * 0.19, fy + S * 0.34], [cx + s * S * 0.08, fy + S * 0.34]], '#4A4640',
      'rgba(24,22,18,0.5)', 1)
  }
  // 躯干：蹲坐的巨石块（宽厚、上窄下宽 = 被压垮的姿态）
  const tg = ctx.createLinearGradient(cx - S * 0.24, fy - S * 0.24, cx + S * 0.24, fy + S * 0.14)
  tg.addColorStop(0, '#6E6A60'); tg.addColorStop(0.45, '#4E4A42'); tg.addColorStop(1, '#2C2A24')
  poly(ctx, [
    [cx - S * 0.22, fy - S * 0.22], [cx + S * 0.22, fy - S * 0.22],
    [cx + S * 0.25 * br, fy + S * 0.12], [cx - S * 0.25 * br, fy + S * 0.12]
  ], tg, 'rgba(20,18,14,0.55)', Math.max(0.8, S * 0.008))
  // 双臂撑膝（撑住身体的姿态）+ 拳头
  for (const s of [-1, 1]) {
    ctx.lineWidth = S * 0.070; ctx.strokeStyle = '#5A564C'; ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(cx + s * S * 0.21, fy - S * 0.16)
    ctx.quadraticCurveTo(cx + s * S * 0.30, fy + S * 0.02, cx + s * S * 0.22, fy + S * 0.12)
    ctx.stroke()
    ell(ctx, cx + s * S * 0.22, fy + S * 0.14, S * 0.055, S * 0.045, '#4E4A42')
  }
  // 肩上的重压石块（斜置，压得肩一高一低）
  poly(ctx, [[cx - S * 0.26, fy - S * 0.24], [cx + S * 0.16, fy - S * 0.30],
    [cx + S * 0.20, fy - S * 0.46], [cx - S * 0.20, fy - S * 0.42]], '#7A766A',
    'rgba(24,22,18,0.6)', Math.max(0.8, S * 0.008))
  // 石块分面光照（左亮右暗）
  poly(ctx, [[cx - S * 0.20, fy - S * 0.42], [cx - S * 0.026, fy - S * 0.44],
    [cx - S * 0.026, fy - S * 0.29], [cx - S * 0.24, fy - S * 0.26]], 'rgba(160,156,144,0.45)')
  // 裂纹（长期承压）
  ctx.lineWidth = Math.max(0.7, S * 0.007); ctx.strokeStyle = 'rgba(200,196,184,0.25)'
  ctx.beginPath(); ctx.moveTo(cx - S * 0.10, fy - S * 0.40); ctx.lineTo(cx - S * 0.06, fy - S * 0.33)
  ctx.lineTo(cx - S * 0.10, fy - S * 0.28); ctx.stroke()
  // 低垂的头（下颌抵胸，不看前方）
  ell(ctx, cx, fy - S * 0.18, S * 0.105, S * 0.090, '#5E5A50')
  ell(ctx, cx, fy - S * 0.155, S * 0.088, S * 0.070, '#464238')
  // 只露一条暗缝眼（倦怠：闭着眼干活）
  ctx.lineWidth = Math.max(0.9, S * 0.010); ctx.strokeStyle = 'rgba(20,18,14,0.85)'
  ctx.beginPath(); ctx.moveTo(cx - S * 0.055, fy - S * 0.165); ctx.lineTo(cx + S * 0.055, fy - S * 0.170); ctx.stroke()
  // 苔藓/积尘（久未打理）
  const rnd = seeded(167)
  for (let i = 0; i < 10; i++) {
    const px = cx + (rnd() - 0.5) * S * 0.42, py = fy - S * 0.10 + rnd() * S * 0.28
    ell(ctx, px, py, S * 0.014, S * 0.010, 'rgba(110,124,74,0.35)')
  }
  if (o.crown) crown(ctx, cx, fy - S * 0.54, S * 0.22, S * 0.10, '#E2BA5C')
}

// ================= v6 增补：武器 / 场景 / 攻击特效 =================

// 金属五段渐变（与 lv-badge 同源：暗→中→亮→中→暗）
function metalGrad(ctx, x0, y0, x1, y1, dark, mid, light) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1)
  g.addColorStop(0, dark); g.addColorStop(0.35, mid); g.addColorStop(0.52, light)
  g.addColorStop(0.68, mid); g.addColorStop(1, dark)
  return g
}
// 金属配重片（哑铃片 / 杠铃片通用）：径向高光 + 环带 + 中心螺栓
function metalDisc(ctx, x, y, r) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.42, r * 0.08, x, y, r)
  g.addColorStop(0, '#F2F5F9'); g.addColorStop(0.4, '#B9C0CA')
  g.addColorStop(0.75, '#767D88'); g.addColorStop(1, '#454A52')
  ell(ctx, x, y, r, r, g)
  ctx.lineWidth = r * 0.16; ctx.strokeStyle = 'rgba(28,32,38,0.7)'
  ctx.beginPath(); ctx.arc(x, y, r * 0.9, 0, Math.PI * 2); ctx.stroke()
  ell(ctx, x, y, r * 0.2, r * 0.2, '#383C44')
  ell(ctx, x - r * 0.07, y - r * 0.08, r * 0.08, r * 0.08, 'rgba(255,255,255,0.55)')
}

// ---------- 武器（健身器械系） ----------
// weapon(ctx, hx, hy, len, ang, kind, t, o)
// (hx,hy) = 握把位置；ang = 朝向角（0 = 竖直向下，正号经右侧转到上，与 hero 摆动角同参）
// kind = dumbbell|kettlebell|barbell|band|rope|shaker；o.pull 弓拉满度
function weapon(ctx, hx, hy, len, ang, kind, t, o) {
  ctx.save(); ctx.translate(hx, hy); ctx.rotate(-ang)
  const L = len
  ctx.lineCap = 'round'
  if (kind === 'dumbbell') {
    // 哑铃长剑：皮革缠绳握把 + 金属杆 + 剑锋双配重片
    ctx.lineWidth = L * 0.085; ctx.strokeStyle = '#6E4A2E'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.15); ctx.lineTo(0, L * 0.12); ctx.stroke()
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = 'rgba(36,22,12,0.6)'
    for (let i = 0; i < 6; i++) {
      const y = -L * 0.12 + i * L * 0.042
      ctx.beginPath(); ctx.moveTo(-L * 0.04, y); ctx.lineTo(L * 0.04, y + L * 0.014); ctx.stroke()
    }
    metalDisc(ctx, 0, -L * 0.23, L * 0.085)   // 配重尾锤
    const rod = metalGrad(ctx, -L * 0.05, 0, L * 0.05, 0, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.lineWidth = L * 0.058; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, L * 0.1); ctx.lineTo(0, L * 0.84); ctx.stroke()
    metalDisc(ctx, 0, L * 0.78, L * 0.115)
    metalDisc(ctx, 0, L * 0.92, L * 0.09)
    // 流光扫掠（沿杆往复的高光）
    const sp = (t * 0.6) % 1
    ctx.lineWidth = L * 0.016
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.4 * Math.sin(sp * Math.PI)).toFixed(3) + ')'
    ctx.beginPath(); ctx.moveTo(0, L * (0.15 + sp * 0.6)); ctx.lineTo(0, L * (0.22 + sp * 0.6)); ctx.stroke()
  } else if (kind === 'kettlebell') {
    // 壶铃战锤：U 形铸铁握柄 + 铸铁球锤头
    const hd = metalGrad(ctx, -L * 0.1, 0, L * 0.1, 0, '#3C4048', '#6E747E', '#A8AFBA')
    ctx.lineWidth = L * 0.075; ctx.strokeStyle = hd
    ctx.beginPath()
    ctx.moveTo(0, L * 0.02)
    ctx.bezierCurveTo(L * 0.17, -L * 0.02, L * 0.17, L * 0.3, L * 0.05, L * 0.42)
    ctx.moveTo(0, L * 0.02)
    ctx.bezierCurveTo(-L * 0.17, -L * 0.02, -L * 0.17, L * 0.3, -L * 0.05, L * 0.42)
    ctx.stroke()
    const by = L * 0.66, br = L * 0.185
    const g = ctx.createRadialGradient(-br * 0.35, by - br * 0.45, br * 0.12, 0, by, br * 1.15)
    g.addColorStop(0, '#5E646E'); g.addColorStop(0.45, '#3C4048'); g.addColorStop(1, '#1E2126')
    ell(ctx, 0, by, br, br * 0.98, g)
    noiseDots(ctx, 0, by, br * 0.85, br * 0.8, 18, 71, '20,22,26', 0.4, br * 0.05)   // 铸造粗糙纹理
    ctx.lineWidth = br * 0.1; ctx.strokeStyle = 'rgba(220,228,240,0.35)'
    ctx.beginPath(); ctx.arc(0, by, br * 0.8, Math.PI * 1.15, Math.PI * 1.6); ctx.stroke()
    ctx.lineWidth = br * 0.07; ctx.strokeStyle = 'rgba(16,18,22,0.5)'
    ctx.beginPath(); ctx.arc(0, by, br * 0.62, Math.PI * 0.2, Math.PI * 0.8); ctx.stroke()
  } else if (kind === 'barbell') {
    // 杠铃重矛：尾尖刺 + 滚花杆 + 前端三片递减杠铃片
    poly(ctx, [[-L * 0.045, -L * 0.02], [L * 0.045, -L * 0.02], [0, -L * 0.14]], '#9CA2AC', 'rgba(40,44,50,0.6)', 1)
    const rod = metalGrad(ctx, -L * 0.045, 0, L * 0.045, 0, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.lineWidth = L * 0.05; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, -L * 0.06); ctx.lineTo(0, L * 0.92); ctx.stroke()
    ctx.lineWidth = L * 0.056; ctx.strokeStyle = '#4A4E56'
    ctx.beginPath(); ctx.moveTo(0, L * 0.04); ctx.lineTo(0, L * 0.2); ctx.stroke()
    ctx.lineWidth = L * 0.012; ctx.strokeStyle = 'rgba(232,238,244,0.35)'
    for (let i = 0; i < 6; i++) {
      const y = L * (0.05 + i * 0.026)
      ctx.beginPath(); ctx.moveTo(-L * 0.028, y); ctx.lineTo(L * 0.028, y + L * 0.01); ctx.stroke()
    }
    metalDisc(ctx, 0, L * 0.72, L * 0.15)
    metalDisc(ctx, 0, L * 0.84, L * 0.115)
    metalDisc(ctx, 0, L * 0.94, L * 0.085)
  } else if (kind === 'band') {
    // 弹力带弓：橡胶双弓臂 + V 形弹力弦（o.pull 拉满度）+ 蛋白注射箭
    const pull = o.pull || 0
    const tipY = -L * 0.05, tipX = L * 0.42
    ctx.lineWidth = L * 0.045; ctx.strokeStyle = '#C85A54'
    ctx.beginPath()
    ctx.moveTo(0, L * 0.16)
    ctx.quadraticCurveTo(tipX * 0.55, tipY - L * 0.16, tipX, tipY)
    ctx.moveTo(0, L * 0.16)
    ctx.quadraticCurveTo(-tipX * 0.55, tipY - L * 0.16, -tipX, tipY)
    ctx.stroke()
    ctx.lineWidth = L * 0.016; ctx.strokeStyle = 'rgba(255,214,200,0.4)'
    ctx.beginPath()
    ctx.moveTo(-tipX * 0.1, L * 0.12)
    ctx.quadraticCurveTo(tipX * 0.5, tipY - L * 0.14, tipX * 0.94, tipY)
    ctx.stroke()
    // 弹力弦：未拉 = 直线，拉满 = V 形 + 高频微颤
    const vibr = pull > 0 ? Math.sin(t * 26) * L * 0.008 : 0
    const nockY = tipY - pull * L * 0.28
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = '#E8B9AE'
    ctx.beginPath()
    ctx.moveTo(tipX, tipY); ctx.lineTo(vibr, nockY); ctx.lineTo(-tipX, tipY)
    ctx.stroke()
    // 箭：蛋白注射器箭
    const ay1 = nockY + L * 0.55
    ctx.lineWidth = L * 0.024; ctx.strokeStyle = '#D8D2C4'
    ctx.beginPath(); ctx.moveTo(0, nockY); ctx.lineTo(0, ay1); ctx.stroke()
    poly(ctx, [[-L * 0.03, ay1], [L * 0.03, ay1], [0, ay1 + L * 0.09]], '#EAF0F6', 'rgba(60,64,70,0.4)', 1)
    poly(ctx, [[0, nockY], [-L * 0.05, nockY - L * 0.05], [-L * 0.018, nockY]], '#C85A54')
    poly(ctx, [[0, nockY], [L * 0.05, nockY - L * 0.05], [L * 0.018, nockY]], '#B04A44')
    ctx.lineWidth = L * 0.075; ctx.strokeStyle = '#5A4636'
    ctx.beginPath(); ctx.moveTo(0, L * 0.1); ctx.lineTo(0, L * 0.22); ctx.stroke()
  } else if (kind === 'rope') {
    // 跳绳鞭：握柄 + 行波绳体（鞭击波从柄向梢传播）+ 绳头配重珠
    const hg = metalGrad(ctx, -L * 0.04, 0, L * 0.04, 0, '#5A4636', '#8A6E50', '#C8A878')
    ctx.lineWidth = L * 0.07; ctx.strokeStyle = hg
    ctx.beginPath(); ctx.moveTo(0, -L * 0.04); ctx.lineTo(0, L * 0.16); ctx.stroke()
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = '#3A2E24'
    ctx.beginPath(); ctx.arc(0, -L * 0.09, L * 0.045, 0, Math.PI * 2); ctx.stroke()
    const y0 = L * 0.18, N = 26
    for (let i = 0; i < N; i++) {
      const q = i / (N - 1)
      const y = y0 + q * L * 0.8
      const taper = Math.sin(Math.min(1, q * 3) * Math.PI * 0.5)
      const x = Math.sin(q * 9 - t * 9) * (L * 0.028 + q * L * 0.085) * taper
      const q2 = (i + 1) / (N - 1)
      const x2 = q2 < 1 ? Math.sin(q2 * 9 - t * 9) * (L * 0.028 + q2 * L * 0.085) * taper : x
      ctx.lineWidth = L * (0.026 - q * 0.008)
      ctx.strokeStyle = i % 3 === 2 ? '#D8D2C4' : (i % 2 ? '#C24A40' : '#A83830')
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y + L * 0.8 / (N - 1)); ctx.stroke()
    }
    const xe = Math.sin(9 - t * 9) * (L * 0.028 + L * 0.085)
    ell(ctx, xe, y0 + L * 0.84, L * 0.035, L * 0.035, '#E8B040')
  } else if (kind === 'shaker') {
    // 蛋白摇壶杖：金属杖身 + 半透明摇壶（液面晃动 + 摇摇球 + 辉光）
    const rod = metalGrad(ctx, -L * 0.04, 0, L * 0.04, 0, '#4E525A', '#8A909A', '#C8CFD8')
    ctx.lineWidth = L * 0.045; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, -L * 0.02); ctx.lineTo(0, L * 0.5); ctx.stroke()
    ctx.lineWidth = L * 0.056; ctx.strokeStyle = '#3E4A5C'
    ctx.beginPath(); ctx.moveTo(0, L * 0.06); ctx.lineTo(0, L * 0.2); ctx.stroke()
    const jy = L * 0.68, jr = L * 0.13
    const glow = ctx.createRadialGradient(0, jy, jr * 0.1, 0, jy, jr * 2.2)
    glow.addColorStop(0, 'rgba(255,196,110,0.28)'); glow.addColorStop(1, 'rgba(255,196,110,0)')
    ell(ctx, 0, jy, jr * 2.2, jr * 2.2, glow)
    const jar = ctx.createLinearGradient(-jr, 0, jr, 0)
    jar.addColorStop(0, 'rgba(232,238,248,0.30)'); jar.addColorStop(0.5, 'rgba(255,255,255,0.16)')
    jar.addColorStop(1, 'rgba(180,190,205,0.30)')
    poly(ctx, [[-jr * 0.8, jy - jr * 1.1], [jr * 0.8, jy - jr * 1.1],
      [jr, jy + jr * 0.9], [-jr, jy + jr * 0.9]], jar, 'rgba(150,160,175,0.5)', Math.max(1, L * 0.012))
    // 内液：晃动的蛋白粉液面
    const lvl = jy - jr * (0.15 + 0.18 * Math.sin(t * 2.2))
    poly(ctx, [[-jr * 0.92, lvl], [jr * 0.92, lvl],
      [jr * 0.96, jy + jr * 0.86], [-jr * 0.96, jy + jr * 0.86]], 'rgba(238,190,96,0.75)')
    ell(ctx, jr * 0.3, jy + jr * 0.45, jr * 0.28, jr * 0.28, 'rgba(255,240,210,0.8)')
    ctx.fillStyle = '#2E3848'
    ctx.fillRect(-jr * 0.85, jy - jr * 1.3, jr * 1.7, jr * 0.24)
  } else if (kind === 'bro') {
    // 战绳大刀：铁杆 + 战绳刀身（九股绳簇呈刀形，行波摆动）+ 环首
    ctx.lineWidth = L * 0.055; ctx.strokeStyle = '#4A4E56'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.06); ctx.lineTo(0, L * 0.3); ctx.stroke()
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = '#8A909A'
    ctx.beginPath(); ctx.arc(0, L * 0.34, L * 0.055, 0, Math.PI * 2); ctx.stroke()
    const N = 9
    for (let i = 0; i < N; i++) {
      const off = (i - (N - 1) / 2) * L * 0.028
      const wob = Math.sin(t * 5 + i * 0.7) * L * 0.02
      ctx.lineWidth = L * 0.016
      ctx.strokeStyle = i % 2 ? '#3E5568' : '#2E4254'
      ctx.beginPath()
      ctx.moveTo(off, L * 0.36)
      ctx.quadraticCurveTo(off * 1.8 + wob, L * 0.62, off * 2.6 + wob * 2, L * 0.92)
      ctx.stroke()
    }
    poly(ctx, [[0, L * 0.3], [L * 0.1, L * 0.5], [0, L * 0.66], [-L * 0.1, L * 0.5]],
      'rgba(90,120,150,0.35)')   // 刀脊轮廓
    ell(ctx, 0, L * 0.93, L * 0.03, L * 0.03, '#C8A878')
  } else if (kind === 'gun') {
    // 筋膜枪戟：长杆 + 侧出月牙刃 + 顶端筋膜枪头（按摩头脉动）
    const rod = metalGrad(ctx, -L * 0.04, 0, L * 0.04, 0, '#3E424A', '#787E88', '#B8C0CA')
    ctx.lineWidth = L * 0.045; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, -L * 0.04); ctx.lineTo(0, L * 0.9); ctx.stroke()
    // 月牙戟刃（侧面横出）
    ctx.beginPath()
    ctx.moveTo(0, L * 0.52)
    ctx.quadraticCurveTo(L * 0.22, L * 0.46, L * 0.26, L * 0.62)
    ctx.quadraticCurveTo(L * 0.14, L * 0.6, 0, L * 0.68)
    ctx.closePath()
    ctx.fillStyle = metalGrad(ctx, 0, L * 0.5, L * 0.26, L * 0.62, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.fill()
    // 筋膜枪头（顶端圆筒 + 按摩球往复伸缩）
    const gy = L * 0.82
    ctx.fillStyle = '#2E3848'
    poly(ctx, [[-L * 0.075, gy - L * 0.14], [L * 0.075, gy - L * 0.14], [L * 0.085, gy], [-L * 0.085, gy]], '#2E3848')
    const push = (Math.sin(t * 14) * 0.5 + 0.5) * L * 0.05
    ell(ctx, 0, gy + L * 0.05 + push, L * 0.06, L * 0.06, '#C85A54')
    ctx.fillStyle = '#D8B040'
    ctx.fillRect(-L * 0.02, gy - L * 0.12, L * 0.04, L * 0.04)
  } else if (kind === 'foam') {
    // 泡沫轴巨斧：短柄 + 泡沫轴斧刃（蓝泡沫圆筒 + 双金属箍）+ 尾锤
    ctx.lineWidth = L * 0.06; ctx.strokeStyle = '#6E4A2E'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.08); ctx.lineTo(0, L * 0.42); ctx.stroke()
    metalDisc(ctx, 0, -L * 0.12, L * 0.07)
    const ay = L * 0.52, ar = L * 0.17
    const fg = ctx.createLinearGradient(-ar, 0, ar, 0)
    fg.addColorStop(0, '#2E6E8E'); fg.addColorStop(0.5, '#4E9EC2'); fg.addColorStop(1, '#2E6E8E')
    ctx.lineWidth = L * 0.02
    ctx.strokeStyle = '#3A4250'
    ctx.beginPath(); ctx.moveTo(0, L * 0.3); ctx.lineTo(0, ay); ctx.stroke()
    // 泡沫刃：横向椭圆筒（刃口朝外，弧面渐变）
    ell(ctx, 0, ay, ar * 1.35, ar * 0.62, fg)
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = 'rgba(255,255,255,0.30)'
    ctx.beginPath(); ctx.arc(0, ay, ar * 1.15, -0.5, 0.5); ctx.stroke()
    // 金属箍两道
    ctx.lineWidth = L * 0.03
    ctx.strokeStyle = metalGrad(ctx, 0, ay - ar * 0.6, 0, ay - ar * 0.3, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.beginPath(); ctx.moveTo(-ar * 1.3, ay - ar * 0.45); ctx.lineTo(ar * 1.3, ay - ar * 0.45); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(-ar * 1.32, ay + ar * 0.42); ctx.lineTo(ar * 1.32, ay + ar * 0.42); ctx.stroke()
  } else if (kind === 'bar') {
    // 单杠长棍：通体金属长棍 + 中央滚花握区 + 两端防滑套
    const rod = metalGrad(ctx, -L * 0.045, 0, L * 0.045, 0, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.lineWidth = L * 0.05; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, -L * 0.1); ctx.lineTo(0, L * 0.94); ctx.stroke()
    ctx.fillStyle = '#3E4A5C'
    ctx.fillRect(-L * 0.05, L * 0.1, L * 0.1, L * 0.14)
    ctx.fillRect(-L * 0.05, L * 0.6, L * 0.1, L * 0.14)
    ctx.lineWidth = L * 0.012; ctx.strokeStyle = 'rgba(232,238,244,0.35)'
    for (let i = 0; i < 5; i++) {
      const y = L * (0.34 + i * 0.03)
      ctx.beginPath(); ctx.moveTo(-L * 0.026, y); ctx.lineTo(L * 0.026, y + L * 0.012); ctx.stroke()
    }
    const sp = (t * 0.8) % 1
    ctx.lineWidth = L * 0.014
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.35 * Math.sin(sp * Math.PI)).toFixed(3) + ')'
    ctx.beginPath(); ctx.moveTo(0, L * (0.1 + sp * 0.8)); ctx.lineTo(0, L * (0.18 + sp * 0.8)); ctx.stroke()
  } else if (kind === 'trx') {
    // TRX 悬挂钩：双调节带（缝线虚纹）+ 金属分叉 + 钩爪
    ctx.lineWidth = L * 0.045; ctx.strokeStyle = '#2E2E34'
    ctx.beginPath(); ctx.moveTo(-L * 0.045, -L * 0.02); ctx.lineTo(-L * 0.045, L * 0.36); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(L * 0.045, -L * 0.02); ctx.lineTo(L * 0.045, L * 0.36); ctx.stroke()
    ctx.lineWidth = L * 0.012; ctx.strokeStyle = 'rgba(240,168,80,0.6)'
    for (const s of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const y = L * (0.06 + i * 0.08)
        ctx.beginPath(); ctx.moveTo(s * L * 0.06, y); ctx.lineTo(s * L * 0.02, y + L * 0.02); ctx.stroke()
      }
    }
    ctx.lineWidth = L * 0.035; ctx.strokeStyle = '#C8A050'
    ctx.beginPath(); ctx.moveTo(0, L * 0.36); ctx.lineTo(0, L * 0.52); ctx.stroke()
    // 钩爪（下弯金属钩 + 内刃高光）
    ctx.lineWidth = L * 0.05
    ctx.strokeStyle = metalGrad(ctx, -L * 0.06, L * 0.55, L * 0.06, L * 0.85, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.beginPath(); ctx.arc(0, L * 0.68, L * 0.14, Math.PI * 0.75, Math.PI * 2.35); ctx.stroke()
    ctx.lineWidth = L * 0.014; ctx.strokeStyle = 'rgba(255,255,255,0.5)'
    ctx.beginPath(); ctx.arc(0, L * 0.68, L * 0.16, Math.PI * 1.0, Math.PI * 1.7); ctx.stroke()
  } else if (kind === 'cable') {
    // 拉力器三叉：钢索三股 + 三尖钢叉头（中尖长侧尖弯）
    ctx.lineWidth = L * 0.018; ctx.strokeStyle = '#787E88'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.04); ctx.lineTo(0, L * 0.4); ctx.stroke()
    ctx.lineWidth = L * 0.05; ctx.strokeStyle = '#3E424A'
    ctx.beginPath(); ctx.moveTo(0, L * 0.36); ctx.lineTo(0, L * 0.56); ctx.stroke()
    const cross = metalGrad(ctx, -L * 0.12, 0, L * 0.12, 0, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.lineWidth = L * 0.045; ctx.strokeStyle = cross
    ctx.beginPath(); ctx.moveTo(-L * 0.13, L * 0.6); ctx.lineTo(L * 0.13, L * 0.6); ctx.stroke()
    // 侧尖（外弯）
    for (const s of [-1, 1]) {
      ctx.lineWidth = L * 0.032; ctx.strokeStyle = cross
      ctx.beginPath()
      ctx.moveTo(s * L * 0.12, L * 0.6)
      ctx.quadraticCurveTo(s * L * 0.22, L * 0.72, s * L * 0.16, L * 0.88)
      ctx.stroke()
      poly(ctx, [[s * L * 0.16, L * 0.95], [s * L * 0.10, L * 0.86], [s * L * 0.22, L * 0.86]], '#EAF0F6')
    }
    // 中尖（直长）+ 钢索挂环
    ctx.lineWidth = L * 0.03; ctx.strokeStyle = cross
    ctx.beginPath(); ctx.moveTo(0, L * 0.56); ctx.lineTo(0, L * 0.94); ctx.stroke()
    poly(ctx, [[-L * 0.035, L * 0.94], [L * 0.035, L * 0.94], [0, L * 1.02]], '#EAF0F6')
  } else if (kind === 'slam') {
    // 实心球棒：皮革缠柄 + 短颈 + 实心球锤头（皮纹 + 缝线）
    ctx.lineWidth = L * 0.06; ctx.strokeStyle = '#5A4636'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.08); ctx.lineTo(0, L * 0.24); ctx.stroke()
    ctx.lineWidth = L * 0.012; ctx.strokeStyle = 'rgba(220,190,150,0.4)'
    for (let i = 0; i < 5; i++) {
      const y = L * (-0.04 + i * 0.06)
      ctx.beginPath(); ctx.moveTo(-L * 0.04, y); ctx.lineTo(L * 0.04, y + L * 0.016); ctx.stroke()
    }
    const by = L * 0.5, br = L * 0.16
    const bg2 = ctx.createRadialGradient(-br * 0.3, by - br * 0.4, br * 0.1, 0, by, br)
    bg2.addColorStop(0, '#6E5844'); bg2.addColorStop(0.6, '#4A3828'); bg2.addColorStop(1, '#2E2418')
    ell(ctx, 0, by, br, br * 1.02, bg2)
    noiseDots(ctx, 0, by, br * 0.8, br * 0.75, 14, 71, '20,16,10', 0.4, br * 0.06)
    ctx.lineWidth = L * 0.014; ctx.strokeStyle = 'rgba(210,180,140,0.45)'
    ctx.beginPath(); ctx.arc(0, by, br * 0.62, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke()
  } else if (kind === 'smith') {
    // 史密斯机槊：滑轨套筒长杆 + 双滑轮 + 四棱槊尖
    const rod = metalGrad(ctx, -L * 0.04, 0, L * 0.04, 0, '#3E424A', '#787E88', '#B8C0CA')
    ctx.lineWidth = L * 0.042; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, -L * 0.06); ctx.lineTo(0, L * 0.78); ctx.stroke()
    // 滑轨套筒（方框 + 两颗滑轮）
    ctx.lineWidth = L * 0.026; ctx.strokeStyle = '#2E3848'
    ctx.strokeRect(-L * 0.075, L * 0.18, L * 0.15, L * 0.2)
    for (const s of [-1, 1]) {
      ell(ctx, s * L * 0.075, L * 0.28, L * 0.035, L * 0.035, '#8A909A')
      ell(ctx, s * L * 0.075, L * 0.28, L * 0.014, L * 0.014, '#2E3848')
    }
    // 四棱槊尖（锥形收锋 + 血槽）
    poly(ctx, [[-L * 0.05, L * 0.78], [L * 0.05, L * 0.78], [0, L * 1.0]], '#EAF0F6', 'rgba(60,64,70,0.5)', 1)
    ctx.lineWidth = L * 0.01; ctx.strokeStyle = 'rgba(80,88,96,0.7)'
    ctx.beginPath(); ctx.moveTo(0, L * 0.8); ctx.lineTo(0, L * 0.97); ctx.stroke()
  } else if (kind === 'wheel') {
    // 健腹轮钺：长柄 + 端头大轮盘（辐条旋转 + 轮缘刃口）
    const rod = metalGrad(ctx, -L * 0.04, 0, L * 0.04, 0, '#3E424A', '#787E88', '#B8C0CA')
    ctx.lineWidth = L * 0.042; ctx.strokeStyle = rod
    ctx.beginPath(); ctx.moveTo(0, -L * 0.06); ctx.lineTo(0, L * 0.6); ctx.stroke()
    const wy = L * 0.74, wr = L * 0.2
    const spin = t * 2.2
    ctx.lineWidth = L * 0.03
    ctx.strokeStyle = metalGrad(ctx, -wr, wy - wr, wr, wy + wr, '#3E424A', '#8A909A', '#D8DFE8')
    ctx.beginPath(); ctx.arc(0, wy, wr, 0, Math.PI * 2); ctx.stroke()
    for (let i = 0; i < 6; i++) {
      const a = spin + i * Math.PI / 3
      ctx.lineWidth = L * 0.018; ctx.strokeStyle = '#5A6068'
      ctx.beginPath(); ctx.moveTo(0, wy); ctx.lineTo(Math.sin(a) * wr * 0.88, wy + Math.cos(a) * wr * 0.88); ctx.stroke()
    }
    ell(ctx, 0, wy, wr * 0.16, wr * 0.16, '#2E3848')
    // 轮缘刃口高光
    ctx.lineWidth = L * 0.012; ctx.strokeStyle = 'rgba(255,255,255,0.45)'
    ctx.beginPath(); ctx.arc(0, wy, wr * 0.97, spin, spin + 1.2); ctx.stroke()
  } else if (kind === 'gripper') {
    // 握力器爪：铰接握柄 + 弹簧 + 三根弯曲金属爪指（受力微颤）
    ctx.lineWidth = L * 0.05; ctx.strokeStyle = '#C86048'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.06); ctx.lineTo(0, L * 0.3); ctx.stroke()
    // 弹簧（密绕螺旋）
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = '#8A909A'
    for (let i = 0; i < 5; i++) {
      const y = L * (0.32 + i * 0.04)
      ctx.beginPath(); ctx.arc(0, y + L * 0.02, L * 0.045, Math.PI, Math.PI * 2); ctx.stroke()
    }
    // 三爪（中直侧弯，末端尖，随 t 微颤显受力）
    const shake = Math.sin(t * 9) * L * 0.008
    const claw = metalGrad(ctx, -L * 0.08, L * 0.5, L * 0.08, L * 0.9, '#565B64', '#9CA2AC', '#EAF0F6')
    for (const [dx, curve] of [[0, 0], [-1, 1], [1, 1]]) {
      ctx.lineWidth = L * 0.028; ctx.strokeStyle = claw
      ctx.beginPath()
      ctx.moveTo(dx * L * 0.05, L * 0.52)
      ctx.quadraticCurveTo(dx * L * (0.14 + (curve ? 0.05 : 0)) + shake, L * 0.7, dx * L * 0.1 + shake, L * (0.9 - (curve ? 0.04 : 0)))
      ctx.stroke()
      poly(ctx, [
        [dx * L * 0.1 + shake, L * (0.97 - (curve ? 0.04 : 0))],
        [dx * L * 0.1 - L * 0.03 + shake, L * 0.85],
        [dx * L * 0.1 + L * 0.03 + shake, L * 0.85]
      ], '#EAF0F6')
    }
  } else if (kind === 'block') {
    // 瑜伽砖双拐：T 形主柄 + 横拐臂 + 两块瑜伽砖（软木纹 + 紫色包边）
    ctx.lineWidth = L * 0.055; ctx.strokeStyle = '#6E4A2E'
    ctx.beginPath(); ctx.moveTo(0, -L * 0.08); ctx.lineTo(0, L * 0.5); ctx.stroke()
    ctx.lineWidth = L * 0.045; ctx.strokeStyle = '#5A4636'
    ctx.beginPath(); ctx.moveTo(-L * 0.22, L * 0.5); ctx.lineTo(L * 0.22, L * 0.5); ctx.stroke()
    // 两块瑜伽砖（T 臂两端，微斜）
    for (const s of [-1, 1]) {
      const bx = s * L * 0.24, byy = L * 0.52
      ctx.save(); ctx.translate(bx, byy); ctx.rotate(s * 0.12)
      const bw = L * 0.11, bh = L * 0.16
      const bk = ctx.createLinearGradient(-bw, 0, bw, 0)
      bk.addColorStop(0, '#B8A88E'); bk.addColorStop(0.5, '#D2C4A8'); bk.addColorStop(1, '#A89878')
      poly(ctx, [[-bw, -bh], [bw, -bh], [bw * 0.8, bh], [-bw * 0.8, bh]], bk)
      ctx.lineWidth = L * 0.02; ctx.strokeStyle = '#8E6EA8'
      ctx.beginPath(); ctx.moveTo(-bw * 0.92, -bh * 0.4); ctx.lineTo(bw * 0.92, -bh * 0.4); ctx.stroke()
      ctx.lineWidth = L * 0.014; ctx.strokeStyle = 'rgba(120,100,70,0.5)'
      for (let i = 0; i < 3; i++) {
        const y = -bh * 0.2 + i * bh * 0.28
        ctx.beginPath(); ctx.moveTo(-bw * 0.7, y); ctx.lineTo(bw * 0.7, y + 1.5); ctx.stroke()
      }
      ctx.restore()
    }
  } else if (kind === 'mace') {
    // 可调哑铃锏：六棱柱锏身（棱面明暗分段）+ 端头六角配重 + 笑面锏首
    const fg = ['#9CA2AC', '#6E747E', '#B8C0CA']
    ctx.lineWidth = L * 0.085
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = fg[i]
      const x = -L * 0.03 + i * L * 0.03
      ctx.beginPath(); ctx.moveTo(x, L * 0.06); ctx.lineTo(x, L * 0.66); ctx.stroke()
    }
    ctx.lineWidth = L * 0.02; ctx.strokeStyle = '#3E424A'
    for (const y of [L * 0.14, L * 0.36, L * 0.58]) {
      ctx.beginPath(); ctx.moveTo(-L * 0.045, y); ctx.lineTo(L * 0.045, y); ctx.stroke()
    }
    // 六角端头
    ctx.beginPath()
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 + Math.PI / 6
      const px = Math.sin(a) * L * 0.09, py = L * 0.82 + Math.cos(a) * L * 0.09
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)
    }
    ctx.closePath()
    ctx.fillStyle = metalGrad(ctx, -L * 0.09, L * 0.73, L * 0.09, L * 0.9, '#565B64', '#9CA2AC', '#EAF0F6')
    ctx.fill()
    // 锏首笑面（传统锏的獠牙纹）
    ell(ctx, 0, L * 0.93, L * 0.045, L * 0.05, '#C8A050')
    ctx.fillStyle = '#3E2E18'
    ctx.fillRect(-L * 0.025, L * 0.915, L * 0.05, L * 0.012)
    ell(ctx, 0, L * 0.955, L * 0.02, L * 0.02, '#3E2E18')
  }
  ctx.restore()
}

// ---------- 场景（层区背景） ----------
// scene(ctx, W, H, t, kind)：kind = stone|metabolic|recovery|stress|portal
// 四类层区对应四类怪物家族（力学/代谢/恢复/应激），每 5 层轮换主题
function miniFlame(ctx, x, y, s, t, warm) {
  const f = Math.sin(t * 6) * 0.12 + Math.sin(t * 9.7) * 0.06
  const lay = (k, col) => {
    ctx.beginPath()
    ctx.moveTo(x - s * 0.28 * k, y)
    ctx.quadraticCurveTo(x - s * 0.34 * k, y - s * 0.5 * k, x, y - s * (1 + f) * k)
    ctx.quadraticCurveTo(x + s * 0.34 * k, y - s * 0.5 * k, x + s * 0.28 * k, y)
    ctx.quadraticCurveTo(x, y + s * 0.18 * k, x - s * 0.28 * k, y)
    ctx.closePath()
    ctx.fillStyle = col; ctx.fill()
  }
  lay(1, warm ? 'rgba(216,72,28,0.9)' : 'rgba(90,120,220,0.9)')
  lay(0.62, warm ? 'rgba(240,130,36,0.92)' : 'rgba(130,170,250,0.9)')
  lay(0.32, warm ? 'rgba(252,214,110,0.95)' : 'rgba(220,235,255,0.95)')
}
function vignette(ctx, W, H, a) {
  const g = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.25, W / 2, H * 0.55, H * 0.85)
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,' + a + ')')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
}
function scene(ctx, W, H, t, kind) {
  const hor = H * 0.60
  const rnd = seeded(kind === 'stone' ? 7 : kind === 'metabolic' ? 17 : kind === 'recovery' ? 27 : kind === 'stress' ? 37 : 47)
  if (kind === 'portal') {
    // 层间传送门：石拱 + 涡旋 + 吸入粒子
    const bg = ctx.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, '#15121E'); bg.addColorStop(1, '#0B0A12')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H)
    const px = W / 2, py = H * 0.44, pr = W * 0.28
    const vg = ctx.createRadialGradient(px, py, pr * 0.05, px, py, pr)
    vg.addColorStop(0, 'rgba(190,230,255,0.9)')
    vg.addColorStop(0.35, 'rgba(96,140,255,0.55)')
    vg.addColorStop(0.7, 'rgba(140,96,255,0.30)')
    vg.addColorStop(1, 'rgba(140,96,255,0)')
    ell(ctx, px, py, pr, pr * 1.15, vg)
    for (let i = 0; i < 4; i++) {
      ctx.beginPath()
      for (let k = 0; k <= 30; k++) {
        const p2 = k / 30
        const a = t * 1.4 + i * Math.PI / 2 + p2 * 4.4
        const r = pr * (0.1 + p2 * 0.85)
        const x = px + Math.cos(a) * r, y = py + Math.sin(a) * r * 1.12
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
      }
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(150,200,255,0.4)'
      ctx.stroke()
    }
    for (let i = 0; i < 14; i++) {
      const p2 = ((t * 0.35 + rnd()) % 1)
      const a = rnd() * Math.PI * 2 + t * 2 + p2 * 5
      const r = pr * (1.15 - p2 * 0.95)
      ell(ctx, px + Math.cos(a) * r, py + Math.sin(a) * r * 1.1,
          W * 0.008 * (1 - p2 * 0.5), W * 0.008 * (1 - p2 * 0.5),
          'rgba(200,225,255,' + (0.7 - p2 * 0.6) + ')')
    }
    // 石拱（画在涡旋之上）
    ctx.lineCap = 'round'
    for (let i = 0; i < 9; i++) {
      const a = Math.PI + (i / 8) * Math.PI
      const bx = px + Math.cos(a) * pr * 1.2, by = py + Math.sin(a) * pr * 1.2
      ell(ctx, bx, by, W * 0.052, W * 0.052, i % 2 ? '#3E434E' : '#343944')
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(12,14,18,0.7)'
      ctx.beginPath(); ctx.arc(bx, by, W * 0.052, 0, Math.PI * 2); ctx.stroke()
    }
    for (const s of [-1, 1]) {
      ctx.fillStyle = '#2E333D'
      ctx.fillRect(px + s * pr * 1.2 - W * 0.045, py, W * 0.09, H - py)
      ctx.fillStyle = 'rgba(255,255,255,0.05)'
      ctx.fillRect(px + s * pr * 1.2 - W * 0.045, py, W * 0.02, H - py)
    }
    ell(ctx, px, H * 0.9, W * 0.36, H * 0.07, 'rgba(96,140,255,0.18)')
    vignette(ctx, W, H, 0.4)
    return
  }
  // 四类层区：墙 / 地 / 主题细节 / 环境粒子 / 暗角
  const THEMES = {
    stone:     { wall0: '#2A2F38', wall1: '#15181E', fl0: '#3E434C', fl1: '#1E2228' },
    metabolic: { wall0: '#2A1410', wall1: '#140806', fl0: '#54281A', fl1: '#2A120A' },
    recovery:  { wall0: '#15202E', wall1: '#0A1018', fl0: '#2E4E68', fl1: '#18283A' },
    stress:    { wall0: '#1A1A26', wall1: '#0C0C14', fl0: '#30303E', fl1: '#16161E' }
  }
  const th = THEMES[kind] || THEMES.stone
  const wall = ctx.createLinearGradient(0, 0, 0, hor)
  wall.addColorStop(0, th.wall0); wall.addColorStop(1, th.wall1)
  ctx.fillStyle = wall; ctx.fillRect(0, 0, W, hor)
  const fl = ctx.createLinearGradient(0, hor, 0, H)
  fl.addColorStop(0, th.fl0); fl.addColorStop(1, th.fl1)
  ctx.fillStyle = fl; ctx.fillRect(0, hor, W, H - hor)
  if (kind === 'stone') {
    // 砖缝
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,0.28)'
    for (let r = 0; r < 5; r++) {
      const y = hor * (0.16 + r * 0.19)
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
      for (let i = 0; i < 4; i++) {
        const x = ((i + (r % 2) * 0.5) / 4) * W
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, Math.min(hor, y + hor * 0.19)); ctx.stroke()
      }
    }
    // 中央拱门
    const aw = W * 0.2
    ctx.beginPath()
    ctx.moveTo(W / 2 - aw, hor)
    ctx.lineTo(W / 2 - aw, hor * 0.42)
    ctx.arc(W / 2, hor * 0.42, aw, Math.PI, 0)
    ctx.lineTo(W / 2 + aw, hor)
    ctx.closePath()
    const dg = ctx.createLinearGradient(0, hor * 0.2, 0, hor)
    dg.addColorStop(0, '#0A0C10'); dg.addColorStop(1, '#101318')
    ctx.fillStyle = dg; ctx.fill()
    ctx.lineWidth = 3; ctx.strokeStyle = '#3C424C'; ctx.stroke()
    // 地面透视砖线
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,0.30)'
    for (let i = 1; i <= 5; i++) {
      const y = hor + (H - hor) * Math.pow(i / 5, 1.5)
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
    }
    for (let i = -4; i <= 4; i++) {
      ctx.beginPath()
      ctx.moveTo(W / 2 + i * W * 0.06, hor)
      ctx.lineTo(W / 2 + i * W * 0.24, H)
      ctx.stroke()
    }
    // 双火炬 + 地面光池
    for (const s of [-1, 1]) {
      const tx = W / 2 + s * W * 0.31, ty = hor * 0.5
      ctx.fillStyle = '#3A3026'
      ctx.fillRect(tx - W * 0.012, ty, W * 0.024, hor * 0.32)
      const gl = ctx.createRadialGradient(tx, ty - W * 0.03, 1, tx, ty - W * 0.03, W * 0.16)
      gl.addColorStop(0, 'rgba(255,170,70,0.5)'); gl.addColorStop(1, 'rgba(255,170,70,0)')
      ell(ctx, tx, ty - W * 0.03, W * 0.16, W * 0.16, gl)
      miniFlame(ctx, tx, ty - W * 0.012, W * 0.045, t + s * 2, true)
      ell(ctx, tx, hor + (H - hor) * 0.3, W * 0.12, (H - hor) * 0.1, 'rgba(255,170,70,0.10)')
    }
    // 碎石与骸骨
    poly(ctx, [[W * 0.08, H * 0.92], [W * 0.2, H * 0.88], [W * 0.24, H * 0.97], [W * 0.1, H * 0.98]], 'rgba(30,34,40,0.9)')
    ctx.fillStyle = 'rgba(216,208,192,0.75)'
    ctx.fillRect(W * 0.72, H * 0.9, W * 0.1, W * 0.022)
    ell(ctx, W * 0.71, H * 0.9, W * 0.018, W * 0.018, 'rgba(216,208,192,0.75)')
    ell(ctx, W * 0.83, H * 0.9, W * 0.018, W * 0.018, 'rgba(216,208,192,0.75)')
  } else if (kind === 'metabolic') {
    // 墙面脉动血管
    for (let v = 0; v < 5; v++) {
      const pulse = 0.22 + 0.18 * Math.sin(t * 2 + v * 1.7)
      ctx.lineWidth = 2
      ctx.strokeStyle = 'rgba(220,70,40,' + pulse.toFixed(3) + ')'
      let x = rnd() * W, y = 0
      ctx.beginPath(); ctx.moveTo(x, y)
      for (let k = 0; k < 5; k++) { x += (rnd() - 0.5) * W * 0.2; y += hor * 0.2; ctx.lineTo(x, y) }
      ctx.stroke()
    }
    // 地面发光裂缝（代谢热）
    for (let v = 0; v < 4; v++) {
      const pulse = 0.3 + 0.25 * Math.sin(t * 1.6 + v * 2.1)
      ctx.lineWidth = 2.4
      ctx.strokeStyle = 'rgba(255,120,40,' + pulse.toFixed(3) + ')'
      let x = rnd() * W, y = hor + rnd() * (H - hor) * 0.5
      ctx.beginPath(); ctx.moveTo(x, y)
      for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * W * 0.16; y += (H - hor) * 0.16; ctx.lineTo(x, y) }
      ctx.stroke()
    }
    // 上升的油脂泡
    for (let i = 0; i < 10; i++) {
      const p2 = ((t * 0.18 + rnd()) % 1)
      const bx = rnd() * W
      ell(ctx, bx, hor + (H - hor) * (1 - p2) * 0.9, W * 0.012 * (1 - p2 * 0.4), W * 0.012 * (1 - p2 * 0.4),
          'rgba(240,180,90,' + (0.45 - p2 * 0.35).toFixed(3) + ')')
    }
  } else if (kind === 'recovery') {
    // 冰面霜裂
    ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(210,235,255,0.28)'
    for (let v = 0; v < 6; v++) {
      let x = rnd() * W, y = hor + rnd() * (H - hor)
      ctx.beginPath(); ctx.moveTo(x, y)
      for (let k = 0; k < 3; k++) { x += (rnd() - 0.5) * W * 0.18; y += (rnd() - 0.3) * (H - hor) * 0.2; ctx.lineTo(x, y) }
      ctx.stroke()
    }
    // 顶部冰锥
    for (let i = 0; i < 6; i++) {
      const x = W * (0.08 + rnd() * 0.84), len = H * (0.08 + rnd() * 0.14), w = W * (0.02 + rnd() * 0.02)
      const g = ctx.createLinearGradient(0, 0, 0, len)
      g.addColorStop(0, 'rgba(190,225,250,0.85)'); g.addColorStop(1, 'rgba(140,190,230,0.25)')
      poly(ctx, [[x - w, 0], [x + w, 0], [x, len]], g)
    }
    // 飘雪
    for (let i = 0; i < 16; i++) {
      const p2 = ((t * 0.12 + rnd()) % 1)
      const sx = rnd() * W
      ell(ctx, sx, p2 * H, W * 0.008, W * 0.008, 'rgba(225,240,255,' + (0.5 - p2 * 0.3).toFixed(3) + ')')
    }
  } else if (kind === 'stress') {
    // 背景电弧（闪烁：大部分时间熄灭）
    for (let v = 0; v < 3; v++) {
      const flk = Math.sin(t * 21 + v * 9.4)
      if (flk < 0.55) continue
      ctx.lineWidth = 1.6
      ctx.strokeStyle = 'rgba(160,130,255,' + (0.35 + flk * 0.3).toFixed(3) + ')'
      let x = rnd() * W, y = rnd() * hor * 0.7
      ctx.beginPath(); ctx.moveTo(x, y)
      for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * W * 0.14; y += (rnd() - 0.5) * hor * 0.2; ctx.lineTo(x, y) }
      ctx.stroke()
    }
    // 地面危险裂纹（紫色脉动）
    for (let v = 0; v < 5; v++) {
      const pulse = 0.2 + 0.2 * Math.sin(t * 3 + v * 2.3)
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(170,120,255,' + pulse.toFixed(3) + ')'
      let x = rnd() * W, y = hor + rnd() * (H - hor) * 0.6
      ctx.beginPath(); ctx.moveTo(x, y)
      for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * W * 0.15; y += (H - hor) * 0.14; ctx.lineTo(x, y) }
      ctx.stroke()
    }
    // 浮游火花
    for (let i = 0; i < 10; i++) {
      const p2 = ((t * 0.5 + rnd()) % 1)
      const sx = rnd() * W
      ell(ctx, sx, hor + (H - hor) * 0.8 - p2 * (H - hor) * 0.7,
          W * 0.006, W * 0.006, 'rgba(200,160,255,' + (p2 < 0.9 ? 0.7 : 0.2).toFixed(2) + ')')
    }
  }
  // 环境尘埃（四类通用）
  for (let i = 0; i < 8; i++) {
    const p2 = ((t * 0.1 + rnd()) % 1)
    const sx = rnd() * W
    ell(ctx, sx, hor * 0.9 - p2 * hor * 0.7, W * 0.005, W * 0.005, 'rgba(255,255,255,0.10)')
  }
  vignette(ctx, W, H, kind === 'stone' ? 0.42 : 0.38)
}

// ---------- 攻击特效 ----------
// 全部为 fx(ctx, x, y, S, t, o)：t 为全局时间，内部按相位循环播放；游戏内按事件触发一次性相位

// 弧光斩：月牙扫掠 + 前缘白热 + 速度线
function fxSlash(ctx, x, y, S, t, o) {
  const p = o.one != null ? Math.min(1, Math.max(0, o.one)) : (t * 1.4 + (o.ph || 0)) % 1
  const a0 = -2.0, sweep = 2.8
  const fade = 1 - p
  ctx.save(); ctx.translate(x, y)
  if ((o.dir || 1) < 0) ctx.scale(-1, 1)
  for (let i = 0; i < 3; i++) {
    const q = Math.min(1, Math.max(0, p * 1.3 - i * 0.1))
    if (q <= 0.02) continue
    const a1 = a0 + sweep * q
    ctx.beginPath()
    ctx.arc(0, 0, S * (0.62 - i * 0.10), a0, a1)
    ctx.arc(0, 0, S * (0.30 - i * 0.05), a1, a0, true)
    ctx.closePath()
    ctx.fillStyle = i === 0 ? 'rgba(190,220,255,' + (0.35 * fade).toFixed(3) + ')'
      : (i === 1 ? 'rgba(230,242,255,' + (0.4 * fade).toFixed(3) + ')' : 'rgba(255,255,255,' + (0.5 * fade).toFixed(3) + ')')
    ctx.fill()
    ctx.lineWidth = S * (0.045 - i * 0.01)
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.8 * fade).toFixed(3) + ')'
    ctx.beginPath()
    ctx.arc(0, 0, S * (0.62 - i * 0.10), Math.max(a0, a1 - 0.5), a1)
    ctx.stroke()
  }
  const rndS = seeded(5)
  for (let i = 0; i < 5; i++) {
    const a = a0 + sweep * Math.min(1, p * 1.3) - rndS() * 0.8
    const r1 = S * 0.68, r2 = S * (0.8 + rndS() * 0.15)
    ctx.lineWidth = 1.6
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.5 * fade).toFixed(3) + ')'
    ctx.beginPath()
    ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1)
    ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2)
    ctx.stroke()
  }
  ctx.restore()
}

// 命中爆闪：放射星芒 + 白热核心 + 冲击细环 + 飞溅火花
function fxHit(ctx, x, y, S, t, o) {
  const p = o.one != null ? Math.min(1, Math.max(0, o.one)) : (t * 2.0 + (o.ph || 0)) % 1
  const fade = Math.sin(Math.min(1, p * 1.4) * Math.PI)
  ctx.save(); ctx.translate(x, y)
  const rndH = seeded(9)
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 + rndH() * 0.3
    const len = S * (0.30 + rndH() * 0.25) * Math.sin(Math.min(1, p * 2) * Math.PI)
    poly(ctx, [
      [Math.cos(a - 0.16) * S * 0.1, Math.sin(a - 0.16) * S * 0.1],
      [Math.cos(a + 0.16) * S * 0.1, Math.sin(a + 0.16) * S * 0.1],
      [Math.cos(a) * (S * 0.1 + len), Math.sin(a) * (S * 0.1 + len)]
    ], 'rgba(255,240,200,' + (0.85 * fade).toFixed(3) + ')')
  }
  const c = ctx.createRadialGradient(0, 0, 1, 0, 0, S * 0.2)
  c.addColorStop(0, 'rgba(255,255,255,' + (0.9 * fade).toFixed(3) + ')')
  c.addColorStop(1, 'rgba(255,200,120,0)')
  ell(ctx, 0, 0, S * 0.2, S * 0.2, c)
  ctx.lineWidth = S * 0.03 * (1 - p)
  ctx.strokeStyle = 'rgba(255,244,214,' + (0.7 * (1 - p)).toFixed(3) + ')'
  ctx.beginPath(); ctx.arc(0, 0, S * (0.15 + 0.5 * p), 0, Math.PI * 2); ctx.stroke()
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9 + rndH() * 2
    const d = S * (0.2 + p * 0.65)
    ell(ctx, Math.cos(a) * d, Math.sin(a) * d, S * 0.018 * (1 - p), S * 0.018 * (1 - p),
        'rgba(255,214,140,' + (0.8 * (1 - p)).toFixed(3) + ')')
  }
  ctx.restore()
}

// 蛋白弹道：白热弹头 + 拖尾 + 速度线 + 出膛微闪
function fxBolt(ctx, x, y, S, t, o) {
  const p = o.one != null ? Math.min(1, Math.max(0, o.one)) : (t * 0.9 + (o.ph || 0)) % 1
  const x0 = -S * 1.3, x1 = S * 0.7
  const px = x + (x1 - x0) * p
  const col = o.col || ['rgba(246,242,228,', 'rgba(255,236,190,']
  for (let i = 1; i <= 6; i++) {
    const q = i / 6
    ell(ctx, px - q * S * 0.75, y + Math.sin(t * 12 + i) * S * 0.015,
        S * 0.085 * (1 - q * 0.6), S * 0.085 * (1 - q * 0.6), col[0] + ((1 - q) * 0.55).toFixed(3) + ')')
  }
  ctx.lineWidth = 1.4
  ctx.strokeStyle = col[0] + '0.4)'
  for (let i = 0; i < 3; i++) {
    const ly = y + (i - 1) * S * 0.09
    ctx.beginPath(); ctx.moveTo(px - S * (0.4 + i * 0.18), ly); ctx.lineTo(px - S * (0.75 + i * 0.22), ly); ctx.stroke()
  }
  const g = ctx.createRadialGradient(px, y, S * 0.01, px, y, S * 0.24)
  g.addColorStop(0, 'rgba(255,255,255,0.95)')
  g.addColorStop(0.4, col[1] + '0.85)')
  g.addColorStop(1, col[1] + '0)')
  ell(ctx, px, y, S * 0.24, S * 0.24, g)
  ell(ctx, px, y, S * 0.09, S * 0.11, 'rgba(255,255,255,0.95)')
  if (p < 0.15) {
    ctx.lineWidth = 2
    ctx.strokeStyle = 'rgba(255,240,200,' + (0.6 * (1 - p / 0.15)).toFixed(3) + ')'
    ctx.beginPath(); ctx.arc(x + x0 + S * 0.3, y, S * 0.12 + p * S, 0, Math.PI * 2); ctx.stroke()
  }
}

// 冲击环（AOE / 重击落地）：双冲击环 + 地面尘浪 + 抛物线碎石
function fxRing(ctx, x, y, S, t, o) {
  const p = o.one != null ? Math.min(1, Math.max(0, o.one)) : (t * 1.1 + (o.ph || 0)) % 1
  ctx.save(); ctx.translate(x, y)
  for (const [d, k] of [[0, 1], [0.18, 0.6]]) {
    const q = Math.max(0, p - d)
    if (q <= 0) continue
    ctx.lineWidth = S * 0.06 * k * (1 - q)
    ctx.strokeStyle = 'rgba(255,232,190,' + (0.75 * (1 - q)).toFixed(3) + ')'
    ctx.beginPath(); ctx.arc(0, 0, S * (0.12 + 0.85 * q), 0, Math.PI * 2); ctx.stroke()
  }
  ell(ctx, 0, S * 0.55, S * (0.3 + 0.7 * p), S * 0.14 * (0.4 + 0.6 * p),
      'rgba(200,180,150,' + (0.30 * (1 - p)).toFixed(3) + ')')
  const rndR = seeded(15)
  for (let i = 0; i < 8; i++) {
    const a = -Math.PI + (i / 7) * Math.PI + (rndR() - 0.5) * 0.4
    const d = S * (0.15 + p * (0.5 + rndR() * 0.35))
    const h = Math.sin(Math.min(1, p * 1.2) * Math.PI) * S * (0.2 + rndR() * 0.3)
    const r = S * (0.025 + rndR() * 0.03)
    ctx.save()
    ctx.translate(Math.cos(a) * d, -h + S * 0.35)
    ctx.rotate(a + p * 4)
    poly(ctx, [[-r, 0], [r * 0.4, -r * 0.9], [r, 0], [0, r * 0.8]],
      'rgba(122,112,98,' + (0.9 * (1 - p * 0.7)).toFixed(3) + ')')
    ctx.restore()
  }
  ctx.restore()
}

// 伤害/暴击数字：弹跳放大 + 上升 + 描边渐变文字（crit 时带星爆与「暴击 ×1.5」）
function fxCrit(ctx, x, y, S, t, o) {
  const p = o.one != null ? Math.min(1, Math.max(0, o.one)) : (t * 0.8 + (o.ph || 0)) % 1
  const crit = o.crit !== false
  const pop = 1 + 0.45 * Math.sin(Math.min(1, p * 2.6) * Math.PI)
  const dy = -S * 0.6 * (1 - Math.pow(1 - p, 2))
  const fade = p < 0.75 ? 1 : (1 - p) / 0.25
  ctx.save(); ctx.translate(x, y + dy)
  ctx.scale(pop, pop)
  ctx.globalAlpha = Math.max(0, fade)
  if (crit && p < 0.45) {
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 + 0.3
      poly(ctx, [
        [Math.cos(a - 0.12) * S * 0.1, Math.sin(a - 0.12) * S * 0.1 - S * 0.1],
        [Math.cos(a + 0.12) * S * 0.1, Math.sin(a + 0.12) * S * 0.1 - S * 0.1],
        [Math.cos(a) * S * 0.34, Math.sin(a) * S * 0.34 - S * 0.1]
      ], 'rgba(255,190,80,' + (0.5 * (1 - p / 0.45)).toFixed(3) + ')')
    }
  }
  const fs = S * (crit ? 0.42 : 0.30)
  ctx.font = '900 ' + fs + 'px "Segoe UI", "PingFang SC", sans-serif'
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.lineWidth = fs * 0.16
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgba(30,16,6,0.9)'
  const txt = String(o.v || 248)
  ctx.strokeText(txt, 0, 0)
  const g = ctx.createLinearGradient(0, -fs * 0.6, 0, fs * 0.6)
  if (crit) { g.addColorStop(0, '#FFE29A'); g.addColorStop(0.5, '#FFB03A'); g.addColorStop(1, '#E86A18') }
  else { g.addColorStop(0, '#FFFFFF'); g.addColorStop(1, '#C8D4E4') }
  ctx.fillStyle = g
  ctx.fillText(txt, 0, 0)
  if (crit) {
    ctx.font = '700 ' + fs * 0.34 + 'px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.lineWidth = fs * 0.1
    ctx.strokeStyle = 'rgba(30,16,6,0.9)'
    ctx.strokeText('暴击 ×1.5', 0, fs * 0.72)
    ctx.fillStyle = '#FFD86A'
    ctx.fillText('暴击 ×1.5', 0, fs * 0.72)
  }
  ctx.restore()
}

// 毒液溅射（伤病妖弹道落点）：抛物线液滴 + 地面水洼铺开收缩 + 气泡
function fxPoison(ctx, x, y, S, t, o) {
  const p = o.one != null ? Math.min(1, Math.max(0, o.one)) : (t * 0.85 + (o.ph || 0)) % 1
  ctx.save(); ctx.translate(x, y)
  const rndP = seeded(23)
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (i - 3) * 0.4 + (rndP() - 0.5) * 0.3
    const sp = S * (0.5 + rndP() * 0.4)
    const dx = Math.cos(a) * sp * p
    const dy = Math.sin(a) * sp * p + S * 0.9 * p * p
    const r = S * (0.035 + rndP() * 0.025) * (1 - p * 0.5)
    ell(ctx, dx, dy, r, r * 1.15, 'rgba(140,200,70,' + (0.85 * (1 - p * 0.6)).toFixed(3) + ')')
    ell(ctx, dx - r * 0.3, dy - r * 0.4, r * 0.3, r * 0.3, 'rgba(210,240,150,' + (0.5 * (1 - p * 0.6)).toFixed(3) + ')')
  }
  const pud = Math.min(1, p * 1.8) * (p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3)
  ell(ctx, 0, S * 0.62, S * 0.55 * pud, S * 0.16 * pud, 'rgba(110,170,55,' + (0.4 * pud).toFixed(3) + ')')
  ell(ctx, 0, S * 0.6, S * 0.42 * pud, S * 0.11 * pud, 'rgba(160,215,90,' + (0.45 * pud).toFixed(3) + ')')
  const rndB = seeded(31)
  for (let i = 0; i < 5; i++) {
    if (pud < 0.5) break
    const bx = (rndB() - 0.5) * S * 0.7, by = S * 0.6 + (rndB() - 0.5) * S * 0.16
    const br = S * 0.014 * (0.6 + rndB())
    ell(ctx, bx, by, br, br, 'rgba(220,245,160,' + (0.6 * pud).toFixed(3) + ')')
  }
  ctx.restore()
}

// ---------- 会员身份（多人在线预备）：程序化头像 + 名牌 ----------
// avatar(ctx, x, y, r, seed, o)：seed = 会员唯一 id/编号 → hash 出专属配色与图形指纹
// 同一会员永远得到同一张头像（零图片，全算法生成）；o.name 传名字时在头像上叠首字
function avatar(ctx, x, y, r, seed, o) {
  const s = String(seed == null ? 'gymer' : seed)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  const hue = h % 360, hue2 = (hue + 40 + (h >> 4) % 120) % 360
  const pat = h >> 8
  // 底色：双色径向渐变圆
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r)
  g.addColorStop(0, 'hsl(' + hue + ',62%,66%)')
  g.addColorStop(1, 'hsl(' + hue2 + ',52%,38%)')
  ell(ctx, x, y, r, r, g)
  // 图形指纹：hash 位决定 4 个装饰图形（弧环/三角/点阵/斜杠），人人不同
  ctx.save()
  ctx.beginPath(); ctx.arc(x, y, r * 0.92, 0, Math.PI * 2); ctx.clip()
  ctx.globalAlpha = 0.34; ctx.fillStyle = 'rgba(255,255,255,0.85)'
  if (pat % 4 === 0) {                       // 弧环
    ctx.lineWidth = r * 0.16; ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.beginPath(); ctx.arc(x + r * 0.3, y - r * 0.2, r * 0.6, 0, Math.PI * 1.25); ctx.stroke()
  } else if (pat % 4 === 1) {                // 三角
    poly(ctx, [[x + r * 0.45, y + r * 0.1], [x + r * 0.95, y + r * 0.7], [x - r * 0.05, y + r * 0.7]], '#fff')
  } else if (pat % 4 === 2) {                // 点阵
    for (let i = 0; i < 9; i++) {
      if ((pat >> i) % 2) ell(ctx, x - r * 0.5 + (i % 3) * r * 0.42, y - r * 0.5 + Math.floor(i / 3) * r * 0.42, r * 0.09, r * 0.09, '#fff')
    }
  } else {                                   // 斜杠
    ctx.lineWidth = r * 0.12; ctx.strokeStyle = '#fff'
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.moveTo(x - r * 0.7 + i * r * 0.35, y + r * 0.8)
      ctx.lineTo(x - r * 0.2 + i * r * 0.35, y - r * 0.8)
      ctx.stroke()
    }
  }
  ctx.restore()
  // 首字（会员名第一个字符）
  if (o && o.name) {
    ctx.fillStyle = 'rgba(255,255,255,0.94)'
    ctx.font = '700 ' + Math.round(r * 1.05) + 'px sans-serif'
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(String(o.name).trim().charAt(0) || '?', x, y + r * 0.04)
  }
  // 外环（描边 + 高光弧）
  ctx.lineWidth = Math.max(1.2, r * 0.1); ctx.strokeStyle = 'rgba(255,255,255,0.75)'
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke()
  ctx.lineWidth = Math.max(1, r * 0.06); ctx.strokeStyle = 'rgba(255,255,255,0.5)'
  ctx.beginPath(); ctx.arc(x, y, r * 0.82, Math.PI * 1.15, Math.PI * 1.6); ctx.stroke()
}

// nameTag(ctx, x, y, r, name, o)：头顶名牌 = 头像圆 + 昵称底板（多人在线的会员标识）
// (x,y) = 名牌中心水平锚点，y 为名牌中心线；r = 头像半径；o.tag 追加段位/头衔小字
function nameTag(ctx, x, y, r, name, o) {
  o = o || {}
  const nm = String(name || '炼体者')
  ctx.font = '600 ' + Math.round(r * 1.15) + 'px sans-serif'
  const tw = ctx.measureText(nm).width
  const aw = r * 2 + tw + r * 0.9, ah = r * 2.1
  const ax = x - aw / 2 + r * 0.1
  // 底板（圆角深色 + 微透明，始终可读）
  ctx.fillStyle = 'rgba(14,16,22,0.72)'
  poly(ctx, [
    [ax, y - ah / 2 + r * 0.3], [ax + r * 0.3, y - ah / 2], [ax + aw - r * 0.3, y - ah / 2],
    [ax + aw, y - ah / 2 + r * 0.3], [ax + aw, y + ah / 2 - r * 0.3], [ax + aw - r * 0.3, y + ah / 2],
    [ax + r * 0.3, y + ah / 2], [ax, y + ah / 2 - r * 0.3]
  ], 'rgba(14,16,22,0.72)', 'rgba(255,255,255,0.14)', 1)
  avatar(ctx, ax + r * 1.1, y, r * 0.92, o.seed || nm, { name: nm })
  ctx.fillStyle = '#F0EADC'
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  ctx.fillText(nm, ax + r * 2.2, y - (o.tag ? r * 0.28 : 0))
  if (o.tag) {
    ctx.font = '500 ' + Math.round(r * 0.82) + 'px sans-serif'
    ctx.fillStyle = o.tagColor || '#E8B840'
    ctx.fillText(o.tag, ax + r * 2.2, y + r * 0.55)
  }
}
