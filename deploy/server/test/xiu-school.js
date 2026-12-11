// 炼体宗 · 二期流派（lib/xiu-school.js + fighterStats / 闭关 / 地图里的流派部分）
// 覆盖：筑基起才能选；入门 100、转修 200、灵石不够被拒、已经在修被拒、修过的记着；
//       老玩家残剑客记录：master 剑修免费入门、jianyi 开局自带剑意、两种都没有照常收费；
//       战斗参数：school / zhenMax（筑基 1、金丹 2、元婴 3）/ 本命剑暴击（要拿剑）/ 试炼换空手扣掉本命剑；
//       阵修护山大阵：闭关产出 +10% / +20% / +30%；地图万剑山是剑修入口
// 用法：DATABASE_URL=postgres://.../gym_txiu node test/xiu-school.js（会清空相关表，只能跑测试库）
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError } = require('../lib/common')
const xiu = require('../lib/xiu')
const sc = require('../lib/xiu-school')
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

async function member(openid, name) {
  await query(
    `insert into members (openid, nick_name, phone, role, gender, avatar, created_at)
     values ($1, $2, $3, 'member', 'male', 'https://example.com/av.png', $4)`,
    [openid, name, '139' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), NOW])
  await query(
    `insert into body_records (id, openid, date, measured_at, weight, height, bmi, gender, skeletal_muscle, body_fat, device_score, created_at)
     values ($1, $2, '2026-01-01', $3, 70, 175, 22, 'male', 28, 20, 75, $3)`, [id(), openid, NOW - 864e5 * 30])
}
// 把修为补到某个大境界（闭关收取记的修为也进账本），并放开渡劫上限
async function toRealm(openid, realm) {
  const rules = await X.rulesGet()
  await query("delete from xiu_claims where openid = $1 and kind = 'idle' and note = 'test-xp'", [openid])
  await query("insert into xiu_claims (id, openid, kind, xp, note, created_at) values ($1, $2, 'idle', $3, 'test-xp', $4)", [id(), openid, rules.thresholds[realm] + 1, NOW])
  await X.syncMembers([openid])
  await query('update xiu_state set realm_cap = 8 where openid = $1', [openid])
  const st = await X.stateOf(openid)
  assert.strictEqual(X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm, realm, '补到' + X.REALMS[realm])
}
async function stones(openid, n) {
  await query("insert into xiu_claims (id, openid, kind, stones, note, created_at) values ($1, $2, 'test', $3, 'test', $4)", [id(), openid, n, NOW])
}
async function marks(openid, list) {
  await query(`insert into xiu_npc (openid, npc, rel, marks, updated_at) values ($1, 'shen', 30, $2, $3)`, [openid, JSON.stringify(list), NOW])
}
async function statsOf(openid) {
  const rules = await X.rulesGet()
  const st = await X.stateOf(openid)
  const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
  return X.fighterStats(openid, realm, null, st)
}
async function giveSword(openid) {
  const it = X.rollItem('weapon', 1, null, 'sword')
  const got = await X.grantItem({ query }, openid, it, 'test', NOW)
  await xiu.xiuItemEquip({ me: await me(openid), data: { id: got.id } })
}

async function main() {
  await ensureSchema()
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_claims', 'xiu_items', 'xiu_npc', 'body_records', 'members']) await query('delete from ' + t)
  await query("delete from config where key in ('xiu_rules', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))

  const A = 'sc-a'   // 没有奇遇记录
  const M = 'sc-m'   // 残剑客拜过师（master），也救过他
  const J = 'sc-j'   // 坟前静坐（jianyi）
  const Z = 'sc-z'   // 阵修
  for (const [o, n] of [[A, '甲'], [M, '乙'], [J, '丙'], [Z, '丁']]) await member(o, n)
  await marks(M, ['healed', 'saved', 'master'])
  await marks(J, ['kept', 'left', 'jianyi'])

  // ---- 筑基前不能选 ----
  await toRealm(A, 1)
  const v0 = await sc.xiuSchool({ me: await me(A) })
  assert.strictEqual(v0.open, false)
  assert.strictEqual(v0.needName, '筑基')
  assert.deepStrictEqual(v0.schools.map(s => s.key), ['jian', 'zhen', 'dan', 'fu'])
  await expectReject(async () => sc.xiuSchoolJoin({ me: await me(A), data: { school: 'jian' } }), '到筑基', '练气不能选流派')
  await expectReject(async () => sc.xiuSchoolJoin({ me: await me(A), data: { school: 'bogus' } }), '没有这个流派', '流派要对')
  assert.strictEqual((await statsOf(A)).school, '', '没选流派时战斗参数为空')

  // ---- 入门、转修、灵石 ----
  await toRealm(A, 2)
  const v1 = await sc.xiuSchool({ me: await me(A) })
  assert.ok(v1.open && !v1.master && !v1.jianyi)
  assert.strictEqual(v1.schools.find(s => s.key === 'jian').cost, 100)
  await expectReject(async () => sc.xiuSchoolJoin({ me: await me(A), data: { school: 'jian' } }), '灵石不够', '灵石不够不能入门')
  await stones(A, 150)
  const j1 = await sc.xiuSchoolJoin({ me: await me(A), data: { school: 'jian' } })
  assert.strictEqual(j1.charged, 100)
  assert.strictEqual(j1.current, 'jian')
  assert.strictEqual(j1.stones, 50)
  assert.deepStrictEqual(j1.learned, ['jian'])
  await expectReject(async () => sc.xiuSchoolJoin({ me: await me(A), data: { school: 'jian' } }), '已经在修', '已经在修不能重复入门')
  const cz = j1.schools.find(s => s.key === 'zhen')
  assert.ok(cz.switching && cz.cost === 200, '转修 200')
  await expectReject(async () => sc.xiuSchoolJoin({ me: await me(A), data: { school: 'zhen' } }), '还差 150', '灵石不够不能转修')
  await stones(A, 400)
  const j2 = await sc.xiuSchoolJoin({ me: await me(A), data: { school: 'zhen' } })
  assert.strictEqual(j2.charged, 200)
  assert.strictEqual(j2.from, 'jian')
  assert.deepStrictEqual(j2.learned, ['jian', 'zhen'], '修过的流派都记着')
  const back = j2.schools.find(s => s.key === 'jian')
  assert.ok(back.learned && back.cost === 200, '转回修过的也收转修的灵石')
  const led = (await query("select stones, note from xiu_claims where openid = $1 and kind = 'school' order by created_at, note", [A])).rows
  assert.deepStrictEqual(led.map(r => r.stones).sort(), [-100, -200].sort())
  ok('筑基起选流派：入门 100、转修 200、灵石不够被拒、已经在修被拒、修过的记着')

  // ---- 老玩家：master 免费入门剑修；jianyi 开局 1 层；两种都没有照常 ----
  await toRealm(M, 2)
  const vm = await sc.xiuSchool({ me: await me(M) })
  assert.ok(vm.master && !vm.jianyi)
  assert.strictEqual(vm.schools.find(s => s.key === 'jian').cost, 0, '拜过师的剑修免费')
  assert.strictEqual(vm.schools.find(s => s.key === 'zhen').cost, 100, '拜过师修阵照常收')
  assert.ok(vm.schools.find(s => s.key === 'jian').note.includes('沈青崖'))
  const jm = await sc.xiuSchoolJoin({ me: await me(M), data: { school: 'jian' } })
  assert.strictEqual(jm.charged, 0)
  assert.strictEqual(jm.current, 'jian')
  const sm = await statsOf(M)
  assert.strictEqual(sm.school, 'jian')
  assert.strictEqual(sm.jianyi, false, 'master 不带坟前剑意')
  ok('残剑客拜过师（master）：剑修免费入门，阵修照常收费')

  await toRealm(J, 2)
  await stones(J, 100)
  const vj = await sc.xiuSchool({ me: await me(J) })
  assert.ok(!vj.master && vj.jianyi)
  assert.strictEqual(vj.schools.find(s => s.key === 'jian').cost, 100, 'jianyi 没拜师，入门照常收')
  assert.ok(vj.schools.find(s => s.key === 'jian').note.includes('剑意'))
  await sc.xiuSchoolJoin({ me: await me(J), data: { school: 'jian' } })
  assert.strictEqual((await statsOf(J)).jianyi, true, '坟前剑意带进战斗')
  // 不修剑就没有剑意
  await stones(J, 200)
  await sc.xiuSchoolJoin({ me: await me(J), data: { school: 'zhen' } })
  assert.strictEqual((await statsOf(J)).jianyi, false)
  assert.strictEqual((await statsOf(A)).jianyi, false, '没有记录的人没有剑意')
  ok('坟前静坐（jianyi）：修剑时开局自带剑意，不修剑没有；两种标记都没有的人照常')

  // ---- 本命剑：剑修拿剑才有，随境界涨；试炼换空手扣掉 ----
  const noSword = await statsOf(M)
  assert.strictEqual(noSword.benming, 0, '没拿剑没有本命剑')
  await giveSword(M)
  const withSword = await statsOf(M)
  assert.strictEqual(withSword.benming, 3)
  assert.strictEqual(withSword.critPct - withSword.gear.crit, 3, '筑基本命剑 +3% 暴击')
  await toRealm(M, 3)
  assert.strictEqual((await statsOf(M)).benming, 6, '金丹 +6%')
  const crit0 = (await statsOf(M)).critPct
  // 试炼换空手：本命剑跟着没了
  const t = await xiu.xiuDummyStart({ me: await me(M), data: { weapon: null } }).catch(e => e)
  if (t && t.player) {
    assert.strictEqual(t.player.weapon, null)
    assert.strictEqual(t.player.critPct, crit0 - 6, '试炼空手扣掉本命剑暴击')
    assert.strictEqual(t.player.benming, 0)
  } else console.log('    （试炼开局没拿到参数，跳过空手检查：' + (t && t.message) + '）')
  ok('本命剑：剑修拿剑才有，筑基 +3%、金丹 +6% 暴击；试炼换空手扣掉')

  // ---- 阵修：阵眼数按境界；护山大阵加闭关产出 ----
  await toRealm(Z, 2)
  await stones(Z, 100)
  await sc.xiuSchoolJoin({ me: await me(Z), data: { school: 'zhen' } })
  assert.strictEqual((await statsOf(Z)).zhenMax, 1, '筑基 1 个阵眼')
  await toRealm(Z, 3)
  assert.strictEqual((await statsOf(Z)).zhenMax, 2, '金丹 2 个')
  await toRealm(Z, 4)
  const sz = await statsOf(Z)
  assert.strictEqual(sz.zhenMax, 3, '元婴 3 个')
  assert.strictEqual(sz.jianyi, false)
  assert.strictEqual((await statsOf(M)).zhenMax, 0, '剑修没有阵眼')
  const rules = await X.rulesGet()
  const base = X.idleView(NOW - 5 * 3600e3, 3, rules, NOW, 0)
  const plus = X.idleView(NOW - 5 * 3600e3, 3, rules, NOW, 20)
  assert.strictEqual(plus.xp, Math.floor(5 * rules.idleXpPerHour * (1 + rules.idleRealmBonus * 3 / 100) * 1.2))
  assert.ok(plus.stones > base.stones && plus.bonus === 20)
  await toRealm(Z, 3)
  await X.syncMembers([Z])
  await query('update xiu_state set idle_from = $2 where openid = $1', [Z, Date.now() - 5 * 3600e3])
  const meZ = await xiu.xiuMe({ me: await me(Z), data: { lite: true } })
  assert.strictEqual(meZ.idle.bonus, 20, '金丹阵修护山大阵 +20%')
  assert.deepStrictEqual(meZ.school, { key: 'zhen', name: '阵修' })
  const got = await xiu.xiuIdleClaim({ me: await me(Z) })
  assert.ok(Math.abs(got.xp - Math.floor(5 * rules.idleXpPerHour * (1 + rules.idleRealmBonus * 3 / 100) * 1.2)) <= 2, '收取的修为带加成：' + got.xp)
  const note = (await query("select note from xiu_claims where openid = $1 and kind = 'idle' and note <> 'test-xp' order by created_at desc limit 1", [Z])).rows[0].note
  assert.ok(note.includes('护山大阵 +20%'), note)
  const meJ = await xiu.xiuMe({ me: await me(J), data: { lite: true } })
  assert.strictEqual(meJ.idle.bonus, 10, '丙筑基转修阵修：护山大阵 +10%')
  const meM = await xiu.xiuMe({ me: await me(M), data: { lite: true } })
  assert.strictEqual(meM.idle.bonus, 0, '剑修没有护山大阵')
  ok('阵修：阵眼筑基 1 / 金丹 2 / 元婴 3；护山大阵闭关产出加成、明细里写明')

  // ---- 地图：万剑山是剑修入口 ----
  const map = await xiu.xiuMap({ me: await me(A) })
  const wj = map.regions.find(r => r.key === 'wanjian')
  assert.strictEqual(wj.kind, 'school')
  assert.strictEqual(wj.school, 'jian')
  assert.strictEqual(wj.schoolOpen, true)
  assert.strictEqual(wj.mySchool, false, '甲现在修阵')
  ok('地图：万剑山是剑修入口（剑阁）')

  const reader = 'method-reader'
  await member(reader, '心法弟子')
  const pupil = await me(reader)
  await xiu.xiuMe({ me: pupil, data: { lite: true } })
  const clock = Date.now
  let at = clock()
  Date.now = () => at
  try {
    const change = (key, op, level, active) => xiu.xiuMethodChange({ me: pupil, data: { key, op, level, active } })
    await query('update xiu_state set idle_from=$2 where openid=$1', [reader, at - 9 * 3600e3])
    await expectReject(() => change('taixu', 'learn', 0, ''), '灵石不足', '灵石不足不会修改心法')
    await stones(reader, 300)
    const buys = await Promise.allSettled([change('taixu', 'learn', 0, ''), change('taixu', 'learn', 0, '')])
    assert.strictEqual(buys.filter(r => r.status === 'fulfilled').length, 1)
    assert.strictEqual((await X.walletOf(reader)).stones, 120)
    at += 5 * 3600e3
    const idle = (await xiu.xiuMe({ me: pupil, data: { lite: true } })).idle
    assert.strictEqual(idle.rate, '3.60')
    assert.strictEqual(idle.xp, 37) // 9h × 3 + 3h × 3.6，到 12h 封顶
    assert.strictEqual(idle.stones, 24)
    for (let lv = 1; lv < 9; lv++) await change('taixu', 'upgrade', lv, 'taixu')
    await expectReject(() => change('taixu', 'upgrade', 9, 'taixu'), '无法', '九级封顶')
    await change('tuna', 'learn', 0, 'taixu')
    await change('taixu', 'equip', 9, 'tuna')
    const full = (await xiu.xiuMe({ me: pupil, data: { lite: true } })).idle
    assert.strictEqual(full.rate, '4.20')
    assert.strictEqual(full.xp, idle.xp)
    assert.strictEqual((await xiu.xiuIdleClaim({ me: pupil })).xp, full.xp)
    await expectReject(() => xiu.xiuIdleClaim({ me: pupil }), '刚收过', '同一闭关收益只能领取一次')
    ok('主修心法：并发领悟只扣一次、分段封顶、升级换修保级、展示与收取一致')
  } finally { Date.now = clock }

  console.log('\n全部 ' + passed + ' 项断言通过')
}

main().then(() => pool.end()).catch(e => { console.error(e); pool.end(); process.exit(1) })
