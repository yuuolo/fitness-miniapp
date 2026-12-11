// 炼体宗 · 三期功法/丹修/符修 + 一次性修为收益 + 测试账号快照还原 回归测试
// 用法：DATABASE_URL=postgres://.../gym_txiu node test/xiu-phase3.js
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError } = require('../lib/common')
const xiu = require('../lib/xiu')
const sc = require('../lib/xiu-school')
const gf = require('../lib/xiu-gongfa')
const ta = require('../lib/test-accounts')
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
const id = () => crypto.randomBytes(8).toString('hex')
const me = openid => getMember(openid)

async function seedMember(openid, name) {
  await query(
    `insert into members (openid, nick_name, phone, role, gender, avatar, created_at)
     values ($1, $2, $3, 'member', 'male', 'https://example.com/av.png', $4)`,
    [openid, name, '138' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), NOW]
  )
  await query(
    `insert into body_records (id, openid, date, measured_at, weight, height, bmi, gender, skeletal_muscle, body_fat, device_score, created_at)
     values ($1, $2, '2026-01-01', $3, 70, 175, 22, 'male', 28, 19, 76, $3)`,
    [id(), openid, NOW - 864e5 * 20]
  )
  const rules = await X.rulesGet()
  await query("insert into xiu_claims (id, openid, kind, xp, stones, herbs, note, created_at) values ($1, $2, 'idle', $3, 1500, 12, 'seed', $4)", [id(), openid, rules.thresholds[3] + 50, NOW])
  await X.syncMembers([openid], NOW)
  await query('update xiu_state set realm_cap = 8, welcomed = true where openid = $1', [openid])
}

async function main() {
  await ensureSchema()
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_claims', 'xiu_items', 'xiu_npc', 'xiu_gifts', 'test_account_snapshots', 'body_records', 'members']) {
    await query('delete from ' + t)
  }
  await query("delete from config where key in ('xiu_rules', 'xiu_combat', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))

  const U = 'p3-user'
  await seedMember(U, '三期道友')
  await query("insert into xiu_npc (openid, npc, rel, marks, updated_at) values ($1, 'yaogu', 25, '[\"student\"]'::jsonb, $2), ($1, 'xuanwei', 40, '[\"disciple\",\"accepted\"]'::jsonb, $2)", [U, NOW])

  // 1. 战斗功法阁：领悟、精进、免费切换保级、生效于 fighterStats
  const st0 = await X.stateOf(U)
  const f0 = await X.fighterStats(U, 3, null, st0)
  const g1 = await gf.xiuGongfaLearn({ me: await me(U), data: { key: 'jingang' } })
  assert.strictEqual(g1.activeKey, 'jingang')
  assert.strictEqual(g1.charged, 40)
  const g2 = await gf.xiuGongfaUpgrade({ me: await me(U), data: { key: 'jingang' } })
  assert.strictEqual(g2.level, 2)
  assert.strictEqual(g2.charged, 50)
  await gf.xiuGongfaLearn({ me: await me(U), data: { key: 'chunyang' } })
  const gBack = await gf.xiuGongfaLearn({ me: await me(U), data: { key: 'jingang' } })
  assert.strictEqual(gBack.charged, 0)
  assert.strictEqual(gBack.active.lv, 2)
  const f1 = await X.fighterStats(U, 3, null, await X.stateOf(U))
  assert.ok(f1.maxHp > f0.maxHp)
  assert.strictEqual(f1.gongfa.key, 'jingang')
  assert.strictEqual(f1.gongfa.drPct, 8)
  ok('战斗功法领悟/升级/切换保级与 fighterStats 加成')

  // 2. 丹修：药姑免费入门、炼战丹、每周限 1 凝元丹、实战消耗增效
  const sDan = await sc.xiuSchoolJoin({ me: await me(U), data: { school: 'dan' } })
  assert.strictEqual(sDan.current, 'dan')
  assert.strictEqual(sDan.charged, 0)
  const d1 = await sc.xiuDanCraft({ me: await me(U), data: { key: 'huichun' } })
  assert.strictEqual(d1.dan.pouch.huichun, 2)
  const dNy = await sc.xiuDanCraft({ me: await me(U), data: { key: 'ningyuan' } })
  assert.strictEqual(dNy.pills, 1)
  await expectReject(async () => sc.xiuDanCraft({ me: await me(U), data: { key: 'ningyuan' } }), '本周已炼', '凝元丹每周限炼 1 颗')
  const fDan = await X.fighterStats(U, 3, null, await X.stateOf(U), { consumeSupply: true })
  assert.strictEqual(fDan.school, 'dan')
  assert.strictEqual(fDan.danEnhanced, true)
  assert.strictEqual((await X.stateOf(U)).dan_pouch.huichun, 1)
  ok('丹修免费入门/炼丹/凝元丹周限/实战消耗增效')

  // 3. 符修：玄微免费入门、画符、装配、冷却缩减
  const sFu = await sc.xiuSchoolJoin({ me: await me(U), data: { school: 'fu' } })
  assert.strictEqual(sFu.current, 'fu')
  assert.strictEqual(sFu.charged, 0)
  const fu1 = await sc.xiuFuCraft({ me: await me(U), data: { key: 'leihuo' } })
  assert.strictEqual(fu1.fu.pouch.leihuo, 3)
  await sc.xiuFuEquip({ me: await me(U), data: { key: 'zhenyao' } })
  const fFu = await X.fighterStats(U, 3, null, await X.stateOf(U))
  assert.strictEqual(fFu.school, 'fu')
  assert.ok(fFu.fuCdRedPct >= 12)
  assert.ok(fFu.fuMax >= 5)
  ok('符修免费入门/画符/装配/减冷与灵符充能')

  // 4. 凝元丹服用按面额 +100 修为
  const beforeXp = (await X.stateOf(U)).total
  const used = await xiu.xiuPillUse({ me: await me(U) })
  assert.strictEqual(used.xp, 100)
  assert.strictEqual((await X.stateOf(U)).total, beforeXp + 100)
  ok('凝元丹服用按面额入账 +100 修为')

  // 5. 测试账号移入/调参/移出 100% 还原三期字段
  await ta.moveIn(U, { operator: 'admin', note: 'phase3 test' })
  await ta.tuneTestAccount(U, { school: 'dan', realm: 4 })
  await query("update xiu_state set gongfa = 'jiuzhuan', dan_pouch = '{\"kuangbao\":5}'::jsonb where openid = $1", [U])
  await ta.moveOut(U)
  const restored = await X.stateOf(U)
  assert.strictEqual(restored.school, 'fu')
  assert.strictEqual(restored.gongfa, 'jingang')
  assert.strictEqual(restored.gongfa_books.jingang, 2)
  assert.strictEqual(restored.dan_pouch.huichun, 1)
  assert.strictEqual(restored.fu_pouch.leihuo, 3)
  ok('测试账号移入/移出 100% 还原三期功法/丹囊/符囊')

  console.log('\n全部通过：' + passed + ' 项')
  await pool.end()
}

main().catch(e => { console.error(e); process.exit(1) })
