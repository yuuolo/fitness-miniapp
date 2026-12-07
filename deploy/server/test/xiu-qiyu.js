// 炼体宗 · 奇遇（lib/xiu-qiyu.js）
// 覆盖：打卡才出奇遇、选项检定（灵草 / 根骨 / 本周练几天）、后果（善恶、声望、NPC 记忆、灵石、法宝、修为入账）、
//       事件链隔天 + 再练一次才继续、每天 3 次上限、当场接着演不占次数、战斗结算（胜 / 负 / 用时异常）、
//       单次奇遇一天一个、地图和洞府带奇遇、没体测进不来
// 用法：DATABASE_URL=postgres://.../gym_txiu node test/xiu-qiyu.js（会清空相关表，只能跑测试库）
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError, cnDate } = require('../lib/common')
const xiu = require('../lib/xiu')
const qy = require('../lib/xiu-qiyu')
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
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_claims', 'xiu_items', 'xiu_event_runs', 'xiu_event_log', 'xiu_npc',
    'moments', 'strength_records', 'body_records', 'activity_records', 'members']) {
    await query('delete from ' + t)
  }
  await query("delete from config where key in ('xiu_rules', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))

  const P = 'qy-p'      // 根骨下品
  const R = 'qy-r'      // 根骨上品
  const N = 'qy-n'      // 没体测
  const L = 'qy-lazy'   // 体测了，但最近没练
  await member(P, '甲')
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

  // ---------- 1. 列表：打过卡才出奇遇 ----------
  const l0 = await qy.xiuQiyu({ me: mp, data: {} })
  assert.strictEqual(l0.left, 3)
  assert.ok(find(l0, 'canjian') && find(l0, 'canjian').state === 'new' && find(l0, 'canjian').region === 'wanjian', JSON.stringify(l0.list))
  assert.ok(find(l0, 'jiexiu') && find(l0, 'jiexiu').region === 'luoxia')
  const once = l0.list.find(e => e.kind === 'once')
  assert.ok(once && once.playable, '今天打过卡：有一个单次奇遇')
  assert.ok(l0.karma === 0 && l0.title === '' && l0.rep.length === 5)
  const ll = await qy.xiuQiyu({ me: ml, data: {} })
  assert.strictEqual(ll.list.length, 0, '近两天没练：没有奇遇')
  ok('打过卡的人有两条链 + 一个单次奇遇；最近没练的没有')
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

  // 隔了几天但之后没再练：还是等
  await query('update xiu_event_runs set ready_date = $3, last_date = $4 where openid = $1 and chain = $2', [P, 'canjian', TODAY, TODAY])
  const l1b = await qy.xiuQiyu({ me: mp, data: {} })
  assert.ok(find(l1b, 'canjian').state === 'wait' && find(l1b, 'canjian').hint.includes('再练一次'), JSON.stringify(find(l1b, 'canjian')))
  ok('日子到了但没再练：提示「再练一次」')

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
  await expectReject(() => qy.xiuQiyuChoose({ me: mp, data: { key: 'jiexiu', scene: 'n1', i: 0 } }), '已经 3 次', '一天最多 3 次奇遇')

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

  console.log('\n全部 ' + passed + ' 项断言通过')
}

main().then(() => pool.end(), e => { console.error(e); pool.end(); process.exit(1) })
