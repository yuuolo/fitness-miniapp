// 挑战记录自动清理：终态的挑战留存一段时间后可自动删除
//
// 配置由管理页写入 config（key = challengeCleanup）：
//   enabled      是否开启自动清理
//   keepDays     终态记录保留天数（从结束时间算起）
//   batchLimit   单次 cron 最多删多少条，避免一次删太多
//
// 删除挑战会级联清掉 challenge_videos / challenge_comments / challenge_comment_likes
// （schema 里都带了 on delete cascade），所以这里只 delete challenges 主表即可。
const { configGet, configSet } = require('./common')
const { query } = require('./db')

const KEY = 'challengeCleanup'
const DAY = 24 * 3600e3

// 默认关闭：数据无价，要不要自动删由管理员显式决定
const DEFAULTS = {
  enabled: false,
  keepDays: 30,
  batchLimit: 100
}

const RANGES = {
  keepDays: [1, 365, '保留天数', '天'],
  batchLimit: [1, 1000, '单次清理上限', '条']
}

// 这些状态视为「已结束」，可以进入清理候选
const FINAL_STATUS = ['judged', 'declined', 'expired', 'cancelled', 'void', 'referee_vetoed']

function normalize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const clamp = (v, range, fallback) => {
    const n = Math.round(Number(v))
    if (!Number.isFinite(n)) return fallback
    return Math.max(range[0], Math.min(range[1], n))
  }
  return {
    enabled: src.enabled === true || src.enabled === 1 || src.enabled === '1' || src.enabled === 'true',
    keepDays: clamp(src.keepDays, RANGES.keepDays, DEFAULTS.keepDays),
    batchLimit: clamp(src.batchLimit, RANGES.batchLimit, DEFAULTS.batchLimit)
  }
}

async function get() {
  return normalize(await configGet(KEY))
}

async function save(input, operator) {
  const src = input || {}
  const patch = {}
  if (src.enabled !== undefined && src.enabled !== null && src.enabled !== '') {
    patch.enabled = src.enabled === true || src.enabled === 1 || src.enabled === '1' || src.enabled === 'true'
  }
  for (const k of ['keepDays', 'batchLimit']) {
    if (src[k] === undefined || src[k] === null || src[k] === '') continue
    const n = Math.round(Number(src[k]))
    const [lo, hi, name, unit] = RANGES[k]
    if (!Number.isFinite(n) || n < lo || n > hi) {
      throw new Error(name + '需要在 ' + lo + '–' + hi + ' ' + unit + ' 之间')
    }
    patch[k] = n
  }
  const next = normalize(Object.assign({}, await get(), patch))
  await configSet(KEY, Object.assign({}, next, { updatedAt: Date.now(), operator: operator || '' }))
  return next
}

// 返回本次清理结果。失败由调用方兜底，不影响 cron 其它任务。
async function runOnce(now) {
  const cfg = await get()
  if (!cfg.enabled) return { enabled: false, deleted: 0 }
  now = Number(now) || Date.now()
  const cutoff = now - cfg.keepDays * DAY

  // 结束时间优先取 finished_at；老数据没有则退回 judged_at；再没有用 created_at
  const { rows } = await query(
    `select id from challenges
     where status = any($1::text[])
       and coalesce(nullif(finished_at, 0), nullif(judged_at, 0), created_at) < $2
     order by created_at asc
     limit $3`,
    [FINAL_STATUS, cutoff, cfg.batchLimit]
  )
  if (!rows.length) return { enabled: true, deleted: 0, cutoff }

  const ids = rows.map(r => r.id)
  await query('delete from challenges where id = any($1::text[])', [ids])
  console.log('挑战自动清理：删除', ids.length, '条（保留', cfg.keepDays, '天）')
  return { enabled: true, deleted: ids.length, cutoff }
}

module.exports = {
  KEY, DEFAULTS, RANGES, FINAL_STATUS,
  get, save, normalize, runOnce
}
