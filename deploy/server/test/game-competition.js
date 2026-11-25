// 炼体者闯关赛：基线快照 / 自动登记 / 并列规则 / 防作弊 / 手工录入拦截
// 用法：DATABASE_URL=postgres://.../gym_gc node test/game-competition.js
// 生产库保护：测试会清表，绝不能在 gym 上跑
require('./_guard')
const assert = require('assert')
const { query, pool, ensureSchema } = require('../lib/db')
const { memberRow, HOUR } = require('../lib/common')
const liftItems = require('../lib/lift-items')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

async function expectFail(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

async function main() {
  await ensureSchema()
  await query('truncate competition_entries, competitions, game_saves, strength_records, body_records, members cascade')
  await liftItems.ensureSeed()

  const ids = ['gc-coach', 'gc-a', 'gc-b', 'gc-c', 'gc-d']
  for (const id of ids) {
    await query('insert into members (openid, nick_name, phone, role, created_at) values ($1,$2,$3,$4,$5)',
      [id, id.replace('gc-', '会员'), '1380000' + Math.floor(Math.random() * 9000 + 1000), 'member', Date.now()])
  }
  await query("update members set role = 'coach' where openid = 'gc-coach'")
  const load = async id => memberRow((await query('select * from members where openid = $1', [id])).rows[0])
  const coach = await load('gc-coach')

  // 预置存档：a 竞赛前已经打到 10 层，b 没玩过
  await query(`insert into game_saves (openid, data, version, updated_at) values ($1, $2::jsonb, 1, $3)`,
    ['gc-a', JSON.stringify({ bestFloor: 10, kills: 40 }), Date.now()])
  await query(`insert into game_saves (openid, data, version, updated_at) values ($1, $2::jsonb, 1, $3)`,
    ['gc-c', JSON.stringify({ bestFloor: 0 }), Date.now()])

  const comp = require('../lib/competition')
  const game = require('../lib/game')

  const now = Date.now()
  const startAt = now - 2 * HOUR
  const endAt = now + 6 * HOUR

  // ---------- 1. 建赛 ----------
  const c = await comp.saveCompetition({
    me: coach,
    data: {
      title: '炼体者首赛季', desc: '打到哪算哪', prize: '冠军：月卡一张',
      rules: '竞赛期内新推进的层数', liftKey: 'game', startAt, endAt
    }
  })
  assert.strictEqual(c.kind, 'game')
  assert.strictEqual(c.liftKey, 'game')
  assert.strictEqual(c.liftName, '炼体者闯关')
  assert.strictEqual(c.unit, '层')
  assert.strictEqual(c.status, 'active')
  ok('教练可以发起炼体者闯关赛（项目/单位自动填好）')

  const snapRow = (await query('select base_snapshot from competitions where id = $1', [c._id])).rows[0]
  assert.strictEqual(Number(snapRow.base_snapshot['gc-a']), 10, '建赛时 a 已有 10 层，应进基线')
  assert.strictEqual(snapRow.base_snapshot['gc-b'], undefined, '没玩过的会员不进基线')
  ok('建赛时给有存档的会员拍 bestFloor 基线（没玩过的不写）')

  // ---------- 2. 自动登记：只算新增层数 ----------
  let r = await comp.recordGameProgress('gc-a', { bestFloor: 10, kills: 40 }, now)
  assert.strictEqual(r.recorded, 0, '没有新层数不该产生成绩')
  ok('没推进层数不产生成绩（基线扣干净）')

  r = await comp.recordGameProgress('gc-a', { bestFloor: 13, kills: 52 }, now)
  assert.strictEqual(r.recorded, 1)
  let row = (await query('select * from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-a'])).rows[0]
  assert.strictEqual(Number(row.value), 3)
  assert.strictEqual(Number(row.extra.floor), 13)
  assert.strictEqual(Number(row.extra.base), 10)
  assert.strictEqual(Number(row.extra.kills), 52)
  assert.strictEqual(row.operator, 'game')
  ok('竞赛期内推进 3 层，自动登记 +3（记录真实层数、基线与击杀）')

  r = await comp.recordGameProgress('gc-a', { bestFloor: 13, kills: 60 }, now + 60e3)
  assert.strictEqual(r.recorded, 0)
  const cnt = (await query('select count(*)::int as n from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-a'])).rows[0].n
  assert.strictEqual(cnt, 1, '同一个人只保留一条')
  ok('重复写同一层不会生成新记录')

  await comp.recordGameProgress('gc-a', { bestFloor: 15, kills: 61 }, now + 120e3)
  row = (await query('select * from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-a'])).rows[0]
  assert.strictEqual(Number(row.value), 5)
  ok('继续推进会更新同一条成绩（取最高）')

  await comp.recordGameProgress('gc-b', { bestFloor: 12, kills: 70 }, now + 120e3)
  row = (await query('select * from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-b'])).rows[0]
  assert.strictEqual(Number(row.value), 12, '没有基线的人按 0 起算')
  ok('没玩过的会员从 0 起算，不因「没提前练」吃亏')

  // ---------- 3. 排名与并列 ----------
  let detail = await comp.competitionDetail({ me: (await load('gc-a')), data: { id: c._id } })
  assert.strictEqual(detail.competition.kind, 'game')
  assert.strictEqual(detail.ranking.length, 2)
  assert.strictEqual(detail.ranking[0].openid, 'gc-b')
  assert.strictEqual(detail.ranking[1].openid, 'gc-a')
  assert.strictEqual(Number(detail.myRank.value), 5)
  ok('层数多的排前面，详情带上我的名次与推进层数')

  // a 追到 12 层（与 b 同层），但击杀更多 → 应排第一
  await comp.recordGameProgress('gc-a', { bestFloor: 22, kills: 200 }, now + 180e3)
  detail = await comp.competitionDetail({ me: (await load('gc-a')), data: { id: c._id } })
  assert.strictEqual(Number(detail.ranking[0].value), 12)
  assert.strictEqual(detail.ranking[0].openid, 'gc-a', '同层数比击杀，击杀多的靠前')
  assert.strictEqual(detail.ranking[1].openid, 'gc-b')
  ok('同层数先比击杀数')

  // ---------- 4. 手工录入被拦 ----------
  await expectFail(
    () => comp.recordCompetitionEntry({
      me: coach, data: { id: c._id, openid: 'gc-c', weight: 100, reps: 5 }
    }),
    '自动登记', '游戏赛不接受教练手工录成绩'
  )

  // ---------- 5. 防作弊 ----------
  r = await comp.recordGameProgress('gc-c', { bestFloor: 9999, kills: 1 }, now)
  assert.strictEqual(r.recorded, 0, '超过层数硬上限直接忽略')
  const cEntry = (await query('select * from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-c'])).rows[0]
  assert.ok(!cEntry, '异常数据不应留下成绩')
  ok('层数超过 500 的改包数据直接丢弃')

  // 竞赛开始 2 小时 → 最多认 240 层 + 3 层容差
  await comp.recordGameProgress('gc-d', { bestFloor: 400, kills: 99999 }, now)
  const dRow = (await query('select * from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-d'])).rows[0]
  const dValue = Number(dRow.value)
  assert.ok(dValue <= 243, '按每层 30 秒截断，实际 ' + dValue)
  assert.ok(dValue >= 240, '正常离线同步不该被误伤，实际 ' + dValue)
  assert.ok(Number(dRow.extra.kills) <= 400 * 30, '击杀数也要收敛')
  assert.strictEqual(Number(dRow.extra.floor), 400, '真实层数照记，便于人工复核')
  ok('超速上报按「每层 30 秒」截断，击杀数一并收敛')

  // ---------- 6. 竞赛结束后不再登记 ----------
  await query('update competitions set end_at = $2 where id = $1', [c._id, now - 1000])
  r = await comp.recordGameProgress('gc-b', { bestFloor: 30, kills: 100 }, now)
  assert.strictEqual(r.recorded, 0)
  ok('竞赛结束后存档不再登记')

  // ---------- 7. 编辑：举铁赛改成游戏赛会重新拍基线 ----------
  // 真实链路里 bestFloor 来自存档；前面直接调 recordGameProgress 没写库，这里补上
  await query('update game_saves set data = $2::jsonb where openid = $1',
    ['gc-a', JSON.stringify({ bestFloor: 22, kills: 200 })])
  const liftComp = await comp.saveCompetition({
    me: coach,
    data: { title: '卧推赛', liftKey: 'bench', startAt: now - HOUR, endAt: now + 2 * HOUR }
  })
  assert.strictEqual(liftComp.kind, 'lift')
  const converted = await comp.saveCompetition({
    me: coach,
    data: {
      _id: liftComp._id, title: '卧推赛改闯关', liftKey: 'game',
      startAt: now - HOUR, endAt: now + 2 * HOUR
    }
  })
  assert.strictEqual(converted.kind, 'game')
  const convSnap = (await query('select base_snapshot from competitions where id = $1', [liftComp._id])).rows[0]
  assert.strictEqual(Number(convSnap.base_snapshot['gc-a']), 22, '改类型时按当前 bestFloor 重新拍基线')
  ok('举铁赛改成游戏赛时重新拍基线，不把历史层数算成竞赛成绩')

  // ---------- 8. 游戏存档写入会触发登记 ----------
  await query('update competitions set end_at = $2 where id = $1', [c._id, now + 6 * HOUR])
  const save = (await query('select version from game_saves where openid = $1', ['gc-b'])).rows[0]
  const put = await game.gameSavePut({
    me: await load('gc-b'),
    data: { version: Number(save && save.version) || 0, save: { bestFloor: 40, kills: 120 } }
  })
  assert.strictEqual(put.saved, true)
  const bRow = (await query('select * from competition_entries where competition_id = $1 and openid = $2', [c._id, 'gc-b'])).rows[0]
  assert.ok(bRow, '存档写入后应自动产生/更新成绩')
  assert.strictEqual(Number(bRow.extra.floor), 40)
  ok('gameSavePut 写存档后自动把进度登记进进行中的游戏赛')

  console.log('\n全部 ' + passed + ' 项断言通过')
}

main()
  .then(() => pool.end())
  .catch(err => {
    console.error('\n炼体者闯关赛测试失败：', err)
    pool.end().finally(() => process.exit(1))
  })
