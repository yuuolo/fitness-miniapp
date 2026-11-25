// 段位切点（F1）：综合分 → 段位 的查表规则，存 config 表，管理页可改
//
// 为什么放后端：这张表在 docs/数值成长表.md 里标着「待验证」，M1 跑两周后要按
// 真实综合分分布回调。写在客户端常量里，每调一次都要发版 + 过微信审核；
// 放进 config 表，管理页改完 5 秒生效，小程序一行代码不用动。
//
// 只允许改「每段的起始分」，其余由结构决定：
//   - 第 1 段起始恒为 0：0 分也必须有段位，否则新会员一张卡上没有段位可显示
//   - 最后一段上限恒为 100：综合分封顶 100
//   - 称号是产品文案，不入库，避免管理页被当成文案编辑器
//
// 段位只是展示层：分数仍由 fitness.js 的 scoreBody 算，这里只做「分数 → 段位」查表，
// 不参与任何评分计算。
const { fail, need, configGet, configSet } = require('./common')

const CONFIG_KEY = 'rank_steps'
const CACHE_MS = 5000
const MAX_LV = 10
const MAX_SCORE = 100

// 默认切点：docs/数值成长表.md 表1（初版推算值，等真实分布校准）
const DEFAULT_MINS = [0, 20, 35, 50, 60, 70, 75, 80, 85, 90]
const TITLES = ['迷雾行者', '见习者', '锻炼者', '训练者', '强者', '精英', '大师', '宗师', '传奇', '满分试炼']

let cache = null
let cachedAt = 0

/** 起始分数组 → 带区间与称号的段位表（max 由下一段 min 减 1 推出，避免两处各写一遍） */
function withRanges(mins) {
  return mins.map((min, i) => ({
    lv: i + 1,
    min,
    max: i + 1 < mins.length ? mins[i + 1] - 1 : MAX_SCORE,
    title: TITLES[i]
  }))
}

/**
 * 校验并归一化传入的切点。
 * 接受 [0, 20, ...] 或 [{ min: 0 }, ...]。
 *
 * 刻意「宁可报错、不静默纠正」：静默纠正后管理页看到的区间和刚填的不一样，
 * 比直接报错难查得多。错误信息带上段号，管理页会原地显示出来。
 */
function normalizeMins(input) {
  let raw = input
  if (raw && !Array.isArray(raw) && Array.isArray(raw.mins)) raw = raw.mins
  if (Array.isArray(raw) && raw.length && typeof raw[0] === 'object') raw = raw.map(x => x && x.min)
  if (!Array.isArray(raw)) fail('切点格式不对，应为 ' + MAX_LV + ' 个整数')
  if (raw.length !== MAX_LV) fail('必须是 ' + MAX_LV + ' 段，当前收到 ' + raw.length + ' 个')

  const mins = raw.map((value, i) => {
    const n = Number(value)
    if (!Number.isFinite(n)) fail('第 ' + (i + 1) + ' 段的起始分不是数字')
    if (!Number.isInteger(n)) fail('第 ' + (i + 1) + ' 段的起始分必须是整数')
    if (n < 0 || n > MAX_SCORE) fail('第 ' + (i + 1) + ' 段的起始分必须在 0–100 之间')
    return n
  })

  if (mins[0] !== 0) fail('第 1 段必须从 0 分起，否则 0 分的会员没有段位')
  for (let i = 1; i < mins.length; i++) {
    if (mins[i] <= mins[i - 1]) {
      fail('第 ' + (i + 1) + ' 段的起始分（' + mins[i] + '）必须大于第 ' + i + ' 段（' + mins[i - 1] + '）')
    }
  }
  return mins
}

/** 读当前切点（带 5 秒缓存）。库里存坏了不能让页面白屏，退回默认值并记日志 */
async function getMins() {
  if (cache && Date.now() - cachedAt < CACHE_MS) return cache
  let mins = DEFAULT_MINS.slice()
  try {
    const stored = await configGet(CONFIG_KEY)
    if (stored && Array.isArray(stored.mins)) mins = normalizeMins(stored.mins)
  } catch (e) {
    console.error('rank steps invalid, fallback to default:', e.message)
  }
  cache = mins
  cachedAt = Date.now()
  return mins
}

/** 段位表（给内部计算用，例如挑战/竞赛要显示段位时统一走这里） */
async function readSteps() {
  return withRanges(await getMins())
}

/**
 * 小程序调用的 action：拉当前切点。
 * 只读、不含任何会员数据，所以不需要权限，也不该被功能开关拦。
 */
async function rankSteps() {
  const mins = await getMins()
  return { mins, steps: withRanges(mins) }
}

/** 管理页读取：当前值 + 默认值，方便页面标出「哪几段被改过」 */
async function describeSteps() {
  const mins = await getMins()
  const stored = (await configGet(CONFIG_KEY)) || {}
  return {
    mins,
    steps: withRanges(mins),
    defaults: withRanges(DEFAULT_MINS),
    isDefault: mins.every((v, i) => v === DEFAULT_MINS[i]),
    updatedAt: Number(stored.updatedAt) || 0,
    updatedBy: String(stored.updatedBy || '')
  }
}

/** 管理页保存切点（需 admin） */
async function saveSteps({ me, data }) {
  need(me, 'admin')
  const mins = normalizeMins(data && (data.mins || data.steps))
  await configSet(CONFIG_KEY, {
    mins,
    updatedAt: Date.now(),
    updatedBy: (me && (me.nickName || me.openid)) || 'admin'
  })
  cache = null
  cachedAt = 0
  return describeSteps()
}

/** 恢复默认切点（需 admin） */
async function resetSteps({ me }) {
  need(me, 'admin')
  await configSet(CONFIG_KEY, {
    mins: DEFAULT_MINS.slice(),
    updatedAt: Date.now(),
    updatedBy: ((me && (me.nickName || me.openid)) || 'admin') + '（恢复默认）'
  })
  cache = null
  cachedAt = 0
  return describeSteps()
}

/** 清掉内存缓存（测试与手工排查用；线上靠 5 秒 TTL 自然过期） */
function clearCache() {
  cache = null
  cachedAt = 0
}

module.exports = {
  DEFAULT_MINS,
  TITLES,
  MAX_LV,
  withRanges,
  normalizeMins,
  clearCache,
  // 唯一注册成 action 的函数，其余在 index.js 的 INTERNAL_EXPORTS 里排除
  rankSteps,
  readSteps,
  describeSteps,
  saveSteps,
  resetSteps
}
