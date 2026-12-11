// 炼体宗 · 修为与境界（lib/xiu.js）
// 覆盖：各来源计分与封顶、历史补算、删动态扣回、判无效与撤销、改规则全店重算、
//       境界换算、突破动画只播一次、周榜 / 境界墙、发帖返回「修为 +N」、重复同步幂等、规则校验
// 用法：DATABASE_URL=postgres://.../gym_txiu node test/xiu.js（会清空相关表，只能跑测试库）
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError, cnDate } = require('../lib/common')
const xiu = require('../lib/xiu')
const moment = require('../lib/moment')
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

const A = 'xiu-a'
const B = 'xiu-b'
const C = 'xiu-coach'
const D = 'xiu-d'
const NOW = Date.now()
const id = () => crypto.randomBytes(8).toString('hex')
const addDaysT = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const IMG = [{ fileID: 'https://example.com/a.jpg', type: 'image' }]
const VID = sec => [{ fileID: 'https://example.com/v.mp4', type: 'video', duration: sec }]

async function member(openid, name, role, gender) {
  await query(
    `insert into members (openid, nick_name, phone, role, gender, avatar, created_at)
     values ($1, $2, $3, $4, $5, 'https://example.com/av.png', $6)`,
    [openid, name, '138' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), role, gender || 'male', NOW]
  )
}

async function addMoment(openid, date, media, extra) {
  const mid = id()
  const e = extra || {}
  await query(
    `insert into moments (id, openid, author_name, content, media, type, coach_id, coach_name, liked_by, status, date, created_at)
     values ($1, $2, '', '', $3, 'image', $4, '', $5, 'normal', $6, $7)`,
    [mid, openid, JSON.stringify(media), e.coachId || '', JSON.stringify(e.likedBy || []), date, e.at || NOW]
  )
  return mid
}

async function totalOf(openid) {
  await X.syncMembers([openid])
  const r = (await query('select total from xiu_state where openid = $1', [openid])).rows[0]
  return r ? r.total : 0
}

async function sumBy(openid) {
  const rows = (await query('select source, sum(amount)::int as n from xiu_ledger where openid = $1 group by source', [openid])).rows
  const out = {}
  rows.forEach(r => { out[r.source] = r.n })
  return out
}

async function main() {
  await ensureSchema()
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_void', 'moments', 'strength_records', 'body_records',
    'activity_records', 'competition_entries', 'competitions', 'challenges', 'members']) {
    await query('delete from ' + t)
  }
  await query("delete from config where key in ('xiu_rules', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))   // 清缓存并落库默认值

  // ---------- 1. 境界换算 ----------
  const T = X.DEFAULT_RULES.thresholds
  assert.strictEqual(X.realmOf(0, T).fullName, '淬体初期')
  assert.strictEqual(X.realmOf(299, T).fullName, '淬体后期')
  assert.strictEqual(X.realmOf(300, T).fullName, '练气初期')
  assert.strictEqual(X.realmOf(1710, T).fullName, '练气中期')
  assert.strictEqual(X.realmOf(3000, T).nextName, '筑基中期')
  assert.strictEqual(X.realmOf(9999, T).nextName, '金丹初期')
  assert.strictEqual(X.realmOf(159999, T).nextName, '飞升')
  const top = X.realmOf(999999, T)
  assert.strictEqual(top.fullName, '飞升')
  assert.strictEqual(top.level, 24)
  assert.strictEqual(top.need, 0)
  ok('境界换算：9 大境界 × 初中后三层，飞升为终点')

  // ---------- 2. 各来源计分（历史补算） ----------
  await member(A, '甲', 'member')
  await member(B, '乙', 'member')
  await member(C, '丙教练', 'coach')
  const mon = X.mondayOf(cnDate(NOW))
  const day = n => new Date(Date.parse(mon + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
  const m1 = await addMoment(A, day(0), IMG, { at: NOW - 5000 })
  await addMoment(A, day(0), IMG, { at: NOW - 4000 })                 // 同一天第二条不加分
  await addMoment(A, day(1), VID(5))                                    // 合格视频 120
  await addMoment(A, day(2), VID(2))                                    // 过短视频按图片 100
  await addMoment(A, day(3), IMG, { coachId: C })                       // 教练代发 +50
  const m5 = await addMoment(A, day(4), IMG, { likedBy: [C, B, A] })    // 教练点赞 +50；获赞 2 个（自己的不算）
  await addMoment(A, day(5), [])                                        // 纯文字不算打卡
  // 力量：同一天两条只算一次
  for (const d of [day(0), day(0), day(2)]) {
    await query(`insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
      values ($1, $2, 'bench', 60, 5, 70, $3, $4)`, [id(), A, d, NOW])
  }
  // 体测：间隔 9 天的不计，19 天的计
  for (const d of ['2026-01-01', '2026-01-10', '2026-01-20']) {
    await query(`insert into body_records (id, openid, date, measured_at, weight, height, bmi, created_at)
      values ($1, $2, $3, $4, 70, 175, 22.9, $4)`, [id(), A, d, Date.parse(d + 'T08:00:00+08:00')])
  }
  await query(`insert into activity_records (id, openid, date, type, steps, created_at) values ($1, $2, $3, 'walk', 8000, $4)`, [id(), A, day(1), NOW])
  // 挑战（已判定）
  await query(`insert into challenges (id, challenger, opponent, status, judged_at, created_at)
    values ($1, $2, $3, 'judged', $4, $4)`, [id(), A, B, NOW])
  await query(`insert into challenges (id, challenger, opponent, status, created_at)
    values ($1, $2, $3, 'pending', $4)`, [id(), A, B, NOW])            // 未完成的不算
  // 竞赛：同一场两条成绩只算一次
  const comp = id()
  await query(`insert into competitions (id, title, start_at, end_at, created_at) values ($1, '卧推赛', $2, $3, $2)`, [comp, NOW, NOW + 864e5])
  for (let i = 0; i < 2; i++) {
    await query(`insert into competition_entries (id, competition_id, openid, value, recorded_at, created_at)
      values ($1, $2, $3, 80, $4, $4)`, [id(), comp, A, NOW])
  }

  const totalA = await totalOf(A)
  const s = await sumBy(A)
  assert.deepStrictEqual(s, {
    checkin: 520, coach: 100, like_get: 10, newbie: 200, week3: 150, week5: 100,
    strength: 100, body: 300, activity: 30, challenge: 200, competition: 200
  })
  assert.strictEqual(totalA, 1910)
  ok('打卡（每天一次、视频取高、过短视频按图片、纯文字不算）、师父确认、获赞、新手礼、小周天 / 大周天')
  ok('力量 / 运动按天去重，体测满 14 天才再计，挑战按场、竞赛按场去重：合计 1910')

  assert.strictEqual(await totalOf(B), 202)       // 点赞 2 + 挑战 200
  assert.strictEqual(await totalOf(C), 2)         // 点赞 2
  ok('给同门点赞记在点赞人名下（自己给自己点不算），挑战双方都加')

  // 点赞封顶
  const many = Array.from({ length: 30 }, (_, i) => 'fan' + i)
  const capM = await addMoment(B, day(2), IMG, { likedBy: many })
  await X.syncMembers([B])
  assert.strictEqual((await sumBy(B)).like_get, 50, '获赞每天封顶 50')
  await query('delete from moments where id = $1', [capM])
  ok('获赞修为每天封顶')

  // ---------- 3. 幂等 ----------
  const before = (await query('select id, created_at from xiu_ledger where openid = $1 order by id', [A])).rows
  await X.syncMembers([A])
  await X.syncMembers([A, B, C])
  const after = (await query('select id, created_at from xiu_ledger where openid = $1 order by id', [A])).rows
  assert.deepStrictEqual(after, before)
  ok('重复同步不重复记账，已有条目的入账时间不变')

  // ---------- 4. 删动态扣回 ----------
  await query("update moments set status = 'deleted' where id = $1", [m1])
  await query("update moments set status = 'deleted' where openid = $1 and date = $2", [A, day(0)])
  const afterDel = await totalOf(A)
  const s2 = await sumBy(A)
  assert.strictEqual(afterDel, 1910 - 100 - 100)       // 当天打卡 -100、大周天 -100（新手礼挪到下一个打卡日）
  assert.strictEqual(s2.newbie, 200)
  assert.ok(!s2.week5, '只剩 4 个打卡日，大周天应撤销')
  const nb = (await query("select date from xiu_ledger where openid = $1 and source = 'newbie'", [A])).rows[0]
  assert.strictEqual(nb.date, day(1))
  ok('删掉动态后修为扣回，周天奖励按剩下的打卡日重新判定')

  // ---------- 5. 教练判无效 / 撤销 ----------
  const coach = await getMember(C)
  const memberA = await getMember(A)
  await expectReject(() => xiu.xiuVoid({ me: memberA, data: { id: m5 } }), '没有权限', '会员不能判别人打卡无效')
  await xiu.xiuVoid({ me: coach, data: { id: m5, reason: '测试' } })
  assert.strictEqual(await totalOf(A), 1710 - 100 - 50 - 10)   // 打卡、师父确认、获赞都扣回
  assert.strictEqual(await totalOf(B), 200)                     // 给它点的赞也不算了
  await xiu.xiuVoid({ me: coach, data: { id: m5, void: false } })
  assert.strictEqual(await totalOf(A), 1710)
  assert.strictEqual(await totalOf(B), 202)
  ok('教练判无效：作者打卡 / 确认 / 获赞与点赞人修为一并扣回；撤销后恢复')

  // ---------- 6. 改规则全店重算 ----------
  const rules = await X.rulesGet()
  await X.rulesSet(Object.assign({}, rules, { checkinImage: 200 }))
  await X.syncAll(true)
  assert.strictEqual((await query('select total from xiu_state where openid = $1', [A])).rows[0].total, 1710 + 300)
  await X.rulesSet(Object.assign({}, rules))
  await X.syncAll(true)
  assert.strictEqual(await totalOf(A), 1710)
  ok('管理页改规则后整店按新规则重算，改回即恢复')

  await expectReject(() => X.rulesSet(Object.assign({}, rules, { checkinImage: -1 })), '打卡：发图片', '规则数值越界被拒')
  await expectReject(() => X.rulesSet(Object.assign({}, rules, { thresholds: [0, 300, 200, 1, 2, 3, 4, 5, 6] })), '境界门槛', '门槛不递增被拒')
  await expectReject(() => X.rulesSet(Object.assign({}, rules, { thresholds: [5, 300, 3000, 10000, 20000, 40000, 70000, 110000, 160000] })), '境界门槛', '门槛第一个必须是 0')

  // ---------- 7. xiuMe / 突破动画只播一次 ----------
  const me1 = await xiu.xiuMe({ me: memberA, data: {} })
  assert.strictEqual(me1.status.fullName, '练气中期')
  assert.strictEqual(me1.status.total, 1710)
  assert.ok(me1.status.hint.startsWith('再练 '), me1.status.hint)
  assert.ok(me1.status.art.portrait.startsWith('/xiu/realms/2.png'), me1.status.art.portrait)
  assert.ok(me1.levelUp && me1.levelUp.first, '第一次进入应播入宗动画')
  assert.ok(Array.isArray(me1.recent) && me1.recent.length > 0)
  assert.ok(me1.week.gain > 0 && me1.week.rank === 1, JSON.stringify(me1.week))
  await xiu.xiuSeen({ me: memberA, data: { level: me1.status.level } })
  const me2 = await xiu.xiuMe({ me: memberA, data: { lite: true } })
  assert.strictEqual(me2.levelUp, null, '看过后不再播')
  assert.strictEqual(me2.recent, undefined, 'lite 不带明细')
  // 再涨到下一层：又有突破动画
  await query(`insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
    values ($1, $2, 'bench', 60, 5, 70, '2025-06-01', $3)`, [id(), A, NOW])
  for (let i = 0; i < 12; i++) {
    await query(`insert into activity_records (id, openid, date, type, created_at) values ($1, $2, $3, 'run', $4)`,
      [id(), A, '2025-05-' + String(10 + i), NOW])
  }
  const me3 = await xiu.xiuMe({ me: memberA, data: { lite: true } })
  assert.strictEqual(me3.status.total, 1710 + 50 + 360)
  assert.strictEqual(me3.status.fullName, '练气后期')
  assert.ok(me3.levelUp && !me3.levelUp.first && me3.levelUp.to > me3.levelUp.from, JSON.stringify(me3.levelUp))
  await expectReject(() => xiu.xiuMe({ me: null, data: {} }), '登录', '未登录不能看')
  ok('xiuMe：境界、再练 N 次、立绘地址、本周名次；入宗与突破动画看过一次就不再播')

  // 明细分页
  const p1 = await xiu.xiuLedger({ me: memberA, data: {} })
  assert.ok(p1.list.length > 0)
  const last = p1.list[p1.list.length - 1]
  const p2 = await xiu.xiuLedger({ me: memberA, data: { beforeDate: last.date, beforeId: last.id } })
  assert.ok(p2.list.every(e => e.date < last.date || (e.date === last.date && e.id < last.id)))
  ok('修为明细按日期倒序分页')

  // ---------- 8. 周榜 / 境界墙 ----------
  const board = await xiu.xiuBoard({ me: memberA })
  assert.strictEqual(board.board[0].name, '甲')
  assert.ok(board.board[0].isMe)
  assert.ok(board.me && board.me.rank === 1)
  assert.ok(board.board.every(b => b.openid === undefined), '榜单不外露 openid')
  assert.ok(board.wall.length >= 1 && board.wall[0].members.length >= 1)
  assert.strictEqual(board.week.start, mon)
  ok('宗门周榜按本周新增修为排名；境界墙按境界分组；不外露 openid')

  // ---------- 9. 发帖返回「修为 +N」 ----------
  await member(D, '丁', 'member', 'female')
  const memberD = await getMember(D)
  const post1 = await moment.postMoment({ me: coach, data: { openid: D, content: '第一练', media: IMG } })
  assert.strictEqual(post1.xiuGain, 100 + 200, '第一次打卡 = 打卡 100 + 新手礼 200')
  const post2 = await moment.postMoment({ me: coach, data: { openid: D, content: '再来一条', media: IMG } })
  assert.strictEqual(post2.xiuGain, 0, '同一天第二条不再加')
  const post3 = await moment.postMoment({ me: coach, data: { openid: D, content: '纯文字' } })
  assert.strictEqual(post3.xiuGain, 0)
  // 进宗门要先体测过（体测本身也记修为，放在发帖断言之后）
  await query(`insert into body_records (id, openid, date, measured_at, weight, height, bmi, created_at)
    values ($1, $2, '2026-01-05', $3, 55, 165, 20.2, $3)`, [id(), D, Date.parse('2026-01-05T08:00:00+08:00')])
  const meD = await xiu.xiuMe({ me: memberD, data: { lite: true } })
  assert.strictEqual(meD.status.fullName, '练气初期')
  assert.ok(meD.status.art.portrait.indexOf('/xiu/realms/f/2.png') === 0, '女会员用女修立绘：' + meD.status.art.portrait)
  assert.ok(me1.status.art.portrait.indexOf('/xiu/realms/2.png') === 0, '男会员仍用男修立绘')
  ok('发带图动态返回本次修为增量，同日重复 / 纯文字为 0')

  // 自选形象：优先于资料性别；清空后跟随性别；不改 members.gender
  await xiu.xiuFigure({ me: memberA, data: { figure: 'f' } })
  const meAf = await xiu.xiuMe({ me: memberA, data: { lite: true } })
  assert.ok(meAf.status.art.portrait.indexOf('/xiu/realms/f/') === 0 && meAf.figure === 'f' && meAf.figureChosen)
  await xiu.xiuFigure({ me: memberD, data: { figure: 'm' } })
  assert.ok((await xiu.xiuMe({ me: memberD, data: { lite: true } })).status.art.portrait.indexOf('/xiu/realms/f/') < 0)
  await xiu.xiuFigure({ me: memberD, data: { figure: '' } })
  const meD2 = await xiu.xiuMe({ me: memberD, data: { lite: true } })
  assert.ok(meD2.status.art.portrait.indexOf('/xiu/realms/f/') === 0 && !meD2.figureChosen)
  assert.strictEqual((await getMember(A)).gender, 'male', '自选形象不改资料性别')
  await expectReject(() => xiu.xiuFigure({ me: memberA, data: { figure: 'x' } }), '男修或女修', '非法形象被拒')
  ok('自选男修 / 女修形象优先于资料性别，清空后跟随性别')

  // ---------- 第二步：洞府闭关 / 钱包 ----------
  const rulesNow = await X.rulesGet()
  const meIdle0 = await xiu.xiuMe({ me: memberD, data: { lite: true } })
  assert.ok(meIdle0.idle && meIdle0.idle.since > 0 && meIdle0.idle.xp === 0, '第一次打开开始计时，不补之前的离线时间')
  assert.deepStrictEqual(meIdle0.wallet, { stones: 0, herbs: 0, scrolls: 0, pills: 0 })
  await expectReject(() => xiu.xiuIdleClaim({ me: memberD }), '刚收过', '刚开始闭关不能收')
  await query('update xiu_state set idle_from = $2 where openid = $1', [D, Date.now() - 5 * 3600e3])
  const realmD = meIdle0.status.realm
  const expXp = Math.floor(5 * rulesNow.idleXpPerHour * (1 + rulesNow.idleRealmBonus * realmD / 100))
  const meIdle5 = await xiu.xiuMe({ me: memberD, data: { lite: true } })
  assert.ok(Math.abs(meIdle5.idle.xp - expXp) <= 1 && meIdle5.idle.stones === 10 && meIdle5.idle.herbs === 1, JSON.stringify(meIdle5.idle))
  const totalBefore = meIdle5.status.total
  const got = await xiu.xiuIdleClaim({ me: memberD })
  assert.ok(got.xp >= expXp - 1 && got.stones === 10 && got.herbs === 1, JSON.stringify(got))
  assert.deepStrictEqual(got.wallet, { stones: 10, herbs: 1, scrolls: 0, pills: 0 })
  const enlightenXp = (got.enlighten && got.enlighten.triggered) ? got.enlighten.xp : 0
  assert.strictEqual(await totalOf(D), totalBefore + got.xp + enlightenXp, '闭关修为入账')
  assert.strictEqual((await sumBy(D)).idle, got.xp)
  await expectReject(() => xiu.xiuIdleClaim({ me: memberD }), '刚收过', '收完立刻再收被拒')
  await query('update xiu_state set idle_from = $2 where openid = $1', [D, Date.now() - 30 * 3600e3])
  const meFull = await xiu.xiuMe({ me: memberD, data: { lite: true } })
  assert.ok(meFull.idle.full && meFull.idle.hours === rulesNow.idleCapHours && meFull.idle.stones === rulesNow.idleCapHours * 2, JSON.stringify(meFull.idle))
  await xiu.xiuIdleClaim({ me: memberD })
  assert.deepStrictEqual(await X.walletOf(D), { stones: 10 + 24, herbs: 1 + 3, scrolls: 0, pills: 0 })
  await X.syncAll(true)
  assert.ok((await sumBy(D)).idle > got.xp, '整店重算不会丢掉闭关修为')
  ok('洞府闭关：首次打开开始计时、按小时与境界涨修为 / 灵石 / 灵草、最多攒 12 小时、不能重复收、修为并入账本')

  // ---------- 第二步：破境机缘 ----------
  const ch0 = await X.chancesOf(D, Date.now())
  assert.strictEqual(ch0.count, 0)
  await query(`insert into body_records (id, openid, date, measured_at, weight, height, bmi, body_fat, created_at)
    values ($1, $2, '2026-10-01', $3, 60, 165, 22, 25.0, $3), ($4, $2, '2026-10-20', $5, 60, 165, 22, 24.8, $5),
           ($6, $2, '2026-11-10', $7, 60, 165, 22, 24.1, $7)`,
    [id(), D, Date.parse('2026-10-01'), id(), Date.parse('2026-10-20'), id(), Date.parse('2026-11-10')])
  await query(`insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
    values ($1, $2, 'squat', 60, 5, 70, '2026-10-02', 1), ($3, $2, 'squat', 60, 5, 70, '2026-10-09', 2),
           ($4, $2, 'squat', 65, 5, 75.5, '2026-10-16', 3)`, [id(), D, id(), id()])
  const ch1 = await X.chancesOf(D, Date.now())
  const byPath = {}
  ch1.paths.forEach(p => { byPath[p.path] = p })
  assert.ok(byPath.body.got && byPath.body.got.date === '2026-11-10' && byPath.body.got.text.indexOf('体脂率 -0.7%') >= 0, JSON.stringify(byPath.body))
  assert.ok(byPath.pr.got && byPath.pr.got.date === '2026-10-16' && byPath.pr.got.text.indexOf('75.5') >= 0, JSON.stringify(byPath.pr))
  assert.ok(!byPath.streak.got && byPath.streak.streak === 0)
  assert.strictEqual(ch1.count, 2, '体脂只降 0.2 的那次不算；第一次录力量、追平纪录都不算')
  // 恒心不辍：连续 4 周每周打卡 ≥ 2 天
  for (let w = 1; w <= 4; w++) {
    const monW = X.mondayOf(day(-7 * w))
    for (const k of [0, 2]) {
      const dd = new Date(Date.parse(monW + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10)
      await addMoment(D, dd, IMG)
    }
  }
  await X.syncMembers([D])
  const ch2 = await X.chancesOf(D, Date.now())
  const st2 = ch2.paths.find(p => p.path === 'streak')
  assert.ok(st2.got && st2.streak >= 4, JSON.stringify(st2))
  const meCh = await xiu.xiuMe({ me: memberD, data: {} })
  assert.ok(meCh.chances && meCh.chances.paths.length === 3, 'xiuMe 带破境机缘')
  ok('破境机缘：体测进步、力量破自己纪录、连续 4 周每周 ≥ 2 天打卡，各自识别；只在完整 xiuMe 里返回')

  // ---------- 第二步 · 渡劫 ----------
  const capA = (await query('select realm_cap, total from xiu_state where openid = $1', [A])).rows[0]
  assert.strictEqual(capA.realm_cap, 1, '上线时按当时境界定上限（练气）：' + JSON.stringify(capA))
  // 把 A 的修为堆过筑基门槛（3000）
  for (let i = 0; i < 40; i++) {
    const dd = new Date(Date.parse('2024-01-01T00:00:00Z') + i * 864e5).toISOString().slice(0, 10)
    await query(`insert into activity_records (id, openid, date, type, created_at) values ($1, $2, $3, 'run', $4)`, [id(), A, dd, NOW])
  }
  const blk = await xiu.xiuMe({ me: memberA, data: {} })
  assert.ok(blk.status.total >= 3000, '修为过了筑基门槛：' + blk.status.total)
  assert.ok(blk.status.blocked && blk.status.fullName === '练气后期' && blk.status.pct === 100, JSON.stringify(blk.status))
  assert.ok(blk.status.hint.indexOf('三九小天劫') >= 0, blk.status.hint)
  assert.ok(blk.trib && blk.trib.tier === 2 && blk.trib.xpReady && !blk.trib.hasChance && !blk.trib.ready, JSON.stringify(blk.trib))
  const boardBlk = await xiu.xiuBoard({ me: memberA })
  assert.strictEqual(boardBlk.board.find(b => b.isMe).realmName, '练气后期', '周榜也按渡劫门槛显示境界')
  await expectReject(() => xiu.xiuTribStart({ me: memberA }), '破境机缘', '没有机缘不能渡劫')
  ok('渡劫门槛：老会员按上线时境界保留；修为满了停在练气后期，提示渡三九小天劫；没有机缘不能开始')

  // 给 A 一份机缘：卧推破自己纪录
  await query(`insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
    values ($1, $2, 'bench', 80, 3, 85, $3, $4)`, [id(), A, cnDate(NOW), NOW])
  const st1 = await xiu.xiuTribStart({ me: memberA })
  assert.ok(st1.id && st1.tier === 2 && st1.boss === 'lanmo' && st1.strikes === 27, JSON.stringify(st1).slice(0, 200))
  assert.ok(st1.player.maxHp > 0 && st1.player.atk > 0 && st1.player.spells.some(x => x.key === 'fireball' && x.lv === 1), JSON.stringify(st1.player.spells))
  assert.ok(st1.player.portrait.indexOf('/xiu/realms/f/2.png') === 0, '用自己选的形象：' + st1.player.portrait)
  assert.ok(st1.art.boss.indexOf('/xiu/trib/lanmo.png') === 0 && typeof st1.taunt === 'string' && st1.taunt.length > 4)
  // 用时太短 → 按失败处理
  const f1 = await xiu.xiuTribFinish({ me: memberA, data: { id: st1.id, win: true, ms: 20000 } })
  assert.ok(!f1.win && f1.note.indexOf('用时') >= 0, JSON.stringify(f1))
  await expectReject(() => xiu.xiuTribFinish({ me: memberA, data: { id: st1.id, win: true, ms: 120000 } }), '已经结算', '一张票只能结算一次')
  await expectReject(() => xiu.xiuTribStart({ me: memberA }), '回去练一次', '失败后要再打卡才能重渡')
  const tA = await xiu.xiuMe({ me: memberA, data: {} })
  assert.ok(tA.trib.needRetryCheckin && !tA.trib.ready && tA.trib.fails === 1)
  await addMoment(A, cnDate(NOW), IMG, { at: Date.now() + 10 })
  const tk2 = await xiu.xiuTribStart({ me: memberA })
  await query('update xiu_trib set started_at = $2 where id = $1', [tk2.id, Date.now() - 130e3])
  const f2 = await xiu.xiuTribFinish({ me: memberA, data: { id: tk2.id, win: true, ms: 125000 } })
  assert.ok(f2.win && f2.reward === 100 && f2.targetName === '筑基', JSON.stringify(f2))
  const afterWin = await xiu.xiuMe({ me: memberA, data: {} })
  assert.ok(!afterWin.status.blocked && afterWin.status.realm === 2, '突破筑基：' + afterWin.status.fullName)
  assert.ok(afterWin.levelUp && afterWin.levelUp.bigRealm, '播放突破大境界动画')
  assert.strictEqual(afterWin.chances.available, 0, '机缘用掉了')
  assert.strictEqual(afterWin.wallet.stones >= 100, true)
  const bAfter = await xiu.xiuBoard({ me: memberA })
  assert.ok(bAfter.breaks.length && bAfter.breaks[0].text.indexOf('三九小天劫') >= 0, JSON.stringify(bAfter.breaks))
  ok('渡劫：领票 → 用时异常判负 → 一票一结 → 失败需再打卡 → 胜利突破筑基、用掉机缘、灵石奖励、周榜喜报')

  // 超时的票按失败
  await query(`insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
    values ($1, $2, 'bench', 85, 3, 92, $3, $4)`, [id(), A, addDaysT(cnDate(NOW), 1), NOW])

  // 连败 3 次送护体雷符，用一次就没了（关掉「失败后需再打卡」方便连续测试）
  const rules2 = await X.rulesGet()
  await X.rulesSet(Object.assign({}, rules2, { tribRetryCheckin: 0 }))
  for (let i = 0; i < 60; i++) {
    const dd = new Date(Date.parse('2023-01-01T00:00:00Z') + i * 864e5).toISOString().slice(0, 10)
    await query(`insert into activity_records (id, openid, date, type, created_at) values ($1, $2, $3, 'run', $4)`, [id(), D, dd, NOW])
  }
  const dInfo = await xiu.xiuMe({ me: memberD, data: {} })
  assert.ok(dInfo.trib && dInfo.trib.ready, 'D 修为满、有机缘：' + JSON.stringify(dInfo.trib))
  for (let i = 0; i < 3; i++) {
    const s0 = await xiu.xiuTribStart({ me: memberD })
    await xiu.xiuTribFinish({ me: memberD, data: { id: s0.id, win: false, ms: 50000 } })
  }
  const stD3 = (await query('select trib_fails, talisman from xiu_state where openid = $1', [D])).rows[0]
  assert.deepStrictEqual(stD3, { trib_fails: 3, talisman: 1 })
  const s4 = await xiu.xiuTribStart({ me: memberD })
  assert.ok(s4.talisman && s4.reduction >= 30, '护体雷符减伤 30%：' + s4.reduction)
  await xiu.xiuTribFinish({ me: memberD, data: { id: s4.id, win: false, ms: 50000 } })
  assert.strictEqual((await query('select talisman from xiu_state where openid = $1', [D])).rows[0].talisman, 0, '雷符用掉')
  // 超时
  const s5 = await xiu.xiuTribStart({ me: memberD })
  await query('update xiu_trib set started_at = $2 where id = $1', [s5.id, Date.now() - 3 * 3600e3])
  const f5 = await xiu.xiuTribFinish({ me: memberD, data: { id: s5.id, win: true, ms: 130000 } })
  assert.ok(!f5.win && f5.note === '渡劫超时', JSON.stringify(f5))
  await X.rulesSet(Object.assign({}, rules2))
  ok('连败 3 次送护体雷符（天雷 -30%），用一次就收回；超时的票按失败')

  // ---------- 第二步 · 法术与五行 ----------
  const bookA = await xiu.xiuSpells({ me: memberA, data: {} })
  assert.strictEqual(bookA.realm, 2, 'A 已渡劫到筑基')
  assert.strictEqual(bookA.slots, 3, '筑基 3 个法术槽')
  assert.deepStrictEqual(bookA.spells.filter(x => x.unlocked).map(x => x.key), ['fireball', 'heal', 'ice', 'guard', 'spike', 'vine'])
  assert.deepStrictEqual(bookA.loadout, ['fireball', 'heal', 'ice'], '没选过就按默认顺序带满')
  assert.strictEqual(bookA.beats['金'], '木')
  const walletA0 = bookA.wallet.stones
  await expectReject(() => xiu.xiuSpellEquip({ me: memberA, data: { keys: ['spike', 'vine', 'heal', 'ice'] } }), '法术槽只有 3', '超出法术槽被拒')
  await expectReject(() => xiu.xiuSpellEquip({ me: memberA, data: { keys: ['palm'] } }), '金丹', '没解锁的法术不能带')
  await expectReject(() => xiu.xiuSpellEquip({ me: memberA, data: { keys: ['heal', 'heal'] } }), '两次', '重复携带被拒')
  await expectReject(() => xiu.xiuSpellEquip({ me: memberA, data: { keys: [] } }), '至少', '不能一个都不带')
  const eq = await xiu.xiuSpellEquip({ me: memberA, data: { keys: ['spike', 'vine', 'heal'] } })
  assert.deepStrictEqual(eq.loadout, ['spike', 'vine', 'heal'])
  assert.ok(walletA0 >= 100, '渡劫奖励的灵石：' + walletA0)
  const u1 = await xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'spike' } })
  assert.ok(u1.level === 2 && u1.cost === 30 && u1.book.wallet.stones === walletA0 - 30)
  const u2 = await xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'spike' } })
  assert.ok(u2.level === 3 && u2.book.wallet.stones === walletA0 - 90)
  await query(`insert into xiu_claims (id, openid, kind, stones, created_at) values ($1, $2, 'test', $3, $4)`, [id(), A, -(walletA0 - 90) + 10, Date.now()])
  await expectReject(() => xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'spike' } }), '灵石不够', '灵石不够不能升级')
  await expectReject(() => xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'sword' } }), '金丹', '没解锁的不能升级')
  assert.ok((await X.walletOf(A)).stones >= 0, '余额不会被扣成负数')
  ok('法术：筑基 3 槽、默认带满、携带校验（槽数 / 解锁 / 重复 / 至少一个）、花灵石升级、灵石不够被拒')

  // 渡劫票里带上携带的法术与等级、心魔五行
  await addMoment(D, cnDate(NOW), IMG, { at: Date.now() + 20 })
  const dTrib = await xiu.xiuMe({ me: memberD, data: {} })
  assert.ok(dTrib.trib.bossElem === '木' && dTrib.trib.elemHint.indexOf('金系法术克制') >= 0, dTrib.trib.elemHint)
  const tkD = await xiu.xiuTribStart({ me: memberD })
  assert.deepStrictEqual(tkD.player.spells, [{ key: 'fireball', lv: 1 }, { key: 'heal', lv: 1 }], '练气 2 槽')
  assert.strictEqual(tkD.bossElem, '木')
  await xiu.xiuTribFinish({ me: memberD, data: { id: tkD.id, win: false, ms: 50000 } })
  ok('渡劫票带携带法术与等级、心魔五行；渡劫页提示什么属性克制心魔')

  // ---------- 第二步 · 秘境 ----------
  const mjA = await xiu.xiuMijing({ me: memberA })
  assert.deepStrictEqual(mjA.chapters.map(c => c.unlocked), [true, true, false, false], '筑基：前两章开了，第三章炎狱火山要金丹、第四章金戈古战场要元婴')
  assert.ok(mjA.chapters[2].name === '炎狱火山' && mjA.chapters[2].unlockName === '金丹' && mjA.chapters[2].terrain === 'lava')
  // 元婴天劫：金丹（cap 3）修为够了元婴，也要先渡天魔劫
  const capped = X.realmCapped(20000, 3, X.DEFAULT_RULES.thresholds)
  assert.ok(capped.blocked && capped.realm === 3 && capped.trib && capped.trib.tier === 4 && capped.trib.name === '天魔劫', JSON.stringify(capped))
  assert.strictEqual(X.realmCapped(20000, 4, X.DEFAULT_RULES.thresholds).realm, 4, '渡过天魔劫：到元婴')
  assert.strictEqual(X.realmCapped(200000, 4, X.DEFAULT_RULES.thresholds).realm, 8, '元婴往上还是自动突破')
  assert.ok(X.TRIBS[4].boss === 'zuowang' && X.MIJING[3].boss === 'chanwang')
  assert.ok(mjA.attempts.checkedIn && mjA.attempts.total === 2 && mjA.attempts.left === 2, JSON.stringify(mjA.attempts))
  assert.strictEqual(mjA.more.length, 2)
  const mjD = await xiu.xiuMijing({ me: memberD })
  assert.deepStrictEqual(mjD.chapters.map(c => c.unlocked), [true, false, false, false], '练气：只开第一章')
  await expectReject(() => xiu.xiuMijingStart({ me: memberD, data: { chapter: 2 } }), '筑基', '没到境界进不了第二章')
  await expectReject(() => xiu.xiuMijingStart({ me: memberA, data: { chapter: 9 } }), '没有这一章', '不存在的章节')
  const mj1 = await xiu.xiuMijingStart({ me: memberA, data: { chapter: 1 } })
  assert.ok(mj1.id && mj1.mode === 'mijing' && mj1.boss === 'zhuwang' && mj1.elem === '木' && mj1.first, JSON.stringify(mj1).slice(0, 200))
  assert.ok(mj1.story.intro.length >= 2 && mj1.art.minions.fox.indexOf('/xiu/mj/fox.png') === 0 && mj1.art.minions.lazy.indexOf('/xiu/trib/minion.png') === 0)
  assert.ok(mj1.player.spells.length === 3, '带上筑基 3 个法术')
  const mr1 = await xiu.xiuMijingFinish({ me: memberA, data: { id: mj1.id, win: true, ms: 30000, hpPct: 90, floor: 5, loot: 5 } })
  assert.ok(!mr1.win && mr1.note.indexOf('用时') >= 0 && mr1.rewards.stones === 5 * 5 + 2, JSON.stringify(mr1))
  await expectReject(() => xiu.xiuMijingFinish({ me: memberA, data: { id: mj1.id, win: true, ms: 150000 } }), '已经结算', '一票一结')
  const mj2 = await xiu.xiuMijingStart({ me: memberA, data: { chapter: 1 } })
  await query('update xiu_mijing set started_at = $2 where id = $1', [mj2.id, Date.now() - 160e3])
  const mw0 = (await X.walletOf(A))
  const mr2 = await xiu.xiuMijingFinish({ me: memberA, data: { id: mj2.id, win: true, ms: 150000, hpPct: 70, floor: 5, loot: 8, doubled: true } })
  assert.ok(mr2.win && mr2.stars === 3 && mr2.firstClear && mr2.firstThree, JSON.stringify(mr2))
  assert.deepStrictEqual(mr2.rewards, { stones: (40 + 8) * 2, herbs: 2, scrolls: 2, xp: 120 })
  assert.ok(mr2.story.length >= 2, '首通剧情')
  const mw1 = await X.walletOf(A)
  assert.deepStrictEqual([mw1.stones - mw0.stones, mw1.herbs - mw0.herbs, mw1.scrolls - mw0.scrolls], [96, 2, 2])
  await expectReject(() => xiu.xiuMijingStart({ me: memberA, data: { chapter: 1 } }), '次数用完', '今天的次数用完')
  const mjA2 = await xiu.xiuMijing({ me: memberA })
  assert.ok(mjA2.chapters[0].stars === 3 && mjA2.chapters[0].cleared && mjA2.attempts.left === 0)
  // 试炼：会员能用，但只能换基础款（空手 / 铁剑、凡 / 灵、黑 / 棕）；教练全部可选；都不查次数 / 境界，不建票
  const nMjM = (await query('select count(*)::int as n from xiu_mijing')).rows[0].n
  const prM = await xiu.xiuMijingStart({ me: memberA, data: { chapter: 1, practice: true, weapon: { type: 'sword', q: 0 }, q: 1, hair: 'topknot_brown' } })
  assert.ok(prM.practice && prM.id === '' && prM.player.weapon.q === 0 && prM.player.look.q === 1 && prM.player.look.hair === 'topknot_brown')
  assert.strictEqual((await query('select count(*)::int as n from xiu_mijing')).rows[0].n, nMjM)
  await expectReject(() => xiu.xiuTribStart({ me: memberA, data: { practice: true, tier: 2, weapon: null } }), '管理员', '会员不能渡劫试炼')
  await expectReject(() => xiu.xiuMijingStart({ me: memberA, data: { chapter: 1, practice: true, weapon: { type: 'sword', q: 2 } } }), '教练', '会员不能试高阶兵器')
  await expectReject(() => xiu.xiuMijingStart({ me: memberA, data: { chapter: 1, practice: true, q: 3 } }), '教练', '会员不能试高阶袍色')
  await expectReject(() => xiu.xiuMijingStart({ me: memberA, data: { chapter: 1, practice: true, hair: 'topknot_silver' } }), '教练', '会员不能试银发')
  const coachM = await getMember(C)
  const nMj0 = (await query('select count(*)::int as n from xiu_mijing')).rows[0].n
  const pr1 = await xiu.xiuMijingStart({ me: coachM, data: { chapter: 2, practice: true, weapon: { type: 'sword', q: 4 }, q: 3, hair: 'topknot_silver' } })
  assert.ok(pr1.practice && pr1.id === '' && pr1.player.weapon.q === 4 && pr1.player.look.q === 3 && pr1.player.look.hair === 'topknot_silver', JSON.stringify(pr1.player.look))
  assert.strictEqual((await query('select count(*)::int as n from xiu_mijing')).rows[0].n, nMj0)
  await expectReject(() => xiu.xiuTribStart({ me: coachM, data: { practice: true, tier: 3, weapon: null } }), '管理员', '教练不能渡劫试炼')
  const adminM = Object.assign({}, coachM, { role: 'admin' })
  const nTr0 = (await query('select count(*)::int as n from xiu_trib')).rows[0].n
  const pr2 = await xiu.xiuTribStart({ me: adminM, data: { practice: true, tier: 3, weapon: null } })
  assert.ok(pr2.practice && pr2.id === '' && pr2.tier === 3 && pr2.player.weapon === null)
  assert.strictEqual((await query('select count(*)::int as n from xiu_trib')).rows[0].n, nTr0, '渡劫试炼不建票')
  // 洞府的「试炼渡劫」只给管理员；人人有木人桩
  const meA = await xiu.xiuMe({ me: memberA, data: {} })
  const meC = await xiu.xiuMe({ me: coachM, data: {} })
  const meAd = await xiu.xiuMe({ me: adminM, data: {} })
  assert.ok(meA.canPractice === false && meC.canPractice === false && meAd.canPractice === true, [meA.canPractice, meC.canPractice, meAd.canPractice].join())
  assert.ok(meA.canDummy && meC.canDummy && meAd.canDummy)
  // 木人桩：自己的战斗数值，不建票；会员能换基础兵器、换不了高阶；木桩 1 或 3 个
  const dm1 = await xiu.xiuDummyStart({ me: memberA, data: {} })
  assert.ok(dm1.mode === 'dummy' && dm1.id === '' && dm1.dummies === 1 && dm1.player && dm1.player.atk > 0 && dm1.art.bg, JSON.stringify(Object.keys(dm1)))
  const dm3 = await xiu.xiuDummyStart({ me: memberA, data: { dummies: 3, weapon: { type: 'sword', q: 0 } } })
  assert.ok(dm3.dummies === 3 && dm3.player.weapon.q === 0)
  assert.strictEqual((await xiu.xiuDummyStart({ me: memberA, data: { dummies: 99 } })).dummies, 1)
  await expectReject(() => xiu.xiuDummyStart({ me: memberA, data: { weapon: { type: 'sword', q: 3 } } }), '教练', '会员木人桩不能换高阶兵器')
  assert.strictEqual((await xiu.xiuDummyStart({ me: coachM, data: { weapon: { type: 'sword', q: 4 } } })).player.weapon.q, 4)
  assert.strictEqual((await query('select count(*)::int as n from xiu_trib')).rows[0].n, nTr0, '木人桩不建票')
  assert.strictEqual((await xiu.xiuMijing({ me: coachM })).canPractice, true)
  const mjM = await xiu.xiuMijing({ me: memberA })
  assert.ok(mjM.canPractice === true && mjM.practiceFull === false && (await xiu.xiuMijing({ me: coachM })).practiceFull === true)
  ok('试炼：会员只能换基础款，教练全部可选；不扣次数、不查境界、不建票；渡劫试炼只给管理员；木人桩人人能打、可换基础兵器')
  assert.strictEqual(X.starsOf(true, 200000, 40), 1)
  assert.strictEqual(X.starsOf(true, 100000, 60), 3)
  assert.strictEqual(X.starsOf(false, 100000, 90), 0)
  ok('秘境：按境界解锁、每天 1 次 + 当天打卡再 1 次、用时异常判负、三星（通关 / 剩血过半 / 3 分钟内）、考验翻倍、首通与首次三星送残卷、剧情、次数用完被拒')

  // 残卷代替灵石升级法术
  const lvBefore = (await xiu.xiuSpells({ me: memberA })).spells.find(x => x.key === 'heal').level
  const mur = await xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'heal', useScroll: true } })
  assert.ok(mur.level === lvBefore + 1 && mur.cost === 0 && mur.usedScroll, JSON.stringify(mur).slice(0, 120))
  assert.strictEqual((await X.walletOf(A)).scrolls, 1)
  await xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'heal', useScroll: true } })
  await expectReject(() => xiu.xiuSpellUpgrade({ me: memberA, data: { key: 'heal', useScroll: true } }), '残卷', '残卷用完被拒')
  ok('法术残卷可以代替灵石升一级，用完就不行')

  // ---------- 第二步 · 斗法台 ----------
  const dA0 = await xiu.xiuDuel({ me: memberA })
  const order = (await query('select openid from xiu_ladder order by rank')).rows.map(r => r.openid)
  const totals = (await query('select openid, total from xiu_state where openid = any($1::text[])', [order])).rows
  const tot = o => (totals.find(t => t.openid === o) || {}).total || 0
  assert.ok(order.every((o, i) => i === 0 || tot(order[i - 1]) >= tot(o)), '入榜按修为从高到低')
  assert.ok(dA0.joined)
  // 已在正式梯子里占位的测试号，升级后应让出名次且不重复挤动其他人。
  const yu = 'o5bjc4jdaajzZZs582B7ao6qUagM'
  await member(yu, 'Yu', 'member', 'male')
  await X.syncMembers([yu])
  await query('update members set is_test = true where openid = $1', [yu])
  require('../lib/test-accounts').invalidate()
  await query('update xiu_ladder set rank = rank + 1')
  await query('insert into xiu_ladder (openid, rank, updated_at) values ($1, 1, $2)', [yu, Date.now()])
  const filtered = await xiu.xiuDuel({ me: memberA })
  assert.deepStrictEqual(filtered.top, dA0.top)
  assert.ok(!filtered.opponents.some(x => x.pid === X.pidOf(yu)))
  assert.strictEqual((await xiu.xiuDuel({ me: await getMember(yu) })).me.rank, 0)
  // 后面要测「低名次挑高名次换位」：把名次摆成 甲 1、丁 2、乙 3、丙 4
  for (const [o, r] of [[A, 1], [D, 2], [B, 3], [C, 4]]) await query('update xiu_ladder set rank = $2 where openid = $1', [o, r])
  const dA = await xiu.xiuDuel({ me: memberA })
  assert.ok(dA.me.rank === 1)
  assert.ok(dA.top.length >= 4, '有修为的会员都自动入榜')
  assert.ok(dA.top.every(x => x.openid === undefined && /^[0-9a-f]{16}$/.test(x.pid)), '不外露 openid')
  assert.deepStrictEqual(dA.opponents.map(x => x.name), ['丁'], '筑基只看得到练气~金丹的同门')
  assert.ok(dA.attempts.total === 6, '每天 5 次 + 当天打卡 1 次：' + JSON.stringify(dA.attempts))
  const dD = await xiu.xiuDuel({ me: memberD })
  const oppA = dD.opponents.find(x => x.name === '甲')
  assert.ok(oppA && oppA.crossTier && oppA.canSwap, '练气挑筑基：越阶、可换位')
  await expectReject(() => xiu.xiuDuelStart({ me: memberA, data: { target: X.pidOf(B) } }), '只能挑战', '境界差太大不能挑战')
  await expectReject(() => xiu.xiuDuelStart({ me: memberD, data: { target: 'nope' } }), '找不到', '无效对手')
  const du1 = await xiu.xiuDuelStart({ me: memberD, data: { target: oppA.pid } })
  assert.ok(du1.id && du1.mode === 'duel' && du1.crossTier && du1.opp.name === '甲' && du1.opp.spells.length === 3, JSON.stringify(du1).slice(0, 200))
  const ratio = (du1.opp.maxHp * du1.opp.atk) / (du1.player.maxHp * du1.player.atk)
  assert.ok(ratio <= 1.31, '境界优势按 生命×攻击 封顶 30%：' + ratio)
  assert.ok(du1.player.elem && du1.opp.elem, '双方都有本命五行')
  const stonesA0 = (await X.walletOf(A)).stones
  const df1 = await xiu.xiuDuelFinish({ me: memberD, data: { id: du1.id, win: true, ms: 5000 } })
  assert.ok(!df1.win && df1.note.indexOf('用时') >= 0, JSON.stringify(df1))
  assert.strictEqual((await X.walletOf(A)).stones - stonesA0, 5, '分身守住：主人 +5 灵石')
  await expectReject(() => xiu.xiuDuelFinish({ me: memberD, data: { id: du1.id, win: true, ms: 50000 } }), '已经结算', '一场只结算一次')
  const du2 = await xiu.xiuDuelStart({ me: memberD, data: { target: oppA.pid } })
  await query('update xiu_duel set started_at = $2 where id = $1', [du2.id, Date.now() - 60e3])
  const stonesD0 = (await X.walletOf(D)).stones
  const df2 = await xiu.xiuDuelFinish({ me: memberD, data: { id: du2.id, win: true, ms: 55000 } })
  assert.ok(df2.win && df2.swapped && df2.myRank === 1 && df2.rewards.stones === 40, '越阶胜：换位 + 灵石 ×2：' + JSON.stringify(df2))
  assert.strictEqual((await X.walletOf(D)).stones - stonesD0, 40)
  const meNews = await xiu.xiuMe({ me: memberA, data: {} })
  assert.strictEqual(meNews.duelNews, 2, '分身被挑战的新消息')
  const dA2 = await xiu.xiuDuel({ me: memberA })
  assert.ok(dA2.me.rank === 2 && dA2.me.defends === 1, JSON.stringify(dA2.me))
  assert.ok(dA2.log.length === 2 && dA2.log[0].text.indexOf('名次被换走') >= 0 && dA2.log[1].held, JSON.stringify(dA2.log))
  assert.strictEqual((await xiu.xiuMe({ me: memberA, data: {} })).duelNews, 0, '看过防守记录后清零')
  ok('斗法台：自动入榜、只看相邻境界、境界优势封顶、用时异常判负、分身守住给灵石、越阶胜换位 + 灵石翻倍、防守记录与红点')

  await expectReject(() => xiu.xiuDaohao({ me: memberA, data: { daohao: '青' } }), '2~8', '道号太短')
  await expectReject(() => xiu.xiuDaohao({ me: memberA, data: { daohao: '<b>x</b>' } }), '特殊符号', '道号不能带符号')
  await xiu.xiuDaohao({ me: memberA, data: { daohao: '青云子' } })
  assert.ok((await xiu.xiuDuel({ me: memberD })).top.some(x => x.name === '青云子'), '榜上显示道号')
  const rules3 = await X.rulesGet()
  await X.rulesSet(Object.assign({}, rules3, { duelFree: 2, duelPerCheckin: 0 }))
  await expectReject(() => xiu.xiuDuelStart({ me: memberD, data: { target: X.pidOf(A) } }), '次数用完', '斗法次数用完')
  await X.rulesSet(Object.assign({}, rules3))
  ok('道号校验与显示；斗法次数用完被拒')

  // ---------- 第二步 · 法宝与储物袋 ----------
  await query(`insert into member_wardrobe (openid, eq, updated_at) values ($1, $2, $3)
    on conflict (openid) do update set eq = excluded.eq`, [A, JSON.stringify([
    { c: '#B078F0', k: 'regen', v: 0.013, name: '竞技精英 · 史诗 · 再生护齿' },
    { c: '#F0B840', k: 'atk%', v: 0.2, name: '传说 · 攻击腰带' },
    { c: '#58C878', k: 'luck', v: 0.1, name: '精良 · 幸运头带' }     // 同部位（头）只熔一件
  ]), Date.now()])
  const bag0 = await xiu.xiuBag({ me: memberA })
  assert.strictEqual(bag0.migrated, 2, '旧装备熔炼成法宝（每个部位一件）')
  const tags = bag0.items.map(i => i.slot + i.quality)
  assert.ok(tags.indexOf('head3') >= 0 && tags.indexOf('waist4') >= 0, '熔炼出地品头冠、天品腰坠：' + tags)
  assert.ok(bag0.items.every(i => new RegExp('/xiu/items/' + i.slot + '_' + i.quality + '\.png').test(i.icon)), '图标按部位 + 品质')
  assert.strictEqual((await xiu.xiuBag({ me: memberA })).migrated, 0, '只熔炼一次')
  const head = bag0.items.find(i => i.slot === 'head' && i.quality === 3)
  const waist = bag0.items.find(i => i.slot === 'waist' && i.quality === 4)
  const statsBefore = await X.fighterStats(A, 2, null, await (async () => (await query('select * from xiu_state where openid = $1', [A])).rows[0])())
  let bg = await xiu.xiuItemEquip({ me: memberA, data: { id: head.id } })
  bg = await xiu.xiuItemEquip({ me: memberA, data: { id: waist.id } })
  assert.ok(bg.slots.find(s2 => s2.id === 'head').item.id === head.id && bg.slots.find(s2 => s2.id === 'waist').item.id === waist.id)
  assert.ok(bg.totals.cd > 0 && bg.totals.elem > 0 && bg.totalsText.length > 0, JSON.stringify(bg.totals))
  const stA = (await query('select * from xiu_state where openid = $1', [A])).rows[0]
  const statsAfter = await X.fighterStats(A, 2, null, stA)
  assert.ok(statsAfter.cdMul < 1 && statsAfter.elemPlus > 0 && statsAfter.glow, '法宝进战斗：冷却、克制、灵光：' + JSON.stringify(statsAfter))
  assert.ok(statsBefore.cdMul === 1 && !statsBefore.glow)
  await expectReject(() => xiu.xiuItemSalvage({ me: memberA, data: { ids: [head.id] } }), '穿着', '穿着的法宝不能分解')
  await expectReject(() => xiu.xiuItemUnequip({ me: memberA, data: { slot: 'tail' } }), '部位', '无效部位')
  bg = await xiu.xiuItemUnequip({ me: memberA, data: { slot: 'head' } })
  assert.ok(!bg.slots.find(s2 => s2.id === 'head').item)
  const st0 = (await X.walletOf(A)).stones
  bg = await xiu.xiuItemSalvage({ me: memberA, data: { ids: [head.id] } })
  assert.ok(bg.salvaged.n === 1 && bg.salvaged.stones === 40 && (await X.walletOf(A)).stones === st0 + 40, '地品分解 40 灵石')
  ok('法宝：旧装备熔炼（每部位一件、按稀有度、只一次）、穿戴与同部位替换、加成进战斗属性与灵光、穿着不能分解、卸下后分解得灵石')

  // 洞府剑架：装备了兵器才摆
  assert.strictEqual((await xiu.xiuMe({ me: memberA, data: { lite: true } })).seat.weapon, null, '没装兵器：剑架空着')
  const swordId = id()
  await query(`insert into xiu_items (id, openid, slot, quality, name, stats, created_at) values ($1, $2, 'weapon', 3, '青霜剑', '{"crit":5}', $3)`, [swordId, A, Date.now()])
  await xiu.xiuItemEquip({ me: memberA, data: { id: swordId } })
  assert.deepStrictEqual((await xiu.xiuMe({ me: memberA, data: { lite: true } })).seat.weapon, { type: 'sword', q: 3 })
  await xiu.xiuItemUnequip({ me: memberA, data: { slot: 'weapon' } })
  await query('delete from xiu_items where id = $1', [swordId])
  ok('洞府剑架：装备了兵器就摆那一把，卸下就空')

  // 秘境掉落：通关必掉一件，选了古修遗府再送一件；储物袋满了自动分解
  const mjD1 = await xiu.xiuMijingStart({ me: memberD, data: { chapter: 1 } })
  await query('update xiu_mijing set started_at = $2 where id = $1', [mjD1.id, Date.now() - 150e3])
  const rD1 = await xiu.xiuMijingFinish({ me: memberD, data: { id: mjD1.id, win: true, ms: 140000, hpPct: 60, floor: 5, loot: 3, chest: true } })
  assert.ok(rD1.drops.length === 2 && rD1.drops.every(d => d.id && d.name && d.text), JSON.stringify(rD1.drops))
  assert.strictEqual((await xiu.xiuBag({ me: memberD })).count, 2)
  for (let i = 0; i < 28; i++) await query(`insert into xiu_items (id, openid, slot, quality, name, stats, created_at) values ($1, $2, 'legs', 0, '草履', '{"spd":3}', $3)`, [id(), D, Date.now()])
  const mjD2 = await xiu.xiuMijingStart({ me: memberD, data: { chapter: 1 } })
  await query('update xiu_mijing set started_at = $2 where id = $1', [mjD2.id, Date.now() - 150e3])
  const sD0 = (await X.walletOf(D)).stones
  const rD2 = await xiu.xiuMijingFinish({ me: memberD, data: { id: mjD2.id, win: true, ms: 140000, hpPct: 60, floor: 5, loot: 0 } })
  assert.ok(rD2.drops.length === 1 && rD2.drops[0].salvaged && rD2.drops[0].stones > 0, '储物袋满自动分解：' + JSON.stringify(rD2.drops))
  assert.strictEqual((await xiu.xiuBag({ me: memberD })).count, 30)
  assert.strictEqual((await X.walletOf(D)).stones - sD0, rD2.rewards.stones + rD2.drops[0].stones)
  ok('秘境掉法宝：通关一件 + 古修遗府一件；储物袋满 30 件后新法宝自动分解成灵石')

  // 形象定制：体型 + 发色，前 3 次免费，之后每次 50 灵石；和现在一样的不算一次
  await query('update xiu_state set figure = $2, hair = $3, look_changes = 0 where openid = $1', [D, '', ''])
  const lk0 = (await xiu.xiuMe({ me: memberD, data: { lite: true } })).look
  assert.ok(lk0.freeLeft === 3 && lk0.cost === 0 && lk0.hair === 'topknot' && lk0.hairs.length === 4, JSON.stringify(lk0))
  const same = await xiu.xiuFigure({ me: memberD, data: { hair: 'topknot' } })
  assert.ok(same.charged === 0 && same.freeLeft === 3, '和现在一样不算一次')
  const sL0 = (await X.walletOf(D)).stones
  const other = lk0.figure === 'f' ? 'm' : 'f'
  const sameFig = await xiu.xiuFigure({ me: memberD, data: { figure: lk0.figure } })
  assert.strictEqual(sameFig.freeLeft, 3, '「跟随资料」改成同一个体型不算一次')
  await xiu.xiuFigure({ me: memberD, data: { figure: other } })
  await xiu.xiuFigure({ me: memberD, data: { hair: 'topknot_silver' } })
  const lk3 = await xiu.xiuFigure({ me: memberD, data: { figure: lk0.figure, hair: 'topknot_brown' } })
  assert.ok(lk3.freeLeft === 0 && lk3.cost === 50 && lk3.charged === 0 && lk3.figure === lk0.figure && lk3.hair === 'topknot_brown', JSON.stringify(lk3))
  assert.strictEqual((await X.walletOf(D)).stones, sL0)
  const lk4 = await xiu.xiuFigure({ me: memberD, data: { figure: other } })
  assert.ok(lk4.charged === 50 && lk4.figure === other)
  assert.strictEqual((await X.walletOf(D)).stones, sL0 - 50)
  const pD = await xiu.xiuDummyStart({ me: memberD, data: {} })
  assert.ok(pD.player.look.body === other && pD.player.look.hair === 'topknot_brown', JSON.stringify(pD.player.look))
  await expectReject(() => xiu.xiuFigure({ me: memberD, data: { hair: 'rainbow' } }), '发色', '没有这个发色')
  await query(`insert into xiu_claims (id, openid, kind, stones, created_at) values ($1, $2, 'test', $3, $4)`, [id(), D, -(sL0 - 50) + 10, Date.now()])
  await expectReject(() => xiu.xiuFigure({ me: memberD, data: { hair: 'topknot_navy' } }), '灵石不够', '灵石不够不能改形象')
  ok('形象定制：体型 + 发色，前 3 次免费、之后 50 灵石，一样的不算一次，战斗外观跟着变')

  // 没体测过：无缘仙门；体测后属性按最新一次体测的数值走，再测就跟着变
  const E = 'xiu-e-nobody'
  await member(E, '戊', 'member', 'female')
  const memberE = await getMember(E)
  const meE = await xiu.xiuMe({ me: memberE, data: {} })
  assert.ok(meE.noBody === true && !meE.status, JSON.stringify(meE))
  await expectReject(() => xiu.xiuTribStart({ me: memberE, data: { practice: true, tier: 2 } }), '无缘仙门', '没体测不能渡劫（试炼也不行）')
  await expectReject(() => xiu.xiuDummyStart({ me: memberE, data: {} }), '无缘仙门', '没体测不能打木人桩')
  await expectReject(() => xiu.xiuMijingStart({ me: memberE, data: { chapter: 1, practice: true } }), '无缘仙门', '没体测不能进秘境')
  await expectReject(() => xiu.xiuIdleClaim({ me: memberE }), '无缘仙门', '没体测不能收闭关')
  const coachNoBody = await xiu.xiuMe({ me: await getMember(C), data: { lite: true } })
  assert.ok(!coachNoBody.noBody && coachNoBody.status, '教练不拦')
  const addBody = async (date, sm, bf, ds) => query(
    `insert into body_records (id, openid, date, measured_at, weight, height, bmi, gender, skeletal_muscle, body_fat, device_score, created_at)
     values ($1, $2, $3, $4, 60, 165, 22, 'female', $5, $6, $7, $4)`, [id(), E, date, Date.parse(date + 'T08:00:00+08:00'), sm, bf, ds])
  await addBody('2026-02-01', 21, 30, 70)        // 骨骼肌率 35%、体脂 30%、评分 70（中品）
  const meE1 = await xiu.xiuMe({ me: memberE, data: { lite: true } })
  assert.ok(!meE1.noBody && meE1.body, JSON.stringify(meE1.body))
  assert.ok(meE1.body.smr === 35 && meE1.body.atkPct === 6 && meE1.body.hpPct === 2 && meE1.body.gradeName === '中品', JSON.stringify(meE1.body))
  const stE = (await query('select * from xiu_state where openid = $1', [E])).rows[0]
  const bs1 = await X.fighterStats(E, 0, null, stE)
  assert.strictEqual(bs1.atk, Math.round(20 * (1 + (6 + 3) / 100)))
  assert.strictEqual(bs1.maxHp, Math.round(300 * (1 + (2 + 3) / 100)))
  assert.ok(bs1.body.gradeName === '中品' && bs1.body.smr === undefined, '斗法对手拿不到体测原始数值')
  await addBody('2026-03-01', 24, 22, 86)        // 再测：骨骼肌率 40%、体脂 22%、评分 86（天品）
  const bs2 = await X.fighterStats(E, 0, null, stE)
  assert.ok(bs2.atk > bs1.atk && bs2.maxHp > bs1.maxHp, JSON.stringify([bs1.atk, bs2.atk, bs1.maxHp, bs2.maxHp]))
  assert.strictEqual(bs2.atk, Math.round(20 * (1 + (15 + 10) / 100)))
  await addBody('2026-04-01', 19.2, 33, 55)      // 练退了：骨骼肌率 32%（女修下限）、体脂 33%、评分 55（下品）
  const bs3 = await X.fighterStats(E, 0, null, stE)
  assert.ok(bs3.atk === 20 && bs3.maxHp === 300, JSON.stringify([bs3.atk, bs3.maxHp]))
  ok('没体测无缘仙门（教练不拦）；属性按最新一次体测：骨骼肌率 → 攻击、体脂率 → 气血、评分 → 根骨，再测跟着涨跌')

  // 世界地图：11 个区域，按境界开放；山门、问天峰淬体就能去；没体测的进不来
  const mapD = await xiu.xiuMap({ me: memberD })
  assert.strictEqual(mapD.regions.length, 12)
  assert.ok(mapD.art.url.indexOf('/xiu/map/world.png?v=') === 0 && mapD.art.spots.shanmen, JSON.stringify(mapD.art).slice(0, 200))
  const reg = k => mapD.regions.find(r => r.key === k)
  assert.ok(reg('shanmen').open && reg('wentian').open && reg('wentian').kind === 'trib')
  assert.strictEqual(reg('lingu').open, mapD.realm >= 1)
  assert.ok(!reg('xuesha').open && reg('xuesha').unlockName === '金丹', '金丹才开放血煞谷')
  assert.ok(reg('lingu').chapter === 1 && reg('beiming').chapter === 2)
  assert.ok(mapD.regions.every(r => mapD.art.spots[r.key]), '每个区域都有可点范围')
  const E2 = 'xiu-f-nobody'
  await member(E2, '己', 'member')
  const memberE2 = await getMember(E2)
  await expectReject(() => xiu.xiuMap({ me: memberE2 }), '无缘仙门', '没体测不能出关游历')
  ok('世界地图：11 个区域按境界开放，问天峰带渡劫状态，每个区域都有可点范围')

  // 功能关掉时发帖照常、不带修为
  await query(`insert into config (key, value) values ('features', $1)
    on conflict (key) do update set value = excluded.value`, [JSON.stringify({ xiuxian: false })])
  await new Promise(r => setTimeout(r, 5200))   // features 有 5 秒缓存
  const post4 = await moment.postMoment({ me: coach, data: { openid: D, content: '关了', media: IMG } })
  assert.strictEqual(post4.xiuGain, undefined)
  await query("delete from config where key = 'features'")
  ok('「炼体宗修炼」开关关闭时发帖不受影响')

  // 清理
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_void']) await query('delete from ' + t)
  console.log('\n全部 ' + passed + ' 项断言通过')
}

main()
  .then(() => pool.end())
  .catch(err => {
    console.error('\n修为测试失败：', err)
    pool.end().finally(() => process.exit(1))
  })
