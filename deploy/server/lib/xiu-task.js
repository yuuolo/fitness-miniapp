// 炼体宗 · 宗门任务（告示栏）
//
// 每周一换一批（北京时间周一 0 点），全宗同一批：3 项「练功」+ 3 项「修心」（不用锻炼也能做）。
// 进度都从已有记录里数（打卡、力量、有氧、静修、打气、奇遇、斗法、秘境、闭关收取），不用另外上报。
// 每项做满可领灵石 / 灵草；本周完成 CHEST_NEED 项再领一个宗门宝箱（一件法宝）。养伤期间宝箱只要 CHEST_NEED_REST 项。
// 教练可以发一条「长老亲发」任务（本周全宗都能看到，奖励更多）。
// 不给修为：修为只从真实训练来。
const { query, tx } = require('./db')
const { need, fail, cnDate, newId, memberLabel } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const TRAIN_SOURCES = ['checkin', 'strength', 'activity']
const AEROBIC = ['run', 'cycling', 'walk', 'swim']
const CHEST_NEED = 4
const CHEST_NEED_REST = 3
// 长老寄语只能从这些句子里选（2026-12-12 个人主体过审：不收自由文本）
const ELDER_NOTES = [
  '这周一起把功课做完。',
  '坚持就是修行。',
  '动作做对，比重量更重要。',
  '练完记得拉伸放松。',
  '有伤先养，别硬撑。',
  '长老在山门等你们的好消息。'
]

// 任务种类：cat 练 = 要锻炼，心 = 不用锻炼。targets 按周轮换取一个，reward 按目标大小给
const KINDS = {
  train:    { cat: '练', unit: '天', targets: [3, 4], title: '勤修不辍', desc: n => '本周练满 ' + n + ' 天（打卡、力量、运动都算）', stones: n => 15 * n, herbs: () => 1 },
  strength: { cat: '练', unit: '天', targets: [2, 3], title: '锻骨淬筋', desc: n => '本周做 ' + n + ' 天力量训练', stones: n => 20 * n, herbs: () => 1 },
  aerobic:  { cat: '练', unit: '天', targets: [2, 3], title: '踏山巡境', desc: n => '本周跑步 / 骑行 / 快走 / 游泳 ' + n + ' 天', stones: n => 20 * n, herbs: () => 1 },
  calm:     { cat: '心', unit: '天', targets: [2, 3], title: '静坐养心', desc: n => '本周静修 ' + n + ' 天（拉伸、放松、冥想）', stones: n => 12 * n, herbs: () => 1 },
  cheer:    { cat: '心', unit: '次', targets: [3, 5], title: '同门相携', desc: n => '本周给同门打气 ' + n + ' 次（点赞动态、评论挑战）', stones: n => 6 * n, herbs: () => 0 },
  qiyu:     { cat: '心', unit: '次', targets: [3, 5], title: '游历四方', desc: n => '本周经历 ' + n + ' 次奇遇', stones: n => 8 * n, herbs: () => 1 },
  duel:     { cat: '心', unit: '场', targets: [3, 5], title: '斗法论道', desc: n => '本周在斗法台挑战 ' + n + ' 场（输赢都算）', stones: n => 6 * n, herbs: () => 0 },
  duelWin:  { cat: '心', unit: '场', targets: [1, 2], title: '台上扬名', desc: n => '本周在斗法台赢 ' + n + ' 场', stones: n => 20 * n, herbs: () => 0 },
  mijing:   { cat: '心', unit: '次', targets: [1, 2], title: '秘境除魔', desc: n => '本周闯秘境 ' + n + ' 次（输赢都算）', stones: n => 18 * n, herbs: () => 1 },
  idle:     { cat: '心', unit: '次', targets: [3, 5], title: '洞府清修', desc: n => '本周在洞府收取闭关 ' + n + ' 次', stones: n => 6 * n, herbs: () => 0 }
}
const TRAIN_KINDS = Object.keys(KINDS).filter(k => KINDS[k].cat === '练')
const CALM_KINDS = Object.keys(KINDS).filter(k => KINDS[k].cat === '心')

// 告示栏上的一句话（按周轮换）
const FLAVORS = [
  '后山灵谷的懒魔又冒头了，本周诸弟子勤加修炼，镇住它。',
  '山门外来了几拨散修打探消息，本周加强巡山，莫要松懈。',
  '藏经阁晒经，长老们闭关前留话：修身亦修心。',
  '寒潭结冰比往年早，馋鬼的手下又在附近转悠。',
  '宗门大比在即，诸弟子多上斗法台磨练。',
  '坊市新到一批灵草，完成宗门差事的弟子可去执事处领取。'
]

// 按周取确定的随机数（全宗同一批）
function seeded(seed) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  return () => {
    h += 0x6D2B79F5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function pick(arr, n, r) {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t }
  return a.slice(0, n)
}

function taskOf(kind, target, key) {
  const K = KINDS[kind]
  return { key, kind, cat: K.cat, title: K.title, desc: K.desc(target), unit: K.unit, target, stones: K.stones(target), herbs: K.herbs(target) }
}

// 本周这一批（3 练 + 3 心）
function weekTasks(week) {
  const r = seeded('xiu-task:' + week)
  const train = pick(TRAIN_KINDS, 3, r)
  const calm = pick(CALM_KINDS, 3, r)
  return train.concat(calm).map(k => {
    const ts = KINDS[k].targets
    return taskOf(k, ts[Math.floor(r() * ts.length)], k)
  })
}
function flavorOf(week) {
  return FLAVORS[Math.floor(seeded('xiu-flavor:' + week)() * FLAVORS.length)]
}

function addDays(dateStr, n) {
  return new Date(Date.parse(dateStr + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
}
// 北京时间这一天 0 点的毫秒
function dayStartMs(dateStr) { return Date.parse(dateStr + 'T00:00:00+08:00') }

// 本周各项的进度
async function countsOf(openid, week) {
  const end = addDays(week, 7)
  const t0 = dayStartMs(week)
  const t1 = dayStartMs(end)
  const one = (sql, args) => query(sql, args).then(r => Number(r.rows[0].n) || 0)
  const [train, strength, aerobic, calm, cheer, qiyu, duel, duelWin, mijing, idle] = await Promise.all([
    one('select count(distinct date)::int as n from xiu_ledger where openid = $1 and source = any($2::text[]) and date >= $3 and date < $4', [openid, TRAIN_SOURCES, week, end]),
    one("select count(distinct date)::int as n from xiu_ledger where openid = $1 and source = 'strength' and date >= $2 and date < $3", [openid, week, end]),
    one('select count(distinct date)::int as n from activity_records where openid = $1 and type = any($2::text[]) and date >= $3 and date < $4', [openid, AEROBIC, week, end]),
    one('select count(*)::int as n from xiu_calm where openid = $1 and date >= $2 and date < $3', [openid, week, end]),
    one('select count(*)::int as n from xiu_cheer where openid = $1 and date >= $2 and date < $3', [openid, week, end]),
    one('select count(*)::int as n from xiu_event_log where openid = $1 and not cont and date >= $2 and date < $3', [openid, week, end]),
    one("select count(*)::int as n from xiu_duel where openid = $1 and status in ('win', 'lose') and date >= $2 and date < $3", [openid, week, end]),
    one("select count(*)::int as n from xiu_duel where openid = $1 and status = 'win' and date >= $2 and date < $3", [openid, week, end]),
    one("select count(*)::int as n from xiu_mijing where openid = $1 and status in ('win', 'lose') and date >= $2 and date < $3", [openid, week, end]),
    one("select count(*)::int as n from xiu_claims where openid = $1 and kind = 'idle' and created_at >= $2 and created_at < $3", [openid, t0, t1])
  ])
  return { train, strength, aerobic, calm, cheer, qiyu, duel, duelWin, mijing, idle }
}

async function elderOf(week) {
  const r = (await query('select * from xiu_task_elder where week = $1', [week])).rows[0]
  if (!r || !KINDS[r.kind]) return null
  const t = taskOf(r.kind, r.target, 'elder')
  // 长老亲发：奖励翻倍、另加 1 株灵草
  return Object.assign(t, { stones: t.stones * 2, herbs: t.herbs + 1, elder: true, note: ELDER_NOTES.indexOf(r.note || '') >= 0 ? r.note : '', by: r.by_name || '长老' })
}

async function claimedOf(openid, week) {
  const rows = (await query("select ref from xiu_claims where openid = $1 and kind = 'task' and ref like $2", [openid, 'task:' + openid + ':' + week + ':%'])).rows
  return new Set(rows.map(r => r.ref.split(':').pop()))
}

async function boardOf(me, now) {
  const today = cnDate(now)
  const week = X.mondayOf(today)
  const [counts, elder, claimed, st] = await Promise.all([countsOf(me._id, week), elderOf(week), claimedOf(me._id, week), X.stateOf(me._id)])
  const list = weekTasks(week)
  if (elder) list.push(elder)
  const tasks = list.map(t => {
    const progress = Math.min(t.target, counts[t.kind] || 0)
    return Object.assign(t, { progress, done: progress >= t.target, claimed: claimed.has(t.key) })
  })
  const resting = !!(st.injured_since || st.heal_ready)
  const needN = resting ? CHEST_NEED_REST : CHEST_NEED
  const doneN = tasks.filter(t => t.done).length
  return {
    week, today, counts, tasks, resting,
    daysLeft: Math.max(1, Math.round((dayStartMs(addDays(week, 7)) - dayStartMs(today)) / 864e5)),
    flavor: flavorOf(week),
    chest: { need: needN, done: doneN, ready: doneN >= needN, claimed: claimed.has('chest') }
  }
}

function view(b, me) {
  return {
    week: b.week, daysLeft: b.daysLeft, flavor: b.flavor, resting: b.resting,
    tasks: b.tasks.map(t => ({
      key: t.key, cat: t.cat, title: t.title, desc: t.desc, unit: t.unit, target: t.target, progress: t.progress,
      done: t.done, claimed: t.claimed, stones: t.stones, herbs: t.herbs, elder: !!t.elder, note: t.note || '', by: t.by || ''
    })),
    chest: b.chest,
    unclaimed: b.tasks.filter(t => t.done && !t.claimed).length + (b.chest.ready && !b.chest.claimed ? 1 : 0),
    canPublish: X.canVoid(me),
    elderNotes: X.canVoid(me) ? ELDER_NOTES : undefined,
    kinds: X.canVoid(me) ? Object.keys(KINDS).map(k => ({ kind: k, cat: KINDS[k].cat, title: KINDS[k].title, targets: KINDS[k].targets, desc: KINDS[k].desc('N') })) : undefined
  }
}

// 告示栏：本周任务和进度
async function xiuTasks({ me }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  await X.syncMembers([me._id], now)
  return view(await boardOf(me, now), me)
}

// 领奖：key = 任务 key 或 'chest'
async function xiuTaskClaim({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const key = String((data && data.key) || '')
  const b = await boardOf(me, now)
  if (me.isTest) {
    return Object.assign({ got: { stones: 0, herbs: 0 }, testAccount: true, wallet: await X.walletOf(me._id) }, view(b, me))
  }
  const ref = 'task:' + me._id + ':' + b.week + ':' + key
  let got
  if (key === 'chest') {
    if (b.chest.claimed) fail('本周的宗门宝箱已经领过了')
    if (!b.chest.ready) fail('本周再完成 ' + (b.chest.need - b.chest.done) + ' 项就能领宗门宝箱')
    got = await tx(async c => {
      const ins = await c.query(
        `insert into xiu_claims (id, openid, kind, stones, note, ref, created_at) values ($1, $2, 'task', 30, '宗门宝箱', $3, $4)
         on conflict do nothing returning id`, [newId(), me._id, ref, now])
      if (!ins.rowCount) fail('本周的宗门宝箱已经领过了')
      // 宝箱：一件法宝，品质和秘境第二章一样抽
      const item = await X.grantItem(c, me._id, X.rollItem(null, X.rollQuality(2, 2)), 'task', now)
      return { stones: 30, herbs: 0, item }
    })
  } else {
    const t = b.tasks.find(x => x.key === key)
    if (!t) fail('这项任务不在本周告示栏上')
    if (t.claimed) fail('这项已经领过了')
    if (!t.done) fail('还差 ' + (t.target - t.progress) + ' ' + t.unit)
    got = await tx(async c => {
      const ins = await c.query(
        `insert into xiu_claims (id, openid, kind, stones, herbs, note, ref, created_at) values ($1, $2, 'task', $3, $4, $5, $6, $7)
         on conflict do nothing returning id`, [newId(), me._id, t.stones, t.herbs, '宗门任务：' + t.title, ref, now])
      if (!ins.rowCount) fail('这项已经领过了')
      return { stones: t.stones, herbs: t.herbs }
    })
  }
  const after = await boardOf(me, now)
  return Object.assign({ got, wallet: await X.walletOf(me._id) }, view(after, me))
}

// 教练：发 / 撤本周的「长老亲发」任务（全宗一条）
async function xiuTaskElder({ me, data }) {
  if (!X.canVoid(me)) fail('只有教练能发长老任务')
  const now = Date.now()
  const week = X.mondayOf(cnDate(now))
  if (data && data.clear) {
    await query('delete from xiu_task_elder where week = $1', [week])
    return { ok: true, elder: null }
  }
  const kind = String((data && data.kind) || '')
  const K = KINDS[kind]
  if (!K) fail('没有这种任务')
  const target = Math.round(Number(data && data.target))
  if (!(target >= 1 && target <= 7)) fail('目标要在 1~7 之间')
  const ni = data && data.note !== undefined && data.note !== null && data.note !== '' ? Number(data.note) : -1
  if (ni >= 0 && !(Number.isInteger(ni) && ni < ELDER_NOTES.length)) fail('请从预设寄语里选一句')
  const note = ni >= 0 ? ELDER_NOTES[ni] : ''
  await query(
    `insert into xiu_task_elder (week, kind, target, note, by_openid, by_name, created_at) values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (week) do update set kind = $2, target = $3, note = $4, by_openid = $5, by_name = $6, created_at = $7`,
    [week, kind, target, note, me._id, memberLabel(me) || '长老', now])
  return { ok: true, elder: await elderOf(week) }
}

// 洞府 / 山门角标用：还有几项能领
async function unclaimedCount(me, now) {
  try { return view(await boardOf(me, now || Date.now()), me).unclaimed } catch (e) { return 0 }
}

module.exports = {
  xiuTasks, xiuTaskClaim, xiuTaskElder,
  internal: { KINDS, weekTasks, countsOf, boardOf, unclaimedCount, CHEST_NEED, CHEST_NEED_REST }
}
