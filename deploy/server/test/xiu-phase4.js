// 炼体宗 · 第四期与核心回归测试：备份全表、坊市/互助、蓬莱遗府/飞升录、NPC 对话历史、战斗参数、4兵器、测试号全量还原
require('./_guard')
const assert = require('assert')
const { query, pool, ensureSchema } = require('../lib/db')
const { newId } = require('../lib/common')
const backup = require('../lib/backup')
const cfg = require('../lib/xiu-combat-cfg')
const xiu = require('../lib/xiu')
const sc = require('../lib/xiu-school')
const gf = require('../lib/xiu-gongfa')
const mkt = require('../lib/xiu-market')
const leg = require('../lib/xiu-legacy')
const npc = require('../lib/xiu-npc-chat')
const ta = require('../lib/test-accounts')
const X = xiu.internal

let passed = 0
function ok(msg) { passed++; console.log('  ✓ ' + msg) }

async function expectFail(fn, re, msg) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, msg + ' 应当失败')
  if (re) assert.ok(re.test(err.message), msg + ' 错误不符：' + err.message)
  ok(msg)
}

async function seedMember(openid, name, xp, realmCap, stones) {
  const now = Date.now()
  await query(
    `insert into members (openid, nick_name, phone, role, is_test, created_at)
     values ($1, $2, $3, 'member', false, $4)
     on conflict (openid) do update set nick_name = excluded.nick_name, is_test = false`,
    [openid, name, '138' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), now]
  )
  await query(
    `insert into body_records (id, openid, date, weight, height, body_fat, muscle, measured_at, created_at)
     values ($1, $2, '2026-12-01', 70, 175, 16, 55, $3, $3)`,
    [newId(), openid, now]
  )
  await query(
    `insert into xiu_state (openid, total, realm_cap, synced_at)
     values ($1, $2, $3, $4)
     on conflict (openid) do update set total = excluded.total, realm_cap = excluded.realm_cap`,
    [openid, xp, realmCap, now]
  )
  if (xp > 0) {
    await query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, pills, note, ref, created_at)
       values ($1, $2, 'seed', $3, $4, 20, 2, 1, 'test seed', '', $5)`,
      [newId(), openid, xp, stones, now]
    )
  }
}

async function meOf(openid) {
  const r = (await query('select openid, nick_name, phone, role, gender, is_test from members where openid = $1', [openid])).rows[0]
  return { _id: r.openid, nickName: r.nick_name, phone: r.phone, role: r.role, gender: r.gender, isTest: !!r.is_test }
}

async function cleanup(ids) {
  const tables = [
    ['xiu_npc_chat_log', 'openid'], ['xiu_custom_arts', 'creator'], ['xiu_aid', 'from_openid'],
    ['xiu_aid', 'to_openid'], ['xiu_npc_shop_log', 'openid'], ['xiu_market_listings', 'seller'],
    ['xiu_items', 'openid'], ['xiu_spells', 'openid'], ['xiu_claims', 'openid'],
    ['xiu_ledger', 'openid'], ['xiu_ladder', 'openid'], ['xiu_state', 'openid'],
    ['body_records', 'openid'], ['test_account_snapshots', 'openid'], ['members', 'openid']
  ]
  for (const [t, col] of tables) {
    await query(`delete from ${t} where ${col} = any($1::text[])`, [ids])
  }
}

async function main() {
  await ensureSchema()
  const A = 'test_p4_master_' + Date.now()
  const B = 'test_p4_junior_' + Date.now()
  const C = 'test_p4_third_' + Date.now()
  const IDS = [A, B, C]
  try {
    // 1. backup.TABLES 覆盖全部 Postgres public 表
    const dbTables = (await query("select tablename from pg_tables where schemaname = 'public' order by tablename")).rows.map(r => r.tablename)
    const missing = dbTables.filter(t => !backup.TABLES.includes(t))
    assert.deepStrictEqual(missing, [], 'backup.TABLES 缺失表：' + missing.join(','))
    ok('backup.TABLES 完整覆盖全部 ' + dbTables.length + ' 张数据表')

    // 2. xiu-combat-cfg 边界与 customCd 校验
    const norm = cfg.normalizeCombat({ customCd: 18.5, fireballDmg: 999, chargeT2Sec: 5, chargeMaxSec: 3 })
    assert.strictEqual(norm.customCd, 18.5)
    assert.strictEqual(norm.fireballDmg, cfg.DEFAULT_COMBAT.fireballDmg)
    assert.strictEqual(norm.chargeT2Sec, 3)
    ok('xiu-combat-cfg 参数规范化与 customCd 正常')

    // 初始化测试角色：A 元婴（>=20000）、B 筑基（>=3000）、C 飞升修为（>=160000）但卡渡劫（realm_cap=3）
    await seedMember(A, '玄霄真君', 25000, 4, 800)
    await seedMember(B, '青云弟子', 3500, 2, 500)
    await seedMember(C, '散修丙', 180000, 3, 500)

    // 3. 四种兵器 / gearTotals / practiceOf / 第四章秘境与掉落
    for (const wt of ['sword', 'blade', 'staff', 'fist_w']) {
      const it = X.rollItem('weapon', 2, null, wt)
      assert.strictEqual(it.stats.wtype, wt)
    }
    const fistItem = X.rollItem('weapon', 3, null, 'fist_w')
    await query(
      `insert into xiu_items (id, openid, slot, quality, name, stats, equipped, source, created_at)
       values ($1, $2, 'weapon', 3, $3, $4::jsonb, true, 'test', $5)`,
      [newId(), A, fistItem.name, JSON.stringify({ atk: 12 }), Date.now()] // 故意不写 wtype 测试按名推断
    )
    const gt = await X.gearTotals(A)
    assert.strictEqual(gt.weaponType, 'fist_w')
    await sc.xiuSchoolJoin({ me: await meOf(A), data: { school: 'jian' } })
    const scView = await sc.xiuSchool({ me: await meOf(A) })
    assert.strictEqual(scView.schools.find(x => x.key === 'jian').hasSword, false, '持拳套时剑修 hasSword 应为 false')
    await expectFail(
      async () => xiu.xiuDummyStart({ me: await meOf(B), data: { weapon: { type: 'fist_w', q: 4 } } }),
      /只有教练能试/, '普通会员试炼天品拳套应被拒'
    )
    const mp = await xiu.xiuMap({ me: await meOf(A) })
    assert.ok(mp.regions.some(r => r.key === 'jinge' && r.chapter === 4 && r.open), '世界地图包含第 4 章金戈古战场')
    let s3 = 0, s4 = 0
    for (let i = 0; i < 400; i++) { s3 += X.rollQuality(3, 2); s4 += X.rollQuality(4, 2) }
    assert.ok(s4 > s3, '第 4 章平均掉落品质高于第 3 章')
    ok('四兵器推断/剑修判定/试炼权限校验/第4章地图与掉落')

    // 4. 青石坊市：NPC 商铺、同门寄售扣税、流派互助强 Buff 保护与测试号隔离
    const goodKey = mkt.internal.NPC_GOODS[0].key
    const shopRes = await mkt.xiuMarketNpcBuy({ me: await meOf(B), data: { key: goodKey } })
    assert.ok(shopRes.bought, 'NPC 商铺购入成功')
    await mkt.xiuMarketList({ me: await meOf(A), data: { kind: 'herbs', qty: 3, price: 60 } })
    const mktB = await mkt.xiuMarket({ me: await meOf(B) })
    const listing = mktB.listings.find(l => !l.mine && l.price === 60)
    assert.ok(listing, '同门可见挂单')
    await mkt.xiuMarketBuy({ me: await meOf(B), data: { id: listing.id } })
    const bPid = X.pidOf(B)
    await mkt.xiuSchoolAid({ me: await meOf(A), data: { target: bPid } }) // 剑修给 B 强 buff
    await mkt.xiuSchoolAid({ me: await meOf(C), data: { target: bPid } }) // 无流派 C 不应覆写强 buff
    const bStAfterAid = await X.stateOf(B)
    assert.strictEqual(bStAfterAid.aid_buff.kind, 'jian', '无流派互助不应覆写同日流派强 Buff')
    ok('青石坊市 NPC 商铺 / 同门交易行 / 流派互助与强 Buff 保护')

    // 5. 蓬莱遗府：护体诀禁配暴击、首次参悟扣灵石发香火、重复切换免费不刷人数、飞升录校验 realm_cap
    await expectFail(
      async () => leg.xiuLegacyCreate({ me: await meOf(A), data: { head: 0, tail: 0, elem: '金', form: 'ward', bonus: 'crit' } }),
      /护体诀/, '护体诀搭配必暴破甲应被拦截'
    )
    // 2026-12-12 起名号和寄语只能从词库选，自由文本一律不收
    await expectFail(
      async () => leg.xiuLegacyCreate({ me: await meOf(A), data: { name: '随便起的名', elem: '金', form: 'slash', bonus: 'crit' } }),
      /前缀/, '不选词库前缀不能创建'
    )
    await expectFail(
      async () => leg.xiuLegacyCreate({ me: await meOf(A), data: { head: 0, tail: 0, elem: '金', form: 'slash', bonus: 'crit', motto: '自由寄语' } }),
      /预设寄语/, '寄语不能自由输入'
    )
    const created = await leg.xiuLegacyCreate({ me: await meOf(A), data: { head: 0, tail: 0, elem: '金', form: 'slash', bonus: 'crit', motto: 2 } })
    assert.ok(created.artId, '元婴自创道统成功')
    assert.strictEqual(created.mine.name, '太虚断岳斩', '名号 = 前缀 + 招式')
    assert.strictEqual(created.mine.motto, leg.internal.MOTTOS[2], '寄语取自预设句子')
    await query("update xiu_custom_arts set name = '旧自由名', motto = '旧自由寄语' where id = $1", [created.artId])
    const legacyView = await leg.xiuLegacy({ me: await meOf(A) })
    assert.strictEqual(legacyView.mine.name, '金系破空斩', '以前自由输入的名号展示为五行 + 招式形态')
    assert.strictEqual(legacyView.mine.motto, '', '以前自由输入的寄语不展示')
    const l1 = await leg.xiuLegacyLearn({ me: await meOf(B), data: { id: created.artId } })
    assert.strictEqual(l1.charged, 30)
    // 清除并切回，不应重复收费或刷 learners
    await query("update xiu_state set custom_art_id = '' where openid = $1", [B])
    const l2 = await leg.xiuLegacyLearn({ me: await meOf(B), data: { id: created.artId } })
    assert.strictEqual(l2.charged, 0)
    assert.strictEqual(l2.switched, true)
    const artRow = (await query('select learners from xiu_custom_arts where id = $1', [created.artId])).rows[0]
    assert.strictEqual(artRow.learners, 2, '重复切换不刷参悟人数')
    const lgView = await leg.xiuLegacy({ me: await meOf(A) })
    assert.ok(!lgView.hallOfFame.some(x => x.name === '散修丙'), '卡渡劫的高修为账号不应进入飞升录')
    ok('蓬莱遗府自创校验 / 防刷参悟 / 飞升录 realm_cap 校验')

    // 6. 核心 NPC 访贤：历史拉取与功法读取
    await gf.xiuGongfaLearn({ me: await meOf(B), data: { key: 'jingang' } })
    const talk = await npc.xiuNpcTalk({ me: await meOf(B), data: { npc: 'zhouxuanji', topic: 0 } })
    assert.ok(talk.reply.includes('金刚不坏身'), 'NPC 回复应读取玩家主修功法')
    assert.strictEqual(talk.usedLlm, false, '不再调用大模型')
    await expectFail(async () => npc.xiuNpcTalk({ me: await meOf(B), data: { npc: 'shen', msg: '自由提问' } }), /选一个/, 'NPC 不收自由文本')
    const listNpc = await npc.xiuNpcChatList({ me: await meOf(B) })
    assert.ok(listNpc.history && Array.isArray(listNpc.history.zhouxuanji) && listNpc.history.zhouxuanji.length >= 2, 'NPC 列表返回持久聊天记录')
    ok('核心 NPC 访贤功法上下文与聊天历史回填')

    // 7. 测试账号全量快照与隔离（含 5 张新表 + pills）
    await ta.moveIn(B, { operator: 'admin', note: 'phase4 snap test' })
    await expectFail(
      async () => mkt.xiuSchoolAid({ me: await meOf(B), data: { target: X.pidOf(A) } }),
      /测试账号/, '测试账号流派互助被拦截'
    )
    await ta.tuneTestAccount(B, { pills: 9, stones: 9999 })
    await npc.xiuNpcTalk({ me: await meOf(B), data: { npc: 'shen', topic: 2 } })
    await ta.moveOut(B)
    const bAfterOut = await X.walletOf(B)
    assert.strictEqual(bAfterOut.pills, 1, '移出后凝元丹还原为 1')
    const shenLogs = (await query("select count(*)::int as n from xiu_npc_chat_log where openid = $1 and npc = 'shen'", [B])).rows[0].n
    assert.strictEqual(shenLogs, 0, '移出后测试期 NPC 对话日志已还原清理')
    ok('测试账号移入/调参/移出 100% 还原新表与凝元丹')

    console.log('\nPHASE4_TEST_PASSED: ' + passed + ' 项')
  } finally {
    await cleanup(IDS)
    await pool.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
