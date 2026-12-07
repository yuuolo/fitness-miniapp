// 炼体宗 · 宗门任务（lib/xiu-task.js）
// 覆盖：每周 3 练 + 3 心、全宗同一批；进度从已有记录数（打卡、静修、打气、奇遇、斗法、秘境、闭关）；
//       没做满不能领、领一次、不给修为；宝箱要 4 项（养伤 3 项）、给法宝；长老亲发（只有教练、奖励翻倍、计入宝箱）；没体测进不来
// 用法：DATABASE_URL=postgres://.../gym_txiu node test/xiu-task.js（会清空相关表，只能跑测试库）
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError, cnDate } = require('../lib/common')
const xiu = require('../lib/xiu')
const tk = require('../lib/xiu-task')
const X = xiu.internal
const T = tk.internal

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
const WEEK = X.mondayOf(TODAY)
const id = () => crypto.randomBytes(8).toString('hex')
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const IMG = [{ fileID: 'https://example.com/a.jpg', type: 'image' }]

async function member(openid, name, role) {
  await query(
    `insert into members (openid, nick_name, phone, role, gender, avatar, created_at)
     values ($1, $2, $3, $4, 'male', 'https://example.com/av.png', $5)`,
    [openid, name, '139' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), role || 'member', NOW])
}
async function checkin(openid, date) {
  await query(
    `insert into moments (id, openid, author_name, content, media, type, coach_id, coach_name, liked_by, status, date, created_at)
     values ($1, $2, '', '', $3, 'image', '', '', '[]', 'normal', $4, $5)`, [id(), openid, JSON.stringify(IMG), date, NOW])
}
async function body(openid) {
  await query(
    `insert into body_records (id, openid, date, measured_at, weight, height, bmi, gender, skeletal_muscle, body_fat, device_score, created_at)
     values ($1, $2, '2026-01-01', $3, 70, 175, 22, 'male', 28, 20, 75, $3)`, [id(), openid, NOW - 864e5 * 30])
}
// 不用锻炼的事：本周每天静修、打气、奇遇、斗法、秘境、闭关收取都做满
async function calmWeek(openid) {
  for (let i = 0; i < 7; i++) {
    const d = addDays(WEEK, i)
    await query('insert into xiu_calm (openid, date, kind, created_at) values ($1, $2, $3, $4)', [openid, d, 'meditate', NOW])
    await query('insert into xiu_cheer (openid, date, ref, kind, created_at) values ($1, $2, $3, $4, $5)', [openid, d, 'm' + i, 'like', NOW])
    await query('insert into xiu_event_log (id, openid, chain, scene, choice, cont, date, created_at) values ($1, $2, $3, $4, 0, false, $5, $6)', [id(), openid, 'once:test', '', d, NOW])
    await query("insert into xiu_duel (id, openid, defender, status, date) values ($1, $2, 'x', 'win', $3)", [id(), openid, d])
    await query("insert into xiu_mijing (id, openid, chapter, status, date) values ($1, $2, 1, 'win', $3)", [id(), openid, d])
    await query("insert into xiu_claims (id, openid, kind, note, created_at) values ($1, $2, 'idle', 'test', $3)", [id(), openid, NOW])
  }
}
const me = openid => getMember(openid)
async function xpOf(openid) { return (await query("select coalesce(sum(xp), 0)::int as n from xiu_claims where openid = $1 and kind = 'task'", [openid])).rows[0].n }

async function main() {
  await ensureSchema()
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_claims', 'xiu_items', 'xiu_event_log', 'xiu_calm', 'xiu_cheer', 'xiu_duel', 'xiu_mijing', 'xiu_task_elder',
    'moments', 'strength_records', 'body_records', 'activity_records', 'members']) {
    await query('delete from ' + t)
  }
  await query("delete from config where key in ('xiu_rules', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))

  const A = 'tk-a'   // 只做不用锻炼的事
  const B = 'tk-b'   // 什么都没做
  const N = 'tk-n'   // 没体测
  const C = 'tk-coach'
  await member(A, '甲'); await body(A)
  await member(B, '乙'); await body(B)
  await member(N, '丙')
  await member(C, '教练', 'coach'); await body(C)

  console.log('1. 每周一批')
  const w1 = T.weekTasks(WEEK)
  assert.strictEqual(w1.length, 6)
  assert.strictEqual(w1.filter(t => t.cat === '练').length, 3)
  assert.strictEqual(w1.filter(t => t.cat === '心').length, 3)
  assert.deepStrictEqual(T.weekTasks(WEEK), w1, '同一周算出来要一样')
  const weeks = new Set()
  for (let i = 0; i < 8; i++) weeks.add(T.weekTasks(addDays(WEEK, 7 * i)).map(t => t.key + t.target).join(','))
  assert.ok(weeks.size >= 4, '8 周里至少换出 4 种组合：' + weeks.size)
  ok('3 练 + 3 心，同一周固定、隔周轮换')

  await expectReject(async () => tk.xiuTasks({ me: await me(N), data: {} }), '体测', '没体测看不到告示栏')

  console.log('2. 进度和领奖')
  const b0 = await tk.xiuTasks({ me: await me(B), data: {} })
  assert.ok(b0.tasks.every(t => t.progress === 0 && !t.done), '什么都没做，进度全是 0')
  assert.strictEqual(b0.unclaimed, 0)
  assert.strictEqual(b0.canPublish, false)
  await expectReject(async () => tk.xiuTaskClaim({ me: await me(B), data: { key: b0.tasks[0].key } }), '还差', '没做满不能领')
  await expectReject(async () => tk.xiuTaskClaim({ me: await me(B), data: { key: 'nope' } }), '不在本周', '不在告示栏上的任务不能领')

  // 打卡：今天练一次，「勤修不辍」进度 1
  await checkin(B, TODAY)
  const counts = await T.countsOf(B, WEEK)
  await X.syncMembers([B], NOW)
  const c2 = await T.countsOf(B, WEEK)
  assert.strictEqual(c2.train, 1, '今天打卡算练了 1 天：' + JSON.stringify(c2) + ' 之前 ' + JSON.stringify(counts))
  ok('打卡算进「练满几天」')

  await calmWeek(A)
  const a1 = await tk.xiuTasks({ me: await me(A), data: {} })
  const calmTasks = a1.tasks.filter(t => t.cat === '心')
  assert.ok(calmTasks.every(t => t.done), '不用锻炼的三项都做满：' + JSON.stringify(calmTasks.map(t => t.title + t.progress + '/' + t.target)))
  assert.ok(a1.tasks.filter(t => t.cat === '练').every(t => !t.done), '没练过，练功三项都没满')
  assert.strictEqual(a1.unclaimed, 3)
  ok('静修 / 打气 / 奇遇 / 斗法 / 秘境 / 闭关都从记录里数')

  const w0 = await X.walletOf(A)
  const t0 = calmTasks[0]
  const r1 = await tk.xiuTaskClaim({ me: await me(A), data: { key: t0.key } })
  const w1b = await X.walletOf(A)
  assert.strictEqual(w1b.stones - w0.stones, t0.stones)
  assert.strictEqual(w1b.herbs - w0.herbs, t0.herbs)
  assert.strictEqual(r1.got.stones, t0.stones)
  assert.ok(r1.tasks.find(t => t.key === t0.key).claimed)
  assert.strictEqual(r1.unclaimed, 2)
  await expectReject(async () => tk.xiuTaskClaim({ me: await me(A), data: { key: t0.key } }), '领过', '同一项不能领两次')
  for (const t of calmTasks.slice(1)) await tk.xiuTaskClaim({ me: await me(A), data: { key: t.key } })
  assert.strictEqual(await xpOf(A), 0, '宗门任务不给修为')
  ok('做满领灵石灵草，只领一次，不给修为')

  console.log('3. 宗门宝箱')
  const a2 = await tk.xiuTasks({ me: await me(A), data: {} })
  assert.strictEqual(a2.chest.need, T.CHEST_NEED)
  assert.strictEqual(a2.chest.done, 3)
  assert.ok(!a2.chest.ready)
  await expectReject(async () => tk.xiuTaskClaim({ me: await me(A), data: { key: 'chest' } }), '再完成 1 项', '只做了 3 项，宝箱还不能领')

  // 养伤：3 项就够
  await query("insert into xiu_state (openid, injured_since) values ($1, $2) on conflict (openid) do update set injured_since = $2", [A, TODAY])
  const a3 = await tk.xiuTasks({ me: await me(A), data: {} })
  assert.ok(a3.resting && a3.chest.need === T.CHEST_NEED_REST && a3.chest.ready, '养伤期间 3 项就能领宝箱')
  const items0 = (await query('select count(*)::int as n from xiu_items where openid = $1', [A])).rows[0].n
  const rc = await tk.xiuTaskClaim({ me: await me(A), data: { key: 'chest' } })
  const items1 = (await query('select count(*)::int as n from xiu_items where openid = $1', [A])).rows[0].n
  assert.strictEqual(items1 - items0, 1, '宝箱给一件法宝')
  assert.ok(rc.got.item && rc.got.item.name)
  assert.ok(rc.chest.claimed)
  await expectReject(async () => tk.xiuTaskClaim({ me: await me(A), data: { key: 'chest' } }), '领过', '宝箱一周一次')
  ok('宝箱：平时 4 项、养伤 3 项，给法宝，一周一次')

  console.log('4. 长老亲发')
  await expectReject(async () => tk.xiuTaskElder({ me: await me(B), data: { kind: 'calm', target: 2 } }), '教练', '会员不能发长老任务')
  await expectReject(async () => tk.xiuTaskElder({ me: await me(C), data: { kind: 'fly', target: 2 } }), '没有这种', '任务种类要对')
  await expectReject(async () => tk.xiuTaskElder({ me: await me(C), data: { kind: 'calm', target: 9 } }), '1~7', '目标要在范围内')
  const coachView = await tk.xiuTasks({ me: await me(C), data: {} })
  assert.ok(coachView.canPublish && coachView.kinds.length >= 8)
  const el = await tk.xiuTaskElder({ me: await me(C), data: { kind: 'calm', target: 2, note: '冬至前收收心' } })
  assert.strictEqual(el.elder.by, '教练')
  const base = T.KINDS.calm
  assert.strictEqual(el.elder.stones, base.stones(2) * 2, '长老任务奖励翻倍')
  // 乙：没体测以外的都没做；甲：静修做满，长老任务直接满
  const a4 = await tk.xiuTasks({ me: await me(A), data: {} })
  const elderA = a4.tasks.find(t => t.key === 'elder')
  assert.ok(elderA && elderA.elder && elderA.done && elderA.note === '冬至前收收心')
  assert.strictEqual(a4.tasks.length, 7)
  const b4 = await tk.xiuTasks({ me: await me(B), data: {} })
  assert.ok(!b4.tasks.find(t => t.key === 'elder').done)
  await tk.xiuTaskClaim({ me: await me(A), data: { key: 'elder' } })
  // 不养伤时：3 心 + 长老 = 4 项，也够宝箱（甲已领过，换个人看 ready）
  await query("update xiu_state set injured_since = '' where openid = $1", [A])
  const a5 = await tk.xiuTasks({ me: await me(A), data: {} })
  assert.strictEqual(a5.chest.need, T.CHEST_NEED)
  assert.strictEqual(a5.chest.done, 4, '长老任务算进宝箱的项数')
  await tk.xiuTaskElder({ me: await me(C), data: { clear: true } })
  assert.ok(!(await tk.xiuTasks({ me: await me(A), data: {} })).tasks.find(t => t.key === 'elder'))
  ok('长老亲发：只有教练、全宗可见、奖励翻倍、算进宝箱、可撤')

  console.log('\n全部 ' + passed + ' 项断言通过')
}

main().then(() => pool.end()).catch(e => { console.error(e); pool.end(); process.exit(1) })
