// 功能开关测试：默认全开、保存、隐藏后接口被拦、描述接口
// 用法：DATABASE_URL=... node test/features.js
// 生产库保护：测试会清表，绝不能在 gym 上跑
require('./_guard')
const assert = require('assert')
const { query, pool, ensureSchema } = require('../lib/db')
const features = require('../lib/features')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

async function expectThrow(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

async function main() {
  await ensureSchema()
  await query("delete from config where key = 'features'")
  await features.set({}, 'test') // 清掉内存缓存

  // ---------- 1. 默认 ----------
  const initial = await features.get()
  assert.deepStrictEqual(
    Object.keys(initial).filter(k => features.KEYS.includes(k)).sort(),
    features.KEYS.slice().sort()
  )
  for (const key of features.KEYS) assert.strictEqual(initial[key], true, key + ' 默认应为 true')
  ok('未配置时全部功能默认开启（' + features.KEYS.length + ' 个）')

  // ---------- 2. 关闭一个 ----------
  const afterOff = await features.set({ moments: false }, 'test')
  assert.strictEqual(afterOff.moments, false)
  assert.strictEqual(afterOff.fitness, true, '其他开关不受影响')
  ok('关闭「健身友圈」后其他开关保持不变')

  await expectThrow(() => features.assertEnabled('moments'), '训练记录', '关闭后 assertEnabled 抛出带功能名的业务错误')
  await features.assertEnabled('fitness')
  ok('未关闭的功能 assertEnabled 正常通过')

  // ---------- 2b. 会员挑战与排行榜互不牵连 ----------
  await features.set({ challenge: false, rank: true }, 'test')
  await features.assertEnabled('rank')
  await expectThrow(() => features.assertEnabled('challenge'), '会员挑战',
    '关掉会员挑战不影响排行榜')
  await features.set({ challenge: true, rank: false }, 'test')
  await features.assertEnabled('challenge')
  await expectThrow(() => features.assertEnabled('rank'), '力量排行榜',
    '关掉排行榜不影响会员挑战')
  await features.set({ challenge: true, rank: true }, 'test')
  ok('会员挑战与力量排行榜是两个独立开关')

  // ---------- 2c. 微信提醒：总闸 + 业务侧组合 ----------
  const notifyGate = { all: ['notify'], any: ['rank', 'challenge'] }
  await features.set({ notify: false, rank: true, challenge: true }, 'test')
  await expectThrow(() => features.assertEnabled(notifyGate), '微信提醒',
    '关掉「微信提醒」后订阅接口一律被拦')
  await features.assertEnabled('rank')
  await features.assertEnabled('challenge')
  assert.strictEqual(await features.isOn('notify'), false, 'isOn 应返回关闭')
  ok('微信提醒关闭不影响排行榜/挑战本身')

  await features.set({ notify: true, rank: false, challenge: false }, 'test')
  await expectThrow(() => features.assertEnabled(notifyGate), '相关功能',
    '业务侧全关时订阅接口也被拦')
  await features.set({ notify: true, rank: true, challenge: false }, 'test')
  await features.assertEnabled(notifyGate)
  await features.set({ notify: true, rank: false, challenge: true }, 'test')
  await features.assertEnabled(notifyGate)
  assert.strictEqual(await features.isOn('notify'), true, 'isOn 应返回开启')
  ok('微信提醒开启时，竞赛或挑战任一开着即可用')
  await features.set({ notify: true, rank: true, challenge: true }, 'test')

  // ---------- 3. 落库 + 缓存失效 ----------
  const row = (await query("select value from config where key = 'features'")).rows[0].value
  assert.strictEqual(row.moments, false, '关闭状态应写入 config 表')
  assert.ok(row.updatedAt > 0)
  assert.strictEqual(row.updatedBy, 'test')
  ok('开关状态落库并记录操作人与时间')

  // ---------- 4. 描述接口 ----------
  const desc = await features.describe()
  assert.strictEqual(desc.features.length, features.KEYS.length)
  const cls = desc.features.find(f => f.key === 'moments')
  assert.strictEqual(cls.enabled, false)
  assert.ok(cls.name && cls.desc && cls.covers, '每个开关都应带名称、说明、覆盖范围')
  assert.strictEqual(desc.state.moments, false)
  assert.strictEqual(desc.updatedBy, 'test')
  ok('描述接口返回名称/说明/覆盖范围与当前状态')

  // ---------- 5. 非法输入 ----------
  await expectThrow(() => features.set({ nope: false }, 'test'), '未知的功能开关', '未知 key 被拒绝')
  await expectThrow(() => features.set({ fitness: 'false' }, 'test'), 'true 或 false', '非布尔值被拒绝')
  ok('非法开关输入被拒绝')

  // ---------- 6. 全部关闭再全部打开 ----------
  const allOff = {}
  for (const key of features.KEYS) allOff[key] = false
  await features.set(allOff, 'test')
  const off = await features.get()
  for (const key of features.KEYS) assert.strictEqual(off[key], false)
  ok('可以一次性全部关闭')

  const allOn = {}
  for (const key of features.KEYS) allOn[key] = true
  await features.set(allOn, 'test')
  const on = await features.get()
  for (const key of features.KEYS) assert.strictEqual(on[key], true)
  ok('可以一次性全部打开（恢复原状）')

  // ---------- 7. 脏数据容错 ----------
  await query(
    "insert into config (key, value) values ('features', $1) on conflict (key) do update set value = excluded.value",
    [JSON.stringify({ fitness: 'yes', moments: null, nope: true })]
  )
  await query("delete from config where key = 'features'") // 触发缓存失效
  const dirty = await features.get()
  assert.strictEqual(dirty.fitness, true, '非布尔值应回退为默认 true')
  assert.strictEqual(dirty.moments, true)
  assert.ok(!('nope' in dirty), '未知键不应出现在结果里')
  ok('库里被写入脏数据时回退到安全默认值')

  console.log('\n全部 ' + passed + ' 项断言通过')
}

main()
  .then(() => pool.end())
  .catch(err => {
    console.error('\n功能开关测试失败：', err)
    pool.end().finally(() => process.exit(1))
  })
