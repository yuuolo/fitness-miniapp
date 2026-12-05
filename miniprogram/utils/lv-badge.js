/**
 * LV 标徽程序化绘制算法 v3（排位边框风，唯一真源）
 * 小程序与 H5 demo 共用；不依赖任何图片资源或图标字体。
 *
 * 设计原则（源自王者/LoL 段位徽分析的落地版）：
 *   1. 主体是「框」不是「牌」：粗金属外框 + 深色内场 + 中央浮雕数字
 *   2. 单一核心符号：无星刻无碎饰，一眼一个记忆点
 *   3. 轮廓恒定、装饰累进：纯框 → 铆钉 → 翼 → 宝石 → 王冠
 *   4. 低段哑光、高段高对比：反光强度随段位递增
 *
 * 段位 → 材质与装饰：
 *   1-2   青铜（哑光，无饰）
 *   3-4   白银（框角铆钉）
 *   5-6   黄金（+两侧翼饰）
 *   7-8   铂金（翼加大 + 亮边）
 *   9     钻石（+内场蓝宝石）
 *   10    王者（+顶部王冠 + 红宝石，框转赤金）
 *
 * 用法（小程序 canvas 2d）：
 *   const dpr = wx.getWindowInfo().pixelRatio
 *   canvas.width = size * dpr; canvas.height = size * dpr
 *   ctx.scale(dpr, dpr)
 *   drawBadge(ctx, { level: 5, size })
 */

// 段位称号（与 docs/数值成长表.md 表1 对齐）
const TIERS = [
  { lv: 1, name: '迷雾行者' },
  { lv: 2, name: '见习者' },
  { lv: 3, name: '锻炼者' },
  { lv: 4, name: '训练者' },
  { lv: 5, name: '强者' },
  { lv: 6, name: '精英' },
  { lv: 7, name: '大师' },
  { lv: 8, name: '宗师' },
  { lv: 9, name: '传奇' },
  { lv: 10, name: '满分试炼' }
]

// 金属材质表：[暗, 中, 亮, 高光] + 内场深色 field（tier 染色的近黑底，让数字浮出来）
const METALS = {
  bronze:   { dark: '#3D2712', mid: '#7A4E22', lite: '#A96F2E', glow: '#E8B366', field: '#221608' },
  silver:   { dark: '#464B53', mid: '#767E89', lite: '#9FA8B3', glow: '#DCEDDE', field: '#191C21' },
  gold:     { dark: '#6B4706', mid: '#BE8C0C', lite: '#F0C33C', glow: '#FFEFAF', field: '#241A05' },
  platinum: { dark: '#2E4A66', mid: '#7FA3C0', lite: '#BFDCEE', glow: '#EAF7FF', field: '#101E2C' },
  diamond:  { dark: '#173E66', mid: '#3D8ECB', lite: '#8AC8EE', glow: '#DDF3FF', field: '#0A1D30' },
  king:     { dark: '#5E2C06', mid: '#C9720E', lite: '#F2B33C', glow: '#FFE08A', field: '#261105' }
}

const LV_METAL = ['bronze', 'bronze', 'silver', 'silver', 'gold', 'gold',
  'platinum', 'platinum', 'diamond', 'king']

const FONT = "'PingFang SC', 'Helvetica Neue', 'Microsoft YaHei', sans-serif"

function clampLevel(level) {
  const n = Math.round(Number(level) || 1)
  return Math.min(10, Math.max(1, n))
}

function tierOf(level) {
  return TIERS[clampLevel(level) - 1]
}

function metalOf(level) {
  return METALS[LV_METAL[clampLevel(level) - 1]]
}

/** 金属带渐变：暗→中→亮→中→暗 五段，反光强度由 hi 参数控制（高段更亮） */
function metalFill(ctx, S, y0, y1, m, hi) {
  const g = ctx.createLinearGradient(0, y0 * S, 0, y1 * S)
  g.addColorStop(0.00, m.dark)
  g.addColorStop(0.26, m.mid)
  g.addColorStop(0.50, hi ? m.glow : m.lite)
  g.addColorStop(0.74, m.mid)
  g.addColorStop(1.00, m.dark)
  return g
}

/**
 * 排位盾框轮廓（恒定，全段位共用）：
 * 顶部平边 + 双侧 45° 切角 + 垂直侧边 + 长斜线收底尖 —— LoL 边框式的「宽肩收尖」
 */
function framePath(ctx, S, scale) {
  const k = scale || 1
  const cx = S / 2, cy = S * 0.48
  const pts = [
    [0.17, 0.09], [0.83, 0.09],   // 顶边
    [0.92, 0.18],                  // 右上切角
    [0.92, 0.50],                  // 右侧边
    [0.50, 0.93],                  // 底尖（长斜线）
    [0.08, 0.50],                  // 左侧边
    [0.08, 0.18]                   // 左上切角
  ]
  ctx.beginPath()
  pts.forEach(([px, py], i) => {
    const x = cx + (px * S - cx) * k
    const y = cy + (py * S - cy) * k
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.closePath()
}

/** 翼饰：两侧后掠双尖翼（画在框后面，只露主体之外的尖端） */
function wingPath(ctx, S, side) {
  const cx = S / 2
  const s = side === 'L' ? 1 : -1
  ctx.beginPath()
  ctx.moveTo(cx + s * S * 0.14, S * 0.32)
  ctx.lineTo(cx + s * S * 0.485, S * 0.14)
  ctx.lineTo(cx + s * S * 0.43, S * 0.32)
  ctx.lineTo(cx + s * S * 0.485, S * 0.48)
  ctx.quadraticCurveTo(cx + s * S * 0.26, S * 0.54, cx + s * S * 0.14, S * 0.52)
  ctx.closePath()
}

/** 菱形/圆形宝石 */
function gem(ctx, x, y, r, shape) {
  ctx.beginPath()
  if (shape === 'round') ctx.arc(x, y, r, 0, Math.PI * 2)
  else {
    ctx.moveTo(x, y - r)
    ctx.lineTo(x + r * 0.72, y)
    ctx.lineTo(x, y + r)
    ctx.lineTo(x - r * 0.72, y)
    ctx.closePath()
  }
}

/**
 * @param ctx  CanvasRenderingContext2D（调用方已按 dpr 缩放）
 * @param opts { level, size, theme, label }
 *   兼容说明：v1/v2 的 pips 参数已废弃（设计裁剪），传入将被忽略
 */
function drawBadge(ctx, opts) {
  const o = opts || {}
  const S = o.size || 120
  const level = clampLevel(o.level)
  const m = metalOf(level)
  const cx = S / 2
  // 装饰累进开关
  const hasRivets = level >= 3
  const wingScale = level >= 7 ? 1 : level >= 5 ? 0.9 : 0
  const hi = level >= 7            // 高段位反光增强

  ctx.save()
  ctx.lineJoin = 'round'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // 1. 翼饰（LV5+，藏在框后，只露尖端）+ 羽片分割线（v4：让翼有羽毛层次而不是一整片）
  if (wingScale > 0) {
    for (const side of ['L', 'R']) {
      const s = side === 'L' ? 1 : -1
      wingPath(ctx, S, side)
      ctx.fillStyle = metalFill(ctx, S, 0.12, 0.52, m, hi)
      ctx.fill()
      ctx.lineWidth = Math.max(0.5, S * 0.007)
      ctx.strokeStyle = 'rgba(0,0,0,0.4)'
      ctx.stroke()
      // 羽片线：两道从根部斜向外缘的暗线，把翼分成三片羽
      ctx.beginPath()
      ctx.moveTo(cx + s * S * 0.15, S * 0.375)
      ctx.lineTo(cx + s * S * 0.455, S * 0.245)
      ctx.moveTo(cx + s * S * 0.15, S * 0.455)
      ctx.lineTo(cx + s * S * 0.435, S * 0.35)
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'
      ctx.lineWidth = Math.max(0.5, S * 0.005)
      ctx.stroke()
      if (hi) {
        ctx.lineWidth = Math.max(0.4, S * 0.004)
        ctx.strokeStyle = m.glow
        ctx.globalAlpha = 0.5
        ctx.stroke()
        ctx.globalAlpha = 1
      }
    }
  }

  // 2. 金属外框（主体）：粗渐变带
  framePath(ctx, S, 1)
  ctx.fillStyle = metalFill(ctx, S, 0.07, 0.95, m, hi)
  ctx.fill()
  ctx.lineWidth = Math.max(0.75, S * 0.012)
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'
  ctx.stroke()

  // 3. 框面高光棱线：左上受光斜面
  ctx.beginPath()
  ctx.moveTo(S * 0.17, S * 0.09)
  ctx.lineTo(S * 0.83, S * 0.09)
  ctx.lineTo(S * 0.92, S * 0.18)
  ctx.lineTo(S * 0.86, S * 0.24)
  ctx.lineTo(S * 0.19, S * 0.24)
  ctx.lineTo(S * 0.11, S * 0.19)
  ctx.closePath()
  ctx.fillStyle = 'rgba(255,255,255,' + (hi ? 0.30 : 0.16) + ')'
  ctx.fill()

  // 4. 深色内场（数字的暗底）：径向光让中心微亮、边缘压暗，再叠内斜面棱线与光边
  framePath(ctx, S, 0.80)
  ctx.fillStyle = m.field
  ctx.fill()
  // 径向明暗：中心 +10% 白，边缘压暗 25%，出「内凹底盘」体积感
  const rg = ctx.createRadialGradient(cx, S * 0.40, S * 0.04, cx, S * 0.40, S * 0.44)
  rg.addColorStop(0, 'rgba(255,255,255,0.10)')
  rg.addColorStop(0.7, 'rgba(255,255,255,0)')
  rg.addColorStop(1, 'rgba(0,0,0,0.28)')
  framePath(ctx, S, 0.80)
  ctx.fillStyle = rg
  ctx.fill()
  // 框与内场之间的内斜面棱线（v4：双层框的暗缝）
  framePath(ctx, S, 0.885)
  ctx.lineWidth = Math.max(0.5, S * 0.007)
  ctx.strokeStyle = 'rgba(0,0,0,0.5)'
  ctx.stroke()
  // 内场光边
  framePath(ctx, S, 0.80)
  ctx.lineWidth = Math.max(0.5, S * 0.006)
  ctx.strokeStyle = m.glow
  ctx.globalAlpha = 0.45
  ctx.stroke()
  ctx.globalAlpha = 1

  // 5. 框角铆钉（LV3+）：四颗小圆钉嵌在框带上
  if (hasRivets) {
    const rivets = [
      [0.225, 0.125], [0.775, 0.125],
      [0.115, 0.36], [0.885, 0.36]
    ]
    rivets.forEach(([rx, ry]) => {
      gem(ctx, rx * S, ry * S, S * 0.016, 'round')
      ctx.fillStyle = m.glow
      ctx.globalAlpha = 0.9
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.lineWidth = Math.max(0.4, S * 0.004)
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'
      ctx.stroke()
    })
  }

  // 6.（LV10 王冠移至名牌之后绘制，见步骤 7.6）

  // 7. LV 名牌（v4）：框顶金属匾额，LV 字号加倍并做錾刻——升级为第二识别符
  if (o.label !== false) {
    // 匾额两侧衬带（暗色折角，制造匾额压在框上的层次）
    for (const s of [1, -1]) {
      ctx.beginPath()
      ctx.moveTo(cx + s * S * 0.29, S * 0.075)
      ctx.lineTo(cx + s * S * 0.235, S * 0.11)
      ctx.lineTo(cx + s * S * 0.29, S * 0.155)
      ctx.closePath()
      ctx.fillStyle = 'rgba(0,0,0,0.5)'
      ctx.fill()
    }
    // 匾额本体：切角矩形，金属渐变 + 描边
    ctx.beginPath()
    ctx.moveTo(S * 0.335, S * 0.045)
    ctx.lineTo(S * 0.665, S * 0.045)
    ctx.lineTo(S * 0.695, S * 0.075)
    ctx.lineTo(S * 0.695, S * 0.145)
    ctx.lineTo(S * 0.665, S * 0.175)
    ctx.lineTo(S * 0.335, S * 0.175)
    ctx.lineTo(S * 0.305, S * 0.145)
    ctx.lineTo(S * 0.305, S * 0.075)
    ctx.closePath()
    ctx.fillStyle = metalFill(ctx, S, 0.045, 0.175, m, hi)
    ctx.fill()
    ctx.lineWidth = Math.max(0.6, S * 0.008)
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'
    ctx.stroke()
    // 匾额内衬暗线（錾刻槽）
    ctx.beginPath()
    ctx.moveTo(S * 0.345, S * 0.06)
    ctx.lineTo(S * 0.655, S * 0.06)
    ctx.lineTo(S * 0.678, S * 0.083)
    ctx.lineTo(S * 0.678, S * 0.137)
    ctx.lineTo(S * 0.655, S * 0.16)
    ctx.lineTo(S * 0.345, S * 0.16)
    ctx.lineTo(S * 0.322, S * 0.137)
    ctx.lineTo(S * 0.322, S * 0.083)
    ctx.closePath()
    ctx.lineWidth = Math.max(0.4, S * 0.004)
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'
    ctx.stroke()

    // LV 字铭：錾刻效果——先压亮色下缘，再叠深色主字
    ctx.font = `700 ${Math.round(S * 0.088)}px ${FONT}`
    ctx.fillStyle = 'rgba(255,255,255,0.45)'
    ctx.fillText('LV', cx, S * 0.112 + S * 0.007)
    ctx.fillStyle = m.field
    ctx.fillText('LV', cx, S * 0.112)

    // 8. 段位数字（v4 加大）：金属浮雕字——暗色描边 + 错位底影 + 上亮下暗渐变
    const numSize = level >= 10 ? S * 0.30 : S * 0.36
    ctx.font = `500 ${Math.round(numSize)}px ${FONT}`
    ctx.lineWidth = Math.max(0.8, S * 0.010)
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'
    ctx.strokeText(String(level), cx + S * 0.008, S * 0.425 + S * 0.010)
    ctx.fillStyle = 'rgba(0,0,0,0.5)'
    ctx.fillText(String(level), cx + S * 0.008, S * 0.425 + S * 0.010)

    const g = ctx.createLinearGradient(0, S * 0.24, 0, S * 0.58)
    g.addColorStop(0, '#FFFFFF')
    g.addColorStop(0.5, m.glow)
    g.addColorStop(1, m.lite)
    ctx.fillStyle = g
    ctx.fillText(String(level), cx, S * 0.425)
  }

  // 7.6 LV10 王冠（v4 调整）：骑在匾额顶缘之上，最后绘制避免被名牌遮住
  if (level === 10) {
    ctx.beginPath()
    ctx.moveTo(S * 0.315, S * 0.085)
    ctx.lineTo(S * 0.375, S * 0.018)
    ctx.lineTo(S * 0.44, S * 0.062)
    ctx.lineTo(S * 0.50, S * 0.006)
    ctx.lineTo(S * 0.56, S * 0.062)
    ctx.lineTo(S * 0.625, S * 0.018)
    ctx.lineTo(S * 0.685, S * 0.085)
    ctx.closePath()
    ctx.fillStyle = metalFill(ctx, S, 0.0, 0.085, m, true)
    ctx.fill()
    ctx.lineWidth = Math.max(0.5, S * 0.007)
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'
    ctx.stroke()
    gem(ctx, cx, S * 0.042, S * 0.022, 'round')
    ctx.fillStyle = '#E23B3B'
    ctx.fill()
    ctx.lineWidth = Math.max(0.4, S * 0.005)
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.stroke()
  }

  // 7.5 内场双 V 纹样（v4，LV9 以下）：数字下方的錾刻纹，9/10 由宝石占位故不画
  if (level < 9) {
    for (let i = 0; i < 2; i += 1) {
      const yTop = S * (0.585 + i * 0.075)
      const halfW = S * (0.17 - i * 0.03)
      ctx.beginPath()
      ctx.moveTo(cx - halfW, yTop)
      ctx.lineTo(cx, yTop + S * 0.055)
      ctx.lineTo(cx + halfW, yTop)
      ctx.strokeStyle = m.glow
      ctx.globalAlpha = 0.30
      ctx.lineWidth = Math.max(0.6, S * 0.007)
      ctx.stroke()
      ctx.globalAlpha = 1
    }
  }

  // 9. 段位宝石（LV9 钻 / LV10 红）：内场底部中心，单一身份符号
  if (level >= 9) {
    gem(ctx, cx, S * 0.70, S * 0.038, level === 10 ? 'round' : 'diamond')
    ctx.fillStyle = level === 10 ? '#E23B3B' : '#9FD4F2'
    ctx.fill()
    ctx.lineWidth = Math.max(0.5, S * 0.006)
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.stroke()
    // 宝石高光点
    gem(ctx, cx - S * 0.010, S * 0.70 - S * 0.012, S * 0.008, 'round')
    ctx.fillStyle = 'rgba(255,255,255,0.9)'
    ctx.fill()
  }

  ctx.restore()
}

const api = { drawBadge, framePath, tierOf, clampLevel, metalOf, TIERS, METALS, LV_METAL }

if (typeof module !== 'undefined' && module.exports) module.exports = api
if (typeof window !== 'undefined') window.LVBadge = api
