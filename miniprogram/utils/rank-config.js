// 段位映射配置（F1）：分数 → 段位 的查表规则
//
// 切点以后端下发的为准：存在服务器 config 表里，管理页 `/admin` →「段位切点」可改，
// 保存后 5 秒内生效，**不需要重新发布小程序、不过微信审核**。
// 下面这张 DEFAULT_STEPS 是兜底：网络不通、后端还没升级、或返回的数据不合法时用它，
// 保证段位永远画得出来，不会因为一次请求失败整块消失。
//
// ⚠️ 切点仍标「待验证」：区间来自 docs/数值成长表.md 表1，是按评分结构推算的初版，
//    还没用真实会员的综合分分布校准过。M1 上线跑两周后，直接在管理页改起始分即可，
//    这里和函数都不用动（改了默认表反而会让兜底值和线上不一致）。
//
// 段位纯粹是展示层：score 由后端 scoreBody 算好，这里只做查表，
// 不参与任何评分计算，也不改 scoreBody。

// lv 从 1 到 10，min/max 是闭区间，单位与综合分一致（0–100 整数）。
// 相邻两段必须无缝：本段 max + 1 === 下一段 min。
const DEFAULT_STEPS = [
  { lv: 1, min: 0, max: 19, title: '迷雾行者' },
  { lv: 2, min: 20, max: 34, title: '见习者' },
  { lv: 3, min: 35, max: 49, title: '锻炼者' },
  { lv: 4, min: 50, max: 59, title: '训练者' },
  { lv: 5, min: 60, max: 69, title: '强者' },
  { lv: 6, min: 70, max: 74, title: '精英' },
  { lv: 7, min: 75, max: 79, title: '大师' },
  { lv: 8, min: 80, max: 84, title: '宗师' },
  { lv: 9, min: 85, max: 89, title: '传奇' },
  { lv: 10, min: 90, max: 100, title: '满分试炼' }
]

const MAX_LV = DEFAULT_STEPS.length

let current = DEFAULT_STEPS.slice()
let loaded = false
let pending = null

/**
 * 校验后端下发的段位表。
 * 不信任后端的 max：一律按「下一段 min − 1」重算，最后一段封顶 100。
 * 这样即使后端改了切点却漏改 max，前端也不会出现空档或重叠。
 * 任何一处不合法都整表丢弃、继续用旧值——半个新表比旧表更危险。
 */
function normalize(raw) {
  // 后端可能下发 [0,20,...] 也可能下发 [{min,title},...]，先统一成对象数组。
  // 注意不能写 raw[i] || {}——第 1 段的 min 就是 0，0 是假值，会被当成缺失。
  let list = raw
  if (Array.isArray(list) && typeof list[0] === 'number') list = list.map(v => ({ min: v }))
  if (!Array.isArray(list) || list.length !== MAX_LV) return null
  const out = []
  for (let i = 0; i < list.length; i++) {
    const it = list[i] == null ? {} : list[i]
    const min = Number(it.min)
    if (!Number.isInteger(min) || min < 0 || min > 100) return null
    if (i > 0 && min <= out[i - 1].min) return null
    out.push({
      lv: i + 1,
      min,
      max: 0,
      title: typeof it.title === 'string' && it.title ? it.title : DEFAULT_STEPS[i].title
    })
  }
  if (out[0].min !== 0) return null
  for (let i = 0; i < out.length; i++) {
    out[i].max = i + 1 < out.length ? out[i + 1].min - 1 : 100
  }
  return out
}

/** 当前生效的段位表（页面渲染段位说明时用这个，不要直接读 DEFAULT_STEPS） */
function steps() {
  return current
}

/** 用后端下发的切点覆盖本地；不合法则忽略并返回是否生效 */
function setSteps(raw) {
  const next = normalize(raw)
  if (!next) return false
  current = next
  return true
}

/** 回到内置默认表（测试与「后端不可用」时用） */
function reset() {
  current = DEFAULT_STEPS.slice()
  loaded = true
  pending = null
}

/**
 * 确保拿到后端切点。首次调用发一次请求，之后用缓存；force=true 强制刷新。
 * 拉不到就用内置默认表，不抛错——段位是展示层，不能因为一次网络抖动整块消失。
 */
function ensure(force) {
  if (loaded && !force) return Promise.resolve(current)
  if (pending) return pending
  let api
  try {
    // 延迟 require：这个文件在 Node 单测里也会被加载，那时没有 wx 环境
    api = require('./api')
  } catch (e) {
    loaded = true
    return Promise.resolve(current)
  }
  pending = api.call('rankSteps', {}, { silent: true }).then(res => {
    setSteps(res && res.steps)
    loaded = true
    pending = null
    return current
  }, () => {
    loaded = true
    pending = null
    return current
  })
  return pending
}

/** 分数夹到 0–100，非数字一律当无效 */
function clampScore(score) {
  const n = Number(score)
  if (score == null || score === '' || !isFinite(n)) return null
  return Math.max(0, Math.min(100, n))
}

/**
 * 分数 → 段位对象。无效分数返回 null（调用方据此不渲染段位）。
 * 从高往低找，保证 100 分落在最高段、边界分不落到下一段。
 */
function levelOf(score) {
  const s = clampScore(score)
  if (s == null) return null
  for (let i = current.length - 1; i >= 0; i--) {
    if (s >= current[i].min) return current[i]
  }
  return current[0]
}

/**
 * 段位进度：给段位卡用。
 * 返回 { cur, next, pct, gap, foot, isTop }
 *   pct  —— 本段内走了多少（0–100），用来画进度条
 *   gap  —— 距下一段还差几分（整数）
 *   foot —— 条下那句文案，最高段单独措辞
 * 无效分数返回 null。
 */
function progressOf(score) {
  const s = clampScore(score)
  const cur = levelOf(s)
  if (!cur) return null

  const next = current.find(x => x.lv === cur.lv + 1) || null
  if (!next) {
    return {
      cur,
      next: null,
      pct: 100,
      gap: 0,
      isTop: true,
      foot: '已是最高段位，向满分试炼'
    }
  }

  const span = next.min - cur.min
  const pct = span > 0 ? Math.round(((s - cur.min) / span) * 100) : 0
  // 分数是整数，直接相减就是还差几分；上限给 0，避免边界出现负数
  const gap = Math.max(0, next.min - s)

  return {
    cur,
    next,
    pct: Math.max(0, Math.min(100, pct)),
    gap,
    isTop: false,
    foot: '距' + next.title + '还差 ' + gap + ' 分，下次体测刷新'
  }
}

/** 只取 LV 数字，给排行榜徽标用（拿不到分数就返回 null，不猜） */
function lvOf(score) {
  const lv = levelOf(score)
  return lv ? lv.lv : null
}

module.exports = {
  DEFAULT_STEPS,
  MAX_LV,
  steps,
  setSteps,
  reset,
  ensure,
  levelOf,
  progressOf,
  lvOf
}
