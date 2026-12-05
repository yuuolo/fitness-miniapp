var __m={};function __define(n,f){var module={exports:{}};f(module,module.exports,function(p){return __m[p.replace(/^\.\/|\.js$/g,"")]});__m[n]=module.exports}
__define("sprites",function(module,exports,require){
// 炼体者 · 程序化素材库（小程序版）
// 由 tools/build-sprites-module.js 从 docs/rogue-sprites-lib.js 生成，不要手改。
// 仅去掉 HTML demo 画廊用的 makeCell（依赖 document），绘制函数签名与 H5 完全一致：
//   fn(ctx, cx, cy, size, t, opts)
const clamp01 = v => Math.min(1, Math.max(0, v))

// hslStr(h, s, l) → 'rgb(r,g,b)'
// ⚠ 微信原生 canvas（iOS 真机）的颜色解析器不支持 hsl()/hsla() 字符串——
//   addColorStop/fillStyle 会抛 "with invalid params"（Chrome/iOS WebKit 都正常，故模拟器测不出）。
//   全部 hsl 用途必须经此函数转成 rgb。
function hslStr (h, s, l) {
  h = ((Number(h) % 360) + 360) % 360
  s = Math.min(100, Math.max(0, Number(s))) / 100
  l = Math.min(100, Math.max(0, Number(l))) / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = h / 60
  const x = c * (1 - Math.abs(hp % 2 - 1))
  let r = 0, g = 0, b = 0
  if (hp < 1) { r = c; g = x } else if (hp < 2) { r = x; g = c }
  else if (hp < 3) { g = c; b = x } else if (hp < 4) { g = x; b = c }
  else if (hp < 5) { r = x; b = c } else { r = c; b = x }
  const m = l - c / 2
  return 'rgb(' + Math.round((r + m) * 255) + ',' + Math.round((g + m) * 255) + ',' + Math.round((b + m) * 255) + ')'
}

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

// ---------- 装备前缀纹饰（实时参数化绘制，无贴图） ----------
// 外观 = 部位形状(按词缀 k) × 稀有度颜色(c) × 前缀纹饰(pat/accent，由 engine 的 GEAR_PFX 下发)。
// 所有纹饰都在部位形状的包围盒内叠加，同前缀不同部位呈现统一风格、不同前缀风格差异明显。
function patStripes (ctx, x, y, w, h, ac) {   // 健身狂人：对称双荧光条纹
  ctx.fillStyle = ac
  ctx.fillRect(x + w * 0.16, y, Math.max(1, w * 0.11), h)
  ctx.fillRect(x + w * 0.73, y, Math.max(1, w * 0.11), h)
}
function patBands (ctx, x, y, w, h, ac) {     // 武术大师：束带横线 + 中央小结
  ctx.fillStyle = ac; ctx.globalAlpha = 0.85
  ctx.fillRect(x, y + h * 0.28, w, Math.max(1, h * 0.15))
  ctx.fillRect(x, y + h * 0.62, w, Math.max(1, h * 0.10))
  ctx.globalAlpha = 1
}
function patStuds (ctx, x, y, w, h, ac) {     // 街头王者：斜纹 + 三颗铆钉
  ctx.strokeStyle = ac; ctx.lineWidth = Math.max(1, h * 0.13)
  ctx.beginPath(); ctx.moveTo(x, y + h * 0.80); ctx.lineTo(x + w, y + h * 0.20); ctx.stroke()
  ctx.fillStyle = ac
  for (const fx of [0.18, 0.5, 0.82]) {
    ctx.beginPath(); ctx.arc(x + w * fx, y + h * 0.52, Math.max(0.8, Math.min(w, h) * 0.11), 0, 7); ctx.fill()
  }
}
function patSash (ctx, x, y, w, h, ac) {      // 竞技精英：斜切双色 + 反光边
  ctx.globalAlpha = 0.42; ctx.fillStyle = ac
  ctx.beginPath(); ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill()
  ctx.globalAlpha = 0.9; ctx.strokeStyle = ac; ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + w, y); ctx.stroke()
  ctx.globalAlpha = 1
}
function patHalo (ctx, x, y, w, h, ac) {      // 隐世高手：内圈光环（素雅）
  ctx.strokeStyle = ac; ctx.globalAlpha = 0.6
  ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.10)
  ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w * 0.36, h * 0.36, 0, 0, 7); ctx.stroke()
  ctx.globalAlpha = 1
}
function patRunes (ctx, x, y, w, h, ac) {     // 炼体宗师：符文点阵 + 辉光
  ctx.save(); ctx.shadowColor = ac; ctx.shadowBlur = Math.max(3, Math.min(w, h) * 0.5)
  ctx.fillStyle = ac
  for (let i = 0; i < 5; i++) {
    const px = x + w * (0.16 + 0.17 * i), py = y + h * (i % 2 ? 0.28 : 0.68)
    ctx.beginPath(); ctx.arc(px, py, Math.max(0.7, Math.min(w, h) * 0.08), 0, 7); ctx.fill()
  }
  ctx.restore()
}
const PAT_FN = { stripes: patStripes, bands: patBands, studs: patStuds, sash: patSash, halo: patHalo, runes: patRunes }
// 在包围盒 (x,y,w,h) 上叠加前缀纹饰；plain/未知风格不画
function patDecorate (ctx, pat, accent, x, y, w, h) {
  const fn = PAT_FN[pat]
  if (fn && accent && w > 0.5 && h > 0.5) fn(ctx, x, y, w, h, accent)
}
// 带前缀辉光的填充（宗师件整体微微发光，其余直接填色）
function gearFill (ctx, pat, accent, color) {
  if (pat === 'runes' && accent) {
    ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 4
    ctx.fillStyle = color; ctx.fill(); ctx.restore()
  } else { ctx.fillStyle = color; ctx.fill() }
}

// ---------- 角色模型：参数化人体（fat 体脂 / muscle 肌肉 / sex 性别） ----------// 性别二态只作用于比例与轮廓，不改肤色；sex 取自 members.gender，
// 体脂满意区间另按性别分档（男 15–20% / 女 22–27%，见 scoreBody 的 fatRange）。
function hero(ctx, cx, cy, H, t, o) {
  // 有限值守卫：坐标/身高非有限值（NaN/Infinity）直接跳过绘制，防止沿渐变调用链抛错
  if (!isFinite(cx) || !isFinite(cy) || !isFinite(H) || H <= 0) return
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
  // 装备外观：腿/踝/膝类装备的稀有度色直接染鞋与鞋帮（穿上立即变）
  const feetGear = o.gearList
    ? o.gearList.find(g => g.k === 'leech' || g.k === 'crit' || g.k === 'cry')
    : (o.gear && o.gear.feet ? { c: o.gear.feet } : null)
  const shoeC = (feetGear && feetGear.c) || '#2E3440'
  const shoeHi = (feetGear && feetGear.c) || '#3C4552'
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
        fy2 - legW * 0.18, legW * 1.2, legW * 0.52, shoeC)
    ell(ctx, fx2, fy2 - legW * 0.42, legW * 0.9, legW * 0.3, shoeHi)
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
      if (o.weapon) weapon(ctx, hx2, hy2, H * (o.weaponLen || 0.55), swA, o.weapon, t, o)
    } else if (o.weapon && !swinging && s === 1) {
      // 待机持械：武器随呼吸轻晃
      ell(ctx, ax, sy, armW * (1 + mus * 0.5), armW * (1 + mus * 0.5), skin)
      poly(ctx, [
        [ax - armW, sy + H * 0.01], [ax + armW, sy + H * 0.01],
        [ax + H * 0.045 + armW * 0.6, armEndY], [ax + H * 0.045 - armW * 0.6, armEndY]
      ], skin)
      ell(ctx, ax + H * 0.045 + armW * 0.6, armEndY, armW, armW, '#D8A878')
      weapon(ctx, ax + H * 0.045 + armW * 0.6, armEndY, H * (o.weaponLen || 0.55),
             0.25 + Math.sin(t * 1.6) * 0.05, o.weapon, t, o)
    } else {
      ell(ctx, ax, sy, armW * (1 + mus * 0.5), armW * (1 + mus * 0.5), skin)
      // 行走摆臂：与同侧腿相位相反（自然交叉步态）
      const wph2 = ph + (s > 0 ? Math.PI : 0)
      const asx = walkOn ? Math.sin(wph2) * H * 0.055 * amp : 0
      poly(ctx, [
        [ax - armW, shY + H * 0.03], [ax + armW, shY + H * 0.03],
        [ax + s * H * 0.045 + armW * 0.6 + asx, armEndY - Math.abs(asx) * 0.5],
        [ax + s * H * 0.045 - armW * 0.6 + asx, armEndY - Math.abs(asx) * 0.5]
      ], skin)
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

  // 9. 装备外观覆盖层：12 部位独立画法 × 稀有度颜色 × 前缀纹饰（穿上/卸下立即生效）
  //    o.gearList: [{k 词缀, c 稀有度色, pat 纹饰风格, accent 点缀色}]；兼容旧 o.gear 色表
  if (o.gearList && o.gearList.length) {
    const legX = s => cx + s * H * (0.055 + fat * 0.038) * (F ? 1.10 : 1.00)
    const handX = s => cx + s * (shW + armW * 0.6) + s * H * 0.045 + armW * 0.6
    for (const g of o.gearList) {
      const c = g.c, ac = g.accent
      switch (g.k) {
        case 'critd': {   // 背心：肩线到腰线半透明覆盖 + 中缝拉链高光
          const x0 = cx - shW * 0.92, w0 = shW * 1.84, h0 = waistY - shY - H * 0.005
          ctx.beginPath()
          ctx.moveTo(x0, shY + H * 0.01); ctx.lineTo(x0 + w0, shY + H * 0.01)
          ctx.lineTo(cx + waW * 0.98, waistY); ctx.lineTo(cx - waW * 0.98, waistY)
          ctx.closePath()
          ctx.globalAlpha = 0.55; gearFill(ctx, g.pat, ac, c); ctx.globalAlpha = 1
          ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.35)'
          ctx.beginPath(); ctx.moveTo(cx, shY + H * 0.02); ctx.lineTo(cx, waistY); ctx.stroke()
          patDecorate(ctx, g.pat, ac, x0, shY + H * 0.02, w0, h0 * 0.92)
          break
        }
        case 'aspd%': {  // 腰带：腰线横带 + 扣片
          const bw = Math.max(waW * 1.28, H * 0.10), bh = Math.max(2, H * 0.042)
          ctx.fillStyle = c
          ctx.fillRect(cx - bw / 2, waistY - bh / 2, bw, bh)
          ctx.fillStyle = 'rgba(255,255,255,0.4)'
          ctx.fillRect(cx - bw * 0.08, waistY - bh * 0.7, bw * 0.16, bh * 1.4)
          patDecorate(ctx, g.pat, ac, cx - bw / 2, waistY - bh / 2, bw, bh)
          break
        }
        case 'atk%': {   // 束腰：腰腹双竖带（收紧感）
          const tw = Math.max(2.5, waW * 0.26), ty0 = shY + H * 0.10, th = waistY - ty0
          ctx.globalAlpha = 0.62
          for (const s of [-1, 1]) {
            ctx.fillStyle = c
            ctx.fillRect(cx + s * waW * 0.40 - tw / 2, ty0, tw, th)
            patDecorate(ctx, g.pat, ac, cx + s * waW * 0.40 - tw / 2, ty0, tw, th)
          }
          ctx.globalAlpha = 1
          break
        }
        case 'hp%': {    // 护腕：双前臂环带
          const wy = shY + H * 0.235, wx = Math.max(shW * 0.92, H * 0.075), wr = Math.max(2.2, H * 0.022)
          ctx.lineCap = 'round'
          for (const s of [-1, 1]) {
            ctx.lineWidth = wr; ctx.strokeStyle = c
            ctx.beginPath(); ctx.arc(cx + s * wx, wy, wr * 1.5, 0, 7); ctx.stroke()
            if (ac && g.pat !== 'plain') {
              ctx.lineWidth = Math.max(0.8, wr * 0.4); ctx.strokeStyle = ac
              ctx.beginPath(); ctx.arc(cx + s * wx, wy, wr * 2.1, 0, 7); ctx.stroke()
            }
          }
          break
        }
        case 'regen': {  // 护齿：下颌弧片
          ctx.beginPath()
          ctx.arc(cx, headY + headR * 0.22, headR * 0.74, Math.PI * 0.12, Math.PI * 0.88)
          ctx.lineWidth = Math.max(1.6, headR * 0.26); ctx.strokeStyle = c; ctx.stroke()
          if (ac && g.pat !== 'plain') {
            ctx.lineWidth = Math.max(0.8, headR * 0.08); ctx.strokeStyle = ac
            ctx.beginPath()
            ctx.arc(cx, headY + headR * 0.22, headR * 0.86, Math.PI * 0.20, Math.PI * 0.80)
            ctx.stroke()
          }
          break
        }
        case 'luck': {   // 头带：额部横带
          const hw = headR * 1.92, hh = Math.max(2, headR * 0.30), hx0 = cx - hw / 2, hy0 = headY - headR * 0.50
          ctx.globalAlpha = 0.88; ctx.fillStyle = c
          ctx.fillRect(hx0, hy0, hw, hh)
          ctx.globalAlpha = 1
          patDecorate(ctx, g.pat, ac, hx0, hy0, hw, hh)
          break
        }
        case 'dr': {     // 杠铃片：双肩圆片（肩甲位）
          for (const s of [-1, 1]) {
            const px = cx + s * shW * 0.80, py = shY + H * 0.055, pr = Math.max(2.5, H * 0.046)
            ctx.beginPath(); ctx.arc(px, py, pr, 0, 7)
            ctx.globalAlpha = 0.85; gearFill(ctx, g.pat, ac, c); ctx.globalAlpha = 1
            if (ac && g.pat !== 'plain') {
              ctx.lineWidth = Math.max(0.8, pr * 0.22); ctx.strokeStyle = ac
              ctx.beginPath(); ctx.arc(px, py, pr * 0.62, 0, 7); ctx.stroke()
            }
          }
          break
        }
        case 'spd%': {   // 拳套：双手拳峰包块
          for (const s of [-1, 1]) {
            const px = handX(s), py = armEndY - armW * 0.3
            ctx.beginPath(); ctx.ellipse(px, py, armW * 1.5, armW * 1.15, 0, 0, 7)
            ctx.globalAlpha = 0.85; gearFill(ctx, g.pat, ac, c); ctx.globalAlpha = 1
            if (ac && g.pat !== 'plain') {
              ctx.lineWidth = Math.max(0.8, armW * 0.22); ctx.strokeStyle = ac
              ctx.beginPath(); ctx.moveTo(px - armW, py - armW * 0.4); ctx.lineTo(px + armW, py - armW * 0.4); ctx.stroke()
            }
          }
          break
        }
        case 'range': {  // 握把：手部握持短棒（斜握）
          for (const s of [-1, 1]) {
            const px = handX(s), py = armEndY
            ctx.save(); ctx.translate(px, py); ctx.rotate(s * 0.4)
            ctx.fillStyle = c
            ctx.fillRect(-armW * 0.35, -armW * 1.6, armW * 0.7, armW * 2.4)
            patDecorate(ctx, g.pat, ac, -armW * 0.35, -armW * 1.6, armW * 0.7, armW * 2.4)
            ctx.restore()
          }
          break
        }
        case 'leech': {  // 绑带：双大腿绑带
          const ty = hipY + (footY - hipY) * 0.30, bh = Math.max(2.5, H * 0.048)
          ctx.globalAlpha = 0.82
          for (const s of [-1, 1]) {
            const lx = legX(s)
            ctx.fillStyle = c
            ctx.fillRect(lx - legW * 1.15, ty, legW * 2.3, bh)
            patDecorate(ctx, g.pat, ac, lx - legW * 1.15, ty, legW * 2.3, bh)
          }
          ctx.globalAlpha = 1
          break
        }
        case 'crit': {   // 护踝：双踝环
          const ay = footY - legW * 1.15, ar = Math.max(1.8, legW * 0.75)
          ctx.lineCap = 'round'
          for (const s of [-1, 1]) {
            ctx.lineWidth = Math.max(1.5, legW * 0.42); ctx.strokeStyle = c
            ctx.beginPath(); ctx.ellipse(legX(s), ay, ar, ar * 0.6, 0, 0, 7); ctx.stroke()
            if (ac && g.pat !== 'plain') {
              ctx.lineWidth = Math.max(0.8, legW * 0.16); ctx.strokeStyle = ac
              ctx.beginPath(); ctx.ellipse(legX(s), ay, ar * 1.4, ar * 0.85, 0, 0, 7); ctx.stroke()
            }
          }
          break
        }
        case 'cry': {    // 护膝：双膝环 + 髌骨点
          const ky = hipY + (footY - hipY) * 0.52, kr = Math.max(2, legW * 0.95)
          for (const s of [-1, 1]) {
            ctx.lineWidth = Math.max(1.5, legW * 0.42); ctx.strokeStyle = c
            ctx.beginPath(); ctx.arc(legX(s), ky, kr, 0, 7); ctx.stroke()
            ctx.beginPath(); ctx.arc(legX(s), ky, kr * 0.35, 0, 7)
            ctx.fillStyle = c; ctx.fill()
            if (ac && g.pat !== 'plain') {
              ctx.lineWidth = Math.max(0.8, legW * 0.16); ctx.strokeStyle = ac
              ctx.beginPath(); ctx.arc(legX(s), ky, kr * 1.35, 0, 7); ctx.stroke()
            }
          }
          break
        }
      }
    }
  }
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
  const F = (pts, lum) => poly(ctx, pts, hslStr(215, 7, lum), 'rgba(18,22,28,0.55)', 1.4)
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
    stress:    { wall0: '#1A1A26', wall1: '#0C0C14', fl0: '#30303E', fl1: '#16161E' },
    ember:     { wall0: '#2E1610', wall1: '#160806', fl0: '#3E2012', fl1: '#1E0E08' },   // 熔烬炉心
    grove:     { wall0: '#122616', wall1: '#0A140C', fl0: '#1E3E26', fl1: '#0E2014' }    // 翠孢林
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
  } else if (kind === 'ember') {
    // 熔烬炉心：地面熔池光晕 + 飘升火星 + 墙面炉口
    for (let v = 0; v < 4; v++) {
      const px = W * (0.12 + rnd() * 0.76), py = hor + (H - hor) * (0.25 + rnd() * 0.6)
      const pulse = 0.30 + 0.16 * Math.sin(t * 1.7 + v * 2.2)
      const g = ctx.createRadialGradient(px, py, 1, px, py, W * 0.12)
      g.addColorStop(0, 'rgba(255,140,50,' + pulse.toFixed(3) + ')')
      g.addColorStop(1, 'rgba(255,90,30,0)')
      ell(ctx, px, py, W * 0.12, (H - hor) * 0.10, g)
    }
    for (let i = 0; i < 14; i++) {
      const p2 = ((t * 0.22 + rnd()) % 1)
      const sx = rnd() * W, sy = H - p2 * H
      const sway = Math.sin(t * 3 + i * 1.3) * W * 0.01
      ell(ctx, sx + sway, sy, W * 0.005, W * 0.005,
          'rgba(255,' + (120 + Math.floor(rnd() * 80)) + ',40,' + (0.8 - p2 * 0.6).toFixed(2) + ')')
    }
    // 墙面炉口（橙红发光矩形）
    for (let v = 0; v < 3; v++) {
      const fx = W * (0.15 + rnd() * 0.7), fy = hor * (0.3 + rnd() * 0.45), fw = W * 0.07, fh = hor * 0.12
      poly(ctx, [[fx, fy], [fx + fw, fy], [fx + fw * 0.85, fy + fh], [fx + fw * 0.15, fy + fh]],
          'rgba(40,16,10,0.9)')
      const fl = 0.5 + 0.3 * Math.sin(t * 6 + v * 4)
      ell(ctx, fx + fw / 2, fy + fh * 0.55, fw * 0.32, fh * 0.30, 'rgba(255,110,30,' + fl.toFixed(3) + ')')
    }
  } else if (kind === 'grove') {
    // 翠孢林：荧光蘑菇丛 + 飘浮孢子 + 垂落藤蔓
    for (let v = 0; v < 7; v++) {
      const mx = W * (0.06 + rnd() * 0.88), my = hor + (H - hor) * (0.2 + rnd() * 0.7)
      const cap = W * (0.012 + rnd() * 0.014), stem = (H - hor) * (0.05 + rnd() * 0.05)
      const glow = 0.45 + 0.25 * Math.sin(t * 1.3 + v * 2.6)
      ell(ctx, mx, my, cap * 2.6, cap * 2.6, 'rgba(120,240,140,' + (glow * 0.35).toFixed(3) + ')')
      ctx.fillStyle = 'rgba(200,235,205,0.5)'
      ctx.fillRect(mx - cap * 0.18, my - stem, cap * 0.36, stem)
      ell(ctx, mx, my - stem, cap, cap * 0.6, 'rgba(110,230,130,' + glow.toFixed(3) + ')')
    }
    for (let i = 0; i < 18; i++) {
      const p2 = ((t * 0.08 + rnd()) % 1)
      const sx = rnd() * W, sy = p2 * hor
      ell(ctx, sx, sy, W * 0.0045, W * 0.0045,
          'rgba(150,255,170,' + (0.55 - p2 * 0.3).toFixed(2) + ')')
    }
    for (let v = 0; v < 5; v++) {
      const vx = W * (0.08 + rnd() * 0.84), len = hor * (0.25 + rnd() * 0.45)
      ctx.lineWidth = 1.4
      ctx.strokeStyle = 'rgba(90,180,110,0.35)'
      ctx.beginPath(); ctx.moveTo(vx, 0)
      for (let k = 1; k <= 4; k++) {
        ctx.lineTo(vx + Math.sin(t * 0.8 + v) * W * 0.012 * k, len * k / 4)
      }
      ctx.stroke()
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
  if (o.rot != null) ctx.rotate(o.rot)          // 技能瞄准方向：按弧旋转（rot 已含基准弧偏角）
  else if ((o.dir || 1) < 0) ctx.scale(-1, 1)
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
  g.addColorStop(0, hslStr(hue, 62, 66))
  g.addColorStop(1, hslStr(hue2, 52, 38))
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


module.exports = {
  ell, poly, shadow, aura, crown, seeded, noiseDots, hero, fatBlob, slothWisp, cortisolBeast, plateauGolem, ailmentSprite, lactateSpider, glycationSlime, dehydraWraith, compensateScorpion, inflammationFlame, plateauVine, uricCrystal, lipidDrifter, foamCluster, kyphosisVulture, aptSerpent, fasciaWeb, insomniaBat, radicalSpark, appetiteWorm, anxietySwarm, burnoutColossus, metalGrad, metalDisc, weapon, miniFlame, vignette, scene, fxSlash, fxHit, fxBolt, fxRing, fxCrit, fxPoison, avatar, nameTag,
  clamp01
}

// guard-build-marker: hero finite guard active

});
__define("host",function(module,exports,require){
// 炼体者 · 小程序宿主适配层
//
// H5 版直接操作 DOM：$(id).textContent / .style / .innerHTML / classList，
// 还用了 document.createElement、requestAnimationFrame、localStorage、fetch。
// 小程序里没有 DOM，这一层做三件事：
//   1. 提供"虚拟元素"：写法与 DOM 一致，值先落到内存，再由 flush() 推给页面 setData
//   2. 把 H5 的浏览器 API 映射到小程序：raf / storage / request / 离屏 canvas
//   3. 高频 HUD 合并节流，避免每帧 setData
//
// 这样 engine.js 几乎可以原样保留 H5 的代码（改动点集中在顶部 require 与个别 DOM 列表渲染）。

// ---------- 虚拟元素 ----------
function createElement(id) {
  const styles = {}
  const classes = new Set()
  const el = {
    id: id || '',
    _isVirtual: true,
    textContent: '',
    innerHTML: '',
    className: '',
    title: '',
    value: '',
    children: [],
    style: new Proxy(styles, {
      get(t, k) { return t[k] === undefined ? '' : t[k] },
      set(t, k, v) { t[k] = v; return true }
    }),
    classList: {
      add(n) { classes.add(n) },
      remove(n) { classes.delete(n) },
      contains(n) { return classes.has(n) },
      has(n) { return classes.has(n) },
      toggle(n, force) {
        const on = force === undefined ? !classes.has(n) : !!force
        if (on) classes.add(n); else classes.delete(n)
        return on
      }
    },
    appendChild(c) { this.children.push(c); return c },
    removeChild(c) {
      const i = this.children.indexOf(c)
      if (i >= 0) this.children.splice(i, 1)
      return c
    },
    remove() {
      if (this._parent) this._parent.removeChild(this)
    },
    querySelectorAll() { return [] },
    querySelector() { return null },
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { this[k] = v },
    getAttribute(k) { return this[k] }
  }
  Object.defineProperty(el, 'firstChild', { get() { return this.children[0] || null } })
  Object.defineProperty(el, '_classes', { get() { return classes } })
  return el
}

function pad2(n) { return n < 10 ? '0' + n : String(n) }

/**
 * @param {object} opts
 *   canvas / ctx / dpr / width / height：由页面在 onReady 里取 canvas node 后传入
 *   query：页面参数（onLoad 的 options，补齐 get 方法）
 *   setData：页面 setData
 *   request：{action, data} => Promise  后端调用
 *   storage：{ get(k), set(k,v) }        存档
 *   onExit：需要页面做跳转时回调（如结算后返回）
 */
function createHost(opts) {
  const o = opts || {}
  const els = new Map()
  let pending = null          // 待推送的 HUD 快照
  let flushTimer = null
  let lastFlush = 0
  const FLUSH_GAP = 90        // 最多 ~11 次/秒，肉眼够用且省 setData

  const host = {
    canvas: o.canvas || null,
    ctx: o.ctx || null,
    dpr: Math.min(2, o.dpr || 2),
    width: o.width || 375,
    height: o.height || 667,
    wsBase: o.wsBase || '',        // 合作 WebSocket 基址（play.js 传 api.base()）
    setData: o.setData || function () {},
    onExit: o.onExit || function () {},
    _started: false,

    // ---- 虚拟 DOM ----
    el(id) {
      if (!els.has(id)) {
        const e = createElement(id)
        e._parent = createElement('__root')
        els.set(id, e)
      }
      return els.get(id)
    },
    createEl(tag) { return createElement(tag) },
    raw(id) { return els.get(id) || null },

    // ---- 参数 ----
    query: {
      get(k) {
        const v = (o.query || {})[k]
        return v === undefined || v === null ? null : String(v)
      }
    },

    // ---- 存储 ----
    storage: {
      get(k) {
        try { return wx.getStorageSync('game:' + k) || null } catch (e) { return null }
      },
      set(k, v) {
        try { wx.setStorageSync('game:' + k, v) } catch (e) { /* 超限就放弃，不影响本局 */ }
      }
    },

    // ---- 后端请求：H5 用 fetch(DATA.api)，这里换成 wx.request ----
    request(payload) {
      if (o.request) return o.request(payload)
      return Promise.reject(new Error('未配置后端请求'))
    },

    // ---- 帧循环 ----
    // ⚠ 微信真机的调度源都不可单独信任：
    //   · canvas.requestAnimationFrame：iOS 在 onHide/onShow、页面切换后会静默丢弃回调（不报错，链条断掉）
    //   · setTimeout：PC/工具上稳定，但部分 iOS 环境与屏幕合成存在同步风险
    //   策略：每帧优先挂 canvas rAF（它能保证与合成器同步上屏），同时挂 300ms 看门狗——
    //   rAF 正常回调就清掉看门狗；rAF 被吞（无回调）则由看门狗用 setTimeout 接管。
    //   引擎侧另有秒级自愈看门狗（见 engine.js scheduleFrame），双保险。
    raf(fn) {
      const c = this.canvas
      if (c && typeof c.requestAnimationFrame === 'function') {
        let done = false
        let watch = null
        const finish = () => {
          if (done) return
          done = true
          if (watch) clearTimeout(watch)
          // 统一用 Date.now() 计时：rAF 回调的时间戳在不同运行环境单位不一致
          // （有的是相对页面启动的 ms，有的是 epoch ms），混用会让 dt 变成 ±10^9 级，
          // 物理彻底失控（冷却暴涨/顿帧卡死）。rAF 只负责对齐合成器节拍，时刻一律 Date.now()。
          fn(Date.now())
        }
        try { c.requestAnimationFrame(() => finish()) } catch (e) { /* 看门狗兜底 */ }
        watch = setTimeout(() => finish(), 300)
        return
      }
      return setTimeout(() => fn(Date.now()), 16)
    },

    // ---- 离屏 canvas（幽灵怪染色用） ----
    // 基础库 2.16.1+ 支持 createOffscreenCanvas；老版本返回 null，engine 会降级成"不染色"画法
    offscreen(w, h) {
      try {
        if (typeof wx !== 'undefined' && wx.createOffscreenCanvas) {
          return wx.createOffscreenCanvas({ type: '2d', width: w, height: h })
        }
      } catch (e) { /* 落到下面的兜底 */ }
      if (typeof o.makeOffscreen === 'function') return o.makeOffscreen(w, h)
      return null
    },

    // ---- 音频：预生成 WAV + wx.createInnerAudioContext 池 ----
    // 小程序运行时没有 WebAudio，引擎的程序化合成无法直译；
    // 改为播放 miniprogram/audio/ 下的预合成音效（scripts/gen-game-audio.js 生成）。
    // 每个音效复用一个 InnerAudioContext（重播 = stop→seek(0)→play）。
    _sfxPool: null,
    _bgm: null,
    _muted: false,

    sfx(name) {
      if (this._muted) return
      if (typeof wx === 'undefined' || !wx.createInnerAudioContext) return
      try {
        if (!this._sfxPool) this._sfxPool = {}
        let a = this._sfxPool[name]
        if (!a) {
          a = wx.createInnerAudioContext()
          a.src = '/audio/' + name + '.wav'
          a.obeyMuteSwitch = false
          a.volume = 0.8
          a.onError(() => { /* 音频失败静默（不打断游戏） */ })
          this._sfxPool[name] = a
        }
        a.stop()
        a.seek(0)
        a.play()
      } catch (e) { /* 音频异常不影响游戏 */ }
    },

    // act: 'start'（开局播放，循环）| 'pause' | 'resume' | 'stop'
    bgm(act) {
      if (typeof wx === 'undefined' || !wx.createInnerAudioContext) return
      try {
        if (!this._bgm) {
          const b = wx.createInnerAudioContext()
          b.src = '/audio/bgm.wav'
          b.loop = true
          b.volume = 0.35
          b.obeyMuteSwitch = false
          b.onError(() => { /* 静默 */ })
          this._bgm = b
        }
        const b = this._bgm
        if (act === 'start') { b.seek(0); b.play() }
        else if (act === 'pause') b.pause()
        else if (act === 'resume') b.play()
        else if (act === 'stop') b.stop()
      } catch (e) { /* 静默 */ }
    },

    setMuted(m) {
      this._muted = !!m
      if (this._bgm) {
        try { if (m) this._bgm.pause(); else this._bgm.play() } catch (e) { /* 静默 */ }
      }
    },

    destroyAudio() {
      try {
        if (this._bgm) { this._bgm.stop(); this._bgm.destroy(); this._bgm = null }
        if (this._sfxPool) {
          for (const k in this._sfxPool) { this._sfxPool[k].destroy() }
          this._sfxPool = null
        }
      } catch (e) { /* 静默 */ }
    },

    // ---- UI 推送 ----
    // patch：直接合并到页面 data（低频，弹窗/列表用）
    ui(patch) {
      if (!patch) return
      try { host.setData(patch) } catch (e) { console.warn('setData failed', e) }
    },

    // HUD 每帧都会改虚拟元素，这里做合并 + 节流
    flush(extra) {
      pending = HUD_SNAPSHOT(els, extra || null)
      const now = Date.now()
      if (now - lastFlush >= FLUSH_GAP) {
        lastFlush = now
        const data = pending
        pending = null
        host.setData(data)
      } else if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null
          lastFlush = Date.now()
          if (pending) { const d = pending; pending = null; host.setData(d) }
        }, FLUSH_GAP)
      }
    },

    get(id, prop) {
      const e = els.get(id)
      if (!e) return ''
      if (prop === 'style' || prop === 'width' || prop === 'height') return e.style[prop]
      return e[prop]
    },
    hasClass(id, name) {
      const e = els.get(id)
      return e ? e.classList.has(name) : false
    }
  }

  return host
}

// 把虚拟元素里 HUD 关心的字段抽成一个快照对象，键名对应 wxml 里的 data.hud
function HUD_SNAPSHOT(els, extra) {
  const t = id => {
    const e = els.get(id)
    return e ? e.textContent : ''
  }
  const s = (id, k) => {
    const e = els.get(id)
    return e ? (e.style[k] || '') : ''
  }
  const show = id => {
    const e = els.get(id)
    return e ? e.style.display !== 'none' : false
  }
  const has = (id, c) => {
    const e = els.get(id)
    return e ? e.classList.has(c) : false
  }
  const hud = {
    floor: t('hFloor'),
    kills: t('hKill'),
    cry: t('hCry'),
    weap: t('hWeap'),
    data: t('hData'),
    hpW: s('hpBar', 'width') || '0%',
    hpTxt: t('hpTxt'),
    skName: t('skName'),
    skType: t('skType'),
    skFill: s('skFill', 'height') || '0%',
    skCd: t('skCdTxt'),
    skCdShow: show('skCdTxt'),
    skReady: has('btnSkill', 'ready'),
    jpName: t('jpName'),
    jpFill: s('jpFill', 'height') || '0%',
    jpCd: t('jpCdTxt'),
    jpCdShow: show('jpCdTxt'),
    jpReady: has('btnJump', 'ready'),
    bagCnt: t('bagCnt'),
    bagMax: t('bagMaxN'),
    dbg: t('dbg'),          // bot 调试行（?bot=1 时有值：状态/怪数/帧数/节奏）
    mute: t('btnMute') || '🔊'
  }
  if (extra) Object.assign(hud, extra)
  return { hud }
}

module.exports = { createHost, createElement, pad2 }

});
__define("icons",function(module,exports,require){
// 炼体者 · 技能图标（纯算法绘制，零图片资源）
//
// 技能按钮内的 canvas(type=2d) 由页面在武器切换时调用 drawSkillIcon 重画；
// 只用描线/填色/平移旋转，不用 hsl() 与离屏染色 —— 严格兼容 iOS 原生 canvas
// （历史教训：hsl 颜色串会让原生 canvas 的 addColorStop 抛 invalid params）。
//
// 8 种技能原型（与 WEAPONS[].sk.type 一一对应）+ 跳跃按钮。

const INK = '#E8DFD4'    // 主线：暖白
const HOT = '#E9603A'    // 强调：战橙
const GOLD = '#E8B840'
const CYAN = '#7FC8F0'
const GRN = '#8AC05A'
const PUR = '#C09AE0'

// 箭头（a = 朝向弧度，sz = 半径）
function arrowHead (ctx, x, y, a, sz, col) {
  ctx.beginPath()
  ctx.moveTo(x + Math.cos(a) * sz, y + Math.sin(a) * sz)
  ctx.lineTo(x + Math.cos(a + 2.5) * sz, y + Math.sin(a + 2.5) * sz)
  ctx.lineTo(x + Math.cos(a - 2.5) * sz, y + Math.sin(a - 2.5) * sz)
  ctx.closePath()
  ctx.fillStyle = col
  ctx.fill()
}

// 技能图标：ctx 已按 dpr 缩放，s = 图标逻辑边长（约 34~40）
function drawSkillIcon (ctx, s, type) {
  const c = s / 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const T = type || 'arc'
  if (T === 'arc') {                    // 扇形横斩：扇面 + 刃光
    ctx.fillStyle = 'rgba(233,96,58,0.30)'
    ctx.beginPath(); ctx.moveTo(c, c)
    ctx.arc(c, c, s * 0.38, -Math.PI * 0.85, -Math.PI * 0.15)
    ctx.closePath(); ctx.fill()
    ctx.strokeStyle = HOT; ctx.lineWidth = 2.4
    ctx.beginPath(); ctx.arc(c, c, s * 0.38, -Math.PI * 0.85, -Math.PI * 0.15); ctx.stroke()
    ctx.strokeStyle = INK; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(c - s * 0.30, c - s * 0.24)
    ctx.moveTo(c, c); ctx.lineTo(c + s * 0.30, c - s * 0.24); ctx.stroke()
  } else if (T === 'dash') {            // 冲刺：三连箭头 + 残影线
    ctx.strokeStyle = 'rgba(232,223,212,0.45)'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(c - s * 0.40, c + s * 0.22); ctx.lineTo(c - s * 0.18, c + s * 0.22); ctx.stroke()
    for (let i = 0; i < 3; i++) {
      const x = c - s * 0.18 + i * s * 0.17, sz = s * (0.10 + i * 0.03)
      arrowHead(ctx, x, c - s * 0.10, 0, sz, i === 2 ? HOT : INK)
      ctx.strokeStyle = i === 2 ? HOT : INK; ctx.lineWidth = 2.4
      ctx.beginPath(); ctx.moveTo(x - sz, c - s * 0.10); ctx.lineTo(x, c - s * 0.10); ctx.stroke()
    }
  } else if (T === 'hook') {            // 勾拽：钩形 + 回拉箭头
    ctx.strokeStyle = GOLD; ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.moveTo(c - s * 0.30, c + s * 0.24)
    ctx.quadraticCurveTo(c - s * 0.36, c - s * 0.18, c + s * 0.06, c - s * 0.26)
    ctx.quadraticCurveTo(c + s * 0.34, c - s * 0.30, c + s * 0.28, c + s * 0.02)
    ctx.stroke()
    arrowHead(ctx, c + s * 0.26, c + s * 0.10, Math.PI / 2, s * 0.12, GOLD)
  } else if (T === 'quake') {           // 砸地：下砸箭头 + 地裂
    ctx.strokeStyle = HOT; ctx.lineWidth = 2.6
    ctx.beginPath(); ctx.moveTo(c, c - s * 0.34); ctx.lineTo(c, c - s * 0.06); ctx.stroke()
    arrowHead(ctx, c, c, Math.PI / 2, s * 0.14, HOT)
    ctx.strokeStyle = INK; ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(c - s * 0.34, c + s * 0.26); ctx.lineTo(c - s * 0.10, c + s * 0.20)
    ctx.moveTo(c - s * 0.06, c + s * 0.22); ctx.lineTo(c + s * 0.06, c + s * 0.14)
    ctx.lineTo(c + s * 0.02, c + s * 0.30)
    ctx.moveTo(c + s * 0.10, c + s * 0.20); ctx.lineTo(c + s * 0.34, c + s * 0.26)
    ctx.stroke()
  } else if (T === 'whirl') {           // 旋击：旋风弧 + 内圈
    ctx.strokeStyle = INK; ctx.lineWidth = 2.6
    ctx.beginPath(); ctx.arc(c, c, s * 0.34, 0.4, Math.PI * 1.55); ctx.stroke()
    arrowHead(ctx, c + s * 0.34 * Math.cos(0.4), c + s * 0.34 * Math.sin(0.4), 0.4 + Math.PI / 2, s * 0.11, INK)
    ctx.strokeStyle = 'rgba(233,96,58,0.85)'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(c, c, s * 0.17, Math.PI * 1.1, Math.PI * 2.3); ctx.stroke()
  } else if (T === 'bolt') {            // 三束连击：三向射线 + 箭头
    for (const a of [-0.55, 0, 0.55]) {
      const x2 = c + Math.sin(a) * s * 0.34, y2 = c - Math.cos(a) * s * 0.34
      ctx.strokeStyle = a === 0 ? HOT : INK; ctx.lineWidth = 2.4
      ctx.beginPath(); ctx.moveTo(c, c + s * 0.26); ctx.lineTo(x2, y2); ctx.stroke()
      arrowHead(ctx, x2, y2, -Math.PI / 2 + a, s * 0.11, a === 0 ? HOT : INK)
    }
  } else if (T === 'beam') {            // 贯穿光束：亮芯光条
    ctx.fillStyle = 'rgba(240,216,160,0.30)'
    ctx.fillRect(c - s * 0.42, c - s * 0.10, s * 0.84, s * 0.20)
    ctx.fillStyle = INK
    ctx.fillRect(c - s * 0.42, c - s * 0.035, s * 0.84, s * 0.07)
    ctx.fillStyle = HOT
    ctx.beginPath(); ctx.arc(c - s * 0.42, c, s * 0.08, 0, 7); ctx.fill()
    ctx.beginPath(); ctx.arc(c + s * 0.42, c, s * 0.08, 0, 7); ctx.fill()
  } else if (T === 'splash') {          // 溅射：液滴 + 飞沫
    ctx.fillStyle = GRN
    ctx.beginPath(); ctx.arc(c, c + s * 0.06, s * 0.16, 0, 7); ctx.fill()
    ctx.beginPath()
    ctx.moveTo(c, c - s * 0.30)
    ctx.quadraticCurveTo(c + s * 0.15, c - s * 0.06, c, c - s * 0.06)
    ctx.quadraticCurveTo(c - s * 0.15, c - s * 0.06, c, c - s * 0.30)
    ctx.fill()
    ctx.fillStyle = 'rgba(138,192,90,0.65)'
    ctx.beginPath(); ctx.arc(c - s * 0.26, c - s * 0.16, s * 0.045, 0, 7); ctx.fill()
    ctx.beginPath(); ctx.arc(c + s * 0.27, c - s * 0.20, s * 0.055, 0, 7); ctx.fill()
    ctx.beginPath(); ctx.arc(c + s * 0.32, c + s * 0.16, s * 0.04, 0, 7); ctx.fill()
  } else {                              // 未知原型兜底：星形
    ctx.strokeStyle = INK; ctx.lineWidth = 2.2
    ctx.beginPath()
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + k * Math.PI * 4 / 5
      const x = c + Math.cos(a) * s * 0.32, y = c + Math.sin(a) * s * 0.32
      k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
    }
    ctx.closePath(); ctx.stroke()
  }
}

// 跳跃图标：抛物线轨迹 + 上跃箭头 + 地面线
function drawJumpIcon (ctx, s) {
  const c = s / 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = CYAN; ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(c - s * 0.30, c + s * 0.22)
  ctx.quadraticCurveTo(c, c - s * 0.34, c + s * 0.30, c + s * 0.22)
  ctx.stroke()
  arrowHead(ctx, c, c - s * 0.20, -Math.PI / 2, s * 0.13, CYAN)
  ctx.strokeStyle = 'rgba(232,223,212,0.7)'; ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(c - s * 0.34, c + s * 0.34); ctx.lineTo(c + s * 0.34, c + s * 0.34)
  ctx.stroke()
}

module.exports = { drawSkillIcon, drawJumpIcon }

});
__define("coop",function(module,exports,require){
// 双人实时合作（M-C1）：连接层 —— 引擎与服务器 WebSocket 房间中继之间的桥
//
// 职责：建链（game_token / game_session 鉴权）、建房/加入、心跳、断线重连、收发包。
// 游戏语义（状态广播 10Hz、技能/击杀/层进度事件）由 engine 通过 hooks 处理，本模块不碰游戏状态。
//
// 服务器协议见 deploy/server/lib/coop-ws.js 顶部注释。
const HB_MS = 15000          // 心跳间隔（服务器 45s 静默踢人）
const RETRY_MAX = 8          // 被动断线自动重连次数（合作局中途断开尽量自愈，1.2s~8s 退避）
const RETRY_CAP_MS = 8000

function createCoop ({ request, wsBase, getSession, hooks }) {
  const H = hooks || {}
  let sk = null               // SocketTask（小程序）| WebSocket（H5）
  let closedByUs = false
  let retries = 0
  let hbTimer = null
  let myId = ''
  let room = ''               // 房间码（重连后凭它重新 join）
  let wantJoin = null         // { mode:'create'|'join', code }
  let active = false

  function wsUrl () {
    return String(wsBase || '').replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'
  }

  async function token () {
    const s = getSession && getSession()
    if (s && s !== 'native-login') return s        // H5：直接用 game_session
    const r = await request({ action: 'gameTokenMint', data: {} })
    return r && r.token
  }

  function stopHb () { if (hbTimer) { clearInterval(hbTimer); hbTimer = null } }
  function startHb () {
    stopHb()
    hbTimer = setInterval(() => { send({ t: 'ping' }) }, HB_MS)
    if (hbTimer.unref) hbTimer.unref()
  }

  function send (obj) {
    if (!sk) return
    const str = JSON.stringify(obj)
    try {
      // 双契约：wx SocketTask.send 必须传 {data}（真机上传字符串会静默 fail，
      // 消息发不出去也不抛异常——真机「连接超时」的根因）；浏览器 WebSocket 才收裸字符串。
      if (typeof sk.onOpen === 'function') {
        sk.send({ data: str, fail: e => console.warn('[coop] send fail', e && e.errMsg) })
      } else if (sk.readyState === 1) {
        sk.send(str)
      }
    } catch (e) { /* 未就绪丢弃，状态包下一帧会再发 */ }
  }

  function onMsg (raw) {
    let m = null
    try { m = typeof raw === 'string' ? JSON.parse(raw) : JSON.parse(raw.data) } catch (e) { return }
    if (!m || !m.t) return
    switch (m.t) {
      case 'hi': myId = m.id; if (wantJoin) { const w = wantJoin; send(w.mode === 'create' ? { t: 'create' } : { t: 'join', code: w.code }) } break
      case 'created': room = m.code; active = true; retries = 0; H.onCreated && H.onCreated(m.code, m.id); break
      case 'joined': room = m.code; active = true; retries = 0; H.onJoined && H.onJoined(m); break
      case 'peerJoin': H.onPeerJoin && H.onPeerJoin(m); break
      case 'peerLeft': H.onPeerLeft && H.onPeerLeft(m); break
      case 'host': H.onHost && H.onHost(m); break
      case 'peer': H.onPeer && H.onPeer(m.id, m.d); break
      case 'kicked':
        active = false
        if (m.reason === 'replaced') H.onDown && H.onDown('已在其他设备进入该房间')
        else if (m.reason === 'dissolved') H.onDown && H.onDown('房间已被管理员解散')
        break
      case 'err':
        // 重连期间的 err（如「房间不存在或已解散」）：房间已失效，重试无意义 → 放弃重连
        if (!active && room) { room = ''; retries = RETRY_MAX }
        H.onErr && H.onErr(m.msg || '房间服务异常')
        break
      case 'pong': break
      default: break
    }
  }

  function openSocket () {
    return new Promise(async (resolve, reject) => {
      let t = ''
      try { t = await token() } catch (e) { console.warn('[coop] token 失败', e.message); return reject(new Error('连接凭证获取失败：' + e.message)) }
      const url = wsUrl() + '?t=' + encodeURIComponent(t)
      console.log('[coop] 连接', url.replace(/t=[^&]+/, 't=***'))
      try {
        if (typeof wx !== 'undefined' && wx.connectSocket) {
          sk = wx.connectSocket({ url })
          sk.onOpen(() => resolve())
          sk.onMessage(onMsg)
          sk.onClose(e => { console.log('[coop] socket close', e && e.code); onDown(e) })
          sk.onError(e => { console.log('[coop] socket error', e && (e.errMsg || e.message)); onDown(e) })
        } else if (typeof WebSocket !== 'undefined') {
          sk = new WebSocket(url)
          sk.onopen = () => resolve()
          sk.onmessage = onMsg
          sk.onclose = onDown
          sk.onerror = onDown
        } else return reject(new Error('当前环境不支持 WebSocket'))
      } catch (e) { console.warn('[coop] connectSocket 抛错', e.message); return reject(new Error('连接失败：' + e.message)) }
      setTimeout(() => reject(new Error('连接超时')), 8000)
    })
  }

  function onDown () {
    stopHb()
    if (closedByUs) return
    H.onDown && H.onDown('')     // 空串 = 静默断线（引擎提示轻一点）
    if (!room || retries >= RETRY_MAX) {
      if (active) {              // 重试耗尽才标记失活；期间 UI 显示「重连中」
        active = false
        H.onErr && H.onErr('重连失败 · 请回到房间重新加入')
      }
      return
    }
    retries++
    setTimeout(async () => {
      try { await openSocket() ; send({ t: 'join', code: room }) } catch (e) { H.onErr && H.onErr(e.message) }
    }, Math.min(1200 * retries, RETRY_CAP_MS))
  }

  return {
    // mode: 'create' | 'join'；join 时带 code
    async begin (mode, code) {
      closedByUs = false
      wantJoin = { mode, code: String(code || '').toUpperCase().trim() }
      await openSocket()
      startHb()
      // hi 到达后会自动发 create/join（onMsg 里处理）；8s 保险：没等到 hi 提示
      setTimeout(() => { if (!myId) H.onErr && H.onErr('连接超时，请重试') }, 8500)
    },
    relay (d) { send({ t: 'relay', d }) },
    leave () {
      closedByUs = true
      send({ t: 'leave' })
      stopHb()
      room = ''; active = false; myId = ''
      const t = sk; sk = null
      try {
        // 双契约：wx SocketTask.close 收 {code, reason}；浏览器 WebSocket 收 code 或无参
        if (t && t.close) { if (typeof t.onOpen === 'function') t.close({ code: 1000 }); else t.close() }
      } catch (e) {}
      H.onDown && H.onDown('left')
    },
    isActive: () => active,
    myId: () => myId,
    room: () => room
  }
}

module.exports = { createCoop }

});
__define("engine",function(module,exports,require){
// 炼体者 · 战斗引擎（小程序版）
//
// 由 tools/build-engine-module.js 从 docs/rogue-game-m1.html 迁移而来。
// 业务逻辑与 H5 完全一致；差异只在宿主层（canvas 注入、无 DOM、无 WebAudio、触摸代替键盘）。
// **迁移之后以本文件为准**，不要再跑脚本覆盖。
//
// 调用：const engine = createEngine(host);  engine.start()
const SP = require('./sprites')
const { createCoop } = require('./coop')
const { ell, poly, shadow, aura, crown, seeded, noiseDots, hero, fatBlob, slothWisp, cortisolBeast, plateauGolem, ailmentSprite, lactateSpider, glycationSlime, dehydraWraith, compensateScorpion, inflammationFlame, plateauVine, uricCrystal, lipidDrifter, foamCluster, kyphosisVulture, aptSerpent, fasciaWeb, insomniaBat, radicalSpark, appetiteWorm, anxietySwarm, burnoutColossus, metalGrad, metalDisc, weapon, miniFlame, vignette, scene, fxSlash, fxHit, fxBolt, fxRing, fxCrit, fxPoison, avatar, nameTag, clamp01 } = SP

module.exports = function createEngine (HOST) {
  if (!HOST || !HOST.canvas) throw new Error('createEngine 需要 HOST（含 canvas/ctx）')

'use strict'
/* ================= 基础 ================= */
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
  const pn = COOP.run ? Math.min(6, Math.max(1, coopCount())) : 1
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
// 周赛种子随机：startRace 时用服务器签发的种子接管 rnd（mulberry32），
// 地图布局 / 怪物序列 / 掉落权重全部由种子驱动 —— 同周所有会员同起点竞速。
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

/* ================= 行走障碍 ================= */
// 每层随机撒 5~14 个障碍（层数越深越多）：圆形碰撞体，玩家/怪物推出、弹道越过。
// 生成避开出生点（世界中心 130 内）与已有障碍；换层重建。
const OB_STYLES = {
  stone:     { a: '#3E434C', b: '#262B33', hi: '#5A616C', line: 'rgba(0,0,0,0.35)' },
  metabolic: { a: '#54281A', b: '#33180E', hi: '#6E3A24', line: 'rgba(0,0,0,0.35)' },
  recovery:  { a: '#2E4E68', b: '#1C3040', hi: '#44688A', line: 'rgba(0,0,0,0.35)' },
  stress:    { a: '#30303E', b: '#1C1C28', hi: '#4A4A5E', line: 'rgba(0,0,0,0.35)' },
  ember:     { a: '#3E2012', b: '#241008', hi: '#5C3020', line: 'rgba(0,0,0,0.4)' },
  grove:     { a: '#1E3E26', b: '#122416', hi: '#2E5A38', line: 'rgba(0,0,0,0.35)' }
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
      ctx.strokeStyle = st.line; ctx.lineWidth = 1.5
      ctx.strokeRect(o.x - w2, o.y - h, w2 * 2, h + o.r * 0.5)
    } else if (o.kind === 'crate') {      // 木箱/器械箱：交叉绑带
      const s = o.r * 1.5, y0 = o.y - s * 0.9
      ctx.fillStyle = st.b; ctx.fillRect(o.x - s / 2, y0, s, s)
      ctx.fillStyle = st.a; ctx.fillRect(o.x - s / 2, y0, s, s * 0.22)
      ctx.strokeStyle = st.hi; ctx.lineWidth = 2.5
      ctx.beginPath(); ctx.moveTo(o.x - s / 2, y0); ctx.lineTo(o.x + s / 2, y0 + s)
      ctx.moveTo(o.x + s / 2, y0); ctx.lineTo(o.x - s / 2, y0 + s); ctx.stroke()
      ctx.strokeStyle = st.line; ctx.lineWidth = 1.5
      ctx.strokeRect(o.x - s / 2, y0, s, s)
    } else {                              // 岩石：七边不规则多边形 + 高光棱线
      const pts = []
      for (let k = 0; k < 7; k++) {
        const a = k / 7 * Math.PI * 2
        const rr = o.r * (0.82 + ((k * 37 + o.v * 911) % 10) / 34)
        pts.push([o.x + Math.cos(a) * rr, o.y - o.r * 0.25 + Math.sin(a) * rr * 0.72])
      }
      poly(ctx, pts, st.a, st.line, 1.5)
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
  ['长臂', 'range', 10, '攻击范围 +'], ['幸运', 'luck', 0.10, '掉落率 +'], ['结晶亲和', 'cry', 0.15, '结晶 +']
]
const ITEM_NAMES = ['束腰', '护腕', '腰带', '拳套', '护踝', '背心', '绑带', '护齿', '杠铃片', '握把', '头带', '护膝']
const UPGRADES = [
  { n: '力量刺激', d: '攻击 +15%', f: () => { P.atkMul *= 1.15 } },
  { n: '蛋白质补给', d: '最大生命 +20%，并回复等量', f: () => { P.maxHp *= 1.2; P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.2) } },
  { n: '神经募集', d: '暴击率 +5%', f: () => { P.crit += 0.05 } },
  { n: '爆发节奏', d: '攻击速度 +12%', f: () => { P.atkSpd *= 0.88 } },
  { n: '脚步轻盈', d: '移速 +10%', f: () => { P.spd *= 1.1 } },
  { n: '嗜血本能', d: '击杀回复 2% 最大生命', f: () => { P.leech += 0.02 } },
  { n: '结晶亲和', d: '结晶获取 +20%', f: () => { P.cryMul += 0.2 } },
  { n: '再生体质', d: '每秒回复 1% 最大生命', f: () => { P.regen += 0.01 } },
  { n: '硬化皮肤', d: '受到伤害 -6%', f: () => { P.dr = Math.min(0.6, P.dr + 0.06) } },
  { n: '臂展强化', d: '攻击范围 +25', f: () => { P.range += 25 } }
]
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
  weapon: 'dumbbell', skillCd: 0,           // 当前武器（掉落可换）与技能冷却
  wr: 0, wb: null,                          // 当前武器稀有度 / 属性加成（稀有度越高加成越多）
  bag: [],                                  // 行李包（上限 8：武器 + 装备，开包换装）
  // 成就【负重行者】：单局集齐 4 个大背包 → 隐藏天赋【乾坤袋】（achHp 为天赋生命倍率）
  bigCnt: 0, ach: false, achHp: 1,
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
let CORPSES = []                             // 怪物尸体（倒下动作：旋转+下沉+淡出）
// 跳跃距离 ← 身体数据：肌肉越足跳得越远，体脂越重跳得越近（将来接真实体测：muscle_rate/fat_rate 归一化即可）
function effBody () { return Object.assign({ fat: 0.4, muscle: 0.55, sex: 'm' }, HEROES[heroIdx].o, DT.view || {}, BODY) }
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
function baseAtk () { return (20 + SAVE.tal.atk * 2) * DT.atkMul }
function baseMaxHp () { return (140 + SAVE.tal.hp * 10) * DT.hpMul }
function pMaxHp () { const s = stat('hp%'); return baseMaxHp() * P.achHp * s.mult + s.flat }
function stat (k) { // 词缀累计（含当前武器加成）
  let flat = 0, mult = 1
  if (P.wb && P.wb.k === k) { if (k.endsWith('%')) mult += P.wb.v; else flat += P.wb.v }
  for (const it of P.eq) if (it.k === k) { if (k.endsWith('%')) mult += it.v; else flat += it.v }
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
function hud () {
  $('hFloor').textContent = floor; $('hKill').textContent = kills; $('hCry').textContent = Math.floor(runGain)
  $('hpBar').style.width = Math.max(0, P.hp / pMaxHp() * 100) + '%'
  $('hpTxt').textContent = Math.ceil(Math.max(0, P.hp)) + '/' + Math.round(pMaxHp())
  // 武器与技能按钮
  const wp = WEAPONS[P.weapon]
  $('hWeap').textContent = wp ? wp.n + '（' + wp.cat + '）' : '—'
  if (wp) $('skName').textContent = wp.sk.n
  $('skType').textContent = wp ? wp.sk.type : ''   // 技能原型 → 页面据此重画技能图标（icons.js）
  const max = wp ? wp.sk.cd : 1
  $('skFill').style.height = P.skillCd > 0 ? Math.min(100, P.skillCd / max * 100) + '%' : '0%'
  const cdT = $('skCdTxt')
  if (P.skillCd > 0.05) { cdT.style.display = 'block'; cdT.textContent = Math.ceil(P.skillCd) } else cdT.style.display = 'none'
  $('btnSkill').classList.toggle('ready', P.skillCd <= 0)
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
  HOST.flush()   // 虚拟元素 → 页面 data（内部节流 ~11 次/秒）
}
// 提示条：H5 往 #toasts 塞 DOM，小程序改成数据数组 + rich-text 渲染
let TOAST_SEQ = 0
let TOASTS = []
function toast (html) {
  const item = { id: ++TOAST_SEQ, html }
  TOASTS.push(item)
  if (TOASTS.length > 5) TOASTS.shift()
  HOST.ui({ toasts: TOASTS.slice() })
  setTimeout(() => {
    TOASTS = TOASTS.filter(t => t.id !== item.id)
    HOST.ui({ toasts: TOASTS.slice() })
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
      resumeText: run ? ('继续上次：第 ' + run.floor + ' 层' + (run.kills ? ' · ' + run.kills + ' 杀' : '') + ' · ☁') : '',
      // 周赛（异步步赛）：期号 / 我的最佳 / 前 3 名
      raceWeek: RACE_INFO ? RACE_INFO.week : 0,
      raceBest: RACE_INFO && RACE_INFO.myBest
        ? '我的最佳：第 ' + RACE_INFO.myBest.floor + ' 层 · No.' + RACE_INFO.myBest.myRank
        : '本周未出战',
      raceTop: (RACE_INFO && RACE_INFO.top && RACE_INFO.top.length)
        ? RACE_INFO.top.slice(0, 3).map(r => ({ rank: r.rank, name: r.name, floor: r.floor }))
        : []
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
      loadRaceInfo()                      // 步赛信息预取（成功后自动刷新开始页）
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
    loadRaceInfo()                     // 步赛信息预取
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
async function wardrobeLoad () {
  if (DATA.mode !== 'real') return
  try { WARDROBE = await apiPost('wardrobeGet', DATA.session && DATA.session !== 'native-login' ? { session: DATA.session } : {}) } catch (e) { WARDROBE = null }
}
function wardrobeScore () {
  return weaponScoreOf(P.wb, P.wr) + P.eq.reduce((a, it) => a + itemScore(it), 0)
}
function wardrobePersist (immediate) {
  if (DATA.mode !== 'real' || !P) return
  const payload = () => ({
    session: DATA.session && DATA.session !== 'native-login' ? DATA.session : undefined,
    eq: P.eq.slice(0, 12).map(it => ({ name: it.name, c: it.c, k: it.k, v: it.v, txt: it.txt, pfx: it.pfx || 0, score: itemScore(it) })),
    weapon: WEAPONS[P.weapon] ? WEAPONS[P.weapon].n : '',
    score: wardrobeScore()
  })
  clearTimeout(wardrobeTimer)
  if (immediate) apiPost('wardrobeSave', payload()).catch(() => {})
  else wardrobeTimer = setTimeout(() => apiPost('wardrobeSave', payload()).catch(() => {}), 5000)
}
// 存档装备 → 开局自动穿戴（传奇规则同款：同词缀只取评分最高的一件）
function applyWardrobe () {
  if (!WARDROBE || !Array.isArray(WARDROBE.eq) || !WARDROBE.eq.length) return
  const best = {}
  for (const it of WARDROBE.eq) {
    if (!it || !it.k) continue
    const cur = best[it.k]
    if (!cur || itemScore(it) > itemScore(cur)) best[it.k] = it
  }
  P.eq = Object.keys(best).map(k => Object.assign({}, best[k]))
}
function cloudSave (withRun) {
  if (DATA.mode !== 'real' || !DATA.session) return
  const prevBest = (DATA.save && DATA.save.data && DATA.save.data.bestFloor) || 0
  const payload = {
    v: 2,
    bestFloor: Math.max(prevBest, floor), lastFloor: floor, kills, at: Date.now(),
    bank: SAVE.bank, tal: SAVE.tal
  }
  if (withRun && state === 'play') {
    payload.run = {
      floor, kills, gain: Math.floor(runGain),
      weapon: P.weapon, wr: P.wr || 0,
      bagMax: BAG_MAX, bigCnt: P.bigCnt || 0, ach: !!P.ach,
      hpFrac: Math.max(0.15, Math.min(1, P.hp / pMaxHp())),
      // 只存渲染必需字段，控制体积（服务端上限 32KB）
      eq: P.eq.slice(0, 12).map(it => ({ name: it.name, c: it.c, k: it.k, v: it.v, txt: it.txt, pfx: it.pfx || 0 })),
      bag: P.bag.slice(0, 24).map(e => e.type === 'weapon'
        ? { type: 'weapon', kind: e.kind, rar: e.rar, bon: { k: e.bon.k, v: e.bon.v, txt: e.bon.txt } }
        : { type: 'gear', item: { name: e.item.name, c: e.item.c, k: e.item.k, v: e.item.v, txt: e.item.txt, pfx: e.item.pfx || 0 } })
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
  // iOS 生命周期怪癖）导致 pause 后卡在 STOP=true，这里直接把帧链拉起来，杜绝无声冻结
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
  const hp = f[2] * scale * (o.hpMul || 1), atk = f[3] * ascale * (o.atkMul || 1)
  M.push({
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
  })
  if (OB.length) { const e = M[M.length - 1]; obPush(e, e.r) }   // 出生点避障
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
function spawnWave () {
  initWorld(); genObstacles()          // 每层按当前人数重设世界尺寸/场地形状与障碍布局
  if (COOP.run) {                      // 换层时刷新 HUD 的场地角标（人数变化 → 地图随之缩放）
    try { HOST.ui({ coopCnt: coopCount(), coopArena: ARENA.shape === 'circle' ? '圆形' : '椭圆' }) } catch (e) {}
  }
  MSEQ = 0                             // 归属仲裁序号每层重置（双方同种子 → 初始怪序号一致）
  cleared = false; portal = null
  const isBoss = floor % 5 === 0
  const ghosts = DATA.leaders || []
  // 合作局：怪物血量按并肩人数缩放（×1.5/人，上限 ×2.5），两人的层不会秒空
  const pn = COOP.run ? Math.max(1, COOP.peers.size + 1) : 1
  const coopHp = COOP.run ? 1 + 0.5 * Math.min(3, pn - 1) : 1
  if (isBoss) {
    const fi = Math.floor(rnd() * FAM.length)
    const p = edgePos()
    // 镜像 Boss（← leaderboard 实时第一名）：综合分越高血量越厚（+0~60%），名字实时带分数
    const bm = DATA.boss
    const hpBoost = (bm ? 1 + Math.min(0.6, Math.max(0, (bm.score - 60) / 250)) : 1) * DATA.worldK
    spawnMonster(fi, p.x, p.y, { boss: true, size: 1.5, hpMul: 3.5 * hpBoost * coopHp, atkMul: 1.35 * DATA.worldK })
    if (bm) {
      const mb = M[M.length - 1]
      mb.mname = bm.name + ' 的镜像'; mb.mseed = bm.openid || bm.name; mb.mscore = bm.score
    }
    for (let i = 0; i < 3; i++) { const q = edgePos(); spawnMonster(Math.floor(rnd() * FAM.length), q.x, q.y, { hpMul: 0.6 * coopHp, size: 0.85 }) }
    // 世界 Boss 战：榜单 2、3 名化为「幽灵护法」随首领登场
    ghosts.slice(0, 2).forEach(g => { const q = edgePos(); spawnGhost(g, q.x, q.y) })
    toast('⚠ 首领出现：<b>' + FAM[fi][0] + ' · 首领</b>' + (bm ? ' · 镜像 <b>' + bm.name + '</b> ' + bm.score + ' 分（血量 ×' + hpBoost.toFixed(2) + '）' : '') +
      (ghosts.length ? ' · 世界强度 ×' + DATA.worldK.toFixed(2) : ''))
  } else {
    const n = Math.min(3 + Math.floor(floor * 0.8), 9)
    for (let i = 0; i < n; i++) { const p = edgePos(); spawnMonster(FAM.indexOf(pickFamily()), p.x, p.y, { hpMul: (i < 2 && floor > 2 ? 1.3 : 1) * coopHp }) }
    // 幽灵会员：每层 35% 概率来一位榜单对手（第 2 层起，给新手留缓冲）
    if (floor >= 2 && ghosts.length && (Q.get('ghost') || rnd() < 0.35)) {
      const g = ghosts[Math.floor(rnd() * ghosts.length)]
      const q = edgePos(); spawnGhost(g, q.x, q.y)
      toast('👻 幽灵会员来袭：<b style="color:#B078F0">' + g.name + '</b> ' + g.score + ' 分（击破额外结晶）')
    }
  }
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
  if (!m.boss && !m.sp.immobile && !m.fear && m.hp > 0 && m.hp < m.maxHp * 0.32 && m.fearCd <= 0 && rnd() < 0.16) {
    m.fear = { t: 1.4 + rnd() * 1.2 }
    m.fearCd = 7 + rnd() * 4
    m.cast = null                                   // 恐惧打断施法
    floater(m.x, m.y - m.r - 20, '恐惧!', '#F0E0A0', 14)
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.4, c: '#F0E0A0' })
    SFX.jump()
  }
  if (m.hp <= 0) killMonster(m)
}
function killMonster (m, byPeer) {
  const i = M.indexOf(m); if (i < 0) return; M.splice(i, 1)
  const boss = !!m.boss
  // 首领：慢镜倒下（1.2s 倾倒 + 1.8s 下沉淡出）；普通怪沿用 0.45s + 0.65s
  CORPSES.push({ fam: m.fam, x: m.x, y: m.y, r: m.r, t: 0,
    life: boss ? 3.0 : 1.1, fall: boss ? 1.2 : 0.45, blast: boss ? 0 : 2,
    boss, ghost: !!m.ghost, gfat: m.gfat, gmus: m.gmus, gsex: m.gsex, dir: m.x >= P.x ? 1 : -1 })
  if (CORPSES.length > 18) {   // 首领尸体优先保留，别被后续小怪挤掉
    const bi = CORPSES.findIndex(c => !c.boss)
    CORPSES.splice(bi < 0 ? 0 : bi, 1)
  }
  for (let k = 0; k < 7; k++) PT.push({ x: m.x, y: m.y, vx: (rnd() - 0.5) * 160, vy: (rnd() - 0.5) * 160, t: 0, life: 0.4 + rnd() * 0.3, r: 2 + rnd() * 2, c: '#C9A06A' })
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
  // 敌人归属仲裁：byPeer = 队友先打死（kill 事件带回），本地只做尸体演出，
  // 不计击杀 / 不上收益 / 不掉落 / 不触发家族特性 —— 防止双方重复结算。
  if (byPeer) return
  kills++
  coopRelay({ k: 'kill', mid: (m.gen ? -1 : m.mid), x: Math.round(m.x), y: Math.round(m.y) })
  // 合作专属收益：结晶按并肩人数加成（每 +1 人 ×1.5：2人×1.5 / 4人×2.5 / 6人×3.5）
  const coopGainMul = COOP.run ? 1 + 0.5 * (coopCount() - 1) : 1
  const g = Math.max(1, Math.round(coopGainMul * pCry())); runGain += g
  if (COOP.run && coopGainMul > 1) floater(m.x, m.y - m.r - 26, '👥 ×' + coopGainMul + ' 结晶', '#7AC0E8', 12)
  if (pLeech() > 0) P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * pLeech())
  if (m.boss) { runGain += 5 * pCry(); P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.4); toast('◆ 首领击破！+' + Math.round(5 * pCry()) + ' 结晶 · 回复 40% 生命') }
  // 幽灵会员：额外结晶 + 必掉一件装备（打榜单对手有额外回报）
  if (m.ghost) {
    const bonus = Math.round(3 * pCry())
    runGain += bonus
    dropEquip(m.x, m.y)
    toast('👻 击破幽灵会员 <b style="color:#B078F0">' + (m.mname || '').replace(' · 幽灵', '') + '</b> · +' + bonus + ' 结晶 · 装备掉落')
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.6, S: m.r * 3, c: '#B078F0' })
  }
  // 家族特性
  if (m.sp.split && m.gen === 0) {
    for (let k = 0; k < m.sp.split; k++) spawnMonster(m.fam, m.x + (rnd() - 0.5) * 40, m.y + (rnd() - 0.5) * 40, { mini: true, gen: 1, hpMul: 0.3, size: 0.6, atkMul: 0.7 })
  }
  if (m.sp.explode) {
    if (dist(m, P) < 130) hurtPlayer(m.atk * m.sp.explode, '自爆')
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.5, S: 70 })
    SFX.boom()
  }
  if (m.sp.swarm && M.length < 18 && rnd() < 0.3) spawnMonster(m.fam, m.x + (rnd() - 0.5) * 30, m.y + (rnd() - 0.5) * 30, { mini: true, gen: 1, hpMul: 0.4, size: 0.6 })
  // 掉落：合作局掉率按人数加成（2人×1.35 / 3人×1.7 / 4人×2.05 / 6人×2.75）
  const coopDropMul = COOP.run ? 1 + 0.35 * (coopCount() - 1) : 1
  if (!m.mini && rnd() < (0.10 + pLuck()) * coopDropMul) dropEquip(m.x, m.y)
  // 武器掉落：小怪 7% 概率，首领必掉（掉不同武器 → 拾取切换并获得专属技能）
  if (m.boss || (!m.mini && rnd() < (0.07 + pLuck() * 0.3) * coopDropMul)) dropWeapon(m.x, m.y)
  // 健身包（背包扩容道具）稀有度两档：健身包 +4（小怪 2.5%+幸运 / 首领 40%）、大背包 +8（小怪 0.8%+幸运 / 首领 15%）
  if (m.boss ? rnd() < 0.4 : (!m.mini && rnd() < 0.025 + pLuck() * 0.4)) DR.push({ bagexp: true, big: false, x: m.x + (rnd() - 0.5) * 30, y: m.y + (rnd() - 0.5) * 30, t: 0 })
  else if (m.boss ? rnd() < 0.15 : (!m.mini && rnd() < 0.008 + pLuck() * 0.15)) DR.push({ bagexp: true, big: true, x: m.x + (rnd() - 0.5) * 30, y: m.y + (rnd() - 0.5) * 30, t: 0 })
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
  toast('🎒 拾取 <b style="color:' + (d.big ? '#B078F0' : '#F0B840') + '">' + (d.big ? '大背包' : '健身包') + '</b> · 行李包扩容 ' + old + ' → <b>' + BAG_MAX + '</b> 格' + (BAG_MAX >= 24 ? '（已达上限）' : '') + prog)
  FL.push({ x: P.x, y: P.y - 66, txt: '▲ 行李包扩容 +' + (BAG_MAX - old), c: d.big ? '#B078F0' : '#F0B840', s: 13, t: 0 })
}
// 成就【负重行者】：单局集齐 4 个大背包 → 隐藏天赋【乾坤袋】（负重训练反馈：全属性小幅提升 + 生命全满）
function unlockAch (silent) {
  P.ach = true
  P.atkMul *= 1.12; P.achHp = 1.12; P.atkSpd *= 0.90; P.crit += 0.03; P.luck += 0.10
  P.hp = pMaxHp()
  if (silent) return                     // 从存档恢复：只补状态，不重播特效与提示
  SFX.upgrade()
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.8, S: 120, c: '#F0B840' })
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0.1, life: 0.7, S: 90, c: '#B078F0' })
  shake = Math.min(10, shake + 4)
  toast('🏆 成就达成 <b style="color:#F0B840">负重行者</b>！隐藏天赋【乾坤袋】激活：攻击 +12% · 生命 +12% · 攻速 +10% · 暴击 +3% · 幸运 +10%（生命全满）')
  FL.push({ x: P.x, y: P.y - 84, txt: '🏆 隐藏天赋【乾坤袋】激活!', c: '#F0B840', s: 16, t: 0 })
  paceLog('ACH', 'bigbags=4')
}
function hurtPlayer (dmg, src) {
  if (state !== 'play' || P.invT > 0) return // 全局受击无敌：包围时伤害封顶
  P.invT = 0.5
  const real = dmg * (1 - pDr())
  P.hp -= real; P.hurtT = 0.25; shake = Math.min(10, shake + 3)
  floater(P.x, P.y - 40, '-' + Math.round(real), '#E05A4E', 14)
  SFX.hurt()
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
function itemScore (it) { return gearScore(it.k, it.v) }
function weaponScoreOf (bon, rar) { return bon ? gearScore(bon.k, bon.v) + [0, 6, 14, 24, 40][rar || 0] : 0 }  // 武器另加稀有度底分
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
  // 入行李包（背包满则分解）；点左下 🎒 开包穿戴
  if (P.bag.length < BAG_MAX) {
    P.bag.push({ type: 'gear', item }); SFX.pickup()
    // 装备对比浮字：与已穿同词缀最强值对比（↑更优 / ↓更弱 / 无同词缀已穿），带部位评分差
    const cur = bestEquipped(item.k)
    if (!cur) FL.push({ x: P.x, y: P.y - 76, txt: item.txt + ' 评分' + itemScore(item) + ' · 暂无同词缀已穿', c: '#B8C0CC', s: 11, t: 0 })
    else {
      const up = item.v > cur.v
      const ds = itemScore(item) - itemScore(cur)
      FL.push({ x: P.x, y: P.y - 76, txt: item.txt + ' 评分' + itemScore(item) + (up ? ' ↑' : ' ↓') + (ds > 0 ? '+' : '') + ds + '（已穿 ' + itemScore(cur) + '）', c: up ? '#58C878' : '#E07070', s: 11, t: 0 })
    }
    toast('拾取装备 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + '）· 入包')
  }
  else { const g = 2 + ri; runGain += g; toast('🎒 行李包已满，分解 <span style="color:' + item.c + '">' + item.name + '</span> → ◆' + g) }
  P.hp = Math.min(pMaxHp(), P.hp)
}

/* ================= 流程 ================= */
/* ---------------- 周赛（异步步赛 M-R1） ---------------- */
let RACE = false, RACE_INFO = null, RACE_RUNID = ''
// 局标识（M-R2 一局一票）：开局生成，结算上交；服务端按主键去重防重放
function newRunId () {
  return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
}
// H5 端需带 game_session；小程序端走 wx 登录态，不带 session（服务端 openidFor 回落到票路径）
function raceData (extra) {
  const d = extra || {}
  if (DATA.mode === 'real' && DATA.session && DATA.session !== 'native-login') d.session = DATA.session
  return d
}
// 拉当期步赛信息（期号 + 种子 + 我的最佳 + 前 50 榜），成功后刷新开始页；失败静默（不影响主流程）
async function loadRaceInfo () {
  if (DATA.mode !== 'real') return
  try {
    RACE_INFO = await apiPost('raceInfo', raceData())
    renderStartInfo()
  } catch (e) { console.warn('RACE-ERR|' + e.message) }
}
// 进入步赛：服务器种子接管随机 → 固定第 1 层开跑，死亡即结算上交
async function startRace () {
  if (state === 'play' || state === 'dying') return
  if (DATA.mode !== 'real') { toast('🏟 步赛需真实数据链路 · 请从正式入口进入'); return }
  if (!RACE_INFO) {
    try { RACE_INFO = await apiPost('raceInfo', raceData()) } catch (e) { toast('🏟 步赛暂不可用：' + e.message); return }
  }
  setSeed(RACE_INFO.seed)
  RACE = true
  RACE_RUNID = newRunId()
  startRun(null)
}

/* ---------------- 双人实时合作（M-C1） ---------------- */
// 架构：两端各自本地模拟怪物，WebSocket 房间中继只传 位置/事件/层进度 —— 对延迟最鲁棒。
// 队友技能与清场事件会真实影响本地世界（支援伤害 / 跟随进入下一层），怪物血量按人数缩放。
const COOP = { link: null, code: '', myId: '', host: false, members: [], phase: 'idle', err: '', floor: 1, peers: new Map(), lastSt: 0, run: false }
function coopUI () {
  HOST.ui({ coop: { phase: COOP.phase, code: COOP.code, members: COOP.members.slice(), host: COOP.host, floor: COOP.floor, err: COOP.err } })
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
      break
    case 'skill': coopPartnerSkill(p, d); break
    case 'kill': {
      // 敌人归属仲裁：队友先打死 → 本地同源怪（初始怪按层内序号对应）静默移除，
      // 不计击杀 / 不掉落，防止双方重复结算；动态怪与旧版客户端（无 mid）只出特效
      const mid = Math.floor(+d.mid || -1)
      if (mid >= 0) {
        const m = M.find(x => x.mid === mid)
        if (m) killMonster(m, true)
      } else if (d.x) {
        FX.push({ kind: 'ring', x: Math.max(16, Math.min(WW || 400, +d.x)), y: Math.max(56, Math.min(WH || 700, +d.y)), t: 0, life: 0.4, S: 60, c: '#7AC0E8' })
      }
      break
    }
    case 'clear': {
      // 队友清场：同层时跟随进入下一层（各自本地生成，血量按人数缩放）
      const nf = Math.floor(+d.fl || 0)
      if (state === 'play' && floor === nf) jumpFloor(nf + 1)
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
    COOP.members = [{ id, name: '我（房主）', host: true }]; COOP.err = ''; coopUI()
  },
  onJoined (m) {
    const rejoin = COOP.run && COOP.code === m.code   // 战斗中断线重连（房间码一致才算回到原房）
    COOP.code = m.code; COOP.myId = m.id; COOP.phase = 'room'
    COOP.peers.clear()                                // 重连后 conn id 全部变化，旧映射作废（新的由 peerJoin 重建）
    COOP.members = (m.members || []).map(x => Object.assign({}, x, { name: x.id === m.id ? (x.name || '我') + '（我）' : x.name }))
    COOP.floor = Math.max(m.floor || 1, rejoin ? floor : 1)
    COOP.lastSt = 0                                   // 立即恢复 10Hz 状态广播（不等节流窗口）
    COOP.err = ''; coopUI()
    if (rejoin) toast('✅ 已重连回房间 · 继续并肩战斗')
  },
  onPeerJoin (m) {
    COOP.peers.set(m.id, { name: m.name, host: m.host, x: WW / 2, y: WH / 2, fl: COOP.floor, st: 'join', t: 0, hp: 1, mhp: 1 })
    COOP.members.push({ id: m.id, name: m.name, host: m.host }); coopUI()
    toast('👥 <b>' + (m.name || '队友') + '</b> 加入了房间')
  },
  onPeerLeft (m) {
    COOP.peers.delete(m.id); COOP.members = COOP.members.filter(x => x.id !== m.id); coopUI()
    // reason 由服务端区分：'left' 主动退出 / 其他（down）连接断开，断线者可凭房间码自动重连回来
    toast(m.reason === 'left' ? '👥 队友退出了房间' : '👥 队友连接断开 · 等待其重连…')
  },
  onHost (m) { for (const x of COOP.members) x.host = x.id === m.id; COOP.host = COOP.myId === m.id; coopUI() },
  onErr (msg) { COOP.err = msg; coopUI() },
  onDown (reason) {
    if (reason === 'left') { COOP.phase = 'idle'; COOP.code = ''; COOP.members = []; COOP.peers.clear(); coopUI(); return }
    if (reason) { COOP.err = reason; coopUI(); toast('👥 ' + reason) }
    else toast('👥 连接断开 · 自动重连中…')
  },
  onPeer (id, d) { if (d) coopPeerMsg(id, d) }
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
  } catch (e) { COOP.phase = 'idle'; COOP.err = e.message; coopUI() }
  // 兜底：10s 后仍未进房则回到 idle（连接静默挂起时 UI 不能永远转圈）
  setTimeout(() => { if (COOP.phase === 'busy') { COOP.phase = 'idle'; COOP.err = '连接超时 · 请检查网络后重试'; coopUI() } }, 10000)
}
function coopLeaveRoom () {
  const midRun = COOP.run && (state === 'play' || state === 'choice')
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
  const R = resume && resume.floor ? resume : null
  // 起始层：步赛固定第 1 层（公平竞速）> 合作局对齐房间进度 > ?floor= 调试 > 局内恢复 > 段位起始层
  floor = RACE ? 1
    : COOP.run ? Math.max(1, maxPeerFloor(), COOP.floor || 1)
    : (Q.get('floor') ? +Q.get('floor') : (R ? R.floor : Math.max(1, DT.startFloor || 1)))
  kills = R ? (R.kills || 0) : 0; runGain = R ? (R.gain || 0) : 0; runT0 = Date.now()
  P.eq = R && Array.isArray(R.eq) ? R.eq.slice(0, 12) : []
  if (!R && !RACE) applyWardrobe()   // 非恢复/非步赛局：自动穿上角色档案装备（头/胸/腰/鞋等）
  BAG_MAX = R ? Math.max(8, Math.min(24, R.bagMax || 8)) : 8   // 行李包容量每局重置（恢复局沿用存档值）
  P.weapon = HEROES[heroIdx].w; P.skillCd = 0; P.wr = 0; P.wb = wbon(P.weapon, 0); P.bag = []
  P.bigCnt = 0; P.ach = false; P.achHp = 1   // 成就【负重行者】按局重置（恢复局下面按存档补回）
  if (R) {
    if (WEAPONS[R.weapon]) P.weapon = R.weapon
    P.wr = R.wr || 0; P.wb = wbon(P.weapon, P.wr)
    P.bag = Array.isArray(R.bag) ? R.bag.slice(0, 24) : []
    P.bigCnt = R.bigCnt || 0
  }
  DR = []; PB = []; HITSTOP = 0; AL.length = 0; spawnAllies()
  P.atkMul = 1; P.atkSpd = 1; P.crit = 0.10 + SAVE.tal.crit * 0.01
  P.leech = 0; P.regen = 0; P.dr = 0; P.range = 115; P.luck = 0; P.cryMul = 1
  P.air = 0; P.jumpCd = 0; P.frz = 0; P.slowT = 0; P.poisT = 0; P.dieT = 0
  // 成就状态要在基础属性重置之后补回（unlockAch 是乘算，早调用会被覆盖）
  if (R && R.ach) unlockAch(true)
  P.hp = pMaxHp() * (R && R.hpFrac ? Math.max(0.15, Math.min(1, R.hpFrac)) : 1)
  M = []; E = []; FX = []; FL = []; PT = []; CORPSES = []
  if (R) renderBag()
  spawnWave()
  P.x = WW / 2; P.y = WH / 2                                  // 世界中心出生
  camX = Math.max(0, Math.min(WW - W, P.x - W / 2)); camY = Math.max(0, Math.min(WH - H, P.y - H / 2 - 30))   // 镜头立即对准
  state = 'play'
  HOST.ui({ panel: '' })   // 关掉开始/结算弹窗
  HOST.ui({ race: RACE })  // 步赛进行中角标（HUD 芯片）
  try { HOST.ui({ coopRun: COOP.run, coopCnt: coopCount(), coopArena: COOP.run ? (ARENA.shape === 'circle' ? '圆形' : '椭圆') : '' }) } catch (e) {}
  try { if (!MUTED) HOST.bgm('start') } catch (e) {}   // 开局起 BGM（循环）
  if (RACE) toast('🏟 本周步赛 · 第 ' + RACE_INFO.week + ' 期 · 同种子竞速 · 死亡即结算')
  else if (COOP.run) toast('👥 合作闯关 · 第 ' + floor + ' 层 · ' + ARENA.pn + ' 人' + (ARENA.shape === 'circle' ? '圆形' : '椭圆') + '场地（按人数缩放） · 队友可随时加入')
  else if (R) toast('☁ 继续上次进度：第 ' + floor + ' 层 · 击杀 ' + kills + ' · 行李包 ' + P.bag.length + '/' + BAG_MAX)
  else toast('第 ' + floor + ' 层 · 击败所有怪物开启传送门')
}
function nextFloor () {
  floor++
  refreshData()                       // 装载点：重新拉身体数据（单层内不跳变）
  P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.30)
  M = []; E = []; DR = []; CORPSES = []   // 换层：清掉落与尸体
  P.air = 0; P.frz = 0; P.slowT = 0; P.poisT = 0
  let gain = ''
  if (floor % 3 === 1 && floor > 1) gain = autoUpgrade()
  spawnWave()
  toast('第 ' + floor + ' 层' + (gain ? ' · 训练收获 <b>' + gain + '</b>' : ''))
  if (!RACE) cloudSave(true)          // 步赛局不写可继续进度（中断=放弃，防止换设备续跑破坏种子一致性）
}
// 每 3 层自动选择训练增益（原三选一改为自动）：缺血优先续航，否则优先输出；头顶提示
function autoUpgrade () {
  const low = P.hp / pMaxHp() < 0.6
  const want = low ? ['蛋白质补给', '再生体质', '嗜血本能'] : ['力量刺激', '爆发节奏', '神经募集']
  const pool = UPGRADES.slice(); const picks = []
  for (let i = 0; i < 3; i++) picks.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0])
  const u = want.map(n => picks.find(x => x.n === n)).find(Boolean) || picks[0]
  u.f()
  FL.push({ x: P.x, y: P.y - 76, txt: '▲ 训练收获 · ' + u.n, c: '#E8B840', s: 15, t: 0 })
  FL.push({ x: P.x, y: P.y - 92, txt: u.d, c: '#C8CFD8', s: 11, t: 0 })
  SFX.upgrade()
  paceLog('upgrade', u.n)
  return u.n
}
function die () {
  if (state !== 'play') return
  state = 'dying'                       // 先播倒下动作（0.9s），再弹结算
  P.dieT = 0.9
  paceLog('DEATH', 'gain=' + Math.floor(runGain))
  coopRelay({ k: 'die' })
  SAVE.bank += Math.floor(runGain); if (!BOT) persist()
  cloudSave(false)                      // 死亡结算：写银行/天赋/最佳层，局内进度作废
  SFX.boom()
}
function finishDeath () {               // 倒下动作结束 → 结算面板
  state = 'dead'
  wardrobePersist(true)                // 死亡结算：立即把当前穿戴写进角色档案
  const s = Math.floor((Date.now() - runT0) / 1000)
  DEAD = {
    floor,
    kills,
    time: Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'),
    gain: Math.floor(runGain),
    bank: SAVE.bank,
    ach: P.ach ? '乾坤袋（负重行者 ✓）' : '未达成（大背包 ' + Math.min(4, P.bigCnt) + '/4）',
    data: DATA.mode === 'real' ? ('真实 · ' + DATA.name + ' ' + DATA.score + ' 分')
      : DATA.mode === 'mock' ? '模拟数据' : '本地体态'
  }
  // 步赛结算：层数/击杀/用时上交服务端（只收当期；服务端校验合理性并只保留最佳）
  if (RACE) {
    const rw = RACE_INFO && RACE_INFO.week
    const dur = Math.floor(Date.now() - runT0)
    RACE = false
    HOST.ui({ race: false })
    if (DATA.mode !== 'mock' && !BOT) {
      apiPost('raceSubmit', raceData({ week: rw, floor, kills, durationMs: dur, runId: RACE_RUNID }))
        .then(res => {
          DEAD.race = res
          HOST.ui({ dead: DEAD })
          toast(res.improved
            ? '🏟 步赛成绩已记录 · 当前第 <b>' + res.myRank + '</b> 名'
            : '🏟 步赛：未破个人最佳（第 ' + res.myRank + ' 名）')
        })
        .catch(e => toast('🏟 步赛成绩上交失败：' + e.message))
    }
  }
  renderTalent()
  HOST.ui({ panel: 'dead', dead: DEAD })
}
let DEAD = null
function talCost (t) { return Math.round(t.base * Math.pow(1.6, SAVE.tal[t.k])) }
// 天赋树 → 数据推送（原 renderTalent 往 #talList 塞 DOM 按钮）
function renderTalent () {
  HOST.ui({
    talents: TALENTS.map(t => {
      const cost = talCost(t)
      return { k: t.k, n: t.n, d: t.d, lv: SAVE.tal[t.k], cost, can: SAVE.bank >= cost }
    })
  })
}
// 页面点天赋按钮 → 这里扣费
function buyTalent (k) {
  const t = TALENTS.find(x => x.k === k)
  if (!t) return false
  const cost = talCost(t)
  if (SAVE.bank < cost) return false
  SAVE.bank -= cost
  SAVE.tal[k]++
  persist()
  renderTalent()
  if (DEAD) { DEAD = Object.assign({}, DEAD, { bank: SAVE.bank }); HOST.ui({ dead: DEAD }) }
  hud()
  return true
}

/* ================= 武器系统（掉宝 / 背包 / 技能 / 队友占位） ================= */
let BAG_MAX = 8   // 行李包容量：武器 + 装备混装（健身包扩容道具 +4，上限 20）
function dropWeapon (x, y, force) {
  const pool = Object.keys(WEAPONS).filter(k => k !== P.weapon)
  const kind = force || pool[Math.floor(rnd() * pool.length)]
  const r = rnd(); const rar = r < 0.55 ? 0 : r < 0.82 ? 1 : r < 0.95 ? 2 : 3
  DR.push({ x, y, kind, rar, t: 0, bon: wbon(kind, rar) })   // 稀有度决定属性加成强弱
}
function pickWeapon (d) {   // 拾取 → 行李包（游戏中开包换装）
  if (P.bag.length >= BAG_MAX) { toast('🎒 行李包已满（' + P.bag.length + '/' + BAG_MAX + '）· 开包换装后再拾取'); return }
  DR.splice(DR.indexOf(d), 1)
  SFX.pickup()
  P.bag.push({ type: 'weapon', kind: d.kind, rar: d.rar, bon: d.bon })
  const wp = WEAPONS[d.kind]
  // 武器对比浮字：与当前手持武器加成对比（同词缀比数值，异词缀并列展示），带武器评分
  const dsc = weaponScoreOf(d.bon, d.rar)
  if (P.wb && P.wb.k === d.bon.k) {
    const up = d.bon.v > P.wb.v
    FL.push({ x: P.x, y: P.y - 76, txt: wp.n + ' 评分' + dsc + ' ' + d.bon.txt + (up ? ' ↑ 优于手持' : ' ↓ 弱于手持') + ' ' + fmtV(P.wb.k, P.wb.v), c: up ? '#58C878' : '#E07070', s: 11, t: 0 })
  } else {
    FL.push({ x: P.x, y: P.y - 76, txt: wp.n + ' 评分' + dsc + ' ' + d.bon.txt + '（手持 ' + WEAPONS[P.weapon].n + ' ' + (P.wb ? P.wb.txt : '—') + '）', c: '#B8C0CC', s: 11, t: 0 })
  }
  toast('拾取 <b style="color:' + RAR[d.rar][1] + '">' + RAR[d.rar][0] + ' · ' + wp.n + '</b>（' + d.bon.txt + '）· 左下 🎒 开包换装')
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
}
// 一键清空行李包（只清包内物品，不动手持武器与已穿装备）
function clearBag () {
  if (state !== 'bag') return
  if (!P.bag.length) { toast('包里已经空了'); return }
  const n = P.bag.length
  P.bag = []
  SFX.clear()
  toast('已清空行李包 ' + n + ' 件物品')
  renderBag()
}
function equipWeaponFromBag (bi) {
  const it = P.bag[bi]
  if (!it) return
  const old = { type: 'weapon', kind: P.weapon, rar: P.wr, bon: P.wb }
  P.weapon = it.kind; P.wr = it.rar; P.wb = it.bon; P.skillCd = 0
  P.bag[bi] = old
  SFX.pickup()
  toast('换装 <b style="color:' + RAR[it.rar][1] + '">' + RAR[it.rar][0] + ' · ' + WEAPONS[it.kind].n + '</b>（' + it.bon.txt + '）· 技能【' + WEAPONS[it.kind].sk.n + '】点技能键施放')
  renderBag()
}
function equipGearFromBag (bi) {
  const entry = P.bag[bi]
  if (!entry || !entry.item) return
  const item = entry.item
  // 传奇规则：同部位（同词缀）唯一——穿上必替换，旧件回包（包满则分解）；弱于已穿也允许换（给出提示）
  const cur = P.eq.find(x => x.k === item.k)      // 每部位至多一件
  if (cur) {
    P.bag.splice(bi, 1)
    P.eq.splice(P.eq.indexOf(cur), 1); P.eq.push(item)
    if (P.bag.length < BAG_MAX) P.bag.push({ type: 'gear', item: cur })
    else { runGain += 2; toast('旧装备无处可放，分解 → ◆2') }
    SFX.pickup()
    const up = item.v > cur.v
    toast((up ? '替换强化 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + ' · 评分 ' + itemScore(cur) + ' → <b>' + itemScore(item) + '</b>）'
      : '<b style="color:#E07070">弱于原件</b>，已换上 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + ' < ' + fmtV(cur.k, cur.v) + ' · 评分 ' + itemScore(cur) + ' → ' + itemScore(item) + '）'))
    P.hp = Math.min(pMaxHp(), P.hp)
    renderBag()
  } else if (P.eq.length < EQUIP_CAP) {
    P.bag.splice(bi, 1); P.eq.push(item)
    SFX.pickup()
    toast('穿上 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + ' · 评分 ' + itemScore(item) + '）')
    P.hp = Math.min(pMaxHp(), P.hp)
    renderBag()
  } else toast('装备栏已满（' + EQUIP_CAP + ' 件）· 先脱掉另一件再穿')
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
  const it = P.eq.find(x => x.k === k)
  if (!it) return
  if (P.bag.length >= BAG_MAX) { toast('🎒 背包已满，无法收回'); return }
  P.eq.splice(P.eq.indexOf(it), 1)
  P.bag.push({ type: 'gear', item: it })
  P.hp = Math.min(pMaxHp(), P.hp)
  renderBag()
}
// 背包装备面板 → 数据推送（原 renderDoll + updateBagMeta + renderBag 合并）
function renderBag () {
  const wsc = weaponScoreOf(P.wb, P.wr)
  const eqSum = P.eq.reduce((a, it) => a + itemScore(it), 0)
  const slots = DOLL_SLOTS.map(s => {
    const it = P.eq.find(x => x.k === s.k)
    return it
      ? { k: s.k, label: s.label, filled: true, txt: it.txt, score: itemScore(it), color: it.c, name: it.name }
      : { k: s.k, label: s.label, filled: false, txt: '评分 —', score: 0, color: '', name: '' }
  })
  const items = P.bag.map((entry, bi) => {
    if (entry.type === 'weapon') {
      const wp = WEAPONS[entry.kind]
      const sc = weaponScoreOf(entry.bon, entry.rar)
      const cw = weaponScoreOf(P.wb, P.wr)
      const ds = sc - cw
      return {
        i: bi,
        type: 'weapon',
        color: RAR[entry.rar][1],
        name: RAR[entry.rar][0] + ' · ' + wp.n + '（' + wp.cat + '）',
        sub: '加成 ' + entry.bon.txt + ' · 技能【' + wp.sk.n + '】',
        score: sc,
        delta: (ds > 0 ? '+' : '') + ds,
        deltaColor: ds > 0 ? '#58C878' : ds < 0 ? '#E07070' : '#B8C0CC',
        deltaLabel: '手持 ' + cw
      }
    }
    const it = entry.item
    const sc = itemScore(it)
    const cur = P.eq.find(x => x.k === it.k)          // 同部位（同词缀）已穿件：评分差一目了然
    let delta = '', deltaColor = '#B8C0CC', deltaLabel = '该部位空缺，穿上即得分'
    if (cur) {
      const ds = sc - itemScore(cur)
      delta = (ds > 0 ? '+' : '') + ds
      deltaColor = ds > 0 ? '#58C878' : ds < 0 ? '#E07070' : '#B8C0CC'
      deltaLabel = '同部位 ' + itemScore(cur)
    }
    return {
      i: bi, type: 'gear', color: it.c, name: it.name, sub: it.txt,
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
      slots,
      // 魔兽/传奇式纸娃娃布局：12 槽拆左右两列环抱人物，DOLL_SLOTS 前 6 左列、后 6 右列
      slotsL: slots.slice(0, 6),
      slotsR: slots.slice(6),
      items
    }
  })
  wardrobePersist(false)   // 穿脱装备 → 5s 防抖同步角色档案（供会员间对比）
}
// 已穿装备 → 实时渲染外观列表：外观 = 部位形状(按 k) × 稀有度颜色(c) × 前缀纹饰(pat/accent)
// ⚠ 精简：12 部位全画时「腰 3 件 / 手 3 件 / 腿 3 件」叠在同一小块画布上，颜色互相打架、
//   轮廓糊成一团，反而不好看。默认只画 6 件轮廓大件（头带/背心/肩片/腰带/拳套/腿绑带），
//   其余 6 件小环、短棒、弧片仍生效数值、仍在纸娃娃槽位与角色档案里显示，只是不叠到人物身上。
//   后台「装备外观」= 完整，或 URL ?gear=all，可切回全 12 件。
const GEAR_VISIBLE = ['luck', 'critd', 'dr', 'aspd%', 'spd%', 'leech']
function gearVisuals () {
  const full = DATA.gearVis === 'full' || Q.get('gear') === 'all'
  return P.eq.filter(it => full || GEAR_VISIBLE.indexOf(it.k) >= 0).map(it => {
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
    weapon: P.weapon, weaponLen: 0.55, gearList: gearVisuals()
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
// 技能施放（手动）：8 种原型映射 18 件武器；伤害 = pAtk × mul，可暴击
function castSkill () {
  if (state !== 'play' || P.skillCd > 0) return
  const wp = WEAPONS[P.weapon]; if (!wp) return
  P.skillCd = wp.sk.cd
  const mul = wp.sk.mul
  const hitOne = m => hurtMonster(m, pAtk() * mul * (wp.sk.type === 'arc' && P.weapon === 'mace' ? 1.2 : 1), rnd() < pCrit(), P)
  const aoe = (cx, cy, rad) => { for (const m of M.slice()) if (dist(m, { x: cx, y: cy }) < rad + m.r) hitOne(m) }
  const aim = aimDir()               // 瞄准方向：摇杆 > 最近怪 > 面向
  const dir = aim.x >= 0 ? 1 : -1    // 兼容仅水平参数的旧特效
  const aimA = Math.atan2(aim.y, aim.x)
  const S = wp.sk.type
  SFX.cast()
  coopRelay({ k: 'skill', x: Math.round(P.x), y: Math.round(P.y), skt: S, dmg: Math.round(pAtk() * mul) })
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
    } else { P.skillCd = 0.4 }    // 空放返还大部分冷却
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
      if (RW) {
        // 远程武器：发射弹道，弹着点结算伤害
        const d = dist(best, P) || 1
        PB.push({
          x: P.x, y: P.y - 24,
          vx: (best.x - P.x) / d * RW.spd, vy: (best.y - 20 - (P.y - 24)) / d * RW.spd,
          dmg: pAtk() * (crit ? pCritD() : 1), crit, len: RW.len, c: RW.c, k: P.weapon, t: 0
        })
        SFX.shoot()
      } else {
        hurtMonster(best, pAtk() * (crit ? pCritD() : 1), crit, P)
        FX.push({ kind: 'slash', x: best.x, y: best.y, t: 0, life: 0.26, S: 30, dir: best.x >= P.x ? 1 : -1 })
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
  // 武器技能（J 键 / 按钮，冷却内无效）与跳跃（K / Shift / 按钮）
  P.skillCd = Math.max(0, P.skillCd - dt)
  if (keys['j'] || keys['e'] || keys[' ']) castSkill()
  if (keys['k'] || keys['shift']) castJump()
  if (BOT) { // bot：≥3 只怪逼近时自动跳跃脱困
    let near = 0
    for (const m of M) if (dist(m, P) < 100) near++
    if (near >= 3 && P.jumpCd <= 0) castJump()
  }
  // 武器掉落：触碰拾取
  for (let i = DR.length - 1; i >= 0; i--) {
    const d = DR[i]; d.t += dt
    if (dist(d, P) < 26) d.bagexp ? pickBagExp(d) : pickWeapon(d)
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
  // 场地边界：每帧末把所有实体拉回可行走范围（椭圆/圆形竞技场，视觉与逻辑一致）
  clampArena(P, 20)
  for (const m of M) clampArena(m, 16)
  for (const a of AL) clampArena(a, 16)
  for (const d of DR) clampArena(d, 16)
  if (portal) clampArena(portal, 60)
  camUpdate(dt)   // 镜头平滑跟随（世界边界钳制）
  // 过关判定
  if (!cleared && M.length === 0) {
    cleared = true
    runGain += floor
    toast('第 ' + floor + ' 层肃清 ◆+' + floor + ' · 传送门已开启')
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
    toast('🗺 传送门在小地图上以金点标出')
  }
  if (portal && dist(P, portal) < 34) {
    paceLog('clear', 'gain=' + Math.floor(runGain)); portal = null
    // 合作专属通关奖励：每层额外结晶（按并肩人数 2◆/人）
    if (COOP.run) {
      const bonus = 2 * coopCount()
      runGain += bonus
      floater(P.x, P.y - 84, '👥 合作通关 +' + bonus + '◆', '#7AC0E8', 15)
      SFX.pickup()
    }
    coopRelay({ k: 'clear', fl: floor }); nextFloor()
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
  scene(ctx, WW, WH, t, sk)
  if (isLight) { ctx.fillStyle = 'rgba(242,240,234,0.30)'; ctx.fillRect(0, 0, WW, WH) }
  drawArena(ctx, t)   // 可行走范围（合作局圆形/椭圆，随人数缩放）画在实体之下
  ctx.fillStyle = isLight ? 'rgba(60,55,40,0.10)' : 'rgba(255,255,255,0.05)'
  ctx.font = '700 120px sans-serif'; ctx.textAlign = 'center'
  ctx.fillText(String(floor), WW / 2, WH / 2 + 40)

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
    ctx.fillStyle = 'rgba(226,161,60,0.85)'; ctx.font = '12px sans-serif'
    ctx.fillText('下一层 ▼', portal.x, portal.y - 38)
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
    if (c.ghost) hero(ctx, 0, -c.r * 0.55, c.r * 2.9, 0, { fat: c.gfat || 0.3, muscle: c.gmus || 0.5, sex: c.gsex || 'm' })
    else FAM[c.fam][1](ctx, 0, -c.r * 1.05, c.r * 2.2, 0, {})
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
    if (m.flash > 0) ctx.globalAlpha = 0.55 + Math.sin(t * 60) * 0.25
    f[1](ctx, 0, -m.r * 1.05, m.r * 2.2, t, m.enraged ? { rage: true } : {})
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
    if (m.flash > 0) { ctx.globalAlpha = 0.4; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1 }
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
  const ho = Object.assign({}, HEROES[heroIdx].o, BODY)
  ho.step = P.walkT; ho.moveAmp = P.moveAmp; ho.face = P.face
  ho.gearList = gearVisuals()   // 穿戴装备即时外观（12 部位独立画法 × 前缀纹饰）
  if (P.weapon) { ho.weapon = P.weapon; ho.weaponLen = 0.55 }
  if (P.swingT > 0) ho.atk = 1 - P.swingT / 0.30
  hero(ctx, P.x, P.y, 78, t, ho)
  ctx.restore()
  ctx.globalAlpha = 1
  // 控制状态着色：冻结蓝 / 减速蓝滴 / 中毒绿雾
  if (P.frz > 0) { ctx.globalAlpha = 0.30; ell(ctx, P.x, P.y, 26, 34, '#9AD8F0'); ctx.globalAlpha = 1 }
  else if (P.slowT > 0) { ctx.globalAlpha = 0.18; ell(ctx, P.x, P.y, 24, 32, '#7FB0D0'); ctx.globalAlpha = 1 }
  else if (P.poisT > 0) { ctx.globalAlpha = 0.18; ell(ctx, P.x, P.y, 24, 32, '#8AC05A'); ctx.globalAlpha = 1 }
  // 队友（多人在线占位）：同款渲染 + 会员名牌
  for (const a of AL) {
    shadow(ctx, a.x, a.y + 40, 28, 0.22)
    const ao = Object.assign({ step: a.walkT, moveAmp: a.moveAmp, face: a.face, weapon: a.w, weaponLen: 0.55 }, a.o)
    if (a.swingT > 0) ao.atk = 1 - a.swingT / 0.30
    hero(ctx, a.x, a.y, 74, t, ao)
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
    weapon(ctx, d.x, yy - 8, 38, 0.5, d.kind, t, {})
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
  for (const l of FL) {
    ctx.globalAlpha = 1 - l.t / 0.9
    ctx.font = '700 ' + l.s + 'px sans-serif'
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(l.txt, l.x + 1, l.y + 1)
    ctx.fillStyle = l.c; ctx.fillText(l.txt, l.x, l.y)
  }
  ctx.globalAlpha = 1
  ctx.restore()   // 世界层结束（镜头/屏震归零）——以下为屏幕空间覆盖层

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

// 小地图：世界缩略 + 视口框 + 实体点（世界不存在或与屏幕等大时不画）
// 合作队友绘制：位置插值平滑 + 状态淡出（6s 无更新即隐藏）
function coopDrawPartner (ctx, p, t) {
  const now = Date.now()
  if (!p.t || now - p.t > 6000) return
  if (p.fl !== floor) return
  if (!isFinite(p.x) || !isFinite(p.y)) return
  if (p.ix == null) { p.ix = p.x; p.iy = p.y }
  p.ix += (p.x - p.ix) * 0.25; p.iy += (p.y - p.iy) * 0.25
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
    ctx.fillText('⏸ 已暂停 · 点按屏幕继续', W / 2, H / 2 + 5)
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
      const vw = DT.view || {}
      coopRelay({
        k: 'st', x: Math.round(P.x), y: Math.round(P.y),
        hp: Math.round(Math.max(0, P.hp)), mhp: Math.round(pMaxHp()),
        fl: floor, st: state, wep: P.weapon,
        skt: (WEAPONS[P.weapon] && WEAPONS[P.weapon].sk) ? WEAPONS[P.weapon].sk.type : '',
        fat: vw.fat || 0.4, mus: vw.muscle || 0.5, sex: vw.sex || 'm'
      })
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
  initData()
  startWatchdog()     // 秒级自愈看门狗：任何原因导致的帧链断裂都会被自动续上
  scheduleFrame()
}

/* ================= 调试启动 ================= */
if (Q.get('floor')) floor = +Q.get('floor')
function autoStartDebug () {   // ?autostart=1：跳过开始页直接开局（截图/仿真验收用）
  if (Q.get('hp')) { SAVE.tal.hp = +Q.get('hp') }
  initWorld()
  P.hp = pMaxHp(); P.x = WW / 2; P.y = WH / 2
  P.weapon = HEROES[heroIdx].w; P.skillCd = 0; P.wr = 0; P.wb = wbon(P.weapon, 0)
  DR = []; PB = []; HITSTOP = 0; AL.length = 0; spawnAllies()
  spawnWave(); state = 'play'; HOST.ui({ panel: '' })
  if (Q.get('drop')) Q.get('drop').split(',').forEach((k, i) => { if (WEAPONS[k]) P.bag.push({ type: 'weapon', kind: k, rar: Math.min(3, i % 4), bon: wbon(k, Math.min(3, i % 4)) }) })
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
    // 页面切后台/被盖住时暂停，回来再续（避免后台空转渲染）
    pause: () => {
      if (STOP) return
      STOP = true
      try { HOST.bgm('pause') } catch (e) {}
      drawPaused()          // 画面上留可见提示；触摸屏幕（onPointerDown）会自动复活
    },
    resume: () => {
      if (!STOP) return
      STOP = false
      last = Date.now()
      try { if (!MUTED) HOST.bgm('resume') } catch (e) {}
      scheduleFrame()
    },
    destroy: () => {           // 页面卸载：停看门狗 + 停帧链 + 释放音频，页面可置空 engine 引用
      STOP = true
      if (WATCHDOG) { clearInterval(WATCHDOG); WATCHDOG = null }
      try { if (COOP.link) COOP.link.leave() } catch (e) {}
      try { HOST.destroyAudio() } catch (e) {}
    },
    // 输入
    onPointerDown,
    onPointerMove,
    onPointerUp,
    // 按钮
    castSkill,
    castJump,
    renderDollTo,
    openBag,
    closeBag,
    startRun,
    startRace,
    // 双人合作（M-C1）
    coopCreate: () => coopOpen('create'),
    coopJoin: code => coopOpen('join', code),
    coopStartRun,
    coopLeaveRoom,
    coopLeave: coopLeaveRoom,
    resumeRun: () => { const r = runOfSave(); if (r) startRun(r) },
    toggleMute: () => { MUTED = !MUTED; $('btnMute').textContent = MUTED ? '🔇' : '🔊'; try { HOST.setMuted(MUTED) } catch (e) {} ; if (!MUTED) SFX.click(); hud() },
    // 状态查询（页面渲染弹窗用）
    state: () => state,
    // 调试/测试钩子：怪物实时状态（仅自动化测试用，生产不调用）
    dbgMon: () => M,
    dbgP: () => P,   // 测试钩子：玩家实时状态
    dbgSpawn: (f, x, y) => spawnMonster(f, x, y),          // 测试钩子：定向生成怪物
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
    useBagItem: (i) => {
      const entry = P.bag[i]
      if (!entry) return
      if (entry.type === 'weapon') equipWeaponFromBag(i)
      else equipGearFromBag(i)
    },
    buyTalent,
    unequipSlot,
    // 调试/验收：当前状态摘要
    debugState: () => ({ state, floor, kills, monsters: M.length, hp: Math.round(P.hp) })
  }
}

});
