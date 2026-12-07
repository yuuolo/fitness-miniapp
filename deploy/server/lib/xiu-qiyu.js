// 炼体宗 · 奇遇（文字修仙第一期试水）
//
// 内容写在 qiyu-data.js；这里是引擎：哪些奇遇现在能玩、选项检定、后果结算、事件链跨天推进、战斗结算。
//   - 训练是唯一燃料：链要「打过卡」才开始；下一节要隔 gap 天、并且之后又练过一次才解锁；单次奇遇只在打过卡的那天出现
//   - 每天最多 3 次奇遇（同一幕里「当场接着演」的不算次数）
//   - 善恶值（-100~100）、五个势力的声望存在 xiu_state；每个 NPC 记得你的好感和做过的事（xiu_npc）
//   - 战斗后果用斗法台的引擎打一个 NPC：选了「拔剑」先记下 fight，进战斗页领参数，打完凭 key 结算
//
// 对外 action（功能开关 xiuxian）：
//   xiuQiyu         一个奇遇当前这一幕（或刚结算的结果）；不带 key 返回全部奇遇列表和善恶声望
//   xiuQiyuChoose   选一个选项
//   xiuQiyuFightStart / xiuQiyuFightFinish  奇遇里的战斗：领参数、结算
const crypto = require('crypto')
const { query, tx } = require('./db')
const { need, fail, cnDate, newId, memberLabel, HOUR } = require('./common')
const xiu = require('./xiu')
const Q = require('./qiyu-data')

const X = xiu.internal
const DAILY = 3
const TRAIN_SOURCES = ['checkin', 'strength', 'activity']
const AEROBIC = ['run', 'cycling', 'walk', 'swim']
const FIGHT_MIN_WIN_MS = 15e3
const FIGHT_EXPIRE_MS = HOUR
const GRADE_NAMES = ['下品', '中品', '上品', '天品']

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5)
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// 善恶称号（同门可见，只在游戏里起作用）
function titleOf(karma) {
  const k = Number(karma) || 0
  if (k >= 60) return '侠名远播'
  if (k >= 20) return '小有侠名'
  if (k <= -60) return '恶名昭彰'
  if (k <= -20) return '亦正亦邪'
  return ''
}
function relName(rel) {
  if (rel >= 50) return '敬重'
  if (rel >= 20) return '友善'
  if (rel > -20) return '寻常'
  if (rel > -50) return '冷淡'
  return '敌视'
}

// ---------- 读状态 ----------

// 判断奇遇要用到的一切：训练日、今天练了什么、今日次数、链进度、NPC 记忆、钱包、体测根骨
async function ctxOf(me, now, pre) {
  const today = cnDate(now)
  let st = pre && pre.st
  let realm = pre && pre.realm
  if (!st) {
    await X.syncMembers([me._id], now)
    const rules = await X.rulesGet()
    st = await X.stateOf(me._id)
    realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
  }
  const [days, acts, log, runs, npcs, wallet, bodyRec] = await Promise.all([
    query(
      `select date, array_agg(distinct source) as srcs from xiu_ledger
        where openid = $1 and source = any($2::text[]) and date >= $3 group by date order by date`,
      [me._id, TRAIN_SOURCES, addDays(today, -13)]),
    query('select distinct type from activity_records where openid = $1 and date = $2', [me._id, today]),
    query('select chain, cont from xiu_event_log where openid = $1 and date = $2', [me._id, today]),
    query('select * from xiu_event_runs where openid = $1', [me._id]),
    query('select npc, rel, marks from xiu_npc where openid = $1', [me._id]),
    X.walletOf(me._id),
    X.bodyLatest(me._id)
  ])
  const dates = days.rows.map(r => r.date)
  const todayRow = days.rows.find(r => r.date === today)
  const week = X.mondayOf(today)
  const body = X.bodyStatsOf(bodyRec)
  return {
    me, now, today, st, realm,
    karma: Number(st.karma) || 0,
    rep: st.rep || {},
    dates,
    week: dates.filter(d => d >= week).length,
    days7: dates.filter(d => d >= addDays(today, -6)).length,
    trainedToday: !!todayRow,
    trainedRecent: dates.some(d => d >= addDays(today, -1)),
    strengthToday: !!(todayRow && (todayRow.srcs || []).includes('strength')),
    aerobicToday: acts.rows.some(r => AEROBIC.includes(r.type)),
    used: log.rows.filter(r => !r.cont).length,
    onceDone: log.rows.some(r => String(r.chain).indexOf('once:') === 0),
    runs: runs.rows.reduce((o, r) => { o[r.chain] = r; return o }, {}),
    npc: npcs.rows.reduce((o, r) => { o[r.npc] = { rel: r.rel, marks: r.marks || [] }; return o }, {}),
    wallet,
    grade: body.has ? body.grade : -1,
    gradeName: body.has ? body.gradeName : ''
  }
}

function regionOpen(ctx, key) {
  const r = X.MAP_REGIONS.find(x => x.key === key)
  return !!r && ctx.realm >= r.realm
}
// 奇遇页头图：直接截世界地图上这个区域（不用另出美术）
function cropOf(key) {
  const A = X.MAP_ART
  const sp = A.spots[key]
  return sp ? { url: A.url + '?v=' + A.v, w: A.w, h: A.h, x: sp.x, y: sp.y, sw: sp.w, sh: sp.h } : null
}
function regionName(key) {
  const r = X.MAP_REGIONS.find(x => x.key === key)
  return r ? r.name : ''
}

// 条件：满足返回 ''，否则返回差什么
function missing(req, ctx, npcId) {
  if (!req) return ''
  const mem = ctx.npc[npcId] || { rel: 0, marks: [] }
  if (req.herbs && ctx.wallet.herbs < req.herbs) return '需要灵草 ×' + req.herbs + '（现有 ' + ctx.wallet.herbs + '）'
  if (req.stones && ctx.wallet.stones < req.stones) return '需要灵石 ' + req.stones + '（现有 ' + ctx.wallet.stones + '）'
  if (req.week && ctx.week < req.week) return '本周练满 ' + req.week + ' 天才能选（已练 ' + ctx.week + ' 天）'
  if (req.days7 && ctx.days7 < req.days7) return '近 7 天练满 ' + req.days7 + ' 天才能选（已练 ' + ctx.days7 + ' 天）'
  if (req.grade !== undefined && ctx.grade < req.grade) {
    return '体测根骨' + GRADE_NAMES[req.grade] + '以上才能选（你' + (ctx.gradeName ? '是' + ctx.gradeName : '还没有体测') + '）'
  }
  if (req.karmaMin !== undefined && ctx.karma < req.karmaMin) return '善恶值不够'
  if (req.karmaMax !== undefined && ctx.karma > req.karmaMax) return '你的名声太好，做不出这种事'
  if (req.mark && !mem.marks.includes(req.mark)) return '条件不满足'
  if (req.notMark && mem.marks.includes(req.notMark)) return '条件不满足'
  return ''
}

function linesOf(lines, ctx, npcId) {
  return (lines || []).map(l => {
    if (typeof l === 'string') return l
    return missing(l.if, ctx, npcId) ? null : l.t
  }).filter(Boolean)
}

// 今天的单次奇遇：练力量的优先「力量池」，练有氧的优先「有氧池」，其余按日期和人随机
function onceToday(ctx) {
  if (!ctx.trainedToday || ctx.onceDone) return null
  const pool = Object.keys(Q.ONCE).filter(k => regionOpen(ctx, Q.ONCE[k].region))
  if (!pool.length) return null
  const pref = pool.filter(k => (ctx.strengthToday && Q.ONCE[k].pool === 'strength') || (ctx.aerobicToday && Q.ONCE[k].pool === 'aerobic'))
  const list = pref.length ? pref : pool
  const h = crypto.createHash('md5').update(ctx.me._id + ':' + ctx.today).digest()
  return list[h.readUInt32BE(0) % list.length]
}

// 现在所有奇遇的状态：new 可以开始 / ready 下一节到了 / fight 有一场仗没打 / wait 还要等（hint 说等什么）
function eventsOf(ctx) {
  const left = Math.max(0, DAILY - ctx.used)
  const out = []
  for (const k of Object.keys(Q.CHAINS)) {
    const C = Q.CHAINS[k]
    if (!regionOpen(ctx, C.region) || ctx.realm < C.realm) continue
    const run = ctx.runs[k]
    if (!run) {
      if (ctx.trainedRecent) out.push({ key: k, kind: 'chain', title: C.title, region: C.region, scene: C.start, state: 'new', playable: left > 0 })
      continue
    }
    if (run.status === 'done') continue
    const base = { key: k, kind: 'chain', title: C.title, region: C.region, scene: run.scene }
    if (run.status === 'fight') { out.push(Object.assign(base, { state: 'fight', playable: true })); continue }
    const waitDays = Math.max(0, daysBetween(ctx.today, run.ready_date))
    const needTrain = run.need_train && !ctx.dates.some(d => d > run.last_date)
    if (waitDays > 0 || needTrain) {
      const hint = (needTrain ? '再练一次' : '') + (needTrain && waitDays ? '、' : '') + (waitDays ? waitDays + ' 天后' : '') + '继续'
      out.push(Object.assign(base, { state: 'wait', playable: false, hint }))
      continue
    }
    out.push(Object.assign(base, { state: 'ready', playable: !!run.cont || left > 0, cont: !!run.cont }))
  }
  const once = onceToday(ctx)
  if (once) {
    const O = Q.ONCE[once]
    out.push({ key: 'once:' + once, kind: 'once', title: O.title, region: O.region, scene: 'once', state: 'new', playable: left > 0 })
  }
  return { left, list: out }
}

function sceneOf(key, sceneId) {
  if (key.indexOf('once:') === 0) {
    const O = Q.ONCE[key.slice(5)]
    return O ? { title: O.title, npc: O.npc || '', lines: O.lines, choices: O.choices } : null
  }
  const C = Q.CHAINS[key]
  const S = C && C.scenes[sceneId]
  return S ? Object.assign({ npc: C.npc }, S) : null
}

function karmaView(ctx) {
  return {
    karma: ctx.karma, title: titleOf(ctx.karma),
    rep: Object.keys(Q.FACTIONS).map(k => ({ key: k, name: Q.FACTIONS[k], v: Number(ctx.rep[k]) || 0 }))
  }
}

function npcView(ctx, id) {
  const N = Q.NPCS[id]
  if (!N) return null
  const mem = ctx.npc[id] || { rel: 0, marks: [] }
  return { id, name: N.name, title: N.title, rel: mem.rel, relName: relName(mem.rel) }
}

// 给地图和洞府用：每个区域有没有奇遇、洞府「出关游历」上的角标数
async function summary(me, now, pre) {
  const ctx = await ctxOf(me, now, pre)
  const ev = eventsOf(ctx)
  return {
    left: ev.left,
    list: ev.list.map(e => ({ key: e.key, title: e.title, region: e.region, state: e.state, playable: e.playable, hint: e.hint || '' })),
    ready: ev.list.filter(e => e.playable).length,
    karma: ctx.karma, title: titleOf(ctx.karma)
  }
}

// ---------- 结算后果（事务 c 里） ----------

async function applyEff(c, ctx, eff, cost, npcId, note, ref) {
  const me = ctx.me
  const gains = []
  if (!eff && !cost) return gains
  const e = eff || {}
  const w = (await c.query(
    `select coalesce(sum(stones), 0)::int as stones, coalesce(sum(herbs), 0)::int as herbs from xiu_claims where openid = $1`, [me._id])).rows[0]
  // 花费：选的时候已经检查过；这里按事务里的余额再兜一次底
  if (cost && cost.herbs && w.herbs < cost.herbs) fail('灵草不够了')
  if (cost && cost.stones && w.stones < cost.stones) fail('灵石不够了')
  let stones = (Number(e.stones) || 0) - ((cost && cost.stones) || 0)
  let herbs = (Number(e.herbs) || 0) - ((cost && cost.herbs) || 0)
  // 输了扣的灵石不会扣成负数
  if (stones < 0) stones = -Math.min(-stones, w.stones)
  if (herbs < 0) herbs = -Math.min(-herbs, w.herbs)
  const xp = Math.max(0, Number(e.xp) || 0)
  const scrolls = Math.max(0, Number(e.scrolls) || 0)
  if (xp || stones || herbs || scrolls) {
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'qiyu', $3, $4, $5, $6, $7, $8, $9)`,
      [newId(), me._id, xp, stones, herbs, scrolls, note, ref, ctx.now])
  }
  if (xp) gains.push('修为 +' + xp)
  if (stones) gains.push('灵石 ' + (stones > 0 ? '+' : '') + stones)
  if (herbs) gains.push('灵草 ' + (herbs > 0 ? '+' : '') + herbs)
  if (scrolls) gains.push('法术残卷 +' + scrolls)
  // 善恶、势力声望
  const dk = Number(e.karma) || 0
  const rep = e.rep || {}
  if (dk || Object.keys(rep).length) {
    const cur = (await c.query('select karma, rep from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const k0 = cur ? Number(cur.karma) || 0 : 0
    const r = Object.assign({}, (cur && cur.rep) || {})
    Object.keys(rep).forEach(f => { r[f] = clamp((Number(r[f]) || 0) + rep[f], -100, 100) })
    const k1 = clamp(k0 + dk, -100, 100)
    await c.query(
      `insert into xiu_state (openid, karma, rep) values ($1, $2, $3)
       on conflict (openid) do update set karma = excluded.karma, rep = excluded.rep`,
      [me._id, k1, JSON.stringify(r)])
    ctx.karma = k1
    ctx.rep = r
    if (dk) gains.push('善恶 ' + (dk > 0 ? '+' : '') + dk)
    Object.keys(rep).forEach(f => gains.push((Q.FACTIONS[f] || f) + '声望 ' + (rep[f] > 0 ? '+' : '') + rep[f]))
  }
  // NPC 记忆
  if (e.npc) {
    const id = e.npc.id || npcId
    if (id && Q.NPCS[id]) {
      const cur = (await c.query('select rel, marks from xiu_npc where openid = $1 and npc = $2 for update', [me._id, id])).rows[0]
      const rel = clamp((cur ? cur.rel : 0) + (Number(e.npc.rel) || 0), -100, 100)
      const marks = (cur && cur.marks) || []
      if (e.npc.mark && !marks.includes(e.npc.mark)) marks.push(e.npc.mark)
      await c.query(
        `insert into xiu_npc (openid, npc, rel, marks, updated_at) values ($1, $2, $3, $4, $5)
         on conflict (openid, npc) do update set rel = excluded.rel, marks = excluded.marks, updated_at = excluded.updated_at`,
        [me._id, id, rel, JSON.stringify(marks), ctx.now])
      ctx.npc[id] = { rel, marks }
      if (e.npc.rel) gains.push(Q.NPCS[id].name + '好感 ' + (e.npc.rel > 0 ? '+' : '') + e.npc.rel)
    }
  }
  // 法宝
  if (e.item) {
    const it = X.rollItem(e.item.slot || null, Number(e.item.q) || 0)
    if (e.item.name) it.name = e.item.name
    const got = await X.grantItem(c, me._id, it, 'qiyu', ctx.now)
    gains.push(got.salvaged ? '法宝「' + it.name + '」（储物袋满，自动分解：灵石 +' + got.stones + '）' : '法宝：' + got.qualityName + '「' + it.name + '」')
  }
  return gains
}

// 推进：go = { scene, gap } / { end } / { stay }
async function advance(c, ctx, key, go, last) {
  if (key.indexOf('once:') === 0) return { state: 'done' }
  const C = Q.CHAINS[key]
  let row
  if (go && go.end) {
    row = { scene: '', status: 'done', ready_date: '', need_train: false, cont: false, ending: go.end }
  } else if (go && go.scene) {
    const gap = Math.max(0, Number(go.gap) || 0)
    row = { scene: go.scene, status: 'active', ready_date: addDays(ctx.today, gap), need_train: gap > 0, cont: gap === 0, ending: '' }
  } else {
    // 留在这一幕：明天再来（不要求再练，但要占一次）
    const cur = ctx.runs[key]
    row = { scene: cur ? cur.scene : C.start, status: 'active', ready_date: addDays(ctx.today, 1), need_train: false, cont: false, ending: '' }
  }
  await c.query(
    `insert into xiu_event_runs (openid, chain, scene, status, ready_date, need_train, cont, last_date, ending, last, fight, started_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '{}'::jsonb, $11, $11)
     on conflict (openid, chain) do update set scene = excluded.scene, status = excluded.status, ready_date = excluded.ready_date,
       need_train = excluded.need_train, cont = excluded.cont, last_date = excluded.last_date, ending = excluded.ending,
       last = excluded.last, fight = '{}'::jsonb, updated_at = excluded.updated_at`,
    [ctx.me._id, key, row.scene, row.status, row.ready_date, row.need_train, row.cont, ctx.today, row.ending, JSON.stringify(last || {}), ctx.now])
  if (row.status === 'done') return { state: 'done', ending: { key: row.ending, name: C.endings[row.ending] || '' } }
  if (row.cont) return { state: 'ready' }
  return { state: 'wait', hint: go && go.scene ? (go.gap > 1 ? go.gap + ' 天后、再练一次就能继续' : '明天、再练一次就能继续') : '明天再来' }
}

// ---------- action ----------

async function xiuQiyu({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  const ctx = await ctxOf(me, now)
  const ev = eventsOf(ctx)
  const key = String((data && data.key) || '')
  if (!key) return Object.assign({ left: ev.left, list: ev.list }, karmaView(ctx))
  const e = ev.list.find(x => x.key === key)
  const run = ctx.runs[key]
  const out = Object.assign({ key, left: ev.left }, karmaView(ctx))
  if (!e) {
    // 已经结束 / 正在等：给刚结算的结果和下一步提示，页面可以接着展示
    if (!run) fail('这个奇遇已经不在了')
    const C = Q.CHAINS[key]
    return Object.assign(out, {
      title: C ? C.title : '', regionName: C ? regionName(C.region) : '', crop: C ? cropOf(C.region) : null, state: run.status === 'done' ? 'done' : 'wait',
      ending: run.status === 'done' ? { key: run.ending, name: (C && C.endings[run.ending]) || '' } : null,
      last: run.last && run.last.lines ? run.last : null
    })
  }
  const S = sceneOf(key, e.scene)
  if (!S) fail('奇遇数据有误')
  const npcId = S.npc || ''
  Object.assign(out, {
    title: e.title, regionName: regionName(e.region), crop: cropOf(e.region), state: e.state, hint: e.hint || '', playable: e.playable,
    npc: npcView(ctx, npcId),
    scene: { id: e.scene, title: S.title, lines: linesOf(S.lines, ctx, npcId) },
    last: run && run.last && run.last.lines && e.state !== 'new' ? run.last : null
  })
  if (e.state === 'fight') {
    const f = run.fight || {}
    const F = Q.FOES[f.foe] || {}
    out.fight = { foe: F.name, title: F.title, elem: F.elem }
    out.choices = []
    return out
  }
  out.choices = (S.choices || []).map((ch, i) => {
    const why = missing(ch.req, ctx, npcId)
    return { i, label: ch.label, ok: !why, why, fight: !!ch.fight }
  })
  return out
}

async function fightParams(ctx, foeKey, mul) {
  const me = ctx.me
  const F = Q.FOES[foeKey]
  const chances = await X.chancesOf(me._id, ctx.now, ctx.st.cap_at)
  const a = await X.fighterStats(me._id, ctx.realm, chances, ctx.st)
  const lv = Math.max(1, Math.min(5, ctx.realm))
  const b = {
    maxHp: Math.round(a.maxHp * mul), atk: Math.round(a.atk * mul),
    cdMul: 1, spdMul: 1, elemPlus: 0, critPct: 5,
    weapon: { type: 'sword', q: F.weapon || 0 }, glow: '', outfit: 0, outfitQ: Math.min(4, F.weapon || 0),
    spells: F.spells.map(k => ({ key: k, lv }))
  }
  a.maxHp *= 4
  b.maxHp *= 4
  const fig = X.figureOf(ctx.st, me.gender)
  return {
    mode: 'duel', qiyu: true, name: F.title + ' · ' + F.name, timeLimit: 90, crossTier: false, canSwap: false,
    player: Object.assign(a, { name: memberLabel(me), elem: X.mainElem(a.spells), portrait: X.artOf(ctx.realm, fig === 'f' ? 'female' : 'male').portrait, look: X.lookOf(fig, a, ctx.st) }),
    opp: Object.assign(b, { name: F.name, realmName: F.title, elem: F.elem, portrait: X.artOf(ctx.realm, F.figure === 'f' ? 'female' : 'male').portrait, look: X.lookOf(F.figure, b, { hair: F.hair }) }),
    art: { bg: '/xiu/duel/bg.png?v=' + X.ART_VERSION }
  }
}

async function xiuQiyuChoose({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  const key = String((data && data.key) || '')
  const sceneId = String((data && data.scene) || '')
  const i = Math.floor(Number(data && data.i))
  const ctx = await ctxOf(me, now)
  const e = eventsOf(ctx).list.find(x => x.key === key)
  if (!e || e.state === 'wait') fail('这个奇遇现在还不能继续')
  if (e.state === 'fight') fail('先把这一仗打完')
  if (e.scene !== sceneId) fail('奇遇已经往下走了，刷新看看')
  if (!e.playable) fail('今天的奇遇已经 ' + DAILY + ' 次了，明天再来')
  const S = sceneOf(key, sceneId)
  const ch = S && S.choices[i]
  if (!ch) fail('没有这个选项')
  const npcId = S.npc || ''
  const why = missing(ch.req, ctx, npcId)
  if (why) fail(why)
  const title = e.title + ' · ' + S.title
  return tx(async c => {
    // 同一条链同时只能有一个请求在结算
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_qiyu:' || $1))", [me._id])
    const used = (await c.query('select count(*)::int as n from xiu_event_log where openid = $1 and date = $2 and not cont', [me._id, ctx.today])).rows[0].n
    if (!e.cont && used >= DAILY) fail('今天的奇遇已经 ' + DAILY + ' 次了，明天再来')
    if (key.indexOf('once:') === 0) {
      const done = (await c.query("select 1 from xiu_event_log where openid = $1 and date = $2 and chain like 'once:%'", [me._id, ctx.today])).rows[0]
      if (done) fail('今天的奇遇已经遇过了')
    } else {
      const cur = (await c.query('select scene, status from xiu_event_runs where openid = $1 and chain = $2', [me._id, key])).rows[0]
      if ((cur && (cur.status !== 'active' || cur.scene !== sceneId)) || (!cur && sceneId !== Q.CHAINS[key].start)) fail('奇遇已经往下走了，刷新看看')
    }
    const logId = newId()
    await c.query(
      'insert into xiu_event_log (id, openid, chain, scene, choice, cont, date, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [logId, me._id, key, sceneId, i, !!e.cont, ctx.today, now])
    if (ch.fight) {
      const params = await fightParams(ctx, ch.fight.foe, Number(ch.fight.mul) || 1)
      const fight = { scene: sceneId, i, foe: ch.fight.foe, params, started_at: 0 }
      await c.query(
        `insert into xiu_event_runs (openid, chain, scene, status, ready_date, last_date, fight, started_at, updated_at)
         values ($1, $2, $3, 'fight', $4, $4, $5, $6, $6)
         on conflict (openid, chain) do update set status = 'fight', fight = excluded.fight, updated_at = excluded.updated_at`,
        [me._id, key, sceneId, ctx.today, JSON.stringify(fight), now])
      return { fight: true, key, foe: Q.FOES[ch.fight.foe].name, left: Math.max(0, DAILY - used - (e.cont ? 0 : 1)) }
    }
    const gains = await applyEff(c, ctx, ch.eff, ch.cost, npcId, title, 'qiyu:' + logId)
    const result = { lines: ch.text || [], gains, choice: ch.label }
    const next = await advance(c, ctx, key, ch.go, result)
    return Object.assign({ key, result }, next, { karma: ctx.karma, title: titleOf(ctx.karma), left: Math.max(0, DAILY - used - (e.cont ? 0 : 1)) })
  })
}

async function xiuQiyuFightStart({ me, data }) {
  need(me, 'member')
  const key = String((data && data.key) || '')
  const row = (await query('select * from xiu_event_runs where openid = $1 and chain = $2', [me._id, key])).rows[0]
  if (!row || row.status !== 'fight' || !row.fight || !row.fight.params) fail('没有要打的仗')
  const now = Date.now()
  const f = Object.assign({}, row.fight, { started_at: now })
  await query('update xiu_event_runs set fight = $3, updated_at = $4 where openid = $1 and chain = $2', [me._id, key, JSON.stringify(f), now])
  return Object.assign({ id: key }, row.fight.params)
}

async function xiuQiyuFightFinish({ me, data }) {
  need(me, 'member')
  const now = Date.now()
  const key = String((data && data.key) || (data && data.id) || '')
  const ms = Math.max(0, Math.min(36e5, Math.round(Number(data && data.ms) || 0)))
  const st0 = await X.stateOf(me._id)
  const ctx = await ctxOf(me, now, { st: st0, realm: 0 })
  return tx(async c => {
    const row = (await c.query('select * from xiu_event_runs where openid = $1 and chain = $2 for update', [me._id, key])).rows[0]
    if (!row || row.status !== 'fight') fail('这一仗已经结算过了')
    const f = row.fight || {}
    const elapsed = now - (Number(f.started_at) || 0)
    let win = !!(data && data.win === true)
    let note = ''
    if (win && (!f.started_at || ms < FIGHT_MIN_WIN_MS || elapsed < FIGHT_MIN_WIN_MS - 3000)) { win = false; note = '用时异常，按失败处理' }
    if (f.started_at && elapsed > FIGHT_EXPIRE_MS) { win = false; note = '超时' }
    const S = sceneOf(key, f.scene)
    const ch = S && S.choices[f.i]
    if (!ch || !ch.fight) fail('奇遇数据有误')
    const br = win ? ch.fight.win : ch.fight.lose
    const npcId = S.npc || ''
    ctx.runs[key] = row
    const gains = await applyEff(c, ctx, br.eff, null, npcId, Q.CHAINS[key].title + ' · ' + S.title + (win ? ' 胜' : ' 负'), 'qiyu:fight:' + key + ':' + now)
    const result = { lines: br.text || [], gains, choice: ch.label, win }
    const next = await advance(c, ctx, key, br.go, result)
    return Object.assign({ key, win, note, result, foe: (Q.FOES[f.foe] || {}).name || '' }, next, { karma: ctx.karma, title: titleOf(ctx.karma) })
  })
}

module.exports = {
  xiuQiyu, xiuQiyuChoose, xiuQiyuFightStart, xiuQiyuFightFinish,
  internal: { summary, titleOf, ctxOf, eventsOf, DAILY }
}
