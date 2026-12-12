// 打卡防刷三项（lib/prints.js + lib/moment.js + lib/xiu.js）
// 覆盖：内容指纹（sha256 + dhash）、相册选的按比例计、教练代发不打折、重复图不计（同地址 / 同字节 / 相似图）、
//       现拍只做字节比对、同一天别人的合照不算重复、删了重发、仅教练可见（列表 / 详情 / 点赞 / 海报 / 照样计修为）
// 用法：DATABASE_URL=postgres://.../gym_tx node test/anticheat.js（会清空相关表，只能跑测试库；需要 ffmpeg）
require('./_guard')
const assert = require('assert')
const os = require('os')
const path = require('path')
const fsp = require('fs/promises')
const { execFile } = require('child_process')
const { query, pool, ensureSchema } = require('../lib/db')
const { getMember, BizError, cnDate } = require('../lib/common')
const moment = require('../lib/moment')
const prints = require('../lib/prints')
const X = require('../lib/xiu').internal

let passed = 0
const ok = name => { passed++; console.log('  ✓ ' + name) }
const NOW = Date.now()
const TODAY = cnDate(NOW)
const YESTERDAY = cnDate(NOW - 864e5)
let seq = 0
const url = () => 'https://example.com/ac/' + (++seq) + '.jpg'

async function expectReject(fn, contains, name) {
  let err = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err instanceof BizError, name + ' 应抛业务错误：' + (err && err.message))
  if (contains) assert.ok(String(err.message).includes(contains), name + ' 文案不符：' + err.message)
  ok(name)
}

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-y', '-loglevel', 'error'].concat(args), { timeout: 30000 }, err => (err ? reject(err) : resolve()))
  })
}

async function makeImages() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ac-'))
  const f = n => path.join(dir, n)
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=640x480', '-frames:v', '1', '-q:v', '2', f('a.jpg')])
  // 同一张图：重新压缩 + 缩小（模拟转发 / 截图）
  await ffmpeg(['-i', f('a.jpg'), '-vf', 'scale=480:360', '-q:v', '18', f('a2.jpg')])
  await ffmpeg(['-i', f('a.jpg'), '-vf', 'scale=400:300', '-q:v', '25', f('a3.jpg')])
  await ffmpeg(['-f', 'lavfi', '-i', 'mandelbrot=size=640x480', '-frames:v', '1', f('b.jpg')])
  await ffmpeg(['-f', 'lavfi', '-i', 'cellauto=size=640x480:seed=7', '-frames:v', '1', f('c.jpg')])
  const out = {}
  for (const n of ['a', 'a2', 'a3', 'b', 'c']) out[n] = await fsp.readFile(f(n + '.jpg'))
  await fsp.rm(dir, { recursive: true, force: true })
  return out
}

async function member(openid, role) {
  await query(
    `insert into members (openid, nick_name, phone, role, gender, avatar, created_at)
     values ($1, $1, $2, $3, 'male', 'https://example.com/av.png', $4)`,
    [openid, '139' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), role || 'member', NOW]
  )
  return getMember(openid)
}

// 上传一张图（只记指纹，不真的存文件）→ 返回可以发帖的 media 项
async function upload(openid, bytes, src) {
  const u = url()
  await prints.record(u, { openid, kind: 'image', bytes, ext: 'jpg' })
  return { fileID: u, type: 'image', src }
}

async function post(member, media, extra) {
  const me = { _id: 'ac-coach', role: 'coach' }
  return moment.postMoment({ me, data: Object.assign({ openid: member._id, content: 'x', media }, extra || {}) })
}

async function checkinOf(openid, date) {
  await X.syncMembers([openid])
  const r = (await query(
    "select amount from xiu_ledger where openid = $1 and source = 'checkin' and date = $2", [openid, date || TODAY]
  )).rows[0]
  return r ? r.amount : 0
}

function bits(a, b) {
  let x = BigInt.asUintN(64, BigInt(a) ^ BigInt(b))
  let n = 0
  while (x) { n += Number(x & 1n); x >>= 1n }
  return n
}

async function main() {
  await ensureSchema()
  for (const t of ['xiu_ledger', 'xiu_state', 'xiu_void', 'media_prints', 'moments', 'members']) {
    await query('delete from ' + t)
  }
  await query("delete from config where key in ('xiu_rules', 'features')")
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))
  const R = X.DEFAULT_RULES
  const img = await makeImages()

  // ---------- 1. 指纹 ----------
  await prints.record('https://example.com/fp-a', { openid: 'fp', kind: 'image', bytes: img.a, ext: 'jpg' })
  await prints.record('https://example.com/fp-a2', { openid: 'fp', kind: 'image', bytes: img.a2, ext: 'jpg' })
  await prints.record('https://example.com/fp-b', { openid: 'fp', kind: 'image', bytes: img.b, ext: 'jpg' })
  const fp = {}
  for (const r of (await query("select url, sha256, dhash::text as dhash from media_prints where openid = 'fp'")).rows) {
    fp[r.url.split('/').pop()] = r
  }
  const pa = fp['fp-a'], pa2 = fp['fp-a2'], pb = fp['fp-b']
  assert.ok(pa && pa2 && pb && pa.dhash && pa2.dhash && pb.dhash, '三张图都有 dhash：' + JSON.stringify(fp))
  assert.ok(pa.sha256.length === 64 && pa.sha256 !== pa2.sha256, '重新压缩后字节不同')
  assert.ok(bits(pa.dhash, pa2.dhash) <= prints.DHASH_MAX, '同一张图重新压缩后 dhash 接近：' + bits(pa.dhash, pa2.dhash))
  assert.ok(bits(pa.dhash, pb.dhash) > 12, '不同的图 dhash 差得远：' + bits(pa.dhash, pb.dhash))
  await query("delete from media_prints where openid = 'fp'")
  ok('上传记录内容指纹：重新压缩的同一张图 dhash 相差 ' + bits(pa.dhash, pa2.dhash) + ' 位，不同的图相差 ' + bits(pa.dhash, pb.dhash) + ' 位')

  const coach = await member('ac-coach', 'coach')

  // ---------- 2. 相册选的按比例 ----------
  const m1 = await member('ac-1')
  const r1 = await post(m1, [await upload(m1._id, img.b, 'album')])
  assert.strictEqual(await checkinOf(m1._id), Math.round(R.checkinImage * R.albumPct / 100))
  assert.ok(/50%/.test(r1.xiuNote), '提示相册按比例：' + r1.xiuNote)
  // 同一天再现拍一条：取最好的一条，补到全额
  const r1b = await post(m1, [await upload(m1._id, img.c, 'camera')])
  assert.strictEqual(await checkinOf(m1._id), R.checkinImage)
  assert.strictEqual(r1b.xiuNote, '')
  ok('相册选的图按 50% 计，同一天再现拍一条补到全额')

  // 教练代发：相册按会员标准计分
  const m2 = await member('ac-2')
  const r2 = await moment.postMoment({ me: coach, data: { content: '代拍', openid: m2._id, media: [await upload(coach._id, img.b, 'album')] } })
  assert.strictEqual(await checkinOf(m2._id), Math.round(R.checkinImage * R.albumPct / 100))
  assert.match(r2.xiuNote, /50%/)
  ok('教练代发与会员自发计分一致')

  // 老版本小程序不传来源：按全额（历史动态也一样）
  const m3 = await member('ac-3')
  await post(m3, [{ fileID: url(), type: 'image' }])
  assert.strictEqual(await checkinOf(m3._id), R.checkinImage)
  ok('不带来源的（老版本 / 历史动态）按全额')

  // ---------- 3. 重复图 ----------
  // 会员 4 昨天现拍了 A
  const m4 = await member('ac-4')
  const p4 = await post(m4, [await upload(m4._id, img.a, 'camera')])
  await query('update moments set date = $2 where id = $1', [p4._id, YESTERDAY])
  assert.strictEqual(await checkinOf(m4._id, YESTERDAY), R.checkinImage)
  // 今天从相册把 A 重新压缩过的版本再发：相似图，不计
  const r4 = await post(m4, [await upload(m4._id, img.a2, 'album')])
  assert.strictEqual(await checkinOf(m4._id), 0)
  assert.ok(/以前发过/.test(r4.xiuNote), '提示重复：' + r4.xiuNote)
  const saved4 = (await query('select media from moments where id = $1', [r4._id])).rows[0].media
  assert.strictEqual(saved4[0].dup, true)
  ok('自己以前发过的图（重新压缩过）从相册再发：动态照常发布，不计打卡修为')

  // 同一个文件地址直接重发
  const m5 = await member('ac-5')
  await post(m5, [{ fileID: p4.media[0].fileID, type: 'image', src: 'camera' }])
  assert.strictEqual(await checkinOf(m5._id), 0)
  ok('别人动态里的同一个文件地址拿来重发：不计')

  // 别人昨天发过的图，今天拿来发（字节相同，哪怕说是现拍）
  const m6 = await member('ac-6')
  await post(m6, [await upload(m6._id, img.a, 'camera')])
  assert.strictEqual(await checkinOf(m6._id), 0)
  ok('别人以前发过的同一张图（字节相同）：即使标成现拍也不计')

  // 现拍只做字节比对：和别人昨天的图相似但字节不同，照常计
  const m7 = await member('ac-7')
  await post(m7, [await upload(m7._id, img.a3, 'camera')])
  assert.strictEqual(await checkinOf(m7._id), R.checkinImage)
  ok('现拍的图只做字节比对：画面相似（同一面镜子前自拍）不会被误判')

  // 同一天的合照：会员 8 现拍，会员 9 从相册选同一张（教练发群里的），都算
  const m8 = await member('ac-8')
  const m9 = await member('ac-9')
  const shared = await upload(m8._id, img.c, 'camera')
  await post(m8, [shared])
  await post(m9, [await upload(m9._id, img.c, 'album')])
  assert.strictEqual(await checkinOf(m8._id), R.checkinImage)
  assert.strictEqual(await checkinOf(m9._id), Math.round(R.checkinImage * R.albumPct / 100))
  ok('同一天别人发过的合照不算重复（相册选的照常按比例）')

  // 删了再发同一张：算；之后再拿来发就重复了
  const m10 = await member('ac-10')
  const item10 = await upload(m10._id, img.b, 'camera')
  const p10 = await post(m10, [item10])
  await moment.deleteMoment({ me: m10, data: { id: p10._id } })
  assert.strictEqual(await checkinOf(m10._id), 0)
  await post(m10, [item10])
  assert.strictEqual(await checkinOf(m10._id), R.checkinImage)
  const m11 = await member('ac-11')
  await post(m11, [item10])
  assert.strictEqual(await checkinOf(m11._id), 0)
  ok('删了再发同一张图照常计；改绑后别人再拿它发仍判重复')

  // 重复的帖子不给点赞者修为，也不能解锁渡劫重渡
  const before = await checkinOf(m1._id)
  const dupPost = (await query("select id from moments where openid = $1 and media @> '[{\"dup\": true}]'", [m4._id])).rows[0]
  // 2026-12-12 起会员之间不能点赞（训练记录私密）
  await expectReject(() => moment.likeMoment({ me: m1, data: { id: dupPost.id, like: true } }), '不支持点赞', '会员不能给别人的训练记录点赞')
  await X.syncMembers([m1._id])
  const likeGive = (await query("select coalesce(sum(amount), 0)::int as n from xiu_ledger where openid = $1 and source = 'like_give'", [m1._id])).rows[0].n
  assert.strictEqual(likeGive, 0)
  assert.strictEqual(await checkinOf(m1._id), before)
  ok('给全是重复图的动态点赞不加修为')

  // ---------- 4. 改比例全店重算 ----------
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES, { albumPct: 80 }))
  assert.strictEqual(await checkinOf(m9._id), 80)
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES, { albumPct: 100 }))
  const r100 = X.checkinNote([{ fileID: 'x', type: 'image', src: 'album' }], await X.rulesGet(), false)
  assert.strictEqual(r100, '')
  await X.rulesSet(Object.assign({}, X.DEFAULT_RULES))
  ok('管理页改「相册选的按 %」后重算生效；100% 时不再提示')

  // ---------- 5. 仅教练可见 ----------
  const m12 = await member('ac-12')
  const priv = await post(m12, [await upload(m12._id, img.a3, 'camera')], { visibility: 'coach' })
  assert.strictEqual(priv.visibility, 'coach')
  assert.strictEqual(await checkinOf(m12._id), R.checkinImage)
  const listOf = async me => (await moment.momentList({ me, data: {} })).list.map(x => x._id)
  assert.ok(!(await listOf(m1)).includes(priv._id), '其他会员的列表里看不到')
  assert.ok((await listOf(m12)).includes(priv._id), '作者自己看得到')
  assert.ok((await listOf(coach)).includes(priv._id), '教练看得到')
  assert.strictEqual((await moment.momentDetail({ me: coach, data: { id: priv._id } })).visibility, 'coach')
  ok('仅教练可见：照样计打卡修为；其他会员列表里没有，作者和教练能看到')
  await expectReject(() => moment.momentDetail({ me: m1, data: { id: priv._id } }), '不存在', '其他会员打开详情：当作不存在')
  await expectReject(() => moment.likeMoment({ me: m1, data: { id: priv._id } }), '不支持点赞', '其他会员不能点赞')
  await expectReject(() => moment.momentPoster({ me: m12, data: { id: priv._id } }), '不支持生成分享海报', '分享海报已下线')
  const liked = await moment.likeMoment({ me: coach, data: { id: priv._id, like: true } })
  assert.strictEqual(liked.liked, true)
  await X.syncMembers([m12._id])
  const coachBonus = (await query("select amount from xiu_ledger where openid = $1 and source = 'coach'", [m12._id])).rows[0]
  assert.ok(coachBonus && coachBonus.amount === R.coachBonus)
  ok('教练可以点赞确认仅教练可见的打卡（师父确认加成照常）')

  for (const t of ['xiu_ledger', 'xiu_state', 'media_prints', 'moments', 'members']) await query('delete from ' + t)
  console.log('\n全部 ' + passed + ' 项断言通过')
}

main()
  .then(() => pool.end())
  .catch(err => {
    console.error('\n防刷测试失败：', err)
    pool.end().finally(() => process.exit(1))
  })
