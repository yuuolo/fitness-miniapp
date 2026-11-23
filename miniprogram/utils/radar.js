// 六边形能力图：取值规则 + SVG 生成，首页（单人）和会员比对（双人）共用。
// 不用图表库也不用 canvas：算出雷达图的点和线，拼成 SVG，转 base64 当背景图，
// 交给 view 承载，深色模式、缩放都不用额外处理。

// ---------- 取值规则 ----------
// 六个轴都是 0~100 的「达成率」，越靠外越强。原来的规则有三处问题：
//   1) 肌肉率按 35~55% 折算，真实数据都在 67~76%，于是一个个全是满分，轴上没有信息；
//   2) 体脂率不管男女都按 8~35% 折算，和「身体评分」里的性别理想区间打架
//      （女性 22~27% 评分满分、图上却只有中间值）；
//   3) 没有体重时相对力量算不出来，三根力量轴全归零，有成绩也显示「还没有数据」。
// 现在：力量按性别目标倍数（缺体重时退化成绝对重量），体脂直接复用评分规则，
// 肌肉率改成和真实分布匹配的区间。

const ONE_RM_TARGET = {
  male: { bench: 1.2, squat: 1.6, deadlift: 1.9 }, // 倍数 = 1RM ÷ 体重
  female: { bench: 0.85, squat: 1.15, deadlift: 1.4 }
}
const ONE_RM_ABS = {
  male: { bench: 100, squat: 140, deadlift: 180 }, // 没有体重时的绝对重量参照（kg）
  female: { bench: 60, squat: 85, deadlift: 110 }
}
// 体脂理想区间与「身体评分」保持一致（见服务端 fatRange）
const FAT_BAND = { male: { min: 15, max: 20 }, female: { min: 22, max: 27 } }
const FAT_DECAY = 8          // 超出理想区间后每 8 个点掉到 0
const MUSCLE_MIN = 45        // 肌肉率 45% 记 0 分
const MUSCLE_MAX = 78        // 78% 记满分

function clamp01(x) {
  if (!Number.isFinite(x)) return 0
  return Math.max(0, Math.min(1, x))
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10
}

// myFitness / memberFitness 下发的 bestLift 是 { bench: { oneRM, weight, reps } }，
// 老样例里当数字用过，这里两种都兼容。
function oneRMOf(v) {
  if (v && typeof v === 'object') return Number(v.oneRM) || 0
  return Number(v) || 0
}

// 算六个维度。source 就是 myFitness / memberFitness 的返回对象，
// 用到 latestBody、bodyHistory（体脂/肌肉率缺失时向下找）、bestLift、gender。
function axesOf(source) {
  const f = source || {}
  const body = f.latestBody || {}
  const best = f.bestLift || {}
  const gender = f.gender === 'female' ? 'female' : 'male'
  const ratioTarget = ONE_RM_TARGET[gender]
  const absTarget = ONE_RM_ABS[gender]

  // 某次体测可能只填了体重（比如手填的那条），体脂/肌肉率留空。
  // 这两个不是必填项，缺了就从历史里找最近一次有值的，避免一个漏填把整根轴打成 0。
  const history = Array.isArray(f.bodyHistory) ? f.bodyHistory : []
  const pick = key => {
    const v = Number(body[key])
    if (v > 0) return v
    for (let i = 0; i < history.length; i++) {
      const n = Number(history[i] && history[i][key])
      if (n > 0) return n
    }
    return 0
  }

  const weight = Number(body.weight) || 0
  const weightMissing = weight <= 0

  // 力量：优先按体重换算（公平），没有体重时按绝对重量估一个值
  const liftValue = key => {
    const rm = oneRMOf(best[key])
    if (rm <= 0) return 0
    if (weightMissing) return round1(clamp01(rm / absTarget[key]) * 100)
    return round1(clamp01((rm / weight) / ratioTarget[key]) * 100)
  }

  // 体脂：理想区间内满分，超出后线性衰减，和评分的 40 分项同一条曲线
  const bodyFat = pick('bodyFat')
  let fat = 0
  if (bodyFat > 0) {
    const band = FAT_BAND[gender]
    const dist = bodyFat < band.min ? band.min - bodyFat : (bodyFat > band.max ? bodyFat - band.max : 0)
    fat = round1(clamp01(1 - dist / FAT_DECAY) * 100)
  }

  // 肌肉率：和真实分布（男 65~80%）匹配，不再人人满分
  const muscleRate = pick('muscleRate')
  const muscle = muscleRate > 0
    ? round1(clamp01((muscleRate - MUSCLE_MIN) / (MUSCLE_MAX - MUSCLE_MIN)) * 100)
    : 0

  // 综合：直接就是实时身体评分（体脂 40 + 相对力量 40 + 体重指数 20）
  const score = clamp01((Number(body.score) || 0) / 100) * 100

  const values = [
    { key: 'bench', label: '卧推', value: liftValue('bench') },
    { key: 'squat', label: '深蹲', value: liftValue('squat') },
    // 注意：轴 key 是 dead，力量记录里的字段是 deadlift
    { key: 'dead', label: '硬拉', value: liftValue('deadlift') },
    { key: 'fat', label: '体脂', value: fat },
    { key: 'muscle', label: '肌肉', value: muscle },
    { key: 'score', label: '综合', value: round1(score) }
  ]

  const hasLift = ['bench', 'squat', 'deadlift'].some(k => oneRMOf(best[k]) > 0)
  return {
    values,
    empty: values.every(v => v.value <= 0),
    score: values[5].value,
    weightMissing,
    // 力量轴是按绝对重量估的（缺体重），界面要说明一下
    estimated: weightMissing && hasLift
  }
}

// ---------- SVG 生成 ----------
const B64CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// 字符串 → UTF-8 字节数组（SVG 里可能有中文，不能按单字节编码）
function utf8Bytes(str) {
  const out = []
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    if (c < 0x80) {
      out.push(c)
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
    } else if (c < 0xd800 || c >= 0xe000) {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    } else {
      const c2 = str.charCodeAt(++i)
      const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00)
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
    }
  }
  return out
}

function base64(str) {
  const bytes = utf8Bytes(str)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i]
    const b2 = bytes[i + 1]
    const b3 = bytes[i + 2]
    out += B64CHARS[b1 >> 2]
    out += B64CHARS[((b1 & 3) << 4) | (b2 === undefined ? 0 : b2 >> 4)]
    if (b2 === undefined) { out += '=='; break }
    out += B64CHARS[((b2 & 15) << 2) | (b3 === undefined ? 0 : b3 >> 6)]
    if (b3 === undefined) { out += '='; break }
    out += B64CHARS[b3 & 63]
  }
  return out
}

// series: [{ values, color, fillOpacity }]，第一个 series 的标签决定六个角的文字
// opts: { size, font }
function toSvg(series, opts) {
  const list = (series || []).filter(s => s && s.values && s.values.length)
  if (!list.length) return ''

  const size = (opts && opts.size) || 120
  const font = (opts && opts.font) || Math.round(size * 0.092)
  const C = size / 2
  const R = size * 0.275        // 网格半径
  const LABEL_R = size * 0.41   // 文字离中心的距离
  const N = 6
  const angleOf = i => -Math.PI / 2 + (Math.PI * 2 * i) / N

  const point = (i, ratio) => {
    const angle = angleOf(i)
    return [C + Math.cos(angle) * R * ratio, C + Math.sin(angle) * R * ratio]
  }
  const poly = (ratio) => {
    const pts = []
    for (let i = 0; i < N; i++) {
      const p = point(i, ratio)
      pts.push(p[0].toFixed(1) + ',' + p[1].toFixed(1))
    }
    return pts.join(' ')
  }

  // 网格：外框 + 两圈内环
  let svg = ''
  ;[1, 0.66, 0.33].forEach(r => {
    svg += '<polygon points="' + poly(r) + '" fill="none" stroke="#c9c2ba" stroke-width="1" opacity="0.55"/>'
  })
  for (let i = 0; i < N; i++) {
    const p = point(i, 1)
    svg += '<line x1="' + C + '" y1="' + C + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) +
      '" stroke="#c9c2ba" stroke-width="1" opacity="0.45"/>'
  }

  // 数据多边形：每个 series 一层（单人一条，比对两条）
  list.forEach(s => {
    const pts = s.values.map((v, i) => {
      const p = point(i, Math.max(0.03, clamp01((Number(v.value) || 0) / 100)))
      return p[0].toFixed(1) + ',' + p[1].toFixed(1)
    }).join(' ')
    const opacity = s.fillOpacity == null ? 0.3 : s.fillOpacity
    svg += '<polygon points="' + pts + '" fill="' + (s.color || '#e9603a') + '" fill-opacity="' + opacity +
      '" stroke="' + (s.color || '#e9603a') + '" stroke-width="' + (list.length > 1 ? 1.6 : 2) +
      '" stroke-linejoin="round"/>'
  })

  // 六个角的名称
  list[0].values.forEach((v, i) => {
    const angle = angleOf(i)
    const lx = C + Math.cos(angle) * LABEL_R
    const ly = C + Math.sin(angle) * LABEL_R
    svg += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" ' +
      'text-anchor="middle" dominant-baseline="middle" font-size="' + font + '" ' +
      'font-family="-apple-system, PingFang SC, Microsoft YaHei, sans-serif" ' +
      'fill="#9c948c">' + v.label + '</text>'
  })

  const out = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '">' + svg + '</svg>'
  return 'data:image/svg+xml;base64,' + base64(out)
}

// 两个人的配色：主色（品牌橙）给「主角」，辅色（蓝）给对照方。
// 首页单人图主角是我；会员比对页把两者对调（对方橙、我蓝），由页面自己决定传入哪个色。
const COLOR_ME = '#e9603a'
const COLOR_OTHER = '#2f7de1'

module.exports = {
  axesOf,
  toSvg,
  round1,
  COLOR_ME,
  COLOR_OTHER,
  ONE_RM_TARGET,
  ONE_RM_ABS,
  FAT_BAND,
  MUSCLE_MIN,
  MUSCLE_MAX
}
