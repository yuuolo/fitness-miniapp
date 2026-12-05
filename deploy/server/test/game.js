// 游戏数据链路测试（M2 / G1）
// 覆盖：token 签发/伪造/过期/一次性、会话鉴权、快照 since 短路、存档乐观锁、只读红线
// 用法：DATABASE_URL=postgres://... node test/game.js
require('./_guard')
const assert = require('assert')
const crypto = require('crypto')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError } = require('../lib/common')
const game = require('../lib/game')
const tok = require('../lib/game-token')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

async function expectReject(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  assert.ok(err instanceof BizError, name + ' 应抛业务错误')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

const OPENID = 'game-test-openid'
const NOW = Date.now()

async function seed() {
  await query('delete from game_saves where openid = $1', [OPENID])
  await query('delete from body_records where openid = $1', [OPENID])
  await query('delete from strength_records where openid = $1', [OPENID])
  await query('delete from members where openid = $1', [OPENID])
  await query(
    `insert into members (openid, nick_name, phone, gender, height, latest_body, best_lift, sbd_total, created_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9)`,
    [OPENID, '测试铁牛', '13800000000', 'male', 180,
      JSON.stringify({ weight: 80, height: 180, bodyFat: 16, bmi: 24.7, date: '2026-11-25', created_at: NOW }),
      JSON.stringify({
        bench: { oneRM: 100, weight: 100, reps: 1, date: '2026-11-20' },
        squat: { oneRM: 130, weight: 130, reps: 1, date: '2026-11-20' },
        deadlift: { oneRM: 160, weight: 160, reps: 1, date: '2026-11-20' }
      }), 390, NOW]
  )
  await query(
    `insert into body_records (id, openid, date, measured_at, weight, height, bmi, gender, body_fat, source, created_at)
     values ($1,$2,'2026-11-25',$3,80,180,24.7,'male',16,'test',$4)`,
    [crypto.randomBytes(8).toString('hex'), OPENID, NOW, NOW]
  )
  await query(
    `insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
     values ($1,$2,'bench',100,1,100,'2026-11-20',$3)`,
    [crypto.randomBytes(8).toString('hex'), OPENID, NOW]
  )
  return getMember(OPENID)
}

async function fingerprint() {
  const one = async sql => JSON.stringify((await query(sql, [OPENID])).rows)
  return {
    member: await one('select openid, nick_name, gender, height, sbd_total, latest_body, best_lift from members where openid = $1'),
    body: await one('select id, weight, body_fat, created_at from body_records where openid = $1 order by id'),
    strength: await one('select id, lift, one_rm, created_at from strength_records where openid = $1 order by id')
  }
}

async function main() {
  await ensureSchema()
  const me = await seed()

  // ---------- 1. 纯令牌 ----------
  const t = tok.mintToken(OPENID)
  assert.strictEqual(tok.verifyToken(t.token).o, OPENID)
  assert.strictEqual(tok.verifySession(t.token), null, 'game_token 不能当会话用')
  ok('game_token 签发后可校验，且类型不能混用')

  const tampered = t.token.slice(0, -2) + (t.token.endsWith('aa') ? 'bb' : 'aa')
  assert.strictEqual(tok.verifyToken(tampered), null)
  ok('篡改签名被拒绝')

  const expired = tok.mintToken(OPENID, -1)
  assert.strictEqual(tok.verifyToken(expired.token), null)
  ok('过期票被拒绝（5 分钟 TTL）')

  const forged = Buffer.from(JSON.stringify({ o: OPENID, typ: 'gt', exp: Date.now() + 1e6, nonce: 'x' })).toString('base64url') + '.deadbeef'
  assert.strictEqual(tok.verifyToken(forged), null)
  ok('伪造 payload 被拒绝')

  // ---------- 2. mint / exchange ----------
  const minted = await game.gameTokenMint({ me })
  assert.ok(minted.token && minted.url.includes('?t='), '返回 token 与 web-view 地址')
  assert.ok(minted.ttl === 300)
  ok('gameTokenMint 返回 5 分钟票与 H5 地址')

  assert.strictEqual(await game.openidFor('gameSessionExchange', { token: minted.token }), OPENID)
  ok('openidFor 能从 game_token 解出 openid（H5 无需 wx code）')

  const ex = await game.gameSessionExchange({ me, data: { token: minted.token } })
  assert.ok(ex.session && ex.exp > Date.now(), '返回 2 小时会话')
  assert.strictEqual(ex.member.name, '测试铁牛')
  assert.ok(ex.ready === true, '身体数据齐备 → ready')
  assert.ok(ex.score.total > 0 && ex.score.lv >= 1)
  ok('换会话成功，带会员名/评分/段位/存档槽')

  await expectReject(
    () => game.gameSessionExchange({ me, data: { token: minted.token } }),
    '已使用', '同一张票不能换第二次（一次性）'
  )

  const t2 = tok.mintToken('someone-else')
  await expectReject(
    () => game.gameSessionExchange({ me, data: { token: t2.token } }),
    '不匹配', '票与会员不匹配时拒绝'
  )

  // ---------- 3. 会话鉴权 ----------
  assert.strictEqual(await game.openidFor('gameSnapshot', { session: ex.session }), OPENID)
  assert.strictEqual(await game.openidFor('saveBodyRecord', { session: ex.session }), null,
    '会话不能用于业务写接口（openidFor 回落到 wx code 老路径）')
  ok('会话可用于白名单 action，业务写接口不买账')

  await expectReject(
    () => game.openidFor('gameSnapshot', { session: ex.session + 'x' }),
    '过期', '损坏的会话被拒绝'
  )

  // 原生小程序端引擎用 'native-login' 占位满足内部守卫：不像会话令牌（无签名段）
  // → 不走会话校验，回落 wx code 老路径（否则每层 refreshData/cloudSave 必失败）
  assert.strictEqual(await game.openidFor('gameSnapshot', { session: 'native-login' }), null,
    '占位 session 不走会话校验，回落 wx code')
  ok('原生端占位 session（native-login）被忽略，回落 wx code 路径')

  // ---------- 4. 快照与 since 短路 ----------
  const before = await fingerprint()
  const snap = await game.gameSnapshot({ me, data: { session: ex.session } })
  assert.ok(snap.changed === true && snap.version > 0)
  assert.ok(snap.talent.atkMul > 1 && snap.talent.hpMul > 1 && snap.talent.regen >= 0)
  // 力量 390/80 = 4.875 > 3.0 → 满亲和
  assert.strictEqual(snap.talent.affinity.blade, 1)
  assert.ok(snap.view.muscle > 0.8 && snap.view.fat >= 0.05)
  assert.ok(snap.boss && snap.boss.name, '镜像 Boss 来自排行榜（至少自己）')
  ok('快照返回天赋/体态/段位/镜像 Boss（力量满亲和验证）')

  const same = await game.gameSnapshot({ me, data: { session: ex.session, since: snap.version } })
  assert.strictEqual(same.changed, false)
  assert.ok(JSON.stringify(same).length < 120, '无变化响应体应很小')
  ok('since 命中 → changed:false（响应 <120B）')

  await query(
    `insert into strength_records (id, openid, lift, weight, reps, one_rm, date, created_at)
     values ($1,$2,'squat',140,1,140,'2026-11-25',$3)`,
    [crypto.randomBytes(8).toString('hex'), OPENID, NOW + 1000]
  )
  const changed = await game.gameSnapshot({ me, data: { session: ex.session, since: snap.version } })
  assert.strictEqual(changed.changed, true)
  assert.ok(changed.version > snap.version, '新成绩 → 版本戳前进')
  ok('录入新力量成绩后版本戳前进（下一层重算天赋）')

  // ---------- 4.5 游戏设置：装备穿戴上限 + 人物外观精简 ----------
  assert.strictEqual(changed.gearCap, 5, '缺省 gearCap = 5（5 个部位）')
  assert.strictEqual(changed.gearVis, 'simple', '缺省 gearVis = simple（只画 6 件大件）')
  const set5 = await game.gameSettingsSet({ gearCap: 5 })
  assert.strictEqual(set5.gearCap, 5)
  const snap5 = await game.gameSnapshot({ me, data: { session: ex.session } })
  assert.strictEqual(snap5.gearCap, 5, '快照下发后台设置的上限')
  ok('游戏设置：装备上限后台可调并随快照下发')
  await expectReject(
    () => game.gameSettingsSet({ gearCap: 6 }),
    '1~5', '超范围上限被拒绝'
  )
  // 局内（带 since）也要拿到新设置：保存设置必须让版本号变化
  const cfgBase = await game.gameSnapshot({ me, data: { session: ex.session } })
  const cfgSame = await game.gameSnapshot({ me, data: { session: ex.session, since: cfgBase.version } })
  assert.strictEqual(cfgSame.changed, false)
  await new Promise(r => setTimeout(r, 5))
  await game.gameSettingsSet({ monCount: 40 })
  const cfgAfter = await game.gameSnapshot({ me, data: { session: ex.session, since: cfgBase.version } })
  assert.strictEqual(cfgAfter.changed, true, '保存游戏设置后局内快照 changed:true')
  assert.strictEqual(cfgAfter.mon.count, 40, '局内快照带上新怪物数量')
  ok('保存游戏设置后，局内下一层即拿到新设置（不用退出重进）')
  await game.gameSettingsSet({ monCount: 0 })
  const setFull = await game.gameSettingsSet({ gearVis: 'full' })
  assert.strictEqual(setFull.gearVis, 'full')
  const snapFull = await game.gameSnapshot({ me, data: { session: ex.session } })
  assert.strictEqual(snapFull.gearVis, 'full', '快照下发外观模式')
  ok('游戏设置：人物装备外观 精简/完整 可切换')
  await expectReject(
    () => game.gameSettingsSet({ gearVis: 'xxx' }),
    'simple', '非法外观模式被拒绝'
  )
  await game.gameSettingsSet({ gearCap: 5, gearVis: 'simple' })   // 还原，避免影响其他测试

  // ---------- 5. 存档乐观锁 ----------
  const put1 = await game.gameSavePut({ me, data: { session: ex.session, save: { bestFloor: 7 }, version: 0 } })
  assert.strictEqual(put1.saved, true)
  assert.strictEqual(put1.version, 1)
  const got = await game.gameSaveGet({ me })
  assert.deepStrictEqual(got.data, { bestFloor: 7 })
  ok('存档写入并按 openid 读回')

  const stale = await game.gameSavePut({ me, data: { session: ex.session, save: { bestFloor: 3 }, version: 0 } })
  assert.strictEqual(stale.conflict, true)
  assert.strictEqual(stale.save.data.bestFloor, 7, '冲突时返回服务端当前存档，客户端决定覆盖与否')
  ok('乐观锁：旧版本号写入冲突而非静默覆盖')

  await expectReject(
    () => game.gameSavePut({ me, data: { save: { blob: 'x'.repeat(40 * 1024) }, version: 1 } }),
    '过大', '超大存档被拒绝（32KB 上限）'
  )

  // ---------- 6. 只读红线 ----------
  const after = await fingerprint()
  assert.strictEqual(after.member, before.member, 'members 行内容必须逐字节一致')
  assert.strictEqual(after.body, before.body, 'body_records 必须逐字节一致')
  assert.ok(after.strength !== before.strength, '测试自身插入了一条力量成绩，指纹应变化（说明指纹有效）')
  ok('游戏全链路未改动 members / body_records（红线）')

  // 回滚测试插入的力量成绩，避免污染后续断言
  await query('delete from strength_records where openid = $1 and lift = $2 and created_at = $3', [OPENID, 'squat', NOW + 1000])

  // ---------- 7. 无身体数据 ----------
  const emptyOpenid = 'game-empty-openid'
  await query('delete from members where openid = $1', [emptyOpenid])
  await query('insert into members (openid, nick_name, created_at) values ($1,$2,$3)', [emptyOpenid, '空档案', NOW])
  const emptyMe = await getMember(emptyOpenid)
  const emptySnap = await game.gameSnapshot({ me: emptyMe, data: {} })
  assert.strictEqual(emptySnap.ready, false)
  assert.strictEqual(emptySnap.talent.atkMul, 1)
  ok('无身体数据时返回 ready:false 且天赋中性（客户端提示去录体测）')
  await query('delete from members where openid = $1', [emptyOpenid])

  console.log('\n通过 ' + passed + ' 项')
}

main()
  .then(() => pool.end())
  .catch(e => {
    console.error('\n测试失败：', e && e.message)
    console.error(e && e.stack)
    pool.end()
    process.exit(1)
  })
