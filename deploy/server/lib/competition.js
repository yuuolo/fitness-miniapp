// 竞赛：教练/店员发起、有起止时间与奖品，会员查看实时排名
//
// 每个参赛者可以有多条成绩（一个项目可以反复挑战），排名取最好的一条。
// 成绩可以配一段视频作为凭证，由教练上传，会员点开就能看。
const { query } = require('./db')
const {
  cnDateTime, fail, need, newId, memberLabel, memberRow, getMember, ROLE_LEVEL
} = require('./common')
const liftItems = require('./lift-items')
const notifyTopics = require('./notify-topics')

const MAX_TITLE = 20
const MAX_PRIZE = 60
const MAX_RULES = 500
const MAX_DESC = 200
const MAX_ENTRIES_PER_PAGE = 200

// ---------- 炼体者闯关赛（kind = 'game'） ----------
// 和举铁竞赛的区别：成绩不靠教练录，由《炼体者》存档自动登记。
// 规则：成绩 = 竞赛期内新推进的层数 = bestFloor - 建赛时的 bestFloor 基线；
//       同层数先比击杀数，再比更早达成；一局内反复重开不会重复计分（只认 bestFloor 的历史新高）。
// 防作弊：客户端上报的 bestFloor 不可信，所以按「每层至少 30 秒」给上限，超出部分截断；
//         只认竞赛进行中写入的存档，竞赛开始前的层数被基线扣掉，改包也刷不出历史成绩。
const GAME_KEY = 'game'
const GAME_ITEM = { key: GAME_KEY, name: '炼体者闯关', metric: 'floor', unit: '层' }
const FLOOR_MAX = 500          // 单局层数上限，超过视为异常数据直接忽略
const FLOOR_MIN_MS = 30 * 1000 // 每层最短耗时（含加载/结算），低于此速度不认
const FLOOR_GRACE = 3          // 首层与网络抖动的容差层数

function text(value, max, label, required) {
  const s = String(value === undefined || value === null ? '' : value).trim()
  if (required && !s) fail('请填写' + label)
  if (s.length > max) fail(label + '不能超过 ' + max + ' 个字')
  return s
}

function isStaff(me) {
  return (ROLE_LEVEL[me.role] || 0) >= ROLE_LEVEL.admin
}

function isCoach(me) {
  return (ROLE_LEVEL[me.role] || 0) >= ROLE_LEVEL.coach
}

function round(n, d) {
  const p = Math.pow(10, d || 0)
  return Math.round(n * p) / p
}

// 状态按时间实时推导：到点自动结束，避免依赖定时任务
function statusOf(c) {
  if (c.status === 'cancelled') return 'cancelled'
  const now = Date.now()
  if (now < c.start_at) return 'upcoming'
  if (now >= c.end_at) return 'ended'
  return 'active'
}

const STATUS_NAMES = { upcoming: '未开始', active: '进行中', ended: '已结束', cancelled: '已取消' }

function view(c, extra) {
  const status = statusOf(c)
  return Object.assign({
    _id: c.id,
    title: c.title,
    desc: c.descr || '',
    kind: c.kind || 'lift',
    liftKey: c.lift_key,
    liftName: c.lift_name,
    metric: c.metric,
    unit: c.unit,
    startAt: c.start_at,
    endAt: c.end_at,
    startText: cnDateTime(c.start_at),
    endText: cnDateTime(c.end_at),
    prize: c.prize || '',
    rules: c.rules || '',
    status,
    statusName: STATUS_NAMES[status] || status,
    createdBy: c.created_by,
    createdByName: c.created_by_name,
    createdAt: c.created_at
  }, extra || {})
}

function entryView(e) {
  return {
    _id: e.id,
    openid: e.openid,
    memberName: e.member_name,
    value: Number(e.value) || 0,
    weight: Number(e.weight) || 0,
    reps: e.reps,
    note: e.note || '',
    videoUrl: e.video_url || '',
    videoThumb: e.video_thumb || '',
    operator: e.operator || '',
    extra: e.extra || {},
    recordedAt: e.recorded_at,
    recordedText: cnDateTime(e.recorded_at || e.created_at)
  }
}

/** 排名：每个参赛者取最好成绩，按数值降序；游戏赛同层比击杀，再比谁先达成 */
async function rankingOf(competition) {
  const c = typeof competition === 'string'
    ? (await query('select * from competitions where id = $1', [competition])).rows[0]
    : competition
  if (!c) return []
  const rows = (await query(
    `select distinct on (openid) *
       from competition_entries
      where competition_id = $1
      order by openid, value desc, recorded_at asc`,
    [c.id]
  )).rows
  const sorted = rows.sort((a, b) => {
    const byValue = Number(b.value) - Number(a.value)
    if (byValue) return byValue
    if ((c.kind || 'lift') === 'game') {
      const kb = Number((b.extra || {}).kills) || 0
      const ka = Number((a.extra || {}).kills) || 0
      if (kb !== ka) return kb - ka
    }
    return Number(a.recorded_at) - Number(b.recorded_at)
  })
  return sorted.map((e, i) => Object.assign(entryView(e), { rank: i + 1 }))
}

// ---------- 会员侧 ----------

async function competitionList({ me, data = {} }) {
  need(me, 'member')
  const includeEnded = data.includeEnded !== false
  const rows = (await query(
    `select c.*,
            (select count(distinct openid) from competition_entries e where e.competition_id = c.id) as player_count
       from competitions c
      where c.status <> 'cancelled'
      order by (c.status = 'active') desc, c.end_at desc
      limit 50`
  )).rows

  const list = []
  for (const c of rows) {
    const status = statusOf(c)
    if (!includeEnded && status !== 'active' && status !== 'upcoming') continue
    const mine = (await query(
      `select value from competition_entries where competition_id = $1 and openid = $2 order by value desc limit 1`,
      [c.id, me._id]
    )).rows[0]
    const rank = mine
      ? (await query(
        `select count(distinct openid)::int as n from competition_entries
          where competition_id = $1 and value > $2`,
        [c.id, mine.value]
      )).rows[0].n + 1
      : null
    list.push(view(c, {
      playerCount: Number(c.player_count) || 0,
      myValue: mine ? Number(mine.value) : null,
      myRank: rank
    }))
  }
  return { list }
}

async function competitionDetail({ me, data = {} }) {
  need(me, 'member')
  const c = (await query('select * from competitions where id = $1', [data.id])).rows[0]
  if (!c) fail('竞赛不存在')
  const ranking = await rankingOf(c)
  const myEntries = (await query(
    `select * from competition_entries where competition_id = $1 and openid = $2 order by value desc`,
    [c.id, me._id]
  )).rows.map(entryView)

  return {
    competition: view(c, {
      playerCount: ranking.length,
      canManage: isCoach(me) && (c.created_by === me._id || isStaff(me))
    }),
    ranking: ranking.slice(0, 50),
    myRank: ranking.find(r => r.openid === me._id) || null,
    myEntries
  }
}

// ---------- 员工侧 ----------

/**
 * 建赛时给所有有存档的会员拍一张 bestFloor 基线。
 * 竞赛期内只算「基线以上新增的层数」，所以竞赛开始前攒的层数不会被拿来占榜。
 * 没有存档的会员基线为 0，第一次玩多少就算多少（不会因为「没提前练」吃亏）。
 */
async function baselineOf() {
  const rows = (await query(
    `select openid, coalesce((data->>'bestFloor')::int, 0) as floor from game_saves`
  )).rows
  const snap = {}
  for (const r of rows) snap[r.openid] = Math.max(0, Number(r.floor) || 0)
  return snap
}

async function saveCompetition({ me, data = {} }) {
  need(me, 'coach')
  const title = text(data.title, MAX_TITLE, '竞赛名称', true)
  const descr = text(data.desc, MAX_DESC, '简介')
  const prize = text(data.prize, MAX_PRIZE, '奖品')
  const rules = text(data.rules, MAX_RULES, '规则')

  const isGame = data.liftKey === GAME_KEY
  let item
  if (isGame) {
    item = GAME_ITEM
  } else {
    const items = await liftItems.enabledMap()
    item = items[data.liftKey]
    if (!item) fail('请选择比赛项目')
  }

  const startAt = Number(data.startAt)
  const endAt = Number(data.endAt)
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) fail('请选择起止时间')
  if (endAt <= startAt) fail('结束时间要晚于开始时间')
  if (endAt < Date.now()) fail('结束时间已经过去了')

  const now = Date.now()

  // 修改：只有创建者或前台以上可以改，且已结束的不能改
  if (data._id) {
    const old = (await query('select * from competitions where id = $1', [data._id])).rows[0]
    if (!old) fail('竞赛不存在')
    if (old.created_by !== me._id && !isStaff(me)) fail('只能修改自己发起的竞赛')
    if (statusOf(old) === 'ended') fail('竞赛已经结束了，不能修改')
    // 举铁赛改成游戏赛才重新拍基线；本来就是游戏赛的，改时间不动已登记的进度
    const snapshot = isGame
      ? ((old.kind === 'game' && old.base_snapshot) ? old.base_snapshot : await baselineOf())
      : {}
    await query(
      `update competitions set title = $2, descr = $3, kind = $4, lift_key = $5, lift_name = $6,
         metric = $7, unit = $8, base_snapshot = $9::jsonb, start_at = $10, end_at = $11, prize = $12, rules = $13
       where id = $1`,
      [data._id, title, descr, isGame ? 'game' : 'lift', item.key, item.name, item.metric, item.unit,
        JSON.stringify(snapshot), startAt, endAt, prize, rules]
    )
    return view((await query('select * from competitions where id = $1', [data._id])).rows[0])
  }

  const id = newId()
  const snapshot = isGame ? await baselineOf() : {}
  await query(
    `insert into competitions (id, title, descr, kind, lift_key, lift_name, metric, unit, base_snapshot,
       start_at, end_at, prize, rules, status, created_by, created_by_name, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, 'active', $14, $15, $16)`,
    [id, title, descr, isGame ? 'game' : 'lift', item.key, item.name, item.metric, item.unit,
      JSON.stringify(snapshot), startAt, endAt, prize, rules, me._id, memberLabel(me), now]
  )
  const created = view((await query('select * from competitions where id = $1', [id])).rows[0], { playerCount: 0 })
  notifyTopics.notifyCompetition(created, '已开赛', isGame ? '炼体者闯关赛已开赛，进游戏就能参赛' : '新竞赛已发布，来报名').catch(() => {})
  return created
}

async function setCompetitionStatus({ me, data = {} }) {
  need(me, 'coach')
  const c = (await query('select * from competitions where id = $1', [data.id])).rows[0]
  if (!c) fail('竞赛不存在')
  if (c.created_by !== me._id && !isStaff(me)) fail('只能操作自己发起的竞赛')
  if (!['cancelled', 'ended'].includes(data.status)) fail('未知状态')
  await query('update competitions set status = $2, end_at = $3 where id = $1',
    // 手动结束时把结束时间拉到当前，排名停止变化
    [c.id, data.status, data.status === 'ended' ? Math.min(c.end_at, Date.now()) : c.end_at])
  const changed = view((await query('select * from competitions where id = $1', [c.id])).rows[0])
  notifyTopics.notifyCompetition(
    changed,
    data.status === 'ended' ? '已结束' : '已取消',
    data.status === 'ended' ? '排名已截止，看看冠军是谁' : '这场竞赛取消了'
  ).catch(() => {})
  return changed
}

/** 录入一条成绩（教练/店员），可附带视频 */
async function recordCompetitionEntry({ me, data = {} }) {
  need(me, 'coach')
  const c = (await query('select * from competitions where id = $1', [data.id])).rows[0]
  if (!c) fail('竞赛不存在')
  const status = statusOf(c)
  if (status === 'cancelled') fail('竞赛已取消')
  if (status === 'ended') fail('竞赛已经结束了')
  if (status === 'upcoming') fail('竞赛还没开始')
  if ((c.kind || 'lift') === 'game') fail('炼体者闯关赛由游戏自动登记，不用手动录成绩')

  const target = await getMember(data.openid)
  if (!target) fail('会员不存在')

  const weight = Number(data.weight) || 0
  const reps = Number(data.reps) || 0
  if (!Number.isInteger(reps) || reps < 1 || reps > 200) fail('次数需在 1–200 之间')
  if (c.metric !== 'reps' && weight <= 0) fail('请填写重量')
  if (weight < 0 || weight > 500) fail('重量需在 0–500 之间')

  const value = liftItems.computeValue(c.metric, weight, reps)
  const note = text(data.note, 100, '备注')
  const videoUrl = String(data.videoUrl || '')
  if (videoUrl && !/^https:\/\//.test(videoUrl)) fail('视频地址不正确')

  const id = newId()
  const now = Date.now()
  await query(
    `insert into competition_entries (id, competition_id, openid, member_name, value,
       weight, reps, note, video_url, video_thumb, operator, recorded_at, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [id, c.id, target._id, memberLabel(target), value, weight, reps, note,
      videoUrl, String(data.videoThumb || ''), me._id, data.recordedAt ? Number(data.recordedAt) : now, now]
  )

  const entry = (await query('select * from competition_entries where id = $1', [id])).rows[0]
  const ranking = await rankingOf(c.id)
  return {
    entry: entryView(entry),
    myBest: ranking.find(r => r.openid === target._id) || null
  }
}

/**
 * 游戏存档写入后调用（gameSavePut）：把竞赛期内的新进度登记进所有进行中的游戏赛。
 * 只改 competition_entries，不碰任何身体数据；调用方吞异常，登记失败不能影响存档。
 */
async function recordGameProgress(openid, save, nowAt) {
  const data = save || {}
  const floor = Math.floor(Number(data.bestFloor) || 0)
  const kills = Math.floor(Number(data.kills) || 0)
  if (!openid || !Number.isFinite(floor) || floor <= 0 || floor > FLOOR_MAX) return { recorded: 0 }

  const now = Number(nowAt) || Date.now()
  const rows = (await query(
    `select * from competitions where kind = 'game' and status = 'active'`
  )).rows
  if (!rows.length) return { recorded: 0 }

  const member = (await query('select * from members where openid = $1', [openid])).rows[0]
  if (!member) return { recorded: 0 }
  const name = memberLabel(memberRow(member))

  let recorded = 0
  for (const c of rows) {
    if (statusOf(c) !== 'active') continue
    const base = Math.max(0, Number((c.base_snapshot || {})[openid]) || 0)
    const raw = floor - base
    if (raw <= 0) continue

    // 防作弊：按「每层 30 秒」给上限，超出部分截断而不是整条丢弃。
    // 正常玩家离线后一次性同步不会被误伤（时间允许的层数照给），改包的人最多拿到时间允许的量。
    const allowed = Math.floor((now - Number(c.start_at)) / FLOOR_MIN_MS) + FLOOR_GRACE
    const value = Math.max(1, Math.min(raw, allowed))
    const extra = { floor, base, delta: value, kills: Math.min(Math.max(0, kills), floor * 30) }

    const mine = (await query(
      `select id, value from competition_entries
        where competition_id = $1 and openid = $2 order by value desc limit 1`,
      [c.id, openid]
    )).rows[0]
    if (mine && Number(mine.value) >= value) continue

    if (mine) {
      await query(
        `update competition_entries set value = $2, extra = $3::jsonb, recorded_at = $4 where id = $1`,
        [mine.id, value, JSON.stringify(extra), now]
      )
    } else {
      await query(
        `insert into competition_entries (id, competition_id, openid, member_name, value, extra, operator, recorded_at, created_at)
         values ($1, $2, $3, $4, $5, $6::jsonb, 'game', $7, $7)`,
        [newId(), c.id, openid, name, value, JSON.stringify(extra), now]
      )
    }
    recorded++
  }
  return { recorded }
}

/** 员工查看某场竞赛的全部成绩（用于管理/删除） */
async function competitionEntries({ me, data = {} }) {
  need(me, 'coach')
  const c = (await query('select * from competitions where id = $1', [data.id])).rows[0]
  if (!c) fail('竞赛不存在')
  const entries = (await query(
    `select * from competition_entries where competition_id = $1 order by value desc, recorded_at asc limit $2`,
    [c.id, MAX_ENTRIES_PER_PAGE]
  )).rows.map(entryView)
  return { competition: view(c), entries }
}

async function deleteCompetitionEntry({ me, data = {} }) {
  need(me, 'coach')
  const e = (await query('select * from competition_entries where id = $1', [data.entryId])).rows[0]
  if (!e) fail('成绩不存在')
  const c = (await query('select * from competitions where id = $1', [e.competition_id])).rows[0]
  if (c && c.created_by !== me._id && !isStaff(me)) fail('只能操作自己发起的竞赛')
  await query('delete from competition_entries where id = $1', [e.id])
  return { ok: true }
}

/** 员工发起的竞赛列表（含已结束，便于回看） */
async function myCompetitions({ me }) {
  need(me, 'coach')
  const rows = (await query(
    `select c.*,
            (select count(distinct openid) from competition_entries e where e.competition_id = c.id) as player_count
       from competitions c
      where $2 = true or c.created_by = $1
      order by c.created_at desc limit 50`,
    [me._id, isStaff(me)]
  )).rows
  return rows.map(c => view(c, { playerCount: Number(c.player_count) || 0 }))
}

module.exports = {
  competitionList,
  competitionDetail,
  saveCompetition,
  setCompetitionStatus,
  recordCompetitionEntry,
  competitionEntries,
  deleteCompetitionEntry,
  myCompetitions,
  // 供内部/测试复用
  statusOf,
  recordGameProgress,
  GAME_KEY,
  GAME_ITEM
}
