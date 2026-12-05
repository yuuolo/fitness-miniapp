// 周赛（异步步赛 M-R1）：统一种子竞速
//
// 规则：
//   · 每周一 00:00（北京时间）轮换期号，服务端按期号派生统一种子，所有会员跑同一地图序列；
//   · 步赛局固定从第 1 层开始，死亡即结算，成绩上交服务端校验后只保留最佳一条；
//   · 排名：层数 > 击杀 > 用时（score = floor*10000 + kills*50，仅作展示，排序仍按三元组）。
//
// 对外动作（走 /api 协议；也允许 game_session 调用，H5 端同链路）：
//   raceInfo    当前期号 + 种子 + 我的最佳 + 排行榜前 50
//   raceSubmit  结算上交（层数 / 击杀 / 用时），服务端校验并返回名次
//
// 防作弊（M-R1 基线 + M-R2 收紧）：
//   只收当期成绩；层数 / 击杀 / 用时三重合理性钳制；服务端算 score；只保留最佳；
//   M-R2：一局一票——客户端开局生成 runId，服务端按主键去重，重放 / 复制提交一律拒绝；
//   每人每周最多上交 MAX_RUNS_PER_WEEK 局（防脚本刷票），过期期号数据惰性清理。
const MAX_RUNS_PER_WEEK = 50
const KEEP_WEEKS = 8      // runId 票据保留期（期号），过期惰性删除
const { query, one } = require('./db')
const { fail, need } = require('./common')
const crypto = require('crypto')

// 周期锚点：2026-01-05（周一）00:00 北京时间 = 2026-01-04T16:00Z
const WEEK_EPOCH = Date.UTC(2026, 0, 4, 16, 0, 0)
const WEEK_MS = 7 * 24 * 3600 * 1000
const SALT = process.env.RACE_SEED_SALT || 'lianti-race-v1'

const BOARD_LIMIT = 50
// 合理性钳制：步赛从第 1 层开始，每层最快 ~8s（跑图+清怪），每层击杀上限放宽到 100
// （含幽灵会员事件与分裂怪，宁可放宽也不误杀真实成绩）
const MIN_MS_PER_FLOOR = 8000
const MAX_KILLS_PER_FLOOR = 100
const MAX_FLOOR = 1000
const MAX_DURATION = 4 * 3600 * 1000

function weekOf(now) {
  return Math.max(0, Math.floor(((now || Date.now()) - WEEK_EPOCH) / WEEK_MS))
}

// 种子：sha256(salt:week) 前 8 位 hex → uint32。同周内稳定，换周必然变化。
function seedOfWeek(week) {
  const h = crypto.createHash('sha256').update(SALT + ':' + week).digest('hex')
  return parseInt(h.slice(0, 8), 16) >>> 0
}

function scoreOf(floor, kills) {
  return floor * 10000 + kills * 50
}

// 排行榜行（联表取昵称，语义与 memberLabel 一致：昵称优先，无昵称用「会员+手机尾号」）
const BOARD_SQL = `
  select r.openid, r.floor, r.kills, r.duration_ms, r.score, r.updated_at,
         coalesce(nullif(m.nick_name, ''), '会员' || right(m.phone, 4)) as name
  from race_results r
  join members m on m.openid = r.openid
  where r.week = $1`

function boardRow(r, i) {
  return {
    rank: i + 1,
    name: r.name || '会员',
    floor: r.floor,
    kills: r.kills,
    durationMs: Number(r.duration_ms) || 0,
    score: r.score
  }
}

async function topBoard(week, limit) {
  const { rows } = await query(
    BOARD_SQL + ' order by r.floor desc, r.kills desc, r.duration_ms asc limit $2',
    [week, limit || BOARD_LIMIT]
  )
  return rows.map(boardRow)
}

async function myRow(openid, week) {
  const r = await one('select * from race_results where openid = $1 and week = $2', [openid, week])
  return r || null
}

// ---------- actions ----------

async function raceInfo({ me }) {
  need(me, 'member')
  const week = weekOf()
  const mine = await myRow(me._id, week)
  const top = await topBoard(week)
  let myRank = null
  if (mine) {
    const c = await one(
      `select count(*) as n from race_results
       where week = $1 and (floor > $2 or (floor = $2 and (kills > $3 or (kills = $3 and duration_ms < $4))))`,
      [week, mine.floor, mine.kills, mine.duration_ms]
    )
    myRank = (Number(c && c.n) || 0) + 1
  }
  return {
    week,
    seed: seedOfWeek(week),
    total: top.length >= BOARD_LIMIT ? top.length : null,   // 超过 50 人时前端显示「…」
    myBest: mine
      ? { floor: mine.floor, kills: mine.kills, durationMs: Number(mine.duration_ms), score: mine.score, myRank }
      : null,
    top
  }
}

async function raceSubmit({ me, data }) {
  need(me, 'member')
  const d = data || {}
  const week = weekOf()
  if (Number(d.week) !== week) fail('成绩不在当期，已忽略')

  const floor = Math.floor(Number(d.floor) || 0)
  const kills = Math.floor(Number(d.kills) || 0)
  const durationMs = Math.floor(Number(d.durationMs) || 0)
  if (!(floor >= 1 && floor <= MAX_FLOOR)) fail('层数数据异常')
  if (!(kills >= 0 && kills <= floor * MAX_KILLS_PER_FLOOR + MAX_KILLS_PER_FLOOR)) fail('击杀数据异常')
  if (!(durationMs >= floor * MIN_MS_PER_FLOOR && durationMs <= MAX_DURATION)) fail('用时数据异常')

  const score = scoreOf(floor, kills)
  const now = Date.now()

  // M-R2 一局一票：runId 必填且全局唯一（主键去重），重放直接拒绝
  const runId = String(d.runId || '')
  if (!/^[a-z0-9-]{8,64}$/i.test(runId)) fail('成绩缺少有效局标识')
  await query('delete from race_runs where week < $1', [week - KEEP_WEEKS])   // 惰性清理旧票
  const used = await one('select openid from race_runs where run_id = $1', [runId])
  if (used) fail(used.openid === me._id ? '该局成绩已上交过' : '成绩标识冲突')
  const cnt = await one('select count(*) as n from race_runs where openid = $1 and week = $2', [me._id, week])
  if ((Number(cnt && cnt.n) || 0) >= MAX_RUNS_PER_WEEK) fail('本周上交次数已达上限（' + MAX_RUNS_PER_WEEK + ' 局）')
  await query(
    'insert into race_runs (run_id, openid, week, floor, kills, duration_ms, created_at) values ($1,$2,$3,$4,$5,$6,$7)',
    [runId, me._id, week, floor, kills, durationMs, now]
  )

  // 只保留最佳：score 更高，或并列 score 用时更短（WHERE 兜底并发，判定以前读为准）
  const prev = await myRow(me._id, week)
  const improved = !prev ||
    score > prev.score ||
    (score === prev.score && durationMs < Number(prev.duration_ms))
  await query(
    `insert into race_results (id, openid, week, floor, kills, duration_ms, score, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $8)
     on conflict (openid, week) do update set
       floor = excluded.floor, kills = excluded.kills, duration_ms = excluded.duration_ms,
       score = excluded.score, updated_at = excluded.updated_at
     where excluded.score > race_results.score
        or (excluded.score = race_results.score and excluded.duration_ms < race_results.duration_ms)`,
    [me._id + ':' + week, me._id, week, floor, kills, durationMs, score, now]
  )
  const mine = await myRow(me._id, week)
  const c = await one(
    `select count(*) as n from race_results
     where week = $1 and (floor > $2 or (floor = $2 and (kills > $3 or (kills = $3 and duration_ms < $4))))`,
    [week, mine.floor, mine.kills, mine.duration_ms]
  )
  const top3 = (await topBoard(week, 3))
  return {
    improved,
    best: { floor: mine.floor, kills: mine.kills, durationMs: Number(mine.duration_ms), score: mine.score },
    myRank: (Number(c && c.n) || 0) + 1,
    top3
  }
}

module.exports = {
  raceInfo,
  raceSubmit,
  // 内部工具（index.js INTERNAL_EXPORTS 排除，不注册成 action）
  weekOf,
  seedOfWeek,
  scoreOf
}
