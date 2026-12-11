// 炼体宗 · 修为与境界（核心入口与账本/渡劫/洞府主模块）
//
// 子模块拆分：
//   - xiu-defs.js    静态配置、规则元数据、纯函数换算（零 DB 调用）
//   - xiu-rewards.js 洞府闭关、训练里程碑凝元丹、顿悟、首通补领、活动礼包、心法
//   - xiu-mijing.js  法术、世界地图、秘境、储物袋法宝
//   - xiu-duel.js    斗法台梯子、AI 分身挑战、防守记录、道号
//   - xiu.js (本文件) 修为账本同步、规则/赞赏配置、战斗属性、渡劫/木人桩、洞府主页与统一对外导出
const { query, tx } = require('./db')
const { need, fail, cnDate, memberLabel, configGet, ROLE_LEVEL, HOUR, newId } = require('./common')
const { combatGet, combatSet, combatDescribe, DEFAULT_COMBAT } = require('./xiu-combat-cfg')
const testAccounts = require('./test-accounts')
const defs = require('./xiu-defs')
const { createRewards } = require('./xiu-rewards')
const { createDuel } = require('./xiu-duel')
const { createMijing } = require('./xiu-mijing')

const {
  RULES_KEY, SPONSOR_KEY, normalizeSponsor,
  CACHE_MS, ALL_SYNC_MS, LEDGER_PAGE,
  REALMS, LAYERS, MAX_LEVEL, SOURCE_NAMES, DEFAULT_RULES, RULE_FIELDS,
  MIJING, TRIBS, ELEMS, BEATS, SPELLS,
  SCHOOLS, DAN_RECIPES, FU_RECIPES, SCHOOL_REALM, SCHOOL_JOIN, SCHOOL_SWITCH, BENMING_CRIT,
  schoolOf, zhenMaxOf, danMaxOf, fuMaxOf, danMasteryOf, fuCdRedOf, idleBonusOf,
  slotsOf, upgradeCost, loadoutOf,
  ITEM_SLOTS, QUALITY_COLOR, SALVAGE, BAG_CAP, WEAPON_BY_TYPE, ART_VERSION,
  rollItem, rollQuality, inferWeaponType, itemView,
  validThresholds, normalizeRules, rulesDescribe,
  realmOf, effCap, realmCapped, xpProgressOf, levelName, lookOf, figureOf, artOf,
  mondayOf, addDays, daysBetween, isDate, checkinScore, checkinValue, checkinNote,
  idleView, BODY_STD, bodyStatsOf, MAP_REGIONS, MAP_ART, HAIRS, LOOK_FREE, LOOK_COST, lookView,
  starsOf, pidOf, mainElem, capAdvantage
} = defs

// ---------- 赞赏码与规则配置 ----------

let sponsorCache = { at: 0, value: null }

async function sponsorGet() {
  if (sponsorCache.value && Date.now() - sponsorCache.at < CACHE_MS) return sponsorCache.value
  const value = normalizeSponsor(await configGet(SPONSOR_KEY))
  sponsorCache = { at: Date.now(), value }
  return value
}

async function sponsorSet(input) {
  const cur = await sponsorGet()
  const src = input && typeof input === 'object' ? input : {}
  const next = normalizeSponsor({
    enabled: src.enabled !== undefined ? !!src.enabled : cur.enabled,
    title: src.title !== undefined ? src.title : cur.title,
    desc: src.desc !== undefined ? src.desc : cur.desc,
    qrUrl: src.qrUrl !== undefined ? src.qrUrl : cur.qrUrl,
    updatedAt: Date.now()
  })
  await query(
    'insert into config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value',
    [SPONSOR_KEY, JSON.stringify(next)]
  )
  sponsorCache = { at: Date.now(), value: next }
  return next
}

let rulesCache = { at: 0, value: null }
let lastAllSync = 0

async function rulesGet() {
  if (rulesCache.value && Date.now() - rulesCache.at < CACHE_MS) return rulesCache.value
  const value = normalizeRules(await configGet(RULES_KEY))
  rulesCache = { at: Date.now(), value }
  return value
}

// 管理页保存：逐项校验，不合法直接报错
async function rulesSet(input) {
  const src = input && typeof input === 'object' ? input : {}
  const next = {}
  for (const [key, name, min, max] of RULE_FIELDS) {
    const n = Number(src[key])
    if (!Number.isFinite(n) || n < min || n > max) fail(name + ' 须在 ' + min + '~' + max + ' 之间')
    next[key] = Math.round(n)
  }
  const t = Array.isArray(src.thresholds) ? src.thresholds.map(Number) : []
  if (!validThresholds(t)) fail('境界门槛须为 9 个数字：第一个是 0，之后逐个增大，相邻至少差 3')
  next.thresholds = t.map(Math.round)
  next.updatedAt = Date.now()
  await tx(async c => {
    const row = (await c.query('select value from config where key=$1 for update', [RULES_KEY])).rows[0]
    const previous = normalizeRules(row && row.value)
    const idleKeys = ['idleXpPerHour', 'idleRealmBonus', 'idleStonesPerHour', 'idleHerbHours', 'idleCapHours']
    if (idleKeys.some(key => next[key] !== previous[key]) || String(next.thresholds) !== String(previous.thresholds)) {
      const states = await c.query('select * from xiu_state where idle_from > 0 order by openid for update')
      for (const st of states.rows) await rewards.saveIdleSegment(c, st, previous)
    }
    await c.query('insert into config (key,value) values ($1,$2) on conflict (key) do update set value=excluded.value',
      [RULES_KEY, JSON.stringify(next)])
  })
  rulesCache = { at: 0, value: null }
  lastAllSync = 0
  return normalizeRules(next)
}

// ---------- 流派奇遇旧缘与法宝数据库读写 ----------

async function schoolMarks(openid) {
  const rows = (await query("select npc, rel, marks from xiu_npc where openid = $1 and npc in ('shen', 'yaogu', 'xuanwei')", [openid])).rows
  const map = {}
  rows.forEach(r => { map[r.npc] = { rel: Number(r.rel) || 0, marks: Array.isArray(r.marks) ? r.marks : [] } })
  const s = map.shen || { rel: 0, marks: [] }
  const y = map.yaogu || { rel: 0, marks: [] }
  const x = map.xuanwei || { rel: 0, marks: [] }
  return {
    master: s.marks.includes('master'),
    jianyi: s.marks.includes('jianyi'),
    yaoguStudent: y.marks.includes('student'),
    yaoguGrace: y.marks.includes('student') || y.rel >= 20,
    xuanweiDisciple: x.marks.includes('disciple'),
    xuanweiCalm: x.marks.includes('accepted') || x.marks.includes('conquered')
  }
}
async function jianMarks(openid) {
  const m = await schoolMarks(openid)
  return { master: m.master, jianyi: m.jianyi }
}

// 放进储物袋（满了就直接分解成灵石），在事务 c 里调用
async function grantItem(c, openid, item, source, now) {
  const n = (await c.query('select count(*)::int as n from xiu_items where openid = $1', [openid])).rows[0].n
  if (n >= BAG_CAP) {
    const stones = SALVAGE[item.quality] || 5
    await c.query(
      `insert into xiu_claims (id, openid, kind, stones, note, created_at) values ($1, $2, 'salvage', $3, $4, $5)`,
      [newId(), openid, stones, '储物袋满，' + item.name + ' 自动分解', now]
    )
    return Object.assign(itemView(Object.assign({ id: '' }, item)), { salvaged: true, stones })
  }
  const id = newId()
  await c.query(
    `insert into xiu_items (id, openid, slot, quality, name, stats, source, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, openid, item.slot, item.quality, item.name, JSON.stringify(item.stats), source, now]
  )
  return itemView(Object.assign({ id, equipped: false }, item))
}

async function gearTotals(openid) {
  const rows = (await query('select slot, quality, name, stats from xiu_items where openid = $1 and equipped', [openid])).rows
  const t = { atk: 0, hp: 0, cd: 0, elem: 0, spd: 0, crit: 0, best: -1, bodyQ: -1, weaponQ: -1, weaponType: 'sword' }
  for (const r of rows) {
    for (const k of ['atk', 'hp', 'cd', 'elem', 'spd', 'crit']) if (r.stats && r.stats[k]) t[k] += Number(r.stats[k]) || 0
    t.best = Math.max(t.best, r.quality)
    if (r.slot === 'body') t.bodyQ = r.quality
    if (r.slot === 'weapon') {
      t.weaponQ = r.quality
      t.weaponType = inferWeaponType(r) || 'sword'
    }
  }
  t.crit = Math.min(40, t.crit)
  t.cd = Math.min(40, t.cd)
  return t
}

const LEGACY_COLOR_Q = { '#B8C0CC': 0, '#58C878': 1, '#58A8F0': 2, '#B078F0': 3, '#F0B840': 4 }
const LEGACY_SLOT_OF = { luck: 'head', regen: 'head', critd: 'body', dr: 'body', 'spd%': 'arms', range: 'arms', 'hp%': 'arms', 'aspd%': 'waist', 'atk%': 'waist', leech: 'legs', crit: 'legs', cry: 'legs' }
async function migrateLegacy(openid) {
  const st = (await query('select legacy_done from xiu_state where openid = $1', [openid])).rows[0]
  if (!st || st.legacy_done) return 0
  const w = (await query('select eq from member_wardrobe where openid = $1', [openid])).rows[0]
  const eq = (w && Array.isArray(w.eq)) ? w.eq : []
  const now = Date.now()
  return tx(async c => {
    const lock = (await c.query('update xiu_state set legacy_done = true where openid = $1 and not legacy_done returning openid', [openid])).rows
    if (!lock.length) return 0
    const used = new Set()
    let n = 0
    for (const g of eq.slice(0, 12)) {
      const slot = g.slot || LEGACY_SLOT_OF[g.k] || 'body'
      if (used.has(slot)) continue
      used.add(slot)
      const q = LEGACY_COLOR_Q[String(g.c || '').toUpperCase()] !== undefined ? LEGACY_COLOR_Q[String(g.c || '').toUpperCase()] : 0
      await grantItem(c, openid, rollItem(slot, q), 'legacy', now)
      n++
    }
    return n
  })
}

// ---------- 推导账本与同步 ----------

async function computeEntries(openids, rules) {
  const ids = Array.from(new Set(openids)).filter(Boolean)
  if (!ids.length) return []
  const [moments, likes, coaches, strength, body, activity, challenges, comps, claims] = await Promise.all([
    query(
      `select id, openid, media, coach_id, liked_by, date, created_at from moments
        where status = 'normal' and openid = any($1::text[])
          and id not in (select moment_id from xiu_void)
        order by created_at asc`, [ids]),
    query(
      `select m.date, l.v as liker from moments m
        cross join lateral jsonb_array_elements_text(m.liked_by) l(v)
        where m.status = 'normal' and exists (select 1 from jsonb_array_elements(m.media) e where coalesce(e->>'dup', '') <> 'true')
          and l.v = any($1::text[]) and l.v <> m.openid
          and m.id not in (select moment_id from xiu_void)`, [ids]),
    query("select openid from members where role in ('coach', 'admin')"),
    query('select openid, date from strength_records where openid = any($1::text[]) group by openid, date', [ids]),
    query('select id, openid, date, measured_at, created_at from body_records where openid = any($1::text[]) order by openid, date, measured_at', [ids]),
    query('select openid, date from activity_records where openid = any($1::text[]) group by openid, date', [ids]),
    query(
      `select id, challenger, opponent, judged_at, finished_at from challenges
        where status = 'judged' and (challenger = any($1::text[]) or opponent = any($1::text[]))`, [ids]),
    query(
      `select competition_id, openid, min(coalesce(nullif(recorded_at, 0), created_at)) as at
         from competition_entries where openid = any($1::text[]) group by competition_id, openid`, [ids]),
    query('select id, openid, kind, xp, note, created_at from xiu_claims where openid = any($1::text[]) and xp > 0', [ids])
  ])
  const coachSet = new Set(coaches.rows.map(r => r.openid))
  const out = []
  const push = (openid, source, key, amount, date, ref, note) => {
    if (!(amount > 0) || !isDate(date)) return
    out.push({
      id: openid + ':' + source + ':' + key,
      openid, source, ref: String(ref || ''), amount: Math.round(amount),
      date, week: mondayOf(date), note: String(note || '')
    })
  }

  const byMemberDay = new Map()
  for (const m of moments.rows) {
    const legacyCoachPost = !!m.coach_id && !(m.media || []).some(item => item && item.training)
    const score = checkinScore(m.media, rules, legacyCoachPost)
    const value = score.value
    if (!value) continue
    if (!byMemberDay.has(m.openid)) byMemberDay.set(m.openid, new Map())
    const days = byMemberDay.get(m.openid)
    const day = days.get(m.date) || { value: 0, ref: '', video: false, album: false, coach: false, likesGot: 0 }
    if (value > day.value) {
      day.value = value
      day.ref = m.id
      day.video = score.video && rules.checkinVideo > rules.checkinImage
      day.album = score.album
    }
    const likedBy = Array.isArray(m.liked_by) ? m.liked_by : []
    if (legacyCoachPost || likedBy.some(x => x !== m.openid && coachSet.has(x))) day.coach = true
    day.likesGot += likedBy.filter(x => x !== m.openid).length
    days.set(m.date, day)
  }
  for (const [openid, days] of byMemberDay) {
    const dates = Array.from(days.keys()).sort()
    const weeks = new Map()
    dates.forEach((date, i) => {
      const d = days.get(date)
      push(openid, 'checkin', date, d.value, date, d.ref,
        (d.video ? '发视频打卡' : '发图片打卡') + (d.album ? '（相册 ' + rules.albumPct + '%）' : ''))
      if (d.coach) push(openid, 'coach', date, rules.coachBonus, date, d.ref, '教练代发或点赞确认')
      if (d.likesGot) {
        push(openid, 'like_get', date, Math.min(d.likesGot * rules.likeGet, rules.likeGetCap), date, '',
          '当天打卡获赞 ' + d.likesGot + ' 个')
      }
      if (i === 0) push(openid, 'newbie', 'first', rules.newbie, date, d.ref, '第一次打卡')
      const wk = mondayOf(date)
      if (!weeks.has(wk)) weeks.set(wk, [])
      weeks.get(wk).push(date)
    })
    for (const [wk, list] of weeks) {
      if (list.length >= 3) push(openid, 'week3', wk, rules.week3, list[2], '', '本周打卡满 3 天')
      if (list.length >= 5) push(openid, 'week5', wk, rules.week5, list[4], '', '本周打卡满 5 天')
    }
  }

  const giveByDay = new Map()
  for (const r of likes.rows) {
    const key = r.liker + '|' + r.date
    giveByDay.set(key, (giveByDay.get(key) || 0) + 1)
  }
  for (const [key, n] of giveByDay) {
    const [openid, date] = key.split('|')
    push(openid, 'like_give', date, Math.min(n * rules.likeGive, rules.likeGiveCap), date, '', '点赞 ' + n + ' 个')
  }

  for (const r of strength.rows) push(r.openid, 'strength', r.date, rules.strength, r.date, '', '录入力量成绩')
  for (const r of activity.rows) push(r.openid, 'activity', r.date, rules.activity, r.date, '', '记录运动')

  let lastBody = { openid: '', date: '' }
  for (const r of body.rows) {
    const date = isDate(r.date) ? r.date : cnDate(Number(r.measured_at) || Number(r.created_at) || 0)
    if (lastBody.openid === r.openid && lastBody.date && daysBetween(lastBody.date, date) < rules.bodyGapDays) continue
    push(r.openid, 'body', r.id, rules.body, date, r.id, '录入体测')
    lastBody = { openid: r.openid, date }
  }

  const idSet = new Set(ids)
  for (const c of challenges.rows) {
    const date = cnDate(Number(c.judged_at) || Number(c.finished_at) || Date.now())
    for (const who of [c.challenger, c.opponent]) {
      if (idSet.has(who)) push(who, 'challenge', c.id, rules.challenge, date, c.id, '完成一场会员挑战')
    }
  }
  for (const r of comps.rows) {
    push(r.openid, 'competition', r.competition_id, rules.competition, cnDate(Number(r.at) || Date.now()), r.competition_id, '参加竞赛')
  }
  for (const c of claims.rows) {
    push(c.openid, c.kind, c.id, c.xp, cnDate(Number(c.created_at) || Date.now()), c.id, c.note)
  }
  return out
}

async function syncMembers(openids, now) {
  const testSet = await testAccounts.getTestSet()
  const ids = Array.from(new Set(openids)).filter(id => id && !testSet.has(id))
  if (!ids.length) return 0
  const t = now || Date.now()
  const rules = await rulesGet()
  const entries = await computeEntries(ids, rules)
  await tx(async c => {
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ledger_sync'))")
    await c.query(
      'delete from xiu_ledger where openid = any($1::text[]) and not (id = any($2::text[]))',
      [ids, entries.map(e => e.id)]
    )
    if (entries.length) {
      await c.query(
        `insert into xiu_ledger (id, openid, source, ref, amount, date, week, note, created_at)
         select x.id, x.openid, x.source, x.ref, x.amount, x.date, x.week, x.note, $2
           from jsonb_to_recordset($1::jsonb) as x(id text, openid text, source text, ref text,
                                                   amount int, date text, week text, note text)
         on conflict (id) do update set
           amount = excluded.amount, date = excluded.date, week = excluded.week,
           ref = excluded.ref, note = excluded.note
         where (xiu_ledger.amount, xiu_ledger.date, xiu_ledger.ref, xiu_ledger.note)
               is distinct from (excluded.amount, excluded.date, excluded.ref, excluded.note)`,
        [JSON.stringify(entries), t]
      )
    }
    const totals = new Map()
    for (const e of entries) totals.set(e.openid, (totals.get(e.openid) || 0) + e.amount)
    const active = await c.query('select * from xiu_state where openid = any($1::text[]) and idle_from > 0 order by openid for update', [ids])
    for (const st of active.rows) {
      const next = totals.get(st.openid) || 0
      if (next !== st.total && realmCapped(next, st.realm_cap, rules.thresholds).realm !== realmCapped(st.total, st.realm_cap, rules.thresholds).realm) {
        await rewards.saveIdleSegment(c, st, rules)
      }
    }
    await c.query(
      `insert into xiu_state (openid, total, synced_at)
       select o, coalesce((select sum(amount) from xiu_ledger l where l.openid = o), 0), $2
         from unnest($1::text[]) as o
       on conflict (openid) do update set total = excluded.total, synced_at = excluded.synced_at`,
      [ids, t]
    )
    await c.query(
      `update xiu_state s set realm_cap = greatest(1, (select count(*) from unnest($2::int[]) th where th <= s.total)::int - 1)
        where s.openid = any($1::text[]) and s.realm_cap < 0`,
      [ids, rules.thresholds]
    )
  })
  return entries.length
}

async function dayTotal(openid, date) {
  const r = (await query('select coalesce(sum(amount), 0)::int as n from xiu_ledger where openid = $1 and date = $2', [openid, date])).rows[0]
  return r ? r.n : 0
}

async function syncAll(force) {
  const now = Date.now()
  if (!force && now - lastAllSync < ALL_SYNC_MS) return false
  lastAllSync = now
  const ids = (await query('select openid from members where not is_test')).rows.map(r => r.openid)
  await syncMembers(ids, now)
  return true
}

// ---------- 基础查询、钱包、破境机缘与体魄 ----------

async function stateOf(openid) {
  const r = (await query('select * from xiu_state where openid = $1', [openid])).rows[0]
  return r || { openid, total: 0, seen_level: 0, welcomed: false }
}

const PER_SESSION_SOURCES = ['checkin', 'coach', 'week3', 'week5', 'strength', 'activity', 'like_give', 'like_get']
async function perSession(openid, today, rules) {
  const since = addDays(today, -27)
  const r = (await query(
    `select coalesce(sum(amount) filter (where source = any($4::text[])), 0)::int as xp,
            count(distinct date) filter (where source = 'checkin')::int as days
       from xiu_ledger where openid = $1 and date >= $2 and date <= $3`, [openid, since, today, PER_SESSION_SOURCES]
  )).rows[0]
  const base = Math.max(1, rules.checkinImage || 100)
  if (!r || !r.days) return base
  return Math.max(base, Math.min(base * 2, Math.round(r.xp / r.days)))
}

async function weekGainAndRank(openid, week) {
  const rows = (await query(
    `select l.openid, sum(l.amount)::int as gain
       from xiu_ledger l join members m on m.openid = l.openid
      where l.week = $1 and not m.is_test group by l.openid having sum(l.amount) > 0 order by gain desc`, [week]
  )).rows
  const idx = rows.findIndex(r => r.openid === openid)
  return { gain: idx >= 0 ? rows[idx].gain : 0, rank: idx >= 0 ? idx + 1 : 0, players: rows.length }
}

function entryView(e) {
  return {
    id: e.id,
    source: e.source,
    sourceName: SOURCE_NAMES[e.source] || e.source,
    amount: e.amount,
    date: e.date,
    note: e.note || ''
  }
}

function statusView(st, rules, gender, sessionXp) {
  const r = realmCapped(st.total, st.realm_cap, rules.thresholds)
  const sessions = r.need > 0 ? Math.max(1, Math.ceil(r.need / Math.max(1, sessionXp))) : 0
  let hint = r.need > 0 ? '再练 ' + sessions + ' 次，突破' + r.nextName : '已飞升，功德圆满'
  if (r.blocked) hint = '修为已满，渡过' + (r.trib ? r.trib.name : '天劫') + '即可突破' + r.nextName
  return Object.assign(r, {
    sessions,
    hint,
    art: artOf(r.realm, gender)
  })
}

async function walletOf(openid) {
  const r = (await query(
    `select coalesce(sum(stones), 0)::int as stones, coalesce(sum(herbs), 0)::int as herbs,
            coalesce(sum(scrolls), 0)::int as scrolls, coalesce(sum(pills), 0)::int as pills
       from xiu_claims where openid = $1`,
    [openid]
  )).rows[0]
  return { stones: r ? r.stones : 0, herbs: r ? r.herbs : 0, scrolls: r ? r.scrolls : 0, pills: r ? r.pills : 0 }
}

async function chancesOf(openid, now, capAt) {
  const [body, lifts, names, weeks] = await Promise.all([
    query(
      `select date, measured_at, body_fat, skeletal_muscle, muscle, visceral from body_records
        where openid = $1 order by measured_at asc, date asc`, [openid]),
    query('select lift, one_rm, date, created_at from strength_records where openid = $1 order by date asc, created_at asc', [openid]),
    query('select key, name from lift_items'),
    query(
      `select week, count(distinct date)::int as days from xiu_ledger
        where openid = $1 and source = 'checkin' group by week order by week asc`, [openid])
  ])
  const events = []
  const num = v => (v === null || v === undefined ? null : Number(v))
  let prev = null
  for (const b of body.rows) {
    if (prev) {
      const why = []
      const bf0 = num(prev.body_fat), bf1 = num(b.body_fat)
      if (bf0 !== null && bf1 !== null && bf0 - bf1 >= 0.5) why.push('体脂率 -' + (Math.round((bf0 - bf1) * 10) / 10) + '%')
      const sm0 = num(prev.skeletal_muscle) !== null ? num(prev.skeletal_muscle) : num(prev.muscle)
      const sm1 = num(b.skeletal_muscle) !== null ? num(b.skeletal_muscle) : num(b.muscle)
      if (sm0 !== null && sm1 !== null && sm1 - sm0 >= 0.3) why.push('肌肉 +' + (Math.round((sm1 - sm0) * 10) / 10) + 'kg')
      const v0 = num(prev.visceral), v1 = num(b.visceral)
      if (v0 !== null && v1 !== null && v0 - v1 >= 1) why.push('内脏脂肪 -' + (Math.round((v0 - v1) * 10) / 10))
      if (why.length) events.push({ path: 'body', name: '根骨精进', date: b.date, text: why.join('，') })
    }
    prev = b
  }
  const liftName = new Map(names.rows.map(r => [r.key, r.name]))
  const best = new Map()
  for (const r of lifts.rows) {
    const v = num(r.one_rm) || 0
    if (best.has(r.lift) && v > best.get(r.lift)) {
      events.push({ path: 'pr', name: '肉身破限', date: r.date, text: (liftName.get(r.lift) || r.lift) + ' 破纪录 ' + v + 'kg' })
    }
    if (!best.has(r.lift) || v > best.get(r.lift)) best.set(r.lift, v)
  }
  const ok = new Set(weeks.rows.filter(w => w.days >= 2).map(w => w.week))
  const thisWeek = mondayOf(cnDate(now))
  let streak = 0
  let wk = ok.has(thisWeek) ? thisWeek : addDays(thisWeek, -7)
  while (ok.has(wk)) { streak++; wk = addDays(wk, -7) }
  let run = 0
  let last = ''
  for (const w of Array.from(ok).sort()) {
    run = last && addDays(last, 7) === w ? run + 1 : 1
    last = w
    if (run > 0 && run % 4 === 0) events.push({ path: 'streak', name: '恒心不辍', date: addDays(w, 6), text: '连续 4 周每周打卡 ≥ 2 天' })
  }
  events.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const after = String(capAt || '')
  events.forEach(e => { e.used = !!after && e.date <= after })
  const latest = path => events.find(e => e.path === path) || null
  return {
    count: events.length,
    available: events.filter(e => !e.used).length,
    firstAvailable: events.filter(e => !e.used).slice(-1)[0] || null,
    latest: events.slice(0, 5),
    paths: [
      { path: 'body', name: '根骨精进', got: latest('body'), how: '下次体测比上一次有进步：体脂率降 0.5%，或肌肉增 0.3kg，或内脏脂肪降 1' },
      { path: 'pr', name: '肉身破限', got: latest('pr'), how: '任一动作打破自己的纪录' },
      { path: 'streak', name: '恒心不辍', got: latest('streak'), how: '连续 4 周，每周打卡至少 2 天（当前 ' + Math.min(streak, 4) + ' / 4 周）', streak }
    ]
  }
}

async function bodyLatest(openid) {
  return (await query(
    `select b.id, b.date, b.measured_at, b.gender, m.gender as member_gender, b.weight, b.skeletal_muscle, b.muscle_rate, b.body_fat, b.device_score
       from body_records b join members m on m.openid = b.openid
      where b.openid = $1 order by b.date desc, b.measured_at desc, b.created_at desc limit 1`, [openid]
  )).rows[0] || null
}
async function hasBody(openid) {
  return !!(await query('select 1 from body_records where openid = $1 limit 1', [openid])).rows.length
}
function isStaff(me) {
  return (ROLE_LEVEL[me && me.role] || 0) >= ROLE_LEVEL.coach
}
function isAdmin(me) {
  return (ROLE_LEVEL[me && me.role] || 0) >= ROLE_LEVEL.admin
}
async function needBody(me) {
  if (isStaff(me) || (me && me.isTest)) return
  if (!(await hasBody(me._id))) fail('无缘仙门：先去做一次体测，再来拜入炼体宗')
}

async function spellLevels(openid) {
  const rows = (await query('select key, level from xiu_spells where openid = $1', [openid])).rows
  const out = {}
  rows.forEach(r => { out[r.key] = r.level })
  return out
}

async function consumeBattleSupply(openid, st, school, equipKey) {
  if (!openid || (school !== 'dan' && school !== 'fu')) return false
  const col = school === 'dan' ? 'dan_pouch' : 'fu_pouch'
  return tx(async c => {
    const row = (await c.query('select ' + col + ' from xiu_state where openid = $1 for update', [openid])).rows[0]
    const pouch = (row && row[col] && typeof row[col] === 'object') ? Object.assign({}, row[col]) : {}
    const cnt = Math.floor(Number(pouch[equipKey]) || 0)
    if (cnt <= 0) return false
    pouch[equipKey] = cnt - 1
    if (pouch[equipKey] <= 0) delete pouch[equipKey]
    await c.query('update xiu_state set ' + col + ' = $2::jsonb where openid = $1', [openid, JSON.stringify(pouch)])
    if (st) st[col] = pouch
    return true
  })
}

async function fighterStats(openid, realm, chances, st, opts) {
  const [g, rec, combat] = await Promise.all([gearTotals(openid), bodyLatest(openid), combatGet()])
  const body = bodyStatsOf(rec)
  const school = schoolOf(st, realm)
  const marks = school ? await schoolMarks(openid) : { jianyi: false, yaoguGrace: false, xuanweiCalm: false }
  const gf = require('./xiu-gongfa').internal.activeGongfaOf(st, realm, combat)
  const gfs = gf ? gf.stats : { hpPct: 0, atkPct: 0, drPct: 0, critPct: 0, spdPct: 0, cdPct: 0, elemPct: 0, spellPct: 0, regenPct: 0 }
  const bmCrit = combat.benmingCrit !== undefined ? combat.benmingCrit : BENMING_CRIT
  const benming = school === 'jian' && g.weaponQ >= 0 && g.weaponType === 'sword' ? bmCrit * (realm - SCHOOL_REALM + 1) : 0
  const fuCdRed = school === 'fu' ? fuCdRedOf(realm, combat) : 0
  const danEquip = DAN_RECIPES.some(r => r.kind === 'battle' && r.key === (st && st.dan_equip)) ? st.dan_equip : 'huichun'
  const fuEquip = FU_RECIPES.some(r => r.key === (st && st.fu_equip)) ? st.fu_equip : 'leihuo'
  let danEnhanced = false
  let fuEnhanced = false
  if (school === 'dan') {
    const have = Math.floor(Number((st && st.dan_pouch && st.dan_pouch[danEquip]) || 0))
    if (opts && opts.consumeSupply && have > 0) danEnhanced = await consumeBattleSupply(openid, st, 'dan', danEquip)
    else danEnhanced = have > 0
  } else if (school === 'fu') {
    const have = Math.floor(Number((st && st.fu_pouch && st.fu_pouch[fuEquip]) || 0))
    if (opts && opts.consumeSupply && have > 0) fuEnhanced = await consumeBattleSupply(openid, st, 'fu', fuEquip)
    else fuEnhanced = have > 0
  }
  const hp = (combat.baseHp || 300) + (combat.hpPerRealm || 60) * realm
  const atk = (combat.baseAtk || 20) + (combat.atkPerRealm || 5) * realm
  const ab = st && st.aid_buff && typeof st.aid_buff === 'object' && st.aid_buff.date === cnDate(Date.now()) ? st.aid_buff : {}
  const totalCdPct = Math.min(55, g.cd + (gfs.cdPct || 0) + fuCdRed + (Number(ab.cdPct) || 0))
  return {
    maxHp: Math.round(hp * (1 + (g.hp + body.hpPct + body.gradePct + (gfs.hpPct || 0) + (Number(ab.hpPct) || 0)) / 100)),
    atk: Math.round(atk * (1 + (g.atk + body.atkPct + body.gradePct + (gfs.atkPct || 0) + (Number(ab.atkPct) || 0)) / 100)),
    cdMul: Math.round((1 - totalCdPct / 100) * 100) / 100,
    spdMul: Math.round((1 + (g.spd + (gfs.spdPct || 0)) / 100) * 100) / 100,
    elemPlus: Math.round((g.elem + (gfs.elemPct || 0)) * 10) / 1000,
    critPct: Math.min(75, Math.round(g.crit + benming + (gfs.critPct || 0) + (Number(ab.critPct) || 0))),
    weapon: g.weaponQ >= 0 ? { type: g.weaponType || 'sword', q: g.weaponQ } : null,
    customArt: await require('./xiu-legacy').internal.activeCustomArtOf(st),
    school,
    jianyi: school === 'jian' && marks.jianyi,
    zhenMax: school === 'zhen' ? zhenMaxOf(realm) : 0,
    danMax: school === 'dan' ? (danMaxOf(realm) + (marks.yaoguGrace ? 1 : 0)) : 0,
    danEquip,
    danEnhanced,
    danMasteryPct: school === 'dan' ? danMasteryOf(realm, combat) : 0,
    fuMax: school === 'fu' ? (fuMaxOf(realm) + (marks.xuanweiCalm ? 1 : 0)) : 0,
    fuEquip,
    fuEnhanced,
    fuCdRedPct: fuCdRed,
    benming,
    gongfa: gf ? { key: gf.key, name: gf.name, lv: gf.lv, drPct: gfs.drPct || 0, regenPct: gfs.regenPct || 0, spellPct: gfs.spellPct || 0 } : null,
    glow: g.best >= 2 ? QUALITY_COLOR[g.best] : '',
    outfit: g.bodyQ >= 4 ? 2 : (g.bodyQ >= 2 ? 1 : 0),
    outfitQ: Math.max(0, g.bodyQ),
    gear: { atk: g.atk, hp: g.hp, cd: g.cd, elem: g.elem, spd: g.spd, crit: g.crit },
    body: { atkPct: body.atkPct, hpPct: body.hpPct, gradeName: body.gradeName, gradePct: body.gradePct },
    spells: await (async () => {
      const lv = await spellLevels(openid)
      return loadoutOf(st, realm).map(k => ({ key: k, lv: lv[k] || 1 }))
    })()
  }
}

// ---------- 渡劫与木人桩 ----------

const MIN_WIN_MS = 60e3
const TRIB_EXPIRE_MS = 2 * HOUR

async function retryBlocked(openid, st, rules) {
  if (!rules.tribRetryCheckin || !(Number(st.last_fail_at) > 0)) return false
  const r = (await query(
    `select 1 from moments m where m.openid = $1 and m.status = 'normal' and exists (select 1 from jsonb_array_elements(m.media) e where coalesce(e->>'dup', '') <> 'true')
        and m.created_at > $2 and m.id not in (select moment_id from xiu_void) limit 1`,
    [openid, Number(st.last_fail_at)]
  )).rows
  return !r.length
}

async function reductionOf(openid, st, now) {
  const week = mondayOf(cnDate(now))
  const r = (await query(
    `select count(distinct date)::int as days from xiu_ledger
      where openid = $1 and source = 'checkin' and week >= $2 and week < $3`,
    [openid, addDays(week, -28), week]
  )).rows[0]
  const avg = (r ? r.days : 0) / 4
  const steady = Math.min(30, Math.round(avg * 5))
  const talisman = (Number(st.talisman) || 0) > 0
  const total = Math.min(60, steady + (talisman ? 30 : 0))
  const parts = []
  if (steady) parts.push('近 4 周平均每周练 ' + (Math.round(avg * 10) / 10) + ' 天，天雷 -' + steady + '%')
  if (talisman) parts.push('护体雷符 -30%')
  return { total, steady, talisman, note: parts.join('；') || '近 4 周练得越勤，天雷越弱（每周多练 1 天 -5%，最多 -30%）' }
}

async function tauntOf(openid, now, chances) {
  const week = mondayOf(cnDate(now))
  const r = (await query(
    `select count(distinct date)::int as days from xiu_ledger where openid = $1 and source = 'checkin' and week = $2`,
    [openid, week]
  )).rows[0]
  const n = r ? r.days : 0
  const streakPath = chances && chances.paths.find(p => p.path === 'streak')
  const streak = streakPath ? streakPath.streak : 0
  if (streak >= 4) return '连练 ' + streak + ' 周了？哼，倒是有几分根骨。'
  if (n <= 1) return '这周你只练了 ' + n + ' 次，真扛得住天雷？'
  return '这周练了 ' + n + ' 次……区区凡躯，也敢渡劫？'
}

async function tribInfo(openid, st, status, rules, now, chances) {
  const tier = status.blocked ? status.cap + 1 : (status.layer === 2 && TRIBS[status.realm + 1] ? status.realm + 1 : 0)
  const T = TRIBS[tier]
  if (!T) return null
  const [retry, red] = await Promise.all([retryBlocked(openid, st, rules), reductionOf(openid, st, now)])
  const hasChance = !!(chances && chances.available > 0)
  const counter = ELEMS.find(e => BEATS[e] === T.bossElem)
  const weak = BEATS[T.bossElem]
  return {
    tier, name: T.name, bossName: T.bossName, targetName: REALMS[tier],
    bossElem: T.bossElem,
    elemHint: '心魔属' + T.bossElem + '：' + counter + '系法术克制它（伤害 +30%），' + weak + '系法术被它克制（伤害 -15%）',
    xpReady: !!status.blocked, hasChance, needRetryCheckin: retry,
    ready: !!status.blocked && hasChance && !retry,
    fails: Number(st.trib_fails) || 0,
    talisman: (Number(st.talisman) || 0) > 0,
    reduction: red.total,
    reductionNote: red.note
  }
}

const PRACTICE_MEMBER = { weapon: ['none', '0'], q: ['0', '1'], hair: ['topknot', 'topknot_brown'] }
function practiceOf(me, data) {
  if (!(data && data.practice)) return null
  need(me, 'member')
  if (!isStaff(me)) {
    const w = data.weapon
    const wk = w === undefined ? null : (w && WEAPON_BY_TYPE.has(w.type) ? String(Math.floor(Number(w.q) || 0)) : 'none')
    if (wk !== null && PRACTICE_MEMBER.weapon.indexOf(wk) < 0) fail('这把兵器只有教练能试')
    if (data.q !== undefined && PRACTICE_MEMBER.q.indexOf(String(data.q)) < 0) fail('这个袍色只有教练能试')
    if (data.hair !== undefined && PRACTICE_MEMBER.hair.indexOf(String(data.hair)) < 0) fail('这个发色只有教练能试')
  }
  const pr = {}
  if (data.weapon !== undefined) {
    const w = data.weapon
    const wt = w && WEAPON_BY_TYPE.has(w.type) ? w.type : ''
    pr.weapon = wt ? { type: wt, q: Math.max(0, Math.min(4, Math.floor(Number(w.q) || 0))) } : null
  }
  if (data.q !== undefined) pr.q = Math.max(0, Math.min(4, Math.floor(Number(data.q) || 0)))
  if (data.hair !== undefined) pr.hair = /^[a-z_]{1,32}$/.test(String(data.hair)) ? String(data.hair) : ''
  return pr
}
function applyPractice(player, pr) {
  if (!pr) return player
  const look = Object.assign({}, player.look)
  if (pr.weapon !== undefined) {
    player.weapon = pr.weapon; look.weapon = pr.weapon
    if ((!pr.weapon || pr.weapon.type !== 'sword') && player.benming) { player.critPct -= player.benming; player.benming = 0 }
  }
  if (pr.q !== undefined) look.q = pr.q
  if (pr.hair !== undefined) look.hair = pr.hair
  player.look = look
  return player
}

async function xiuTribStart({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  const pr = practiceOf(me, data)
  if (pr && !isAdmin(me)) fail('渡劫试炼只有管理员能用，去木人桩试试伤害吧')
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  if (!pr && !status.blocked) fail('修为还没满，暂时不用渡劫')
  const tier = pr ? (TRIBS[Number(data.tier)] ? Number(data.tier) : 2) : status.cap + 1
  const T = TRIBS[tier]
  if (!T) fail('这一重天劫还没开放')
  const chances = await chancesOf(me._id, now, st.cap_at)
  if (!pr && !chances.available) fail('还缺一份破境机缘')
  if (!pr && await retryBlocked(me._id, st, rules)) fail('上次渡劫失败了，回去练一次（友圈打卡）再来')
  const [red, stats, taunt, combatCfg] = await Promise.all([
    reductionOf(me._id, st, now), fighterStats(me._id, status.realm, chances, st, { consumeSupply: !pr }), tauntOf(me._id, now, chances), combatGet()
  ])
  const figure = figureOf(st, me.gender)
  const id = newId()
  const params = {
    tier, key: T.key, name: T.name, targetName: REALMS[tier],
    waves: 3, strikes: T.strikes, strikeDmg: T.dmg, fire: T.fire, shrink: T.shrink,
    boss: T.boss, bossName: T.bossName, bossElem: T.bossElem, bossHp: Math.round(stats.atk * T.bossHp), bossDmg: T.bossDmg,
    bossLine: T.bossLine, minions: T.minions, minionHp: Math.round(stats.atk * 3),
    reduction: red.total, talisman: red.talisman, taunt, combatCfg,
    player: applyPractice(Object.assign(stats, { name: memberLabel(me), portrait: artOf(status.realm, figure === 'f' ? 'female' : 'male').portrait, look: lookOf(figure, stats, st) }), pr),
    art: {
      bg: '/xiu/trib/bg.png?v=' + ART_VERSION,
      boss: '/xiu/trib/' + T.boss + '.png?v=' + ART_VERSION,
      minion: '/xiu/trib/minion.png?v=' + ART_VERSION
    }
  }
  if (pr) return Object.assign({ id: '', practice: true }, params)
  await query(
    `insert into xiu_trib (id, openid, tier, status, params, started_at) values ($1, $2, $3, 'started', $4, $5)`,
    [id, me._id, tier, JSON.stringify(params), now]
  )
  return Object.assign({ id }, params)
}

async function xiuDummyStart({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  const pr = practiceOf(me, Object.assign({}, data, { practice: true }))
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  const chances = await chancesOf(me._id, now, st.cap_at)
  const [stats, combatCfg] = await Promise.all([fighterStats(me._id, status.realm, chances, st, { consumeSupply: !pr }), combatGet()])
  const figure = figureOf(st, me.gender)
  return {
    id: '', mode: 'dummy', practice: true, name: '木人桩',
    dummies: Number(data && data.dummies) === 3 ? 3 : 1,
    combatCfg,
    player: applyPractice(Object.assign(stats, { name: memberLabel(me), portrait: artOf(status.realm, figure === 'f' ? 'female' : 'male').portrait, look: lookOf(figure, stats, st) }), pr),
    art: { bg: '/xiu/duel/bg.png?v=' + ART_VERSION }
  }
}

async function xiuTribFinish({ me, data }) {
  const idleRules = await rulesGet()
  need(me, 'member')
  const now = Date.now()
  const id = String((data && data.id) || '')
  const claimWin = !!(data && data.win === true)
  const ms = Math.max(0, Math.min(36e5, Math.round(Number(data && data.ms) || 0)))
  const out = await tx(async c => {
    const row = (await c.query('select * from xiu_trib where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
    if (!row) fail('找不到这次渡劫')
    if (row.status !== 'started') fail('这次渡劫已经结算过了')
    const elapsed = now - Number(row.started_at)
    let win = claimWin
    let note = ''
    if (win && (ms < MIN_WIN_MS || elapsed < MIN_WIN_MS - 5000)) { win = false; note = '用时异常，按失败处理' }
    if (elapsed > TRIB_EXPIRE_MS) { win = false; note = '渡劫超时' }
    if (me.isTest) {
      await c.query(
        'update xiu_trib set status = $2, ms = $3, note = $4, finished_at = $5 where id = $1',
        [id, 'test', ms, note || '测试账号不计收益与记录', now]
      )
      return { win, note: note || '测试账号不计收益与记录', tier: row.tier, name: row.params.name, reward: 0, testAccount: true }
    }
    await c.query(
      'update xiu_trib set status = $2, ms = $3, note = $4, finished_at = $5 where id = $1',
      [id, win ? 'win' : 'lose', ms, note, now]
    )
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const usedTalisman = !!(row.params && row.params.talisman)
    let reward = 0
    if (win) {
      reward = 50 * row.tier
      await rewards.saveIdleSegment(c, st, idleRules)
      await c.query(
        `update xiu_state set realm_cap = greatest(realm_cap, $2), cap_at = $3, trib_fails = 0, talisman = 0, last_fail_at = 0
          where openid = $1`, [me._id, row.tier, cnDate(now)]
      )
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, note, ref, created_at)
         values ($1, $2, 'trib', 0, $3, 0, $4, $5, $6)`,
        [newId(), me._id, reward, '渡过' + row.params.name, 'trib:' + id, now]
      )
    } else {
      const fails = (Number(st.trib_fails) || 0) + 1
      let talisman = usedTalisman ? 0 : (Number(st.talisman) || 0)
      if (fails % 3 === 0) talisman = 1
      await c.query(
        'update xiu_state set trib_fails = $2, talisman = $3, last_fail_at = $4 where openid = $1',
        [me._id, fails, talisman, now]
      )
    }
    return { win, note, tier: row.tier, name: row.params.name, reward }
  })
  return Object.assign(out, {
    targetName: REALMS[out.tier],
    wallet: await walletOf(me._id)
  })
}

// ---------- 装配子模块 ----------

const rewards = createRewards({ rulesGet, needBody, syncMembers, stateOf, walletOf })
const duel = createDuel({ rulesGet, needBody, syncMembers, stateOf, walletOf, chancesOf, fighterStats, practiceOf, applyPractice, isStaff })
const mijing = createMijing({
  rulesGet, needBody, syncMembers, stateOf, walletOf, spellLevels, gearTotals,
  grantItem, migrateLegacy, chancesOf, tribInfo, fighterStats, practiceOf, applyPractice,
  isStaff, duelNews: duel.duelNews, TRIB_EXPIRE_MS
})

// ---------- 洞府主页、形象、账本、榜单与判无效 ----------

async function xiuMe({ me, data }) {
  need(me, 'member')
  const now = Date.now()
  if (!isStaff(me) && !me.isTest && !(await hasBody(me._id))) return { noBody: true, name: memberLabel(me) }
  await syncMembers([me._id], now)
  await rewards.ensureIdleStart(me._id, now)
  const [rules, combat] = await Promise.all([rulesGet(), combatGet()])
  const today = cnDate(now)
  const week = mondayOf(today)
  const [st, sessionXp, wk, wallet, gear, bodyRec] = await Promise.all([
    stateOf(me._id), perSession(me._id, today, rules), weekGainAndRank(me._id, week), walletOf(me._id), gearTotals(me._id), bodyLatest(me._id)
  ])
  const figure = figureOf(st, me.gender)
  const status = statusView(st, rules, figure === 'f' ? 'female' : 'male', sessionXp)
  const seen = Math.max(0, Number(st.seen_level) || 0)
  const out = {
    name: memberLabel(me),
    isTest: !!me.isTest,
    figure,
    figureChosen: st.figure === 'f' || st.figure === 'm',
    look: lookView(st, me.gender, combat),
    seat: lookOf(figure, { outfitQ: Math.max(0, gear.bodyQ), weapon: gear.weaponQ >= 0 ? { type: gear.weaponType || 'sword', q: gear.weaponQ } : null }, st),
    status,
    week: { start: week, gain: wk.gain, rank: wk.rank, players: wk.players },
    cultivationRules: rules,
    wallet,
    idle: idleView(Number(st.idle_from) || 0, status.realm, rules, now, idleBonusOf(st, status.realm), st),
    school: (() => { const k = schoolOf(st, status.realm); return k ? { key: k, name: SCHOOLS[k].name } : null })(),
    gongfa: require('./xiu-gongfa').internal.activeGongfaOf(st, status.realm, combat),
    body: (() => { const b = bodyStatsOf(bodyRec); return b.has ? Object.assign({ atkPct: b.atkPct, hpPct: b.hpPct, gradeName: b.gradeName, gradePct: b.gradePct, byScore: b.byScore }, b.raw) : null })(),
    levelUp: (!st.welcomed || status.level > seen) ? {
      from: seen, fromName: levelName(seen), to: status.level, toName: status.fullName,
      bigRealm: Math.floor(status.level / 3) > Math.floor(seen / 3),
      first: !st.welcomed, total: status.total
    } : null
  }
  if (!(data && data.lite)) {
    const recent = (await query(
      'select * from xiu_ledger where openid = $1 order by date desc, created_at desc, id desc limit $2',
      [me._id, LEDGER_PAGE]
    )).rows
    out.recent = recent.map(entryView)
    out.sources = SOURCE_NAMES
    out.realms = REALMS.map((name, i) => ({ name, at: rules.thresholds[i], art: artOf(i, figure === 'f' ? 'female' : 'male').portrait }))
    out.chances = await chancesOf(me._id, now, st.cap_at)
    out.trib = await tribInfo(me._id, st, status, rules, now, out.chances)
    out.canPractice = isAdmin(me)
    out.practiceFull = isStaff(me)
    out.canDummy = true
    out.duelNews = await duel.duelNews(me._id)
    const qy = await require('./xiu-qiyu').internal.summary(me, now, { st, realm: status.realm })
    out.qiyuReady = qy.ready
    out.rest = qy.rest
    out.karma = qy.karma
    out.karmaTitle = qy.title
    out.tasksUnclaimed = await require('./xiu-task').internal.unclaimedCount(me, now)
    out.milestones = await rewards.milestonesOf(me._id, rules, !!me.isTest)
    const trainedToday = await rewards.hasTrainedOn(me._id, today)
    out.enlighten = {
      trainedToday,
      checkedToday: (st.enlighten_last_date || '') === today,
      ready: !me.isTest && trainedToday && (st.enlighten_last_date || '') !== today && (rules.enlightenXp || 0) > 0,
      miss: Number(st.enlighten_miss) || 0,
      pity: rules.enlightenPity || 5,
      chance: rules.enlightenChance || 20,
      xp: rules.enlightenXp || 40
    }
    const sp = await sponsorGet()
    out.sponsor = (sp.enabled && sp.qrUrl) ? { title: sp.title, desc: sp.desc, qrUrl: sp.qrUrl } : null
  }
  return out
}

async function xiuSeen({ me, data }) {
  need(me, 'member')
  const level = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Number(data && data.level) || 0)))
  await query(
    `insert into xiu_state (openid, seen_level, welcomed) values ($1, $2, true)
     on conflict (openid) do update set seen_level = greatest(xiu_state.seen_level, excluded.seen_level), welcomed = true`,
    [me._id, level]
  )
  return { ok: true }
}

async function xiuFigure({ me, data }) {
  need(me, 'member')
  const f = data && data.figure !== undefined ? String(data.figure) : null
  const h = data && data.hair !== undefined ? String(data.hair) : null
  if (f !== null && !['m', 'f', ''].includes(f)) fail('形象只能选男修或女修')
  if (h !== null && !HAIRS.some(x => x.key === h)) fail('没有这个发色')
  const combat = await combatGet()
  const freeN = combat.lookFree !== undefined ? combat.lookFree : LOOK_FREE
  const costN = combat.lookCost !== undefined ? combat.lookCost : LOOK_COST
  await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
  const res = await tx(async c => {
    const st = (await c.query('select figure, hair, look_changes from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const nf = f === null ? st.figure : f
    const nh = h === null ? (st.hair || 'topknot') : h
    if (figureOf({ figure: nf }, me.gender) === figureOf(st, me.gender) && nh === (st.hair || 'topknot')) {
      await c.query('update xiu_state set figure = $2, hair = $3 where openid = $1', [me._id, nf, nh])
      return { charged: 0 }
    }
    const used = Number(st.look_changes) || 0
    const cost = used >= freeN ? costN : 0
    if (cost) {
      const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.stones < cost) fail('灵石不够：改形象要 ' + cost + ' 灵石，还差 ' + (cost - bal.stones))
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'look', 0, $3, 0, 0, '改形象', '', $4)`, [newId(), me._id, -cost, Date.now()]
      )
    }
    await c.query('update xiu_state set figure = $2, hair = $3, look_changes = look_changes + 1 where openid = $1', [me._id, nf, nh])
    return { charged: cost }
  })
  const st = await stateOf(me._id)
  return Object.assign(lookView(st, me.gender, combat), res)
}

async function xiuLedger({ me, data }) {
  need(me, 'member')
  const beforeDate = isDate(data && data.beforeDate) ? data.beforeDate : '9999-12-31'
  const beforeId = String((data && data.beforeId) || '\uffff')
  const rows = (await query(
    `select * from xiu_ledger where openid = $1 and (date, id) < ($2, $3)
      order by date desc, id desc limit $4`,
    [me._id, beforeDate, beforeId, LEDGER_PAGE]
  )).rows
  return { list: rows.map(entryView), hasMore: rows.length === LEDGER_PAGE }
}

async function xiuBoard({ me }) {
  need(me, 'member')
  await syncAll(false)
  await syncMembers([me._id])
  const rules = await rulesGet()
  const today = cnDate(Date.now())
  const week = mondayOf(today)
  const lastWeek = addDays(week, -7)
  const [cur, prev, wall, breaks] = await Promise.all([
    query(
      `select l.openid, sum(l.amount)::int as gain, m.nick_name, m.phone, m.avatar, s.total, s.realm_cap
         from xiu_ledger l join members m on m.openid = l.openid
         left join xiu_state s on s.openid = l.openid
        where l.week = $1 and not m.is_test group by l.openid, m.nick_name, m.phone, m.avatar, s.total, s.realm_cap
       having sum(l.amount) > 0 order by gain desc, s.total desc nulls last limit 100`, [week]),
    query(
      `select l.openid, sum(l.amount)::int as gain, m.nick_name, m.phone, m.avatar
         from xiu_ledger l join members m on m.openid = l.openid
        where l.week = $1 and not m.is_test group by l.openid, m.nick_name, m.phone, m.avatar
       having sum(l.amount) > 0 order by gain desc limit 3`, [lastWeek]),
    query(
      `select s.openid, s.total, s.realm_cap, m.nick_name, m.phone, m.avatar from xiu_state s
         join members m on m.openid = s.openid where s.total > 0 and not m.is_test order by s.total desc limit 300`),
    query(
      `select t.tier, t.finished_at, m.nick_name, m.phone from xiu_trib t join members m on m.openid = t.openid
        where t.status = 'win' and not m.is_test order by t.finished_at desc limit 5`)
  ])
  const person = r => ({
    name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
    avatar: /^https:\/\//.test(r.avatar || '') ? r.avatar : '',
    isMe: r.openid === me._id
  })
  const board = cur.rows.map((r, i) => Object.assign(person(r), {
    rank: i + 1, gain: r.gain, realmName: realmCapped(r.total, r.realm_cap, rules.thresholds).fullName
  }))
  const mine = board.find(b => b.isMe) || null
  const groups = REALMS.map((name, realm) => ({ realm, name, members: [] }))
  for (const r of wall.rows) {
    const info = realmCapped(r.total, r.realm_cap, rules.thresholds)
    groups[info.realm].members.push(Object.assign(person(r), { layerName: info.fullName }))
  }
  return {
    week: { start: week, end: addDays(week, 6) },
    board,
    me: mine,
    lastWeekTop3: prev.rows.map((r, i) => Object.assign(person(r), { rank: i + 1, gain: r.gain })),
    wall: groups.filter(g => g.members.length).reverse(),
    breaks: breaks.rows.map(r => ({
      name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
      text: '渡过' + ((TRIBS[r.tier] || {}).name || '天劫') + '，突破' + (REALMS[r.tier] || ''),
      date: cnDate(Number(r.finished_at) || Date.now())
    }))
  }
}

async function xiuVoid({ me, data }) {
  need(me, 'coach')
  const id = String((data && data.id) || '')
  const row = (await query('select id, openid from moments where id = $1', [id])).rows[0]
  if (!row) fail('动态不存在')
  if (data.void === false) {
    await query('delete from xiu_void where moment_id = $1', [id])
  } else {
    const reason = String(data.reason || '').slice(0, 100)
    await query(
      `insert into xiu_void (moment_id, openid, operator, reason, created_at) values ($1, $2, $3, $4, $5)
       on conflict (moment_id) do update set operator = excluded.operator, reason = excluded.reason, created_at = excluded.created_at`,
      [id, row.openid, me._id, reason, Date.now()]
    )
  }
  await syncMembers([row.openid])
  await syncAll(true)
  return { ok: true, voided: data.void !== false }
}

module.exports = {
  xiuMe, xiuSeen, xiuLedger, xiuBoard, xiuVoid, xiuFigure,
  xiuIdleClaim: rewards.xiuIdleClaim,
  xiuMethodChange: rewards.xiuMethodChange,
  xiuTribStart, xiuTribFinish, xiuDummyStart,
  xiuMilestoneClaim: rewards.xiuMilestoneClaim,
  xiuPillUse: rewards.xiuPillUse,
  xiuMijingFirstClaim: rewards.xiuMijingFirstClaim,
  xiuGiftClaim: rewards.xiuGiftClaim,
  xiuSpells: mijing.xiuSpells,
  xiuSpellEquip: mijing.xiuSpellEquip,
  xiuSpellUpgrade: mijing.xiuSpellUpgrade,
  xiuMijing: mijing.xiuMijing,
  xiuMijingStart: mijing.xiuMijingStart,
  xiuMijingFinish: mijing.xiuMijingFinish,
  xiuMap: mijing.xiuMap,
  xiuDuel: duel.xiuDuel,
  xiuDuelStart: duel.xiuDuelStart,
  xiuDuelFinish: duel.xiuDuelFinish,
  xiuDaohao: duel.xiuDaohao,
  xiuBag: mijing.xiuBag,
  xiuItemEquip: mijing.xiuItemEquip,
  xiuItemUnequip: mijing.xiuItemUnequip,
  xiuItemSalvage: mijing.xiuItemSalvage,
  // 内部工具：放在对象里，index.js 只注册函数，不会把它们暴露成 action
  internal: {
    REALMS, LAYERS, MAX_LEVEL, DEFAULT_RULES, DEFAULT_COMBAT, SOURCE_NAMES,
    saveIdleSegment: rewards.saveIdleSegment,
    rulesGet, rulesSet, rulesDescribe, normalizeRules,
    combatGet, combatSet, combatDescribe, sponsorGet, sponsorSet,
    checkinValue, checkinNote, realmOf, levelName, mondayOf, xpProgressOf,
    trainDaysOf: rewards.trainDaysOf,
    milestonesOf: rewards.milestonesOf,
    giftsList: rewards.giftsList,
    giftSave: rewards.giftSave,
    giftToggle: rewards.giftToggle,
    SCHOOLS, SCHOOL_REALM, SCHOOL_JOIN, SCHOOL_SWITCH, BENMING_CRIT, DAN_RECIPES, FU_RECIPES,
    schoolOf, zhenMaxOf, danMaxOf, fuMaxOf, danMasteryOf, fuCdRedOf, idleBonusOf,
    jianMarks, schoolMarks, cnDate,
    computeEntries, syncMembers, bodyStatsOf, bodyLatest, needBody, stateOf,
    artOf, lookOf, figureOf, grantItem, itemView, ART_VERSION, BODY_STD, MAP_REGIONS, MAP_ART,
    syncAll, dayTotal, idleView, walletOf, chancesOf, realmCapped, effCap,
    TRIBS, SPELLS, slotsOf, upgradeCost, loadoutOf, MIJING,
    starsOf, mainElem, capAdvantage, pidOf,
    ensureLadder: duel.ensureLadder,
    rollItem, rollQuality, gearTotals, migrateLegacy, fighterStats, ITEM_SLOTS, BAG_CAP,
    canVoid: me => (ROLE_LEVEL[me && me.role] || 0) >= ROLE_LEVEL.coach
  }
}
