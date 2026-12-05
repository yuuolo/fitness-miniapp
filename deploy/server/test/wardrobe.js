// 角色档案（装备衣柜）测试：保存/读取/对比榜、上限钳制、非法输入
// 用法：DATABASE_URL=postgres://... node test/wardrobe.js
require('./_guard')
const assert = require('assert')
const { query, pool, ensureSchema } = require('../lib/db')
const game = require('../lib/game')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

async function expectReject(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, name + ' 应该失败')
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

const A = { _id: 'wtest-a', role: 'member' }
const B = { _id: 'wtest-b', role: 'member' }
const IDS = ['wtest-a', 'wtest-b']

async function main() {
  await ensureSchema()
  await query("delete from member_wardrobe where openid in ('wtest-a','wtest-b')")
  await query("delete from members where openid in ('wtest-a','wtest-b')")
  for (const [id, nick, phone] of [['wtest-a', '柜主A', '13900000001'], ['wtest-b', '柜主B', '13900000002']]) {
    await query('insert into members (openid, nick_name, phone, created_at) values ($1,$2,$3,$4)', [id, nick, phone, Date.now()])
  }

  // ---------- 1. 保存与读取 ----------
  const eq = [
    { name: '强化护齿', c: '#58C878', k: 'regen', v: 3, txt: '再生 +3%', score: 30 },
    { name: '暴击背心', c: '#E2A13C', k: 'critd', v: 4, txt: '暴伤 +40%', score: 40 },
    { name: '疾风腰带', c: '#7AC0E8', k: 'aspd%', v: 2, txt: '攻速 +8%', score: 22 }
  ]
  const r1 = await game.wardrobeSave({ me: A, data: { eq, weapon: '战绳刀', score: 105 } })
  assert.strictEqual(r1.saved, true, '保存应成功')
  ok('wardrobeSave 基本保存')
  const g1 = await game.wardrobeGet({ me: A })
  assert.strictEqual(g1.eq.length, 3, '读回应有 3 件')
  assert.strictEqual(g1.eq[0].k, 'regen', '首件词缀应为 regen')
  assert.strictEqual(g1.weapon, '战绳刀', '武器名应一致')
  assert.strictEqual(g1.score, 105, '战力评分应一致')
  assert.ok(g1.updatedAt > 0, '更新时间应写入')
  ok('wardrobeGet 读回一致')

  // ---------- 2. 覆盖保存（upsert） ----------
  await game.wardrobeSave({ me: A, data: { eq: eq.slice(0, 1), weapon: '杠铃重枪', score: 66 } })
  const g2 = await game.wardrobeGet({ me: A })
  assert.strictEqual(g2.eq.length, 1, '覆盖后应只剩 1 件')
  assert.strictEqual(g2.score, 66, '评分应更新')
  ok('重复保存覆盖旧档案')

  // ---------- 3. 钳制与校验 ----------
  const big = Array.from({ length: 20 }, (_, i) => ({ name: 'x' + i, c: '#fff', k: 'regen', v: i, txt: 't', score: i }))
  await game.wardrobeSave({ me: A, data: { eq: big, score: 1 } })
  const g3 = await game.wardrobeGet({ me: A })
  assert.strictEqual(g3.eq.length, 12, '超过 12 件应钳到 12')
  ok('装备数量上限钳制（20 → 12）')
  await expectReject(
    () => game.wardrobeSave({ me: A, data: { eq: [], score: 1, weapon: '' } }),
    null, '占位')
    .catch(() => {}) // 无异常也允许（空 eq 合法），占位不计数
  passed--   // 占位撤销
  const rBad = await game.wardrobeSave({ me: B, data: { eq: [], score: 99999999 } })
  assert.strictEqual(rBad.saved, true, '极端评分应被钳制保存')
  const gBad = await game.wardrobeGet({ me: B })
  assert.strictEqual(gBad.score, 999999, '评分上限 999999')
  ok('评分极端值钳制')

  // ---------- 4. 对比榜 ----------
  await game.wardrobeSave({ me: A, data: { eq, weapon: '战绳刀', score: 120 } })
  const board = await game.wardrobeBoard({ me: A })
  assert.ok(Array.isArray(board.rows), '榜应为数组')
  const mine = board.rows.find(r => r.mine)
  assert.ok(mine, '榜内应含自己（mine 标记）')
  assert.strictEqual(mine.name, '柜主A', '应带会员昵称')
  assert.strictEqual(mine.score, 120, '排序评分一致')
  assert.ok(mine.parts && 'fat' in mine.parts && 'strength' in mine.parts && 'bmi' in mine.parts, '应带身体三曲线评分')
  ok('wardrobeBoard 含自己 + 身体数值')
  const others = board.rows.filter(r => !r.mine)
  assert.ok(board.rows.every(r => !('openid' in r)), '榜不应泄漏 openid')
  for (let i = 1; i < board.rows.length; i++) {
    assert.ok(board.rows[i - 1].score >= board.rows[i].score, '榜应按评分降序')
  }
  ok('榜降序 + 不泄漏 openid')

  // ---------- 5. 双持武器档案（1.7.0） ----------
  const mainW = { kind: 'dumbbell', rar: 2, bon: { k: 'atk%', v: 0.18, txt: '攻击 +18%' } }
  const offW = { kind: 'kettlebell', rar: 3, bon: { k: 'hp%', v: 0.24, txt: '生命 +24%' } }
  await game.wardrobeSave({ me: A, data: { eq, weapon: '哑铃长剑', weapons: { main: mainW, off: offW }, score: 210 } })
  const gw = await game.wardrobeGet({ me: A })
  assert.ok(gw.weapons && gw.weapons.main && gw.weapons.off, '应读回主手与副手')
  assert.strictEqual(gw.weapons.main.kind, 'dumbbell', '主手 kind 一致')
  assert.strictEqual(gw.weapons.main.rar, 2, '主手稀有度一致')
  assert.strictEqual(gw.weapons.main.bon.v, 0.18, '主手加成原样保存（不再重算）')
  assert.strictEqual(gw.weapons.off.kind, 'kettlebell', '副手 kind 一致')
  assert.strictEqual(gw.weapons.off.bon.txt, '生命 +24%', '副手加成文案一致')
  ok('双持武器档案保存 / 读回一致')

  const boardW = await game.wardrobeBoard({ me: A })
  const mineW = boardW.rows.find(r => r.mine)
  assert.strictEqual(mineW.weapons.off.kind, 'kettlebell', '对比榜应带副手武器')
  ok('对比榜下发双武器档案')

  // 旧客户端不传 weapons：保留已有档案，不被空值覆盖
  await game.wardrobeSave({ me: A, data: { eq: eq.slice(0, 1), weapon: '战绳刀', score: 88 } })
  const gKeep = await game.wardrobeGet({ me: A })
  assert.strictEqual(gKeep.weapons.off.kind, 'kettlebell', '旧客户端不传 weapons 应保留原副手')
  assert.strictEqual(gKeep.eq.length, 1, '旧客户端的 eq 仍正常覆盖')
  ok('旧客户端不覆盖双武器档案')

  // 卸下副手：显式 off=null 应清空
  await game.wardrobeSave({ me: A, data: { eq, weapons: { main: mainW, off: null }, score: 150 } })
  assert.strictEqual((await game.wardrobeGet({ me: A })).weapons.off, null, '显式 null 应卸下副手')
  ok('显式 off=null 卸下副手')

  // 非法/超长字段夹紧：非法 kind 丢弃，rar / v 钳制
  await game.wardrobeSave({ me: B, data: {
    eq: [], weapons: { main: { kind: '<script>', rar: 99, bon: { k: 'atk%', v: 999999, txt: 'x'.repeat(200) } }, off: { kind: 'band', rar: -3, bon: null } },
    score: 1
  } })
  const gSan = await game.wardrobeGet({ me: B })
  assert.strictEqual(gSan.weapons.main, null, '非法 kind 应丢弃')
  assert.strictEqual(gSan.weapons.off.rar, 0, '负稀有度应钳到 0')
  assert.strictEqual(gSan.weapons.off.bon, null, '空加成允许为 null')
  ok('武器字段夹紧（非法 kind / rar / 超长文案）')

  // ---------- 6. 五官时装 + 仓库（1.9.7） ----------
  const stash = [
    { type: 'gear', item: { name: '精良 · 护膝', c: '#58C878', k: 'cry', v: 0.12, txt: '结晶 +12%', pfx: 2 } },
    { type: 'weapon', kind: 'rope', rar: 1, bon: { k: 'aspd%', v: 0.1, txt: '攻速 +10%' } },
    { type: 'look', item: { slot: 'hair', id: 'spiky', rar: 1, name: '精良 · 刺猬头（发型）', c: '#58C878', txt: '外观 · 发型' } }
  ]
  await game.wardrobeSave({ me: A, data: { eq, weapons: { main: mainW, off: null }, look: { hair: 'bun', eyes: 'star' }, stash, score: 150 } })
  const gs = await game.wardrobeGet({ me: A })
  assert.strictEqual(gs.look.hair, 'bun', '发型应保存')
  assert.strictEqual(gs.look.eyes, 'star', '眼睛应保存')
  assert.strictEqual(gs.stash.length, 3, '仓库 3 件应原样保存')
  assert.strictEqual(gs.stash[1].kind, 'rope', '仓库武器 kind 一致')
  assert.strictEqual(gs.stash[2].item.id, 'spiky', '仓库外观 id 一致')
  ok('五官时装 + 仓库保存 / 读回')

  // 旧客户端（H5）不传 look / stash：保留原值
  await game.wardrobeSave({ me: A, data: { eq, score: 151 } })
  const gk = await game.wardrobeGet({ me: A })
  assert.strictEqual(gk.look.hair, 'bun', '不传 look 应保留')
  assert.strictEqual(gk.stash.length, 3, '不传 stash 应保留')
  ok('旧客户端不覆盖外观与仓库')

  // 清洗：未知部位 / 非法 id / 坏条目丢弃，数量钳到 60
  const junk = Array.from({ length: 80 }, (_, i) => ({ type: 'gear', item: { name: 'g' + i, c: '#fff', k: 'luck', v: i } }))
  junk.push({ type: 'look', item: { slot: 'tail', id: 'x' } }, { type: 'look', item: { slot: 'hair', id: '<b>' } }, { type: 'nope' }, null)
  await game.wardrobeSave({ me: B, data: { eq: [], look: { hair: 'Spiky!', horns: 'big', mouth: 'grin' }, stash: junk, score: 1 } })
  const gj = await game.wardrobeGet({ me: B })
  assert.strictEqual(gj.stash.length, 60, '仓库应钳到 60 件')
  assert.ok(gj.stash.every(e => e.type === 'gear'), '坏条目应被丢弃')
  assert.deepStrictEqual(gj.look, { mouth: 'grin' }, '外观只留合法部位与合法 id')
  ok('外观 / 仓库字段清洗与上限')

  // 对比榜不下发别人的仓库
  const boardS = await game.wardrobeBoard({ me: A })
  assert.ok(boardS.rows.every(r => !('stash' in r)), '对比榜不应带仓库')
  ok('对比榜不泄漏仓库')

  console.log('\n全部 ' + passed + ' 项通过')
  await query("delete from member_wardrobe where openid in ('wtest-a','wtest-b')")
  await query("delete from members where openid in ('wtest-a','wtest-b')")
  await pool.end()
}

main().catch(async e => {
  console.error('FAIL', e.message)
  try { await pool.end() } catch (e2) {}
  process.exit(1)
})
