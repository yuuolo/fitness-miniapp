// 炼体者《成就与排行榜》测试
// 覆盖：首局解锁、一局一票去重、累计累加、隐藏成就、身体类成就（只读）、成就墙分组、多榜排序、权限
// 用法：DATABASE_URL=postgres://... node test/achievement.js
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError } = require('../lib/common')
const ach = require('../lib/achievement')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

async function expectReject (fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  assert.ok(err instanceof BizError, name + ' 应抛业务错误')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

const OPENID = 'ach-test-openid'
const NOW = Date.now()

// 80kg / 体脂 16 / 卧推 100 + 深蹲 130 + 硬拉 160 = 390（4.875 倍体重）→ 必过 sbd_3x 与 body_60
async function seed () {
  for (const t of ['member_achievements', 'game_stats', 'game_runs']) {
    await query('delete from ' + t + ' where openid = $1', [OPENID])
  }
  await query('delete from body_records where openid = $1', [OPENID])
  await query('delete from strength_records where openid = $1', [OPENID])
  await query('delete from members where openid = $1', [OPENID])
  await query(
    `insert into members (openid, nick_name, phone, gender, height, latest_body, best_lift, sbd_total, created_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9)`,
    [OPENID, '成就测试铁牛', '13900000001', 'male', 180,
      JSON.stringify({ weight: 80, height: 180, bodyFat: 16, bmi: 24.7, date: '2026-11-25', created_at: NOW }),
      JSON.stringify({
        bench: { oneRM: 100, weight: 100, reps: 1, date: '2026-11-20' },
        squat: { oneRM: 130, weight: 130, reps: 1, date: '2026-11-20' },
        deadlift: { oneRM: 160, weight: 160, reps: 1, date: '2026-11-20' }
      }), 390, NOW]
  )
  return getMember(OPENID)
}

const ids = r => (r.newUnlocked || []).map(x => x.id)

async function main () {
  await ensureSchema()
  const me = await seed()

  // ---------- 1. 首局上报 ----------
  const r1 = await ach.achReport({
    me,
    data: { runId: 'ach-run-1', floor: 6, kills: 120, boss: 1, gearCount: 12, power: 1500, coop: 1 }
  })
  assert.strictEqual(r1.ok, true)
  assert.strictEqual(r1.duplicate, false)
  const u1 = ids(r1)
  assert.ok(u1.includes('floor_5'), '首局第 6 层应解锁五层新兵')
  assert.ok(u1.includes('kill_100'), '累计 120 杀应解锁百人斩')
  assert.ok(u1.includes('boss_1'), '击杀 1 首领应解锁初次屠魔')
  assert.ok(u1.includes('gear_12'), '穿满 5 个部位应解锁全副武装（上报 12 件同样满足）')
  assert.ok(u1.includes('power_1000'), '战力 1500 应解锁战力破千')
  assert.ok(!u1.includes('floor_10'), '第 6 层不该解锁十层老兵')
  assert.strictEqual(r1.stats.best_floor, 6)
  assert.strictEqual(r1.stats.total_kills, 120)
  ok('首局上报 → 按实际数据批量解锁（' + u1.length + ' 项）')

  // 身体类成就靠 members 只读数据，不靠上报
  assert.ok(u1.includes('sbd_3x'), 'SBD 4.875 倍体重应解锁三倍体重俱乐部')
  assert.ok(u1.includes('body_60'), '体测分应解锁体测及格')
  ok('身体类成就读体测/力量三曲线（sbd_3x、body_60 自动达成）')

  assert.ok(r1.points > 0)
  ok('成就点累计（' + r1.points + ' 点）')

  // ---------- 2. 一局一票：重复上报不累加 ----------
  const r2 = await ach.achReport({
    me,
    data: { runId: 'ach-run-1', floor: 6, kills: 120, boss: 1, gearCount: 12, power: 1500, coop: 1 }
  })
  assert.strictEqual(r2.duplicate, true, '同 runId 应判定为重复')
  assert.strictEqual(r2.newUnlocked.length, 0, '重复上报不该再解锁')
  assert.strictEqual(r2.stats.total_kills, 120, '重复上报不该累加击杀')
  assert.strictEqual(r2.stats.runs, 1, '重复上报不该增加局数')
  ok('一局一票：同 runId 重复上报去重，统计不变')

  // ---------- 3. 第二局累加 + 解锁升级档 ----------
  const r3 = await ach.achReport({
    me,
    data: { runId: 'ach-run-2', floor: 12, kills: 900, boss: 2, gearCount: 3, power: 500, coop: 3 }
  })
  const u3 = ids(r3)
  assert.ok(u3.includes('floor_10'), '第 12 层应解锁十层老兵')
  assert.ok(u3.includes('kill_1000'), '累计 1020 杀应解锁千人斩')
  assert.ok(u3.includes('coop_1'), '首次合作局应解锁并肩作战')
  assert.ok(!u3.includes('coop_6'), '3 人局不该解锁六人满编')
  assert.strictEqual(r3.stats.best_floor, 12)
  assert.strictEqual(r3.stats.total_kills, 1020)
  assert.strictEqual(r3.stats.coop_runs, 1)
  assert.strictEqual(r3.stats.coop_max, 3)
  assert.strictEqual(r3.stats.max_gear, 12, '装备件数取历史最大（12）')
  assert.strictEqual(r3.stats.best_power, 1500, '战力取历史最高（1500）')
  ok('跨局累加正确（击杀/局数/合作/历史峰值）')

  // ---------- 4. 隐藏成就 ----------
  const r4 = await ach.achReport({
    me,
    data: { runId: 'ach-run-3', floor: 10, kills: 10, boss: 0, gearCount: 0, power: 0, coop: 1, bigbag: true }
  })
  const u4 = ids(r4)
  assert.ok(u4.includes('bigbag'), '携带 4 大背包应解锁负重行者')
  assert.ok(u4.includes('naked'), '0 装备闯到第 10 层应解锁赤手空拳')
  ok('隐藏成就按事件条件解锁（负重行者 / 赤手空拳）')

  // ---------- 5. 成就墙 ----------
  const board = await ach.achBoard({ me })
  assert.ok(board.groups.length >= 5, '成就墙应分组返回')
  assert.strictEqual(board.total, ach.ACH_DEFS.length)
  assert.ok(board.unlockedCount > 0)
  assert.ok(board.points > 0)
  const allItems = board.groups.reduce((a, g) => a.concat(g.items), [])
  assert.ok(allItems.every(x => x.pct >= 0 && x.pct <= 100), '进度百分比应在 0~100')
  assert.ok(allItems.every(x => x.progress <= x.goal), '进度不得超过目标')
  ok('成就墙分组与进度范围正确（' + board.groups.length + ' 组 / ' + board.unlockedCount + ' 项已解锁）')

  // 隐藏成就未解锁 → 名字打码
  const masked = allItems.filter(x => x.hidden && !x.done)
  if (masked.length) {
    assert.ok(masked.every(x => x.name === '？？？' && x.icon === '❔'), '未解锁隐藏成就应打码')
    ok('未解锁的隐藏成就名字打码（' + masked.length + ' 项）')
  } else {
    ok('隐藏成就已全部解锁（本轮无打码项）')
  }

  // ---------- 6. 排行榜 ----------
  assert.strictEqual(board.boards.length, ach.BOARDS.length, '排行榜维度数量应一致')
  const floorBoard = board.boards.find(b => b.key === 'floor')
  assert.strictEqual(floorBoard.myValue, 12, '最高层榜我的值应为 12')
  assert.strictEqual(floorBoard.myRank, 1, '单人环境下我应为第 1')
  const killsBoard = board.boards.find(b => b.key === 'kills')
  assert.strictEqual(killsBoard.myValue, 1030, '总击杀榜应为 120+900+10')
  const achBoardItem = board.boards.find(b => b.key === 'ach')
  assert.strictEqual(achBoardItem.myValue, board.points, '成就点榜与成就点一致')
  for (const b of board.boards) {
    const vals = b.rows.map(r => r.value)
    const sorted = vals.slice().sort((x, y) => y - x)
    assert.deepStrictEqual(vals, sorted, b.name + ' 榜应按值降序')
  }
  ok('六个维度排行榜数值/名次/降序正确')

  // ---------- 7. 进度不回退 ----------
  const r5 = await ach.achReport({
    me,
    data: { runId: 'ach-run-4', floor: 3, kills: 1, boss: 0, gearCount: 1, power: 10, coop: 1 }
  })
  assert.strictEqual(r5.stats.best_floor, 12, '低层局不该拉低最高层')
  assert.strictEqual(r5.stats.best_power, 1500, '低战力局不该拉低最高战力')
  assert.strictEqual(r5.stats.max_gear, 12, '少装备局不该拉低历史峰值')
  ok('历史峰值只升不降')

  // ---------- 8. 缺 runId 兜底去重 ----------
  const a1 = await ach.achReport({ me, data: { floor: 5, kills: 5 } })
  const a2 = await ach.achReport({ me, data: { floor: 5, kills: 5 } })
  assert.strictEqual(a2.duplicate, true, '同分钟同数据缺省 runId 应兜底去重')
  ok('未传 runId 时按「人+层+杀+分钟」兜底去重')

  // ---------- 9. 权限 ----------
  await expectReject(() => ach.achReport({ me: null, data: {} }), '请先登录', '未登录不能上报成绩')
  await expectReject(() => ach.achBoard({ me: null }), '请先登录', '未登录不能看成就墙')
  ok('权限拦截生效')

  // ---------- 10. 越界数值被 clamp ----------
  const r6 = await ach.achReport({
    me,
    data: { runId: 'ach-run-clamp', floor: 9999, kills: 999999, boss: 9999, gearCount: 99, power: 99999999, coop: 99 }
  })
  assert.ok(r6.stats.best_floor <= 200, '层数应被夹到 200 以内')
  ok('异常数值被服务端夹紧（防篡改）')

  console.log('\n--- ' + passed + ' 项全部通过 ---')
  process.stdout.write('', () => { pool.end().then(() => process.exit(0)) })
}

main().catch(e => {
  console.error('\nFAILED:', e && e.message)
  console.error(e && e.stack)
  process.stdout.write('', () => { pool.end().then(() => process.exit(1)) })
})
