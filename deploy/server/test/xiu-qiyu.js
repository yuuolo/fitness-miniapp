// 炼体宗 · 奇遇（lib/xiu-qiyu.js）
// 覆盖：不练也有奇遇（练过 3 次、没练 2 次）、选项检定（灵草 / 根骨 / 本周练几天）、后果（善恶、声望、NPC 记忆、灵石、法宝、修为入账）、
//       事件链隔天续（修过身到点就续，没有再晚一天；静修 / 打气 / 养伤）、当场接着演不占次数、战斗结算（胜 / 负 / 用时异常）、
//       单次奇遇一天一个且按今天做了什么换池子（游历 / 打气 / 养伤 / 伤愈出关）、地图和洞府带奇遇、没体测进不来
// 用法：DATABASE_URL=postgres://.../gym_txiu node test/xiu-qiyu.js（会清空相关表，只能跑测试库）
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError, cnDate } = require('../lib/common')
const xiu = require('../lib/xiu')
const qy = require('../lib/xiu-qiyu')
const moment = require('../lib/moment')
const Q = require('../lib/qiyu-data')
const X = xiu.internal

let passed = 0
const ok = name => { passed++; console.log('  ✓ ' + name) }
async function expectReject(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  assert.ok(err instanceof BizError, name + ' 应抛业务错误：' + (err && err.message))
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

const NOW = Date.now()
const TODAY = cnDate(NOW)
const id = () => crypto.randomBytes(8).toString('hex')
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const IMG = [{ fileID: 'https://example.com/a.jpg', type: 'image' }]

async function member(openid, name, gender) {
  await query(
    `insert into members (openid, nick_name, phone, role, gender, avatar, created_at)
     values ($1, $2, $3, 'member', $4, 'https://example.com/av.png', $5)`,
    [openid, name, '139' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), gender || 'male', NOW])
}
async function checkin(openid, date) {
  await query(
    `insert into moments (id, openid, author_name, content, media, type, coach_id, coach_name, liked_by, status, date, created_at)
     values ($1, $2, '', '', $3, 'image', '', '', '[]', 'normal', $4, $5)`, [id(), openid, JSON.stringify(IMG), date, NOW])
}
async function body(openid, score) {
  await query(
    `insert into body_records (id, openid, date, measured_at, weight, height, bmi, gender, skeletal_muscle, body_fat, device_score, created_at)
     values ($1, $2, '2026-01-01', $3, 70, 175, 22, 'male', 28, 20, $4, $3)`, [id(), openid, NOW - 864e5 * 30, score])
}
// 「过了几天、又练了一次」：把链的日期往前挪（今天已经打过卡）
async function passDays(openid, chain) {
  await query('update xiu_event_runs set ready_date = $3, last_date = $4 where openid = $1 and chain = $2',
    [openid, chain, TODAY, addDays(TODAY, -3)])
}
async function resetToday(openid) {
  await query('delete from xiu_event_log where openid = $1', [openid])
}
async function wallet(openid) { return X.walletOf(openid) }
const find = (r, key) => r.list.find(e => e.key === key)

async function main() {
  await ensureSchema()
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_claims', 'xiu_items', 'xiu_event_runs', 'xiu_event_log', 'xiu_npc', 'xiu_calm', 'xiu_cheer',
    'moments', 'strength_records', 'body_records', 'activity_records', 'members']) {
    await query('delete from ' + t)
  }
  await query("delete from config where key in ('xiu_rules', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))

  const P = 'qy-p'      // 根骨下品
  const R = 'qy-r'      // 根骨上品
  const N = 'qy-n'      // 没体测
  const L = 'qy-lazy'   // 体测了，但最近没练
  const S = 'qy-still'  // 体测了，从来没练过（练不了）
  await member(P, '甲')
  await member(S, '戊')
  await body(S, 50)
  await member(R, '乙')
  await member(N, '丙')
  await member(L, '丁')
  await body(P, 50)
  await body(R, 80)
  await body(L, 50)
  for (let i = 0; i < 4; i++) { await checkin(P, addDays(TODAY, -i)); await checkin(R, addDays(TODAY, -i)) }
  for (let i = 3; i < 8; i++) await checkin(L, addDays(TODAY, -i))   // 练到练气，但近两天没练
  const mp = await getMember(P)
  const mr = await getMember(R)
  const mn = await getMember(N)
  const ml = await getMember(L)
  const ms = await getMember(S)

  // ---------- 1. 列表：练过的 3 次，没练的也有（2 次） ----------
  const l0 = await qy.xiuQiyu({ me: mp, data: {} })
  assert.strictEqual(l0.left, 3)
  assert.ok(find(l0, 'canjian') && find(l0, 'canjian').state === 'new' && find(l0, 'canjian').region === 'wanjian', JSON.stringify(l0.list))
  assert.ok(find(l0, 'jiexiu') && find(l0, 'jiexiu').region === 'luoxia')
  const once = l0.list.find(e => e.kind === 'once')
  assert.ok(once && once.playable, '今天打过卡：有一个单次奇遇')
  assert.ok(l0.karma === 0 && l0.title === '' && l0.rep.length === 5)
  const ll = await qy.xiuQiyu({ me: ml, data: {} })
  assert.ok(ll.left === 2 && ll.daily === 2, '没练：每天 2 次 ' + JSON.stringify([ll.left, ll.daily]))
  assert.ok(find(ll, 'canjian') && find(ll, 'canjian').playable && ll.list.some(e => e.kind === 'once'), '没练也有链和单次奇遇：' + JSON.stringify(ll.list))
  ok('练过的人 3 次、两条链 + 一个单次奇遇；最近没练的也有，每天 2 次')
  await expectReject(() => qy.xiuQiyu({ me: mn, data: {} }), '无缘仙门', '没体测进不了奇遇')

  // ---------- 2. 残剑客第一节：检定、后果、NPC 记忆 ----------
  const s1 = await qy.xiuQiyu({ me: mp, data: { key: 'canjian' } })
  assert.ok(s1.scene.id === 'n1' && s1.npc.name === '沈青崖' && s1.scene.lines.length === 3, JSON.stringify(s1.scene))
  assert.ok(!s1.choices[1].ok && s1.choices[1].why.includes('灵草'), '没有灵草：止血选项灰掉')
  await expectReject(() => qy.xiuQiyuChoose({ me: mp, data: { key: 'canjian', scene: 'n1', i: 1 } }), '灵草', '灵草不够不能选')
  const c1 = await qy.xiuQiyuChoose({ me: mp, data: { key: 'canjian', scene: 'n1', i: 0 } })
  assert.ok(c1.state === 'wait' && c1.hint.includes('2 天后') && c1.karma === 3, JSON.stringify(c1))
  assert.ok(c1.result.gains.includes('善恶 +3') && c1.result.gains.includes('沈青崖好感 +10'), JSON.stringify(c1.result))
  const npc = (await query("select rel, marks from xiu_npc where openid = $1 and npc = 'shen'", [P])).rows[0]
  assert.ok(npc.rel === 10 && npc.marks.includes('kept'))
  const l1 = await qy.xiuQiyu({ me: mp, data: {} })
  assert.ok(find(l1, 'canjian').state === 'wait' && !find(l1, 'canjian').playable && l1.left === 2)
  await expectReject(() => qy.xiuQiyuChoose({ me: mp, data: { key: 'canjian', scene: 'n2', i: 0 } }), '还不能继续', '没到日子不能往下走')
  ok('第一节：灰掉的选项说明差什么；选完记住善恶和 NPC 好感，下一节要等')

  // 日子到了但之后没修过身：再晚一天
  await query('update xiu_event_runs set ready_date = $3, last_date = $4 where openid = $1 and chain = $2', [P, 'canjian', TODAY, TODAY])
  const l1b = await qy.xiuQiyu({ me: mp, data: {} })
  assert.ok(find(l1b, 'canjian').state === 'wait' && find(l1b, 'canjian').hint.includes('不然明天继续'), JSON.stringify(find(l1b, 'canjian')))
  ok('日子到了但没修过身：提示练一次 / 静修 / 打气，不然明天继续')

  // ---------- 1b. 练不了的人：链照样能走，静修能让它到点就续 ----------
  const lc = await qy.xiuQiyuChoose({ me: ml, data: { key: 'canjian', scene: 'n1', i: 0 } })
  assert.ok(lc.state === 'wait' && lc.hint.includes('静修'), JSON.stringify(lc))
  await query('update xiu_event_runs set ready_date = $3, last_date = $4 where openid = $1 and chain = $2', [L, 'canjian', TODAY, addDays(TODAY, -3)])
  const lw = find(await qy.xiuQiyu({ me: ml, data: {} }), 'canjian')
  assert.ok(lw.state === 'wait' && lw.hint.includes('今天练一次、静修'), JSON.stringify(lw))
  await query('update xiu_event_runs set ready_date = $3 where openid = $1 and chain = $2', [L, 'canjian', addDays(TODAY, -1)])
  assert.strictEqual(find(await qy.xiuQiyu({ me: ml, data: {} }), 'canjian').state, 'ready', '没修过身：多等一天也能续')
  await query('update xiu_event_runs set ready_date = $3 where openid = $1 and chain = $2', [L, 'canjian', TODAY])
  await expectReject(() => qy.xiuCalm({ me: ml, data: { kind: 'yoga' } }), '静修方式', '静修方式不对')
  const xpOf = async o => { await X.syncMembers([o]); return (await query('select coalesce(sum(amount), 0)::int as n from xiu_ledger where openid = $1', [o])).rows[0].n }
  const xp0 = await xpOf(L)
  const calm = await qy.xiuCalm({ me: ml, data: { kind: 'meditate' } })
  assert.ok(calm.name === '冥想' && calm.rest.calm === 'meditate' && calm.rest.daily === 2, JSON.stringify(calm))
  const lcalm = await qy.xiuQiyu({ me: ml, data: {} })
  assert.strictEqual(find(lcalm, 'canjian').state, 'ready', '静修过：到点就续')
  const lonce = lcalm.list.find(e => e.kind === 'once')
  assert.ok(lonce && Q.ONCE[lonce.key.slice(5)].pool === 'calm', '静修那天遇到静修池的奇遇：' + (lonce && lonce.key))
  await expectReject(() => qy.xiuCalm({ me: ml, data: { kind: 'stretch' } }), '已经静修过', '一天只能静修一次')
  assert.strictEqual(await xpOf(L), xp0, '静修不涨修为')
  ok('练不了：链照样走，没修过身多等一天；静修打卡到点就续、换静修池、不涨修为')

  // ---------- 1c. 从没练过：游历池；打气 → 打气池；养伤 → 养伤池；伤愈出关一次 ----------
  const s0 = await qy.xiuQiyu({ me: ms, data: {} })
  const sonce = s0.list.find(e => e.kind === 'once')
  assert.ok(s0.left === 2 && sonce && ['', 'travel'].includes(Q.ONCE[sonce.key.slice(5)].pool || ''), '没练过也有游历奇遇：' + JSON.stringify(s0.list))
  const pm = (await query('select id from moments where openid = $1 limit 1', [P])).rows[0].id
  await moment.likeMoment({ me: ms, data: { id: pm, like: true } })
  const s1c = (await qy.xiuQiyu({ me: ms, data: {} })).list.find(e => e.kind === 'once')
  assert.strictEqual(Q.ONCE[s1c.key.slice(5)].pool, 'cheer', '给同门点赞后：打气池 ' + s1c.key)
  await expectReject(() => qy.xiuInjury({ me: ms, data: { on: true, openid: P } }), '只有教练', '会员不能替别人设养伤')
  const inj = await qy.xiuInjury({ me: ms, data: { on: true } })
  assert.ok(inj.injured && inj.injuredSince === TODAY)
  const s2i = await qy.xiuQiyu({ me: ms, data: {} })
  assert.ok(Q.ONCE[s2i.list.find(e => e.kind === 'once').key.slice(5)].pool === 'injury' && s2i.rest.injured, '养伤：养伤池')
  // 当天开当天关：不给出关奇遇
  const off0 = await qy.xiuInjury({ me: ms, data: { on: false } })
  assert.ok(!off0.injured && !off0.healReady)
  await qy.xiuInjury({ me: ms, data: { on: true } })
  await query('update xiu_state set injured_since = $2 where openid = $1', [S, addDays(TODAY, -5)])
  const off = await qy.xiuInjury({ me: ms, data: { on: false } })
  assert.ok(off.healReady, '养过几天再解除：有伤愈出关')
  const s3h = await qy.xiuQiyu({ me: ms, data: {} })
  assert.ok(s3h.list.some(e => e.key === 'once:chuguan'), JSON.stringify(s3h.list))
  // 老版本小程序把 once:xxx 带着 URL 编码传上来（once%3Axxx）：也要认得，不能报「这个奇遇已经不在了」
  const enc = await qy.xiuQiyu({ me: ms, data: { key: encodeURIComponent('once:chuguan') } })
  assert.ok(enc.title && enc.scene && enc.choices.length, JSON.stringify(enc))
  await qy.xiuQiyuChoose({ me: ms, data: { key: 'once:chuguan', scene: 'once', i: 0 } })
  assert.strictEqual((await X.stateOf(S)).heal_ready, false, '出关奇遇只一次')
  ok('从没练过：游历池；点赞同门换打气池；养伤换养伤池（只有教练能替别人开）；养过几天解除有一次伤愈出关')

  // ---------- 3. 第二节：估价得灵石，第三节记得你估过价 ----------
  await passDays(P, 'canjian')
  const c2 = await qy.xiuQiyuChoose({ me: mp, data: { key: 'canjian', scene: 'n2', i: 1 } })
  assert.ok(c2.result.gains.includes('灵石 +20') && c2.karma === 0, JSON.stringify(c2))
  assert.strictEqual((await wallet(P)).stones, 20)
  await passDays(P, 'canjian')
  const s3 = await qy.xiuQiyu({ me: mp, data: { key: 'canjian' } })
  assert.ok(s3.scene.lines.some(l => l.includes('剑……还在就好')), 'NPC 记得你拿剑去估过价')
  assert.ok(!s3.scene.lines.some(l => l.includes('上回的灵草')), '没给过灵草就没有那句')
  assert.ok(!s3.choices[1].ok && s3.choices[1].why.includes('根骨上品'), JSON.stringify(s3.choices[1]))
  ok('第三节：台词按 NPC 记忆挑；根骨不够背不动人')

  // ---------- 4. 每天 3 次上限 ----------
  const c3 = await qy.xiuQiyuChoose({ me: mp, data: { key: 'canjian', scene: 'n3', i: 2 } })   // 搜剑
  assert.ok(c3.karma === -12 && c3.result.gains.includes('万剑山声望 -10') && c3.result.gains.includes('沈青崖好感 -60'), JSON.stringify(c3))
  const l3 = await qy.xiuQiyu({ me: mp, data: {} })
  assert.ok(l3.left === 0 && !find(l3, 'jiexiu').playable)
  await expectReject(() => qy.xiuQiyuChoose({ me: mp, data: { key: 'jiexiu', scene: 'n1', i: 0 } }), '已经 3 次', '练过的日子最多 3 次奇遇')

  // ---------- 5. 战斗：仇家上门 ----------
  await resetToday(P)
  await passDays(P, 'canjian')
  const f1 = await qy.xiuQiyuChoose({ me: mp, data: { key: 'canjian', scene: 'n4b', i: 0 } })
  assert.ok(f1.fight === true && f1.foe === '韩霜')
  const l4 = await qy.xiuQiyu({ me: mp, data: {} })
  assert.ok(find(l4, 'canjian').state === 'fight' && find(l4, 'canjian').playable)
  const v4 = await qy.xiuQiyu({ me: mp, data: { key: 'canjian' } })
  assert.ok(v4.fight && v4.fight.foe === '韩霜' && v4.choices.length === 0)
  const fp = await qy.xiuQiyuFightStart({ me: mp, data: { key: 'canjian' } })
  assert.ok(fp.id === 'canjian' && fp.mode === 'duel' && fp.opp.name === '韩霜' && fp.player.maxHp > 0 && fp.opp.spells.length === 2, JSON.stringify(fp.opp).slice(0, 200))
  // 刚开打就报赢：按输算
  const fx = await qy.xiuQiyuFightFinish({ me: mp, data: { key: 'canjian', win: true, ms: 20000 } })
  assert.ok(fx.win === false && fx.note.includes('用时异常') && fx.state === 'done' && fx.ending.name === '夺剑未成', JSON.stringify(fx))
  assert.ok(fx.result.gains.includes('灵石 -20'), '输了扣灵石，但不会扣成负数：' + JSON.stringify(fx.result.gains))
  assert.strictEqual((await wallet(P)).stones, 0)
  await expectReject(() => qy.xiuQiyuFightFinish({ me: mp, data: { key: 'canjian', win: true, ms: 20000 } }), '结算过了', '一仗只结算一次')
  const l5 = await qy.xiuQiyu({ me: mp, data: {} })
  assert.ok(!find(l5, 'canjian'), '链结束后不再出现')
  const end5 = await qy.xiuQiyu({ me: mp, data: { key: 'canjian' } })
  assert.ok(end5.state === 'done' && end5.ending.name === '夺剑未成' && end5.last.lines.length, '回到奇遇页能看到结局')
  ok('战斗：选拔剑先记下仗，领参数开打，用时异常按输；结局后链收起')

  // ---------- 6. 劫修拦路：打赢 → 当场求饶（不占次数）→ 收服 ----------
  await resetToday(R)
  const j1 = await qy.xiuQiyuChoose({ me: mr, data: { key: 'jiexiu', scene: 'n1', i: 0 } })
  assert.ok(j1.fight)
  await qy.xiuQiyuFightStart({ me: mr, data: { key: 'jiexiu' } })
  await query(`update xiu_event_runs set fight = jsonb_set(fight, '{started_at}', to_jsonb($2::bigint)) where openid = $1 and chain = 'jiexiu'`, [R, Date.now() - 40e3])
  const j2 = await qy.xiuQiyuFightFinish({ me: mr, data: { key: 'jiexiu', win: true, ms: 38000 } })
  assert.ok(j2.win && j2.state === 'ready', JSON.stringify(j2))
  const lr = await qy.xiuQiyu({ me: mr, data: {} })
  assert.ok(find(lr, 'jiexiu').state === 'ready' && find(lr, 'jiexiu').scene === 'beg', JSON.stringify(find(lr, 'jiexiu')))
  // 把今天的次数用满，接着演的那一幕照样能选
  await query(`insert into xiu_event_log (id, openid, chain, scene, choice, cont, date, created_at) values ($1, $2, 'x', 'x', 0, false, $3, 0), ($4, $2, 'y', 'y', 0, false, $3, 0)`, [id(), R, TODAY, id()])
  const j3 = await qy.xiuQiyuChoose({ me: mr, data: { key: 'jiexiu', scene: 'beg', i: 0 } })
  assert.ok(j3.state === 'wait' && j3.karma === 4 && j3.result.gains.includes('散修盟声望 +5'), JSON.stringify(j3))
  ok('打赢劫修当场求饶，接着演的一幕不占当天次数；收服后隔天再来')

  // 第三节：根骨上品可以背人硬闯
  await resetToday(R)
  const r1 = await qy.xiuQiyuChoose({ me: mr, data: { key: 'canjian', scene: 'n1', i: 0 } })
  assert.ok(r1.state === 'wait')
  await query("update xiu_event_runs set scene = 'n3' where openid = $1 and chain = 'canjian'", [R])
  await passDays(R, 'canjian')
  const r3 = await qy.xiuQiyu({ me: mr, data: { key: 'canjian' } })
  assert.ok(r3.choices[1].ok, '根骨上品：背起他硬闯')
  const r4 = await qy.xiuQiyuChoose({ me: mr, data: { key: 'canjian', scene: 'n3', i: 1 } })
  await passDays(R, 'canjian')
  const r5v = await qy.xiuQiyu({ me: mr, data: { key: 'canjian' } })
  assert.ok(r4.state === 'wait' && r5v.scene.id === 'n4a' && r5v.choices[0].ok === false && r5v.choices[1].ok === true, JSON.stringify(r5v.choices))
  const r5 = await qy.xiuQiyuChoose({ me: mr, data: { key: 'canjian', scene: 'n4a', i: 1 } })
  assert.ok(r5.state === 'done' && r5.ending.name === '拜师' && r5.result.gains.some(g => g.includes('秋水剑')), JSON.stringify(r5))
  const item = (await query("select * from xiu_items where openid = $1 and source = 'qiyu'", [R])).rows[0]
  assert.ok(item && item.slot === 'weapon' && item.quality === 2 && item.name === '秋水剑')
  await X.syncMembers([R])
  const led = (await query("select sum(amount)::int as n from xiu_ledger where openid = $1 and source = 'qiyu'", [R])).rows[0]
  assert.strictEqual(led.n, 80, '奇遇修为入账')
  ok('根骨上品走硬闯路线，拜师得秋水剑（灵品以上兵器），修为入账')

  // ---------- 7. 单次奇遇一天一个 ----------
  await resetToday(P)
  const o = (await qy.xiuQiyu({ me: mp, data: {} })).list.find(e => e.kind === 'once')
  const ov = await qy.xiuQiyu({ me: mp, data: { key: o.key } })
  const last = ov.choices.length - 1
  const oc = await qy.xiuQiyuChoose({ me: mp, data: { key: o.key, scene: 'once', i: last } })
  assert.strictEqual(oc.state, 'done')
  assert.ok(!(await qy.xiuQiyu({ me: mp, data: {} })).list.some(e => e.kind === 'once'), '今天的单次奇遇遇过了')
  await expectReject(() => qy.xiuQiyuChoose({ me: mp, data: { key: o.key, scene: 'once', i: last } }), '', '同一天不能再遇')
  ok('单次奇遇：一天一个')

  // ---------- 8. 地图、洞府、斗法台带奇遇和善恶称号 ----------
  const map = await xiu.xiuMap({ me: mp })
  const lx = map.regions.find(r => r.key === 'luoxia')
  assert.ok(lx.events.some(e => e.key === 'jiexiu'), JSON.stringify(lx.events))
  assert.ok(map.karma === -12 && map.title === '', JSON.stringify([map.karma, map.title]))
  const meP = await xiu.xiuMe({ me: mp, data: {} })
  assert.ok(meP.qiyuReady >= 1 && meP.karma === -12, JSON.stringify([meP.qiyuReady, meP.karma]))
  await query('update xiu_state set karma = -25 where openid = $1', [P])
  assert.strictEqual(qy.internal.titleOf(-25), '亦正亦邪')
  assert.strictEqual(qy.internal.titleOf(65), '侠名远播')
  const duel = await xiu.xiuDuel({ me: mp })
  assert.ok(duel.me && duel.me.title === '亦正亦邪', JSON.stringify(duel.me))
  assert.ok(duel.top.find(x => x.isMe).title === '亦正亦邪', '榜单上同门也看得到')
  ok('地图区域带奇遇、洞府带角标数、斗法台显示善恶称号')

  // ---------- 9. 内容检查：所有事件链、单次奇遇 ----------
  const TRAIN_REQ = ['week', 'days7']
  const KNOWN_REQ = ['herbs', 'stones', 'week', 'days7', 'calm7', 'grade', 'karmaMin', 'karmaMax', 'mark', 'notMark']
  const checkGo = (go, C, where) => {
    assert.ok(go, where + ' 没有 go')
    if (go.scene) assert.ok(C && C.scenes[go.scene], where + ' 去了不存在的场景 ' + go.scene)
    if (go.end && C) assert.ok(C.endings[go.end], where + ' 结局没登记 ' + go.end)
  }
  const checkScene = (S, C, where, npc) => {
    assert.ok(S.title && S.lines && S.lines.length && S.choices && S.choices.length, where + ' 缺标题 / 台词 / 选项')
    const open = S.choices.filter(ch => !ch.req || !Object.keys(ch.req).some(k => TRAIN_REQ.includes(k)))
    assert.ok(open.length, where + ' 每一幕都要有不靠训练的选项')
    for (const [i, ch] of S.choices.entries()) {
      const w = where + ' 选项' + i
      assert.ok(ch.label, w + ' 没有文字')
      Object.keys(ch.req || {}).forEach(k => assert.ok(KNOWN_REQ.includes(k), w + ' 未知条件 ' + k))
      ;(S.lines || []).forEach(l => { if (typeof l !== 'string') Object.keys(l.if).forEach(k => assert.ok(KNOWN_REQ.includes(k), where + ' 台词未知条件 ' + k)) })
      if (ch.fight) {
        assert.ok(Q.FOES[ch.fight.foe], w + ' 对手不存在 ' + ch.fight.foe)
        checkGo(ch.fight.win.go, C, w + ' 胜')
        checkGo(ch.fight.lose.go, C, w + ' 负')
      } else checkGo(ch.go, C, w)
      const effs = [ch.eff, ch.fight && ch.fight.win.eff, ch.fight && ch.fight.lose.eff].filter(Boolean)
      effs.forEach(e => {
        if (e.npc && e.npc.id) assert.ok(Q.NPCS[e.npc.id], w + ' NPC 不存在 ' + e.npc.id)
        Object.keys(e.rep || {}).forEach(f => assert.ok(Q.FACTIONS[f], w + ' 势力不存在 ' + f))
        if (e.item) assert.ok(X.ITEM_SLOTS.some(s => s.id === e.item.slot), w + ' 法宝部位不对 ' + e.item.slot)
      })
    }
    if (npc) assert.ok(Q.NPCS[npc], where + ' NPC 不存在 ' + npc)
  }
  for (const [k, C] of Object.entries(Q.CHAINS)) {
    assert.ok(X.MAP_REGIONS.some(r => r.key === C.region), k + ' 区域不存在')
    assert.ok(C.scenes[C.start], k + ' 起点不存在')
    for (const [sid, S] of Object.entries(C.scenes)) checkScene(S, C, k + '.' + sid, S.npc || C.npc)
    // 每一幕都走得到、每个结局都有路通到
    const seen = new Set([C.start])
    const ends = new Set()
    const q = [C.start]
    while (q.length) {
      const S = C.scenes[q.shift()]
      for (const ch of S.choices) {
        for (const go of ch.fight ? [ch.fight.win.go, ch.fight.lose.go] : [ch.go]) {
          if (go.scene && !seen.has(go.scene)) { seen.add(go.scene); q.push(go.scene) }
          if (go.end) ends.add(go.end)
        }
      }
    }
    assert.deepStrictEqual([...seen].sort(), Object.keys(C.scenes).sort(), k + ' 有走不到的场景')
    assert.deepStrictEqual([...ends].sort(), Object.keys(C.endings).sort(), k + ' 有没路通到的结局')
  }
  for (const [k, O] of Object.entries(Q.ONCE)) checkScene({ title: O.title, lines: O.lines, choices: O.choices }, null, 'once:' + k, O.npc)
  ok('内容检查：' + Object.keys(Q.CHAINS).length + ' 条链、' + Object.keys(Q.ONCE).length + ' 个单次奇遇，场景都走得到、结局都通、每幕有不靠训练的选项')

  // ---------- 10. 新链：坊市假丹（一阶）、云海心魔（二阶，静修条件、心魔照着你打） ----------
  const ctx1 = await qy.internal.ctxOf(mp, Date.now())
  const ev1 = qy.internal.eventsOf(ctx1).list
  assert.ok(ev1.some(e => e.key === 'jiadan' && e.region === 'fangshi'), '一阶能在青石坊市遇到坊市假丹')
  assert.ok(!ev1.some(e => e.key === 'xinmo'), '一阶还上不了紫霄峰')
  const st2 = await X.stateOf(P)
  const ctx2 = await qy.internal.ctxOf(mp, Date.now(), { st: st2, realm: 2 })
  assert.ok(qy.internal.eventsOf(ctx2).list.some(e => e.key === 'xinmo' && e.region === 'zixiao'), '二阶能在紫霄峰遇到云海心魔')
  await query('delete from xiu_calm where openid = $1', [P])
  const xc0 = await qy.internal.ctxOf(mp, Date.now(), { st: st2, realm: 2 })
  assert.ok(qy.internal.missing({ calm7: 2 }, xc0, 'xuanwei').includes('静修'), '没静修过：静修选项灰掉')
  await query('insert into xiu_calm (openid, date, kind, created_at) values ($1, $2, $3, $4), ($1, $5, $3, $4)', [P, TODAY, 'meditate', Date.now(), addDays(TODAY, -3)])
  const xc2 = await qy.internal.ctxOf(mp, Date.now(), { st: st2, realm: 2 })
  assert.strictEqual(xc2.calm7, 2)
  assert.strictEqual(qy.internal.missing({ calm7: 2 }, xc2, 'xuanwei'), '', '近 7 天静修 2 天：可以选')
  const xfp = await qy.internal.fightParams(xc2, 'xinmo', 1)
  assert.ok(xfp.opp.shadow && xfp.opp.name === '心魔')
  assert.deepStrictEqual(xfp.opp.spells.map(s => s.key), xfp.player.spells.map(s => s.key), '心魔带的法术和你一样')
  assert.strictEqual(xfp.opp.maxHp, xfp.player.maxHp, '心魔和你一样强（mul 1）')
  const xfq = await qy.internal.fightParams(xc2, 'qian', 1)
  assert.ok(!xfq.opp.shadow && xfq.opp.spells.map(s => s.key).join() === 'fireball,heal')
  ok('坊市假丹按一阶开放、云海心魔按二阶开放；静修条件；心魔照着你打')

  console.log('\n全部 ' + passed + ' 项断言通过')
}

main().then(() => pool.end(), e => { console.error(e); pool.end(); process.exit(1) })
