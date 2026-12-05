// 双人合作 WebSocket 房间中继测试（M-C1）
// 覆盖：鉴权拒绝、建房/加入、非法邀请码、消息中继、主动离房移交、同账号顶替、满员拒绝、
//       断线席位保留（房主离线房间不散）、原位重进（房主身份/层数恢复）、主动退出房间回收。
// 用法：DATABASE_URL=postgres://... GAME_TOKEN_SECRET=test-secret node test/coop-ws.js
require('./_guard')
const http = require('http')
const assert = require('assert')
const WebSocket = require('ws')
const tok = require('../lib/game-token')
const coop = require('../lib/coop-ws')

let passed = 0
const ok = name => { passed++; console.log('  \u2713 ' + name) }

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

function client(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + PORT + '/ws?t=' + (token || ''))
    const box = { ws, msgs: [], waiters: [] }
    ws.on('message', raw => {
      const m = JSON.parse(String(raw))
      box.msgs.push(m)
      box.waiters = box.waiters.filter(w => {
        if (w.pred(m)) { w.res(m); return false }
        return true
      })
    })
    ws.on('open', () => resolve(box))
    ws.on('error', reject)
    ws.on('close', () => { box.closed = true })
  })
}

const wait = (box, pred, name, timeout = 3000) => new Promise((res, rej) => {
  const hit = box.msgs.find(pred)
  if (hit) return res(hit)
  const timer = setTimeout(() => rej(new Error('等待超时: ' + name)), timeout)
  box.waiters.push({ pred, res: m => { clearTimeout(timer); res(m) } })
})
const send = (box, o) => box.ws.send(JSON.stringify(o))
const roomOf = code => coop.roomsInfo().find(r => r.code === code)

let PORT = 0
const A = { _id: 'coop-test-a' }
const B = { _id: 'coop-test-b' }

async function main() {
  const server = http.createServer(() => {})
  coop.attach(server)
  await new Promise(r => server.listen(0, r))
  PORT = server.address().port

  // ---------- 1. 鉴权 ----------
  await new Promise((res, rej) => {
    const ws = new WebSocket('ws://127.0.0.1:' + PORT + '/ws')
    ws.on('close', c => { try { assert.strictEqual(c, 4001); res() } catch (e) { rej(e) } })
    ws.on('open', () => {})   // open 可能先于 close 帧到达，以 close 4001 为准
    ws.on('error', () => {})
    setTimeout(() => rej(new Error('无票连接未被关闭')), 3000)
  })
  ok('无票连接被拒（close 4001）')

  const bad = await client(tok.mintToken(A._id).token + 'xx')
  await new Promise(res => { const t = setInterval(() => { if (bad.closed) { clearInterval(t); res() } }, 50) })
  ok('伪造票被拒')

  // ---------- 2. 建房 / 加入 ----------
  const ta = tok.mintToken(A._id).token
  const tb = tok.mintToken(B._id).token
  const a = await client(ta)
  const hi = await wait(a, m => m.t === 'hi', 'hi')
  assert.ok(hi.id, '分配连接 id')
  send(a, { t: 'create', name: '铁牛A' })
  const created = await wait(a, m => m.t === 'created', 'created')
  assert.match(created.code, /^[A-Z2-9]{4}$/)
  ok('建房成功，4 位邀请码')

  const b = await client(tb)
  await wait(b, m => m.t === 'hi', 'hi-b')
  send(b, { t: 'join', code: 'ZZZZ', name: '队友B' })
  const err1 = await wait(b, m => m.t === 'err', 'err-wrong-code')
  assert.ok(err1.msg.includes('不存在'))
  ok('错误邀请码被拒')

  send(b, { t: 'join', code: created.code, name: '队友B' })
  const joined = await wait(b, m => m.t === 'joined', 'joined')
  assert.strictEqual(joined.members.length, 2)
  assert.strictEqual(joined.host, false)
  const pjA = await wait(a, m => m.t === 'peerJoin', 'peerJoin-a')
  assert.strictEqual(pjA.host, false, 'peerJoin 带的是新成员身份，不是接收者身份')
  ok('加入成功 + 双方收到 presence（房主标记不串位）')

  // ---------- 3. 中继 ----------
  send(b, { t: 'relay', d: { k: 'st', x: 100, y: 200, hp: 80, mhp: 100, fl: 1, st: 'play' } })
  const peer = await wait(a, m => m.t === 'peer', 'peer-a')
  assert.strictEqual(peer.d.k, 'st')
  assert.strictEqual(peer.d.x, 100)
  send(a, { t: 'relay', d: { k: 'skill', x: 5, y: 6, dmg: 42 } })
  const back = await wait(b, m => m.t === 'peer' && m.d.k === 'skill', 'skill-b')
  assert.strictEqual(back.d.dmg, 42)
  ok('双向中继（不回环给发送者）')

  // ---------- 4. 房主「主动退出」→ 移交 ----------
  // 注意：断线（close）现在会保留席位、不移交；只有主动 leave 才立即移交。
  send(a, { t: 'leave' })
  await wait(b, m => m.t === 'peerLeft' && m.reason === 'left', 'peerLeft-b')
  await wait(b, m => m.t === 'host', 'host-transfer')
  ok('房主主动退出 → 自动移交房主')

  // ---------- 5. 同账号顶替 ----------
  const b2 = await client(tb)
  await wait(b2, m => m.t === 'hi', 'hi-b2')
  send(b2, { t: 'join', code: created.code, name: '队友B' })
  const joinedB2 = await wait(b2, m => m.t === 'joined', 'joined-b2')
  assert.strictEqual(joinedB2.host, true, '顶替后恢复房主身份')
  assert.strictEqual(joinedB2.resumed, true, '顶替属于原位接管')
  await sleep(150)
  assert.ok(b.closed, '旧连接被顶替关闭')
  ok('同 openid 顶替旧连接（房主身份不丢）')

  // ---------- 6. 房间统计 ----------
  const st = coop.stats()
  assert.ok(st.rooms >= 1 && st.players >= 1, 'stats: rooms=' + st.rooms + ' players=' + st.players)
  ok('stats 房间/人数统计（顶替后房内 1 人）')

  // ---------- 7. 房主离线：席位保留、房间不散、层数保留 ----------
  const a2 = await client(ta)
  await wait(a2, m => m.t === 'hi', 'hi-a2')
  send(a2, { t: 'create' })
  const r2 = await wait(a2, m => m.t === 'created', 'created-r2')
  send(a2, { t: 'relay', d: { k: 'st', x: 1, y: 1, fl: 7, st: 'play' } })   // 让服务端记录第 7 层
  await sleep(120)
  a2.ws.close()                       // 静默断线（模拟锁屏 / 杀进程）
  await sleep(250)
  const info2 = roomOf(r2.code)
  assert.ok(info2, '全员离线后房间仍存在（不会被立即销毁）')
  assert.strictEqual(info2.members.length, 1)
  assert.strictEqual(info2.members[0].down, true, '席位标记为离线待归')
  assert.strictEqual(info2.members[0].host, true, '房主身份保留')
  assert.strictEqual(info2.members[0].floor, 7, '闯关层数保留')
  assert.strictEqual(info2.members.filter(m => !m.down).length, 0, '待归席位不计入在线人数')
  ok('房主离线 → 席位/房主/层数保留，房间不销毁')

  // ---------- 8. 房主回来：原位重进 ----------
  const a3 = await client(ta)
  await wait(a3, m => m.t === 'hi', 'hi-a3')
  send(a3, { t: 'join', code: r2.code })
  const back3 = await wait(a3, m => m.t === 'joined' && m.code === r2.code, 'joined-a3')
  assert.strictEqual(back3.resumed, true, '标记为原位认领')
  assert.strictEqual(back3.host, true, '回来仍是房主')
  assert.strictEqual(back3.floor, 7, '回到第 7 层')
  assert.strictEqual(back3.members.length, 1)
  const info3 = roomOf(r2.code)
  assert.strictEqual(info3.members[0].down, false, '待归标记已清')
  ok('房主回来 → 点「回到房间」原位重进（房主 + 层数恢复）')

  // ---------- 9. 队友断线重进：房主不误移交 ----------
  const b3 = await client(tb)
  await wait(b3, m => m.t === 'hi', 'hi-b3')
  send(b3, { t: 'join', code: r2.code })
  const backB3 = await wait(b3, m => m.t === 'joined' && m.code === r2.code, 'joined-b3')
  assert.strictEqual(backB3.host, false, '后加入者不是房主')
  b3.ws.close()
  await sleep(250)
  assert.strictEqual(roomOf(r2.code).members.length, 2, '队友离线席位也保留')
  assert.ok(roomOf(r2.code).members.find(m => m.host), '房主仍在（未被误移交）')
  const b4 = await client(tb)
  await wait(b4, m => m.t === 'hi', 'hi-b4')
  send(b4, { t: 'join', code: r2.code })
  const backB4 = await wait(b4, m => m.t === 'joined' && m.code === r2.code, 'joined-b4')
  assert.strictEqual(backB4.resumed, true)
  assert.strictEqual(backB4.host, false)
  const pj4 = await wait(a3, m => m.t === 'peerJoin', 'peerJoin-a3')
  assert.strictEqual(pj4.host, false, '队友重进不会被错标成房主')
  ok('队友离线重进 → 不抢房主，房主收到重新入房通知（房主标记正确）')

  // ---------- 10. 主动离开 → 房间回收 ----------
  send(a3, { t: 'leave' })            // 房主主动退出：移交给 b4
  await wait(b4, m => m.t === 'host', 'host-b4')
  send(b4, { t: 'leave' })            // 最后一人主动退出
  await sleep(250)
  assert.ok(!roomOf(r2.code), '主动退出后空房被回收，不再提供重进')
  ok('主动离开房间 → 席位不保留、空房回收')

  console.log('\n全部 ' + passed + ' 项通过')
  server.close()
  process.stdout.write('', () => process.exit(0))
}

main().catch(e => { console.error(e); process.stdout.write('', () => process.exit(1)) })
