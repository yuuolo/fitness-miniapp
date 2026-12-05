// 周赛（异步步赛）测试：期号/种子稳定性、成绩校验、只保留最佳、排行榜与名次
// 用法：DATABASE_URL=postgres://... node test/race.js
require('./_guard')
const assert = require('assert')
const { query, pool, ensureSchema } = require('../lib/db')
const race = require('../lib/race')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

async function expectReject(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

let RUNSEQ = 0
const rid = () => 'rtest' + (++RUNSEQ) + Date.now().toString(36)
const A = { _id: 'race-test-a', role: 'member' }
const B = { _id: 'race-test-b', role: 'member' }
const C = { _id: 'race-test-c', role: 'member' }

async function main() {
  await ensureSchema()
  await query("delete from members where openid in ('race-test-a','race-test-b','race-test-c')")
  await query("delete from race_results where openid in ('race-test-a','race-test-b','race-test-c')")
  // members 联表需要行（排行榜 join members）
  for (const [id, nick, phone] of [['race-test-a', '铁牛A', '13800000001'], ['race-test-b', '', '13800000002'], ['race-test-c', '菜鸟C', '13800000003']]) {
    await query(
      'insert into members (openid, nick_name, phone, created_at) values ($1,$2,$3,$4)',
      [id, nick, phone, Date.now()]
    )
  }

  // ---------- 1. 期号与种子 ----------
  const w1 = race.weekOf()
  assert.ok(Number.isInteger(w1) && w1 > 0, '当前期号应为正整数')
  assert.strictEqual(race.weekOf(), w1, '同周内期号稳定')
  const s1 = race.seedOfWeek(w1)
  assert.ok(Number.isInteger(s1) && s1 >= 0 && s1 <= 0xffffffff, '种子应为 uint32')
  assert.strictEqual(race.seedOfWeek(w1), s1, '同周种子稳定')
  assert.notStrictEqual(race.seedOfWeek(w1 + 1), s1, '换周种子变化')
  ok('期号与种子的稳定性 / uint32 边界')

  // ---------- 2. raceInfo：无成绩时为空榜 ----------
  const info0 = await race.raceInfo({ me: A, data: {} })
  assert.strictEqual(info0.week, w1)
  assert.strictEqual(info0.seed, s1)
  assert.strictEqual(info0.myBest, null)
  assert.deepStrictEqual(info0.top, [])
  ok('raceInfo 空榜：期号 / 种子 / myBest=null')

  // ---------- 3. raceSubmit 校验 ----------
  const now = Date.now()
  const week = race.weekOf(now)
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week: week - 1, floor: 3, kills: 10, durationMs: 60000, runId: rid() } }),
    '当期', '过期期号被拒绝')
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 0, kills: 0, durationMs: 9000, runId: rid() } }),
    '层数', 'floor=0 被拒绝')
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 2, kills: 9999, durationMs: 60000, runId: rid() } }),
    '击杀', '击杀超上限被拒绝')
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 2, kills: 3, durationMs: 5000, runId: rid() } }),
    '用时', '用时低于每层下限被拒绝')
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 2, kills: 3, durationMs: 5 * 3600 * 1000, runId: rid() } }),
    '用时', '用时超 4h 被拒绝')
  await expectReject(() => race.raceSubmit({ me: null, data: {} }), null, '未登录被拒绝')

  // ---------- 4. 正常上交 + 只保留最佳 ----------
  let r = await race.raceSubmit({ me: A, data: { week, floor: 3, kills: 20, durationMs: 120000, runId: rid() } })
  assert.strictEqual(r.improved, true)
  assert.strictEqual(r.best.floor, 3)
  assert.strictEqual(r.myRank, 1)
  ok('首次上交：improved=true，rank=1')

  // 更差成绩不覆盖
  r = await race.raceSubmit({ me: A, data: { week, floor: 1, kills: 2, durationMs: 30000, runId: rid() } })
  assert.strictEqual(r.improved, false)
  assert.strictEqual(r.best.floor, 3)
  ok('更差成绩不覆盖最佳')
  // 同 score 用时更短才覆盖（floor3+kills20 → score 31000；floor3+kills20 用时更短）
  r = await race.raceSubmit({ me: A, data: { week, floor: 3, kills: 20, durationMs: 100000, runId: rid() } })
  assert.strictEqual(r.improved, true)
  assert.strictEqual(r.best.durationMs, 100000)
  ok('同分更快用时覆盖')
  // 更好成绩覆盖
  r = await race.raceSubmit({ me: A, data: { week, floor: 5, kills: 30, durationMs: 200000, runId: rid() } })
  assert.strictEqual(r.improved, true)
  assert.strictEqual(r.best.floor, 5)
  ok('更好成绩覆盖')

  // ---------- 5. 排序与名次：层数 > 击杀 > 用时 ----------
  await race.raceSubmit({ me: B, data: { week, floor: 5, kills: 30, durationMs: 90000, runId: rid() } })   // 同层同杀更快 → 第一
  await race.raceSubmit({ me: C, data: { week, floor: 5, kills: 10, durationMs: 60000, runId: rid() } })   // 同层少杀 → 第三
  const info = await race.raceInfo({ me: C, data: {} })
  assert.strictEqual(info.top.length, 3)
  assert.strictEqual(info.top[0].floor, 5)
  const bRow = info.top.find(x => x.name === '会员0002')
  const aRow = info.top.find(x => x.name === '铁牛A')
  const cRow = info.top.find(x => x.name === '菜鸟C')
  assert.ok(bRow && aRow && cRow, '三行都在榜上')
  assert.ok(bRow.rank < aRow.rank && aRow.rank < cRow.rank, '排序：同层时 击杀多>击杀少，击杀同时 用时短>用时长')
  assert.strictEqual(info.top[0].durationMs != null, true)
  assert.strictEqual(info.myBest.myRank, cRow.rank, 'myRank 与榜上名次一致')
  ok('排行榜三元组排序 + myRank 一致')

  // 昵称优先，无昵称 → 会员+手机尾号
  assert.strictEqual(aRow.name, '铁牛A')
  assert.strictEqual(bRow.name, '会员0002')
  ok('昵称回退语义')

  // ---------- 6. score 展示值 ----------
  assert.strictEqual(race.scoreOf(5, 30), 5 * 10000 + 30 * 50)
  ok('score 计算公式')

// ---------- 6. M-R2 一局一票 ----------
  const dup = rid()
  await race.raceSubmit({ me: A, data: { week, floor: 6, kills: 10, durationMs: 60000, runId: dup } })
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 6, kills: 10, durationMs: 60000, runId: dup } }),
    '已上交', '同一 runId 重放被拒绝')
  // 缺失/伪造 runId
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 6, kills: 10, durationMs: 60000, runId: '' } }),
    '局标识', '缺失 runId 被拒绝')
  await expectReject(
    () => race.raceSubmit({ me: A, data: { week, floor: 6, kills: 10, durationMs: 60000, runId: 'bad id!!' } }),
    '局标识', '非法 runId 被拒绝')
  ok('一局一票：重放 / 缺失 / 伪造 runId 全部拒绝')

  // 上交次数上限（对独立会员 D 灌满 50 局）
  await query("delete from members where openid = 'race-test-d'")
  await query("delete from race_runs where openid = 'race-test-d'")
  await query("delete from race_results where openid = 'race-test-d'")
  await query("insert into members (openid, nick_name, phone, created_at) values ('race-test-d','上限D','13800000004',$1)", [Date.now()])
  for (let i = 0; i < 50; i++) {
    await race.raceSubmit({ me: { _id: 'race-test-d', role: 'member' }, data: { week, floor: 1, kills: 0, durationMs: 8000, runId: 'rtest-cap-' + i + '-' + now } })
  }
  await expectReject(
    () => race.raceSubmit({ me: { _id: 'race-test-d', role: 'member' }, data: { week, floor: 1, kills: 0, durationMs: 8000, runId: 'rtest-cap-over' } }),
    '上限', '每周上交次数上限生效')
  ok('每周 50 局上交上限')

  console.log('\n全部 ' + passed + ' 项通过')

  await pool.end()
}

main().catch(e => { console.error(e); process.exit(1) })
