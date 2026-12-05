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

// 副手空位：虚线圈 + 加号，表示「这里还能装一把副手武器」。
// 1.8.5：未装备副手时不能再兜底成 arc（剑气斩）图标，否则会被误认成副手是剑。
function drawOffEmpty (ctx, s) {
  const c = s / 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgba(232,223,212,0.34)'
  ctx.lineWidth = 1.8
  try { ctx.setLineDash([3, 3]) } catch (e) { /* 老环境不支持就用实线圈 */ }
  ctx.beginPath(); ctx.arc(c, c, s * 0.30, 0, Math.PI * 2); ctx.stroke()
  try { ctx.setLineDash([]) } catch (e) {}
  ctx.strokeStyle = 'rgba(232,223,212,0.55)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(c - s * 0.10, c); ctx.lineTo(c + s * 0.10, c)
  ctx.moveTo(c, c - s * 0.10); ctx.lineTo(c, c + s * 0.10)
  ctx.stroke()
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

module.exports = { drawSkillIcon, drawJumpIcon, drawOffEmpty }
