// 段位切点测试：默认值、保存、校验、缓存失效、坏数据兜底、恢复默认
// 用法：DATABASE_URL=... node test/rank.js
// 生产库保护：测试会清表，绝不能在 gym 上跑
require('./_guard')
const assert = require('assert')
const { query, pool, ensureSchema } = require('../lib/db')
const rank = require('../lib/rank')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

const ADMIN = { openid: 'test-admin', role: 'admin', nickName: '测试管理员' }
const MEMBER = { openid: 'test-member', role: 'member', nickName: '普通会员' }

async function expectThrow(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

const CUSTOM = [0, 25, 40, 52, 62, 72, 77, 82, 87, 92]

async function main() {
  await ensureSchema()
  await query("delete from config where key = 'rank_steps'")
  rank.clearCache()

  // ---------- 1. 默认 ----------
  const d = await rank.describeSteps()
  assert.strictEqual(d.isDefault, true, '未配置时应标记为默认')
  assert.deepStrictEqual(d.mins, rank.DEFAULT_MINS)
  assert.strictEqual(d.steps.length, 10)
  assert.strictEqual(d.steps[0].max, 19, '首段上限由下一段推出')
  assert.strictEqual(d.steps[9].max, 100, '末段封顶 100')
  ok('未配置时默认切点，区间由相邻 min 推出')

  const action1 = await rank.rankSteps()
  assert.deepStrictEqual(action1.mins, rank.DEFAULT_MINS)
  assert.strictEqual(action1.steps[9].title, '满分试炼', 'action 返回带称号的段位表')
  ok('rankSteps action 免权限返回切点与称号')

  // ---------- 2. 保存 ----------
  const saved = await rank.saveSteps({ me: ADMIN, data: { mins: CUSTOM } })
  assert.deepStrictEqual(saved.mins, CUSTOM)
  assert.strictEqual(saved.isDefault, false)
  assert.strictEqual(saved.updatedBy, '测试管理员')
  assert.ok(saved.updatedAt > 0)

  const row = (await query("select value from config where key = 'rank_steps'")).rows[0].value
  assert.deepStrictEqual(row.mins, CUSTOM, '切点应写入 config 表')
  ok('保存切点落库并记录操作人/时间')

  // 缓存必须失效：保存后同一进程立即读到新值
  const afterSave = await rank.rankSteps()
  assert.deepStrictEqual(afterSave.mins, CUSTOM)
  assert.strictEqual(afterSave.steps[1].min, 25)
  assert.strictEqual(afterSave.steps[0].max, 24, 'LV1 上限跟着变')
  ok('保存后缓存立即失效，读到新切点')

  // ---------- 3. 校验 ----------
  const invalid = [
    [[0, 25, 40], '必须是 10 段'],
    [[5, 25, 40, 52, 62, 72, 77, 82, 87, 92], '第 1 段必须从 0 分起'],
    [[0, 25, 25, 52, 62, 72, 77, 82, 87, 92], '必须大于'],
    [[0, 30, 25, 52, 62, 72, 77, 82, 87, 92], '必须大于'],
    [[0, 25.5, 40, 52, 62, 72, 77, 82, 87, 92], '必须是整数'],
    [[0, -1, 40, 52, 62, 72, 77, 82, 87, 92], '0–100'],
    [[0, 25, 40, 52, 62, 72, 77, 82, 87, 101], '0–100'],
    [null, '格式不对']
  ]
  for (const [mins, text] of invalid) {
    await expectThrow(() => rank.saveSteps({ me: ADMIN, data: { mins } }), text, '拒绝非法切点：' + text)
  }

  const stillRow = (await query("select value from config where key = 'rank_steps'")).rows[0].value
  assert.deepStrictEqual(stillRow.mins, CUSTOM, '非法切点不能写进库')
  ok('非法切点被拒不落库，原值不受影响')

  // ---------- 4. 权限 ----------
  await expectThrow(() => rank.saveSteps({ me: MEMBER, data: { mins: CUSTOM } }), '没有权限', '非管理员不能改切点')
  await expectThrow(() => rank.resetSteps({ me: MEMBER }), '没有权限', '非管理员不能恢复默认')

  // ---------- 5. 库里存坏了要能兜底 ----------
  await query(
    `insert into config (key, value) values ('rank_steps', $1)
     on conflict (key) do update set value = excluded.value`,
    [JSON.stringify({ mins: [0, 50, 20, 60, 60, 70, 75, 80, 85, 90] })]
  )
  rank.clearCache()
  const fallback = await rank.rankSteps()
  assert.deepStrictEqual(fallback.mins, rank.DEFAULT_MINS, '坏数据应退回默认，而不是抛错或返回乱序区间')
  ok('库里存了乱序切点时退回默认值（不白屏、不抛错）')

  // ---------- 6. 恢复默认 ----------
  const reset = await rank.resetSteps({ me: ADMIN })
  assert.strictEqual(reset.isDefault, true)
  assert.deepStrictEqual(reset.mins, rank.DEFAULT_MINS)
  assert.ok(String(reset.updatedBy).includes('恢复默认'))
  ok('恢复默认写回默认切点')

  console.log('\n段位切点测试全部通过：' + passed + ' 项')
}

main()
  .then(() => pool.end())
  .catch(e => {
    console.error('\n失败：' + e.message)
    pool.end()
    process.exit(1)
  })
