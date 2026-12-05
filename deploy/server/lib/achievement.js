// 炼体者《成就与排行榜》
//
// 设计原则：
//   1. 判定全部在服务端 —— 客户端只上报一局的原始数据（层数/击杀/首领/装备件数/战力/合作人数），
//      成就是否解锁、排行榜名次都由服务端算，改客户端改不出成就。
//   2. 一局一票 —— 每次上报带 runId，写 game_runs 主键去重；同一局重复上报只结算一次。
//   3. 只读身体数据 —— 身体类成就（体测分 / 三倍体重俱乐部）实时读 members 三曲线，游戏不回写。
//
// 对外 action：
//   achReport  局末上报（死亡结算 / 主动放弃 / 换层）→ 返回新解锁成就与最新统计
//   achBoard   成就墙 + 多维度排行榜（最高层/总击杀/成就点/合作次数/最高战力）
const { query, one } = require('./db')
const { need, memberLabel, memberRow, cnDate, cnHour } = require('./common')
const { scoreBody, sbdOf, sbdCountOf, sbdMissingOf } = require('./fitness')

// ---------- 成就定义 ----------
// kind 决定进度取自哪个累计量；goal 为达标线；points 为成就点（排行榜「成就点」维度）
const ACH_DEFS = [
  // 里程：单局最高层
  { id: 'floor_5', cat: 'floor', name: '五层新兵', icon: '🪜', points: 10, kind: 'floor', goal: 5, desc: '单局到达第 5 层' },
  { id: 'floor_10', cat: 'floor', name: '十层老兵', icon: '🧱', points: 20, kind: 'floor', goal: 10, desc: '单局到达第 10 层' },
  { id: 'floor_20', cat: 'floor', name: '二十层铁人', icon: '🏗', points: 40, kind: 'floor', goal: 20, desc: '单局到达第 20 层' },
  { id: 'floor_30', cat: 'floor', name: '三十层宗师', icon: '🗼', points: 80, kind: 'floor', goal: 30, desc: '单局到达第 30 层' },
  { id: 'floor_50', cat: 'floor', name: '五十层通天', icon: '🌌', points: 150, kind: 'floor', goal: 50, desc: '单局到达第 50 层' },
  // 战斗：累计击杀
  { id: 'kill_100', cat: 'kill', name: '百人斩', icon: '⚔', points: 10, kind: 'kills', goal: 100, desc: '累计击杀 100 只怪物' },
  { id: 'kill_1000', cat: 'kill', name: '千人斩', icon: '⚔️', points: 30, kind: 'kills', goal: 1000, desc: '累计击杀 1000 只怪物' },
  { id: 'kill_5000', cat: 'kill', name: '万夫莫敌', icon: '🔥', points: 80, kind: 'kills', goal: 5000, desc: '累计击杀 5000 只怪物' },
  { id: 'boss_1', cat: 'kill', name: '初次屠魔', icon: '💀', points: 10, kind: 'boss', goal: 1, desc: '击败 1 只首领' },
  { id: 'boss_10', cat: 'kill', name: '十魔斩', icon: '☠️', points: 30, kind: 'boss', goal: 10, desc: '累计击败 10 只首领' },
  { id: 'boss_50', cat: 'kill', name: '魔王猎手', icon: '👹', points: 100, kind: 'boss', goal: 50, desc: '累计击败 50 只首领' },
  // 装备与战力
  { id: 'gear_12', cat: 'gear', name: '全副武装', icon: '🛡', points: 20, kind: 'gearCount', goal: 5, desc: '单局穿满 5 个部位' },   // 1.9.8：装备精简为 5 部位（id 保留，已解锁的不受影响）
  { id: 'power_1000', cat: 'gear', name: '战力破千', icon: '💪', points: 20, kind: 'power', goal: 1000, desc: '角色战力评分达到 1000' },
  { id: 'power_3000', cat: 'gear', name: '战力破三千', icon: '🏋', points: 60, kind: 'power', goal: 3000, desc: '角色战力评分达到 3000' },
  // 合作
  { id: 'coop_1', cat: 'coop', name: '并肩作战', icon: '🤝', points: 10, kind: 'coopRuns', goal: 1, desc: '完成 1 局合作闯关' },
  { id: 'coop_6', cat: 'coop', name: '六人满编', icon: '👥', points: 30, kind: 'coopMax', goal: 6, desc: '在 6 人满编房间里完成一局' },
  { id: 'coop_20', cat: 'coop', name: '老战友', icon: '🎖', points: 50, kind: 'coopRuns', goal: 20, desc: '完成 20 局合作闯关' },
  // 身体（只读体测三曲线）
  { id: 'body_60', cat: 'body', name: '体测及格', icon: '📋', points: 10, kind: 'bodyScore', goal: 60, desc: '身体综合评分达到 60' },
  { id: 'body_80', cat: 'body', name: '身体大师', icon: '🏅', points: 50, kind: 'bodyScore', goal: 80, desc: '身体综合评分达到 80' },
  { id: 'sbd_3x', cat: 'body', name: '三倍体重俱乐部', icon: '🏆', points: 60, kind: 'sbdRatio', goal: 300, desc: '卧推+深蹲+硬拉合计达到 3 倍体重' },
  // 坚持（按北京时间自然日去重计天）
  { id: 'days_3', cat: 'habit', name: '三日不辍', icon: '📅', points: 15, kind: 'days', goal: 3, desc: '累计 3 天进游戏闯关' },
  { id: 'days_7', cat: 'habit', name: '七日炼体', icon: '🗓', points: 40, kind: 'days', goal: 7, desc: '累计 7 天进游戏闯关' },
  { id: 'days_30', cat: 'habit', name: '月炼不辍', icon: '🌙', points: 120, kind: 'days', goal: 30, desc: '累计 30 天进游戏闯关' },
  // 隐藏
  { id: 'bigbag', cat: 'hidden', name: '负重行者', icon: '🎒', points: 30, kind: 'bigbag', goal: 1, hidden: true, desc: '单局集齐 4 个大背包，激活隐藏天赋【乾坤袋】' },
  { id: 'night', cat: 'hidden', name: '深夜炼体', icon: '🌃', points: 15, kind: 'night', goal: 1, hidden: true, desc: '凌晨 0–5 点闯到第 3 层以上' },
  { id: 'naked', cat: 'hidden', name: '赤手空拳', icon: '✊', points: 25, kind: 'naked', goal: 1, hidden: true, desc: '不穿任何装备闯到第 10 层' }
]
const DEF_BY_ID = new Map(ACH_DEFS.map(d => [d.id, d]))
const TOTAL_POINTS = ACH_DEFS.reduce((s, d) => s + d.points, 0)

const CAT_NAMES = {
  floor: '里程', kill: '战斗', gear: '装备', coop: '合作', body: '身体', habit: '坚持', hidden: '隐藏'
}

// 排行榜维度（按累计统计排序；ach 维度按成就点聚合）
const BOARDS = [
  { key: 'floor', name: '最高层数', icon: '🗼', col: 'best_floor', unit: '层' },
  { key: 'kills', name: '总击杀', icon: '⚔', col: 'total_kills', unit: '杀' },
  { key: 'ach', name: '成就点', icon: '🏆', col: null, unit: '点' },
  { key: 'boss', name: '屠魔数', icon: '💀', col: 'boss_kills', unit: '只' },
  { key: 'coop', name: '合作局数', icon: '🤝', col: 'coop_runs', unit: '局' },
  { key: 'power', name: '最高战力', icon: '💪', col: 'best_power', unit: '分' }
]
const BOARD_SIZE = 30

const clampInt = (v, lo, hi) => {
  const n = Math.floor(Number(v))
  if (!isFinite(n)) return lo
  return Math.max(lo, Math.min(hi, n))
}

// 身体评分（与 wardrobeBoard / leaderboard 同源）
function bodyScoreOf (m) {
  const b = m.latestBody
  if (!b || !b.weight) return { score: 0, sbdRatio: 0 }
  const scored = scoreBody({
    gender: m.gender || b.gender,
    weight: b.weight,
    height: m.height || b.height,
    bodyFat: b.bodyFat,
    sbdTotal: sbdOf(m.bestLift),
    sbdCount: sbdCountOf(m.bestLift),
    sbdMissing: sbdMissingOf(m.bestLift)
  })
  const weight = Number(b.weight) || 0
  return {
    score: scored.score == null ? 0 : scored.score,
    sbdRatio: weight > 0 ? sbdOf(m.bestLift) / weight : 0
  }
}

function progressOf (def, stats, ctx) {
  switch (def.kind) {
    case 'floor': return stats.best_floor
    case 'kills': return stats.total_kills
    case 'boss': return stats.boss_kills
    case 'gearCount': return stats.max_gear
    case 'power': return stats.best_power
    case 'coopRuns': return stats.coop_runs
    case 'coopMax': return stats.coop_max
    case 'days': return stats.play_days
    case 'bodyScore': return ctx.bodyScore || 0
    case 'sbdRatio': return Math.round((ctx.sbdRatio || 0) * 100)
    case 'bigbag': return ctx.bigbag ? 1 : 0
    case 'night': return ctx.night ? 1 : 0
    case 'naked': return ctx.naked ? 1 : 0
    default: return 0
  }
}

async function readStats (openid) {
  const row = await one('select * from game_stats where openid = $1', [openid])
  return {
    best_floor: Number(row && row.best_floor) || 0,
    total_kills: Number(row && row.total_kills) || 0,
    boss_kills: Number(row && row.boss_kills) || 0,
    runs: Number(row && row.runs) || 0,
    coop_runs: Number(row && row.coop_runs) || 0,
    coop_max: Number(row && row.coop_max) || 0,
    max_gear: Number(row && row.max_gear) || 0,
    best_power: Number(row && row.best_power) || 0,
    play_days: Number(row && row.play_days) || 0,
    last_day: (row && row.last_day) || '',
    best_floor_at: Number(row && row.best_floor_at) || 0
  }
}

// 读取已解锁成就（id → { progress, unlockedAt }）
async function readUnlocked (openid) {
  const rows = (await query(
    'select ach, progress, unlocked_at from member_achievements where openid = $1', [openid]
  )).rows
  const map = new Map()
  for (const r of rows) map.set(r.ach, { progress: Number(r.progress) || 0, unlockedAt: Number(r.unlocked_at) || 0 })
  return map
}

function pointsOf (unlocked) {
  let p = 0
  for (const [id, v] of unlocked) {
    const d = DEF_BY_ID.get(id)
    if (d && v.unlockedAt > 0) p += d.points
  }
  return p
}

// 局末上报：累加统计 → 判定成就 → 返回新解锁
async function achReport ({ me, data }) {
  need(me, 'member')
  const p = data || {}
  const floor = clampInt(p.floor, 0, 200)
  const kills = clampInt(p.kills, 0, 5000)
  const boss = clampInt(p.boss, 0, 200)
  const coop = clampInt(p.coop, 1, 6)              // 本局人数（1 = 单人）
  const gearCount = clampInt(p.gearCount, 0, 12)
  const power = clampInt(p.power, 0, 99999)
  const now = Date.now()

  // runId 缺省按「人+层+杀+分钟」兜底，避免同一局重复累加
  const runId = String(p.runId || '').slice(0, 64) ||
    ('auto_' + me._id + '_' + floor + '_' + kills + '_' + Math.floor(now / 60000))

  // 一局一票：首次写入返回行，重复上报返回空 → 直接回当前状态
  const ins = await query(
    `insert into game_runs (run_id, openid, floor, kills, boss, coop, created_at)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (run_id) do nothing
     returning run_id`,
    [runId, me._id, floor, kills, boss, coop, now]
  )
  if (!ins.rows.length) {
    const stats = await readStats(me._id)
    const unlocked = await readUnlocked(me._id)
    return { duplicate: true, ok: true, newUnlocked: [], stats, points: pointsOf(unlocked) }
  }

  // ---- 累加统计 ----
  const prev = await readStats(me._id)
  const today = cnDate(now)
  const next = {
    best_floor: Math.max(prev.best_floor, floor),
    total_kills: prev.total_kills + kills,
    boss_kills: prev.boss_kills + boss,
    runs: prev.runs + 1,
    coop_runs: prev.coop_runs + (coop > 1 ? 1 : 0),
    coop_max: Math.max(prev.coop_max, coop),
    max_gear: Math.max(prev.max_gear, gearCount),
    best_power: Math.max(prev.best_power, power),
    play_days: prev.play_days + (prev.last_day !== today ? 1 : 0),
    last_day: today,
    best_floor_at: floor > prev.best_floor ? now : prev.best_floor_at
  }
  await query(
    `insert into game_stats (openid, best_floor, total_kills, boss_kills, runs, coop_runs, coop_max,
                             max_gear, best_power, play_days, last_day, best_floor_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     on conflict (openid) do update set
       best_floor = excluded.best_floor, total_kills = excluded.total_kills,
       boss_kills = excluded.boss_kills, runs = excluded.runs,
       coop_runs = excluded.coop_runs, coop_max = excluded.coop_max,
       max_gear = excluded.max_gear, best_power = excluded.best_power,
       play_days = excluded.play_days, last_day = excluded.last_day,
       best_floor_at = excluded.best_floor_at, updated_at = excluded.updated_at`,
    [me._id, next.best_floor, next.total_kills, next.boss_kills, next.runs, next.coop_runs,
      next.coop_max, next.max_gear, next.best_power, next.play_days, next.last_day,
      next.best_floor_at, now]
  )

  // ---- 上下文（身体只读 / 时区事件） ----
  const member = memberRow((await query('select * from members where openid = $1', [me._id])).rows[0])
  const body = member ? bodyScoreOf(member) : { score: 0, sbdRatio: 0 }
  const ctx = {
    bodyScore: body.score,
    sbdRatio: body.sbdRatio,
    bigbag: !!p.bigbag,
    night: cnHour(now) < 5 && floor >= 3,
    naked: gearCount === 0 && floor >= 10
  }

  // ---- 逐条判定 ----
  const unlocked = await readUnlocked(me._id)
  const newUnlocked = []
  for (const def of ACH_DEFS) {
    const cur = progressOf(def, next, ctx)
    const hit = cur >= def.goal
    const old = unlocked.get(def.id)
    if (hit && (!old || old.unlockedAt === 0)) {
      await query(
        `insert into member_achievements (id, openid, ach, progress, unlocked_at, updated_at)
         values ($1,$2,$3,$4,$5,$5)
         on conflict (id) do update set progress = excluded.progress,
           unlocked_at = case when member_achievements.unlocked_at > 0
                              then member_achievements.unlocked_at else excluded.unlocked_at end,
           updated_at = excluded.updated_at`,
        [me._id + ':' + def.id, me._id, def.id, cur, now]
      )
      newUnlocked.push({
        id: def.id, name: def.name, icon: def.icon, desc: def.desc, points: def.points
      })
    } else if (!hit) {
      // 未解锁只更新进度（已解锁的不回退）
      await query(
        `insert into member_achievements (id, openid, ach, progress, unlocked_at, updated_at)
         values ($1,$2,$3,$4,0,$5)
         on conflict (id) do update set progress = excluded.progress, updated_at = excluded.updated_at
         where member_achievements.unlocked_at = 0`,
        [me._id + ':' + def.id, me._id, def.id, Math.min(cur, def.goal), now]
      )
    }
  }

  const after = await readUnlocked(me._id)
  return {
    ok: true,
    duplicate: false,
    newUnlocked,
    points: pointsOf(after),
    unlockedCount: Array.from(after.values()).filter(v => v.unlockedAt > 0).length,
    total: ACH_DEFS.length,
    stats: next
  }
}

// 成就墙 + 排行榜
async function achBoard ({ me }) {
  need(me, 'member')
  const myOpenid = me._id
  const stats = await readStats(myOpenid)
  const unlocked = await readUnlocked(myOpenid)
  const member = memberRow((await query('select * from members where openid = $1', [myOpenid])).rows[0])
  const body = member ? bodyScoreOf(member) : { score: 0, sbdRatio: 0 }
  const ctx = { bodyScore: body.score, sbdRatio: body.sbdRatio, bigbag: false, night: false, naked: false }

  // 成就墙：按分类分组；隐藏成就未解锁时不暴露名字
  const list = ACH_DEFS.map(def => {
    const u = unlocked.get(def.id) || { progress: 0, unlockedAt: 0 }
    const progress = Math.max(u.progress, progressOf(def, stats, ctx))
    const done = u.unlockedAt > 0
    const masked = !!def.hidden && !done
    return {
      id: def.id,
      cat: def.cat,
      catName: CAT_NAMES[def.cat] || '其他',
      name: masked ? '？？？' : def.name,
      desc: masked ? '隐藏成就 · 达成后揭晓' : def.desc,
      icon: masked ? '❔' : def.icon,
      points: def.points,
      goal: def.goal,
      progress: Math.min(progress, def.goal),
      pct: Math.max(0, Math.min(100, Math.round(progress / def.goal * 100))),
      done,
      hidden: !!def.hidden,
      unlockedAt: u.unlockedAt
    }
  })
  const groups = []
  for (const key of Object.keys(CAT_NAMES)) {
    const items = list.filter(x => x.cat === key)
    if (!items.length) continue
    groups.push({ key, name: CAT_NAMES[key], items, done: items.filter(x => x.done).length, total: items.length })
  }

  // 排行榜：一次取全部统计 + 全部解锁，内存排序（会员量级下最省事且一致）
  const statRows = (await query('select * from game_stats')).rows
  const nameBy = new Map()
  for (const m of (await query('select * from members')).rows.map(memberRow)) nameBy.set(m._id, memberLabel(m))
  const ptsBy = new Map()
  for (const r of (await query('select openid, ach from member_achievements where unlocked_at > 0')).rows) {
    const d = DEF_BY_ID.get(r.ach)
    if (d) ptsBy.set(r.openid, (ptsBy.get(r.openid) || 0) + d.points)
  }

  const valueOf = (row, key) => {
    if (key === 'ach') return ptsBy.get(row.openid) || 0
    const col = BOARDS.find(b => b.key === key).col
    return Number(row[col]) || 0
  }

  const boards = BOARDS.map(b => {
    const rows = statRows
      .map(r => ({ openid: r.openid, value: valueOf(r, b.key) }))
      .filter(r => r.value > 0)
      .sort((a, c) => c.value - a.value)
    const myIdx = rows.findIndex(r => r.openid === myOpenid)
    return {
      key: b.key,
      name: b.name,
      icon: b.icon,
      unit: b.unit,
      myValue: myIdx >= 0 ? rows[myIdx].value : 0,
      myRank: myIdx >= 0 ? myIdx + 1 : 0,
      rows: rows.slice(0, BOARD_SIZE).map((r, i) => ({
        rank: i + 1,
        name: nameBy.get(r.openid) || '会员',
        value: r.value,
        mine: r.openid === myOpenid
      }))
    }
  })

  return {
    points: pointsOf(unlocked),
    totalPoints: TOTAL_POINTS,
    unlockedCount: list.filter(x => x.done).length,
    total: ACH_DEFS.length,
    stats,
    body: { score: body.score, sbdRatio: Math.round(body.sbdRatio * 100) / 100 },
    groups,
    boards
  }
}

module.exports = {
  achReport,
  achBoard,
  ACH_DEFS,      // 非函数，index.js 自动跳过，不会注册成 action
  BOARDS,
  TOTAL_POINTS
}
